import { randomBytes, randomUUID } from "node:crypto";
import { integer, text } from "./domain.mjs";
import { ensureMassagePackageSchema } from "./massage-package-schema.mjs";
import { digest, HttpError, fail, readJSON, requireRole } from "./security.mjs";

export { ensureMassagePackageSchema };
const packageSize = 10;
const packageSelect = `SELECT p.*,c.name AS buyer_name,
 (SELECT json_group_array(json_object('id',service_id,'duration',duration)) FROM (
  SELECT service_id,duration FROM massage_package_services WHERE package_id=p.id ORDER BY service_id
 )) AS services,
 (SELECT json_group_array(json_object('clientId',client_id,'name',name,'limit',session_limit)) FROM (
  SELECT h.client_id,h.session_limit,s.name FROM massage_package_shared h
  JOIN clients s ON s.id=h.client_id WHERE h.package_id=p.id ORDER BY s.name,h.client_id
 )) AS shared_clients
FROM massage_package_balances p JOIN clients c ON c.id=p.buyer_client_id`;

function packageView(row) {
  const services = JSON.parse(row.services);
  return {
    id: row.id,
    code: row.code,
    buyerClientId: row.buyer_client_id,
    buyerName: row.buyer_name,
    remaining: row.remaining,
    total: row.total,
    serviceIds: services.map(({ id }) => id),
    services,
    shared: JSON.parse(row.shared_clients),
    version: row.version,
  };
}
async function readPackage(db, id) {
  const row = await db
    .prepare(packageSelect + " WHERE p.id=?")
    .bind(id)
    .first();
  if (!row) fail(404, "Massage package not found.");
  return packageView(row);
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
async function issuePackage(db, user, input) {
  const buyerClientId = text(input.buyerClientId, 100, "buyer"),
    services = serviceIds(input.serviceIds),
    shared = sharedClients(input.shared ?? [], buyerClientId),
    requestId = text(input.requestId, 100, "package request ID"),
    requestHash = digest(JSON.stringify({ buyerClientId, services, shared }));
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
    return Response.json({ package: await readPackage(db, existing.id) });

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
    ]);
  } catch (error) {
    const won = await replay();
    if (won) return Response.json({ package: await readPackage(db, won.id) });
    catalogueWriteError(error);
  }
  return Response.json({ package: await readPackage(db, id) }, { status: 201 });
}
async function editSharedClients(db, user, id, input) {
  const previous = await readPackage(db, id),
    shared = sharedClients(input.shared, previous.buyerClientId),
    version = integer(input.version, 1, 100000000, "package version"),
    mutationId = randomUUID(),
    now = new Date().toISOString();
  if (version !== previous.version)
    fail(409, "This package changed. Refresh and review it.");
  const previousShared = previous.shared.map(({ clientId, limit }) => ({
    clientId,
    limit,
  }));
  let results;
  try {
    results = await db.batch([
      db
        .prepare(
          `UPDATE massage_packages SET version=version+1,mutation_id=?,updated_by=?,updated_at=?
       WHERE id=? AND version=? RETURNING id`,
        )
        .bind(mutationId, user.id, now, id, version),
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
    ]);
  } catch (error) {
    catalogueWriteError(error);
  }
  if (!results[0].results[0])
    fail(409, "This package changed. Refresh and review it.");
  return Response.json({ package: await readPackage(db, id) });
}
export async function massagePackageRoutes(request, db, user) {
  const { pathname, searchParams } = new URL(request.url);
  if (!(pathname === "/api/packages" || pathname.startsWith("/api/packages/")))
    return null;
  if (pathname === "/api/packages/eligible" && request.method === "GET") {
    requireRole(user, "owner", "reception");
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
        `SELECT p.id,p.code,p.remaining,p.total FROM massage_package_balances p
    WHERE p.remaining>0 AND EXISTS (
     SELECT 1 FROM massage_package_services s WHERE s.package_id=p.id AND s.service_id=? AND s.duration=?
    ) AND (p.buyer_client_id=? OR EXISTS (
     SELECT 1 FROM massage_package_shared h WHERE h.package_id=p.id AND h.client_id=? AND h.session_limit>(
      SELECT COUNT(*) FROM appointment_package_payments m
      WHERE m.package_id=p.id AND m.client_id=h.client_id AND m.units=1
     )
    )) ORDER BY p.created_at DESC,p.id`,
      )
      .bind(serviceId, duration, clientId, clientId)
      .all();
    return Response.json({ packages: results });
  }
  requireRole(user, "owner");
  const match = pathname.match(/^\/api\/packages\/([^/]+)$/);
  if (pathname === "/api/packages" && request.method === "GET") {
    await ensureMassagePackageSchema(db);
    const { results } = await db
      .prepare(packageSelect + " ORDER BY p.created_at DESC,p.id")
      .all();
    return Response.json({ packages: results.map(packageView) });
  }
  if (pathname === "/api/packages" && request.method === "POST") {
    await ensureMassagePackageSchema(db);
    return issuePackage(db, user, await readJSON(request));
  }
  if (match && request.method === "PUT") {
    await ensureMassagePackageSchema(db);
    return editSharedClients(db, user, match[1], await readJSON(request));
  }
  return null;
}

export async function appointmentPaymentStatements(
  db,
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
