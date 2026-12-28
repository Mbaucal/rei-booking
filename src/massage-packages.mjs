import { randomBytes, randomUUID } from "node:crypto";
import { characters, integer, isoDate, text } from "./domain.mjs";
import { ensureMassagePackageSchema } from "./massage-package-schema.mjs";
import { can, requirePermission } from "./permissions.mjs";
import { firstOpenDay, requireOpenDays } from "./reception-days.mjs";
import { belgradeMidnight, belgradeToday } from "./reports.mjs";
import { digest, HttpError, fail, readJSON } from "./security.mjs";
import {
  changeStar,
  ensureStarSchema,
  newStar,
  requireSeen,
  seen,
  starColumn,
  starStatements,
  starView,
} from "./stars.mjs";

export { ensureMassagePackageSchema };
export const DEFAULT_MASSAGE_PACKAGE_NAME = "10-massage package";
const packageSize = 10;
const paymentMethods = ["cash", "card", "bank_transfer", "other"];
export const packageName = `COALESCE(n.name,'${DEFAULT_MASSAGE_PACKAGE_NAME}') AS name`;
const nameJoin = "LEFT JOIN massage_package_names n ON n.package_id=p.id";
export const packageSelect = (
  user,
) => `SELECT p.*,c.name AS buyer_name,sale.amount_cents,sale.payment_method,sale.sold_on,
 ${packageName},closed.voided,closed.refund_cents,COALESCE(closed.units,0) AS closed_units${starColumn(user, "package", "p.id")},
 (SELECT json_group_array(json_object('id',service_id,'duration',duration)) FROM (
  SELECT service_id,duration FROM massage_package_services WHERE package_id=p.id ORDER BY service_id
 )) AS services,
 (SELECT json_group_array(json_object('clientId',client_id,'name',name,'limit',session_limit,'used',used)) FROM (
  SELECT h.client_id,h.session_limit,s.name,
   (SELECT COUNT(*) FROM massage_package_active_uses u WHERE u.package_id=h.package_id AND u.client_id=h.client_id) AS used
  FROM massage_package_shared h
  JOIN clients s ON s.id=h.client_id WHERE h.package_id=p.id ORDER BY s.name,h.client_id
 )) AS shared_clients
FROM massage_package_balances p JOIN clients c ON c.id=p.buyer_client_id
LEFT JOIN massage_package_sales sale ON sale.package_id=p.id
LEFT JOIN (
 SELECT package_id,SUM(units) AS units,MAX(kind='void') AS voided,
  SUM(CASE WHEN kind='refund' THEN amount_cents ELSE 0 END) AS refund_cents
 FROM massage_package_changes GROUP BY package_id
) closed ON closed.package_id=p.id ${nameJoin}`;
const changesSelect = `SELECT c.id,c.kind,c.units,c.amount_cents AS amountCents,c.payment_method AS paymentMethod,
 c.reason,u.name AS actorName,c.created_at AS createdAt
 FROM massage_package_changes c JOIN users u ON u.id=c.created_by WHERE c.package_id=? ORDER BY c.created_at,c.id`;

const usesSelect = `SELECT m.id AS id,m.client_id AS clientId,c.name AS clientName,m.used_on AS date,'manual' AS source,
 CASE WHEN r.use_id IS NULL THEN 'recorded' ELSE 'reversed' END AS status,r.use_id IS NULL AS consumesUse
 FROM massage_package_manual_uses m JOIN clients c ON c.id=m.client_id
 LEFT JOIN massage_package_manual_reversals r ON r.use_id=m.id WHERE m.package_id=?
 UNION ALL
 SELECT a.id,m.client_id,c.name,a.date,'appointment',a.status,m.units
 FROM appointment_package_payments m JOIN appointments a ON a.id=m.appointment_id
 JOIN clients c ON c.id=m.client_id WHERE m.package_id=?
 ORDER BY date,id`;

export function packageView(row) {
  const services = JSON.parse(row.services);
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    buyerClientId: row.buyer_client_id,
    buyerName: row.buyer_name,
    remaining: row.remaining,
    total: row.total,
    serviceIds: services.map(({ id }) => id),
    services,
    shared: JSON.parse(row.shared_clients),
    version: row.version,
    sale:
      row.amount_cents === null
        ? null
        : {
            amountCents: row.amount_cents,
            paymentMethod: row.payment_method,
            date: row.sold_on,
          },
    voided: Boolean(row.voided),
    refundedCents: row.refund_cents ?? 0,
    closedUnits: row.closed_units,
    ...starView(row),
  };
}
// An account without access to earlier sales works with the packages still in
// use: massages left, booked from today on, or sold or closed today. One with
// "Starred only" works with every package that has a star.
function packageScope(user) {
  if (can(user, "salesHistory"))
    return { where: seen(user, "package", "p.id"), values: [] };
  const first = belgradeToday(),
    start = belgradeMidnight(first);
  return {
    where: `(p.remaining>0 OR p.created_at>=? OR EXISTS (
  SELECT 1 FROM massage_package_changes c WHERE c.package_id=p.id AND c.created_at>=?
 ) OR EXISTS (
  SELECT 1 FROM massage_package_manual_uses m WHERE m.package_id=p.id AND m.used_on>=?
 ) OR EXISTS (
  SELECT 1 FROM appointment_package_payments m JOIN appointments a ON a.id=m.appointment_id
  WHERE m.package_id=p.id AND m.units=1 AND a.date>=?
 ))`,
    values: [start, start, first, first],
  };
}
// Visits of days that are closed to the account are only counted, without their
// dates and names.
function packageRecord(user, uses, changes) {
  const first = firstOpenDay(user);
  return {
    uses: first ? uses.filter((use) => use.date >= first) : uses,
    ...(first && {
      earlierUses: uses.filter((use) => use.consumesUse && use.date < first)
        .length,
    }),
    changes: can(user, "salesHistory")
      ? changes
      : changes.map(({ actorName, ...change }) => change),
  };
}
export async function readPackage(db, user, id, includeUses = true) {
  const scope = packageScope(user);
  const query = db
    .prepare(packageSelect(user) + " WHERE p.id=? AND " + scope.where)
    .bind(id, ...scope.values);
  const [packageResult, usesResult, changesResult] = await db.batch([
    query,
    ...(includeUses
      ? [
          db.prepare(usesSelect).bind(id, id),
          db.prepare(changesSelect).bind(id),
        ]
      : []),
  ]);
  const row = packageResult.results[0];
  if (!row)
    fail(
      404,
      can(user, "salesHistory")
        ? "Massage package not found."
        : "This package is no longer in use, so it is not open to your account.",
    );
  return {
    ...packageView(row),
    ...(usesResult
      ? packageRecord(
          user,
          usesResult.results.map((use) => ({
            ...use,
            consumesUse: Boolean(use.consumesUse),
          })),
          changesResult.results,
        )
      : {}),
  };
}
function serviceIds(input) {
  if (!Array.isArray(input) || input.length === 0)
    fail(400, "Choose one or more treatments for this package.");
  const ids = input.map((id) => text(id, 100, "treatment"));
  if (new Set(ids).size !== ids.length)
    fail(400, "Choose each treatment once.");
  return ids.sort();
}
function sharedClients(input, buyerClientId) {
  if (!Array.isArray(input))
    fail(400, "Choose any clients who can share this package.");
  const clients = input.map((client) => ({
    clientId: text(client?.clientId, 100, "shared client"),
    limit: integer(client?.limit, 1, packageSize, "shared massage limit"),
  }));
  const ids = clients.map((client) => client.clientId);
  if (ids.includes(buyerClientId))
    fail(400, "The buyer already has access to this package.");
  if (new Set(ids).size !== ids.length)
    fail(400, "Choose each shared client once.");
  return clients.sort((a, b) => a.clientId.localeCompare(b.clientId));
}
function writeShared(db, id, mutationId, shared) {
  return db
    .prepare(
      `INSERT INTO massage_package_shared(package_id,client_id,session_limit)
   SELECT p.id,json_extract(j.value,'$.clientId'),json_extract(j.value,'$.limit')
   FROM massage_packages p JOIN json_each(?) j WHERE p.id=? AND p.mutation_id=?`,
    )
    .bind(JSON.stringify(shared), id, mutationId);
}
function errorDetail(error) {
  return `${error?.message ?? error} ${error?.cause?.message ?? ""}`;
}
export function massagePackageWriteError(error) {
  const detail = errorDetail(error);
  for (const [marker, message] of [
    [
      "massage_package_ineligible",
      "This package does not cover this client and treatment.",
    ],
    [
      "massage_package_manual_ineligible",
      "Only the package buyer and clients it is shared with can use it.",
    ],
    [
      "massage_package_exhausted",
      "This package has no massages remaining. Choose another payment option.",
    ],
    [
      "massage_package_quota_exhausted",
      "This client has used their share of this package.",
    ],
    [
      "massage_package_voucher_overlap",
      "This appointment already has a voucher or package applied. Correct that payment before changing it.",
    ],
    [
      "massage_package_closed",
      "This package was voided or refunded. Choose another payment option.",
    ],
    [
      "massage_package_balance_changed",
      "This package was used, booked or closed in the meantime. Refresh and review it.",
    ],
    [
      "massage_package_void_used",
      "Massages from this package are already used or booked. Record a refund instead.",
    ],
    [
      "massage_package_refund_exceeds_sale",
      "The refund cannot be higher than the recorded package sale.",
    ],
  ])
    if (detail.includes(marker)) return new HttpError(409, message);
  return error;
}
function catalogueWriteError(error) {
  const detail = errorDetail(error);
  if (detail.includes("massage_package_services.duration"))
    fail(400, "Choose active treatments for the package and try again.");
  if (detail.includes("FOREIGN KEY constraint failed"))
    fail(400, "Choose existing clients and treatments for this package.");
  throw error;
}
function saleInput(input) {
  if (input.amountCents === undefined && input.paymentMethod === undefined)
    return null;
  const amountCents = integer(
    input.amountCents,
    1,
    100000000,
    "package sale amount",
  );
  const paymentMethod = input.paymentMethod;
  if (!paymentMethods.includes(paymentMethod))
    fail(400, "Choose a package payment method.");
  return { amountCents, paymentMethod };
}
async function requireClients(db, user, clientIds) {
  for (const id of clientIds) await requireSeen(db, user, "client", id);
}
async function issuePackage(db, user, input) {
  const buyerClientId = text(input.buyerClientId, 100, "buyer"),
    services = serviceIds(input.serviceIds),
    shared = sharedClients(input.shared ?? [], buyerClientId),
    requestId = text(input.requestId, 100, "package request ID"),
    sale = saleInput(input),
    name =
      input.name === undefined ? null : text(input.name, 100, "package name"),
    starred = newStar(user, input.starred),
    requestHash = digest(
      JSON.stringify({
        buyerClientId,
        services,
        shared,
        ...(sale ? { sale } : {}),
        ...(name === null ? {} : { name }),
        ...(starred ? { starred } : {}),
      }),
    );
  await requireClients(db, user, [
    buyerClientId,
    ...shared.map(({ clientId }) => clientId),
  ]);
  const replay = async () => {
    const row = await db
      .prepare(
        "SELECT id,request_hash FROM massage_packages WHERE request_id=?",
      )
      .bind(requestId)
      .first();
    if (row && row.request_hash !== requestHash)
      fail(
        409,
        "This package request was already used with different details. Start a new package sale.",
      );
    return row;
  };
  const existing = await replay();
  if (existing)
    return Response.json({ package: await readPackage(db, user, existing.id) });

  const id = randomUUID(),
    code = "PKG-" + randomBytes(12).toString("hex").toUpperCase(),
    mutationId = randomUUID(),
    now = new Date().toISOString();
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO massage_packages(id,code,buyer_client_id,request_id,request_hash,mutation_id,created_by,created_at,updated_by,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?)`,
        )
        .bind(
          id,
          code,
          buyerClientId,
          requestId,
          requestHash,
          mutationId,
          user.id,
          now,
          user.id,
          now,
        ),
      db
        .prepare(
          `INSERT INTO massage_package_services(package_id,service_id,duration)
       SELECT ?,j.value,(SELECT duration FROM services WHERE id=j.value AND active=1)
       FROM json_each(?) j`,
        )
        .bind(id, JSON.stringify(services)),
      writeShared(db, id, mutationId, shared),
      ...(name === null
        ? []
        : [
            db
              .prepare(
                "INSERT INTO massage_package_names(package_id,name) VALUES(?,?)",
              )
              .bind(id, name),
          ]),
      ...(sale
        ? [
            db
              .prepare(
                "INSERT INTO massage_package_sales(package_id,amount_cents,payment_method,sold_on) VALUES(?,?,?,?)",
              )
              .bind(
                id,
                sale.amountCents,
                sale.paymentMethod,
                belgradeToday(new Date(now)),
              ),
          ]
        : []),
      ...(starred
        ? starStatements(db, user, "package", id, true, { time: now })
        : []),
    ]);
  } catch (error) {
    const won = await replay();
    if (won)
      return Response.json({ package: await readPackage(db, user, won.id) });
    catalogueWriteError(error);
  }
  return Response.json(
    { package: await readPackage(db, user, id) },
    { status: 201 },
  );
}
async function editPackage(db, user, id, input) {
  if (!Object.hasOwn(input, "name") && !Object.hasOwn(input, "shared"))
    fail(400, "Enter a package name or select clients to share it with.");
  const previous = await readPackage(db, user, id, false),
    shared = Object.hasOwn(input, "shared")
      ? sharedClients(input.shared, previous.buyerClientId)
      : null,
    name = Object.hasOwn(input, "name")
      ? text(input.name, 100, "package name")
      : previous.name,
    version = integer(input.version, 1, 100000000, "package version");
  if (version !== previous.version)
    fail(409, "This package changed. Refresh and review it.");
  if (shared)
    await requireClients(
      db,
      user,
      shared.map(({ clientId }) => clientId),
    );
  const renamed = name !== previous.name;
  if (!renamed && shared === null)
    return Response.json({ package: await readPackage(db, user, id) });

  const mutationId = randomUUID(),
    now = new Date().toISOString(),
    queries = [
      db
        .prepare(
          `UPDATE massage_packages SET version=version+1,mutation_id=?,updated_by=?,updated_at=?
       WHERE id=? AND version=? RETURNING id`,
        )
        .bind(mutationId, user.id, now, id, version),
    ];
  if (renamed) {
    queries.push(
      db
        .prepare(
          `INSERT INTO massage_package_names(package_id,name)
       SELECT id,? FROM massage_packages WHERE id=? AND mutation_id=?
       ON CONFLICT(package_id) DO UPDATE SET name=excluded.name`,
        )
        .bind(name, id, mutationId),
      db
        .prepare(
          `INSERT INTO audit_log(actor_id,action,entity,entity_id,before_json,after_json,created_at)
       SELECT ?,'rename_package','massage_package',id,json_object('name',?),json_object('name',?),?
       FROM massage_packages WHERE id=? AND mutation_id=?`,
        )
        .bind(user.id, previous.name, name, now, id, mutationId),
    );
  }
  if (shared !== null) {
    const previousShared = previous.shared.map(({ clientId, limit }) => ({
      clientId,
      limit,
    }));
    queries.push(
      db
        .prepare(
          `DELETE FROM massage_package_shared WHERE package_id=? AND EXISTS (
       SELECT 1 FROM massage_packages WHERE id=? AND mutation_id=?
      )`,
        )
        .bind(id, id, mutationId),
      writeShared(db, id, mutationId, shared),
      db
        .prepare(
          `INSERT INTO audit_log(actor_id,action,entity,entity_id,before_json,after_json,created_at)
       SELECT ?, 'update_package_sharing', 'massage_package', id, ?, ?, ?
       FROM massage_packages WHERE id=? AND mutation_id=?`,
        )
        .bind(
          user.id,
          JSON.stringify(previousShared),
          JSON.stringify(shared),
          now,
          id,
          mutationId,
        ),
    );
  }
  let results;
  try {
    results = await db.batch(queries);
  } catch (error) {
    catalogueWriteError(error);
  }
  if (!results[0].results[0])
    fail(409, "This package changed. Refresh and review it.");
  return Response.json({ package: await readPackage(db, user, id) });
}

async function recordManualUse(db, user, packageId, body) {
  const requestId = text(body.requestId, 100, "package usage request ID"),
    clientId = text(body.clientId, 100, "client"),
    date = isoDate(body.date),
    now = new Date();
  if (date > belgradeToday(now))
    fail(400, "Choose today or an earlier date for a used massage.");
  requireOpenDays(user, date);
  const saved = await db
    .prepare(
      `INSERT INTO massage_package_manual_uses(id,package_id,client_id,used_on,request_id,created_by,created_at)
     SELECT ?,p.id,?,?,?,?,? FROM massage_packages p WHERE p.id=?
     AND NOT EXISTS (
       SELECT 1 FROM massage_package_manual_uses m WHERE m.package_id=p.id AND m.request_id=?
     ) RETURNING id`,
    )
    .bind(
      randomUUID(),
      clientId,
      date,
      requestId,
      user.id,
      now.toISOString(),
      packageId,
      requestId,
    )
    .first();
  if (saved)
    return Response.json(
      { package: await readPackage(db, user, packageId) },
      { status: 201 },
    );
  const previous = await db
    .prepare(
      "SELECT client_id,used_on FROM massage_package_manual_uses WHERE package_id=? AND request_id=?",
    )
    .bind(packageId, requestId)
    .first();
  if (!previous) fail(404, "Massage package not found.");
  if (previous.client_id !== clientId || previous.used_on !== date)
    fail(409, "This usage request was already saved with different details.");
  return Response.json({ package: await readPackage(db, user, packageId) });
}

async function reverseManualUse(db, user, packageId, useId) {
  if (firstOpenDay(user)) {
    const use = await db
      .prepare(
        "SELECT used_on FROM massage_package_manual_uses WHERE id=? AND package_id=?",
      )
      .bind(useId, packageId)
      .first();
    requireOpenDays(user, use?.used_on);
  }
  const reversed = await db
    .prepare(
      `INSERT INTO massage_package_manual_reversals(use_id,reversed_by,reversed_at)
     SELECT id,?,? FROM massage_package_manual_uses WHERE id=? AND package_id=?
     ON CONFLICT(use_id) DO NOTHING RETURNING use_id`,
    )
    .bind(user.id, new Date().toISOString(), useId, packageId)
    .first();
  if (!reversed) {
    const use = await db
      .prepare(
        `SELECT 'manual' AS source FROM massage_package_manual_uses WHERE id=? AND package_id=?
       UNION ALL
       SELECT 'appointment' FROM appointment_package_payments WHERE appointment_id=? AND package_id=?`,
      )
      .bind(useId, packageId, useId, packageId)
      .first();
    if (!use) fail(404, "Package use not found.");
    if (use.source === "appointment")
      fail(409, "Change the payment on the appointment to return this use.");
  }
  return Response.json({ package: await readPackage(db, user, packageId) });
}

// Closes the massages that are left. Money moves outside the app; a refund only
// records what was returned, and a void removes a wrong entry from sales.
async function closePackage(db, user, packageId, input) {
  requirePermission(user, "refunds");
  const kind = input.kind,
    refund = kind === "refund";
  if (!refund && kind !== "void")
    fail(400, "Choose whether to void or refund this package.");
  const requestId = text(input.requestId, 100, "package change request ID"),
    reason = text(input.reason, 500, "reason"),
    units = integer(
      input.expectedRemaining,
      1,
      packageSize,
      "number of remaining massages",
    ),
    amountCents = refund
      ? integer(input.amountCents, 1, 100000000, "refund amount")
      : 0,
    paymentMethod = refund ? input.paymentMethod : "";
  if (characters(reason) < 3)
    fail(400, "Give a reason with at least 3 characters.");
  if (refund && !paymentMethods.includes(paymentMethod))
    fail(400, "Choose how the refund was paid.");
  if (input.confirmed !== true)
    fail(
      400,
      refund
        ? "Confirm the money has already been returned outside this application."
        : "Confirm this package was entered by mistake. If money was returned, record a refund instead.",
    );
  const requestHash = digest(
    JSON.stringify({
      packageId,
      kind,
      units,
      amountCents,
      paymentMethod,
      reason,
    }),
  );
  const replay = async () => {
    const saved = await db
      .prepare(
        "SELECT request_hash FROM massage_package_changes WHERE request_id=?",
      )
      .bind(requestId)
      .first();
    if (saved && saved.request_hash !== requestHash)
      fail(
        409,
        "This package change was already saved with different details. Refresh and review it.",
      );
    return saved;
  };
  const response = async (status) =>
    Response.json(
      { package: await readPackage(db, user, packageId) },
      { status },
    );
  if (await replay()) return response(200);
  let saved;
  try {
    saved = await db
      .prepare(
        `INSERT INTO massage_package_changes(id,package_id,request_id,request_hash,kind,units,amount_cents,payment_method,reason,created_by,created_at)
       SELECT ?,p.id,?,?,?,?,CASE WHEN ?='void' THEN COALESCE(s.amount_cents,0) ELSE ? END,?,?,?,?
       FROM massage_packages p LEFT JOIN massage_package_sales s ON s.package_id=p.id WHERE p.id=? RETURNING id`,
      )
      .bind(
        randomUUID(),
        requestId,
        requestHash,
        kind,
        units,
        kind,
        amountCents,
        paymentMethod,
        reason,
        user.id,
        new Date().toISOString(),
        packageId,
      )
      .first();
  } catch (error) {
    if (await replay()) return response(200);
    throw massagePackageWriteError(error);
  }
  if (!saved) fail(404, "Massage package not found.");
  return response(201);
}

export async function massagePackageRoutes(request, db, user) {
  const { pathname, searchParams } = new URL(request.url);
  if (!(pathname === "/api/packages" || pathname.startsWith("/api/packages/")))
    return null;
  // Paying for a booking with a package the client already has belongs to the
  // booking. Everything below is the work with packages in Sales.
  if (pathname === "/api/packages/eligible" && request.method === "GET") {
    requirePermission(user, "bookings");
    const clientId = text(searchParams.get("clientId"), 100, "client"),
      serviceId = text(searchParams.get("serviceId"), 100, "treatment"),
      duration = integer(
        Number(searchParams.get("duration")),
        5,
        720,
        "treatment duration",
      );
    if (duration % 5) fail(400, "Choose a valid treatment duration.");
    await ensureMassagePackageSchema(db);
    const { results } = await db
      .prepare(
        `SELECT p.id,p.code,${packageName},p.remaining,p.total FROM massage_package_balances p ${nameJoin}
    WHERE p.remaining>0 AND ${seen(user, "package", "p.id")} AND EXISTS (
     SELECT 1 FROM massage_package_services s WHERE s.package_id=p.id AND s.service_id=? AND s.duration=?
    ) AND (p.buyer_client_id=? OR EXISTS (
     SELECT 1 FROM massage_package_shared h WHERE h.package_id=p.id AND h.client_id=? AND h.session_limit>(
      SELECT COUNT(*) FROM massage_package_active_uses u
      WHERE u.package_id=p.id AND u.client_id=h.client_id
     )
    )) ORDER BY p.created_at DESC,p.id`,
      )
      .bind(serviceId, duration, clientId, clientId)
      .all();
    return Response.json({ packages: results });
  }
  requirePermission(user, "packages");
  await ensureStarSchema(db);
  const match = pathname.match(/^\/api\/packages\/([^/]+)$/);
  const usage = pathname.match(
    /^\/api\/packages\/([^/]+)\/uses(?:\/([^/]+))?$/,
  );
  const change = pathname.match(/^\/api\/packages\/([^/]+)\/changes$/);
  const star = pathname.match(/^\/api\/packages\/([^/]+)\/star$/);
  if (pathname === "/api/packages" && request.method === "GET") {
    await ensureMassagePackageSchema(db);
    const scope = packageScope(user);
    const { results } = await db
      .prepare(
        packageSelect(user) +
          ` WHERE ${scope.where} ORDER BY p.created_at DESC,p.id`,
      )
      .bind(...scope.values)
      .all();
    return Response.json({ packages: results.map(packageView) });
  }
  if (pathname === "/api/packages" && request.method === "POST") {
    await ensureMassagePackageSchema(db);
    return issuePackage(db, user, await readJSON(request));
  }
  if (match && request.method === "GET") {
    await ensureMassagePackageSchema(db);
    return Response.json({ package: await readPackage(db, user, match[1]) });
  }
  if (match && request.method === "PUT") {
    await ensureMassagePackageSchema(db);
    return editPackage(db, user, match[1], await readJSON(request));
  }
  if (star && request.method === "PUT") {
    await ensureMassagePackageSchema(db);
    const { id } = await readPackage(db, user, star[1], false);
    return changeStar(request, db, user, "package", id);
  }
  if (change && request.method === "POST") {
    await ensureMassagePackageSchema(db);
    return closePackage(db, user, change[1], await readJSON(request));
  }
  if (usage && request.method === "POST" && !usage[2]) {
    await ensureMassagePackageSchema(db);
    return recordManualUse(db, user, usage[1], await readJSON(request));
  }
  if (usage && request.method === "DELETE" && usage[2]) {
    await ensureMassagePackageSchema(db);
    return reverseManualUse(db, user, usage[1], usage[2]);
  }
  return null;
}

export async function appointmentPaymentStatements(
  db,
  user,
  body,
  { recordId, mutationId, clientId },
) {
  let method = null,
    packageId = null;
  if (Object.hasOwn(body, "payment")) {
    method = body.payment?.method;
    if (method !== "cash" && method !== "package")
      fail(400, "Choose Cash or a massage package.");
    if (method === "package") {
      if (!clientId)
        fail(400, "Choose the client before applying a massage package.");
      packageId = text(body.payment.packageId, 100, "massage package");
    }
  }
  await ensureMassagePackageSchema(db);
  // The package that already pays for this booking may stay as it is.
  if (
    packageId &&
    user.starredOnly &&
    !(await db
      .prepare(
        "SELECT 1 FROM appointment_package_payments WHERE appointment_id=? AND package_id=?",
      )
      .bind(recordId, packageId)
      .first())
  )
    await requireSeen(db, user, "package", packageId);
  // An omitted payment keeps the saved choice, while the new appointment state
  // can still return a cancelled use or validate a reopened appointment.
  return [
    db
      .prepare(
        `INSERT INTO appointment_package_payments(
    appointment_id,method,package_id,client_id,service_id,duration,units,updated_by,updated_at
   ) SELECT a.id,COALESCE(?,m.method),CASE WHEN ? IS NULL THEN m.package_id ELSE ? END,
    a.client_id,a.service_id,a.duration,CASE WHEN COALESCE(?,m.method)='package' AND a.status!='cancelled' THEN 1 ELSE 0 END,
    a.updated_by,a.updated_at
   FROM appointments a LEFT JOIN appointment_package_payments m ON m.appointment_id=a.id
   WHERE a.id=? AND a.mutation_id=? AND (? IS NOT NULL OR m.appointment_id IS NOT NULL)
   ON CONFLICT(appointment_id) DO UPDATE SET method=excluded.method,package_id=excluded.package_id,
    client_id=excluded.client_id,service_id=excluded.service_id,duration=excluded.duration,units=excluded.units,
    updated_by=excluded.updated_by,updated_at=excluded.updated_at
   WHERE method IS NOT excluded.method OR package_id IS NOT excluded.package_id OR client_id IS NOT excluded.client_id
    OR service_id IS NOT excluded.service_id OR duration!=excluded.duration OR units!=excluded.units`,
      )
      .bind(method, method, packageId, method, recordId, mutationId, method),
  ];
}
