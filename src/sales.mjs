import {
  instagramHandle,
  instagramStatement,
  contactWrite,
} from "./client-contacts.mjs";
import { randomUUID, randomBytes } from "node:crypto";
import { fail, digest, readJSON } from "./security.mjs";
import { can, refusePermission, requirePermission } from "./permissions.mjs";
import { text, integer, isoDate, clientInput, contains } from "./domain.mjs";
import { requireOpenDays } from "./reception-days.mjs";
import {
  belgradeToday,
  csvCell,
  csvFile,
  ONLY_STARRED,
  STARRED_COLUMN,
} from "./reports.mjs";
import { ensureSalesSchema } from "./sales-schema.mjs";
import { ensureVoucherChangeSchema } from "./voucher-change-schema.mjs";
import { changeVoucher, correctionDetails } from "./voucher-changes.mjs";
import { ensureRedemptionSchema } from "./redemption-schema.mjs";
import { createGiftLink } from "./voucher-gift-link.mjs";
import {
  changeStar,
  newStar,
  requireSeen,
  seen,
  starColumn,
  starStatements,
  starView,
} from "./stars.mjs";
import {
  assertVoucherCodeAvailable,
  customVoucherCode,
  ensureVoucherCodeSchema,
  rejectVoucherCodeConflict,
  reservedVoucherCode,
  reserveVoucherCode,
} from "./voucher-code-sequence.mjs";
import {
  redeemVoucher,
  reverseRedemption,
  redemptionHistory,
  redemptionAppointment,
  redemptionAppointments,
} from "./voucher-redemption.mjs";
import { DEFAULT_DESIGN, voucherContent } from "./voucher-render.mjs";
import {
  emailReady,
  prepareDelivery,
  sendDelivery,
  deliveryView,
} from "./voucher-email.mjs";

export const statement = (db, sql, ...args) => db.prepare(sql).bind(...args);
const one = (db, sql, ...args) => statement(db, sql, ...args).first();
const all = async (db, sql, ...args) =>
  (await statement(db, sql, ...args).all()).results;
const now = () => new Date().toISOString();
export function designInput(input) {
  if (
    !input ||
    !["ivory", "forest"].includes(input.theme) ||
    !["classic", "letter"].includes(input.layout) ||
    typeof input.showPrice !== "boolean"
  )
    fail(400, "Choose a voucher design.");
  return {
    theme: input.theme,
    layout: input.layout,
    title: text(input.title, 100, "voucher title"),
    terms: text(input.terms || "", 1000, "voucher terms", true),
    showPrice: input.showPrice,
  };
}
function itemInput(user, item) {
  if (!item || !["treatment", "amount"].includes(item.kind))
    fail(400, "Choose a voucher type.");
  if (item.expiresOn !== null && typeof item.expiresOn !== "string")
    fail(400, "Choose a validity date or explicitly select no expiry.");
  const expiresOn = item.expiresOn === null ? null : isoDate(item.expiresOn);
  const code = customVoucherCode(item.code);
  return {
    kind: item.kind,
    serviceId:
      item.kind === "treatment" ? text(item.serviceId, 100, "treatment") : null,
    serviceVersion:
      item.kind === "treatment"
        ? integer(item.serviceVersion, 1, 100000000, "treatment version")
        : null,
    priceCents: integer(item.priceCents, 1, 100000000, "voucher price"),
    recipientName: text(item.recipientName || "", 100, "recipient name", true),
    senderName: text(item.senderName || "", 100, "gift sender", true),
    message: text(item.message || "", 1000, "gift message", true),
    expiresOn,
    design: designInput(item.design),
    ...(code ? { code } : {}),
    ...(newStar(user, item?.starred) ? { starred: true } : {}),
  };
}
function saleInput(user, body) {
  if (
    !Array.isArray(body.items) ||
    !body.items.length ||
    body.items.length > 20
  )
    fail(400, "Add between 1 and 20 vouchers.");
  const items = body.items.map((item) => itemInput(user, item));
  const codes = items.map((item) => item.code).filter(Boolean);
  if (new Set(codes).size !== codes.length)
    fail(409, "Use a different custom code for each voucher in this sale.");
  if (body.buyerId && body.newBuyer)
    fail(400, "Choose an existing buyer or add a new one.");
  const buyerId = body.buyerId ? text(body.buyerId, 100, "buyer") : null;
  const newBuyer = body.newBuyer
    ? {
        ...clientInput(body.newBuyer),
        ...(body.newBuyer.instagram !== undefined
          ? { instagram: instagramHandle(body.newBuyer.instagram) }
          : {}),
      }
    : null;
  if (!["cash", "card", "bank_transfer", "other"].includes(body.paymentMethod))
    fail(400, "Choose a payment method.");
  if (body.paymentConfirmed !== true)
    fail(400, "Confirm that payment has been received.");
  const requestId = text(body.requestId, 100, "checkout identifier");
  if (!/^[a-zA-Z0-9_-]{16,100}$/.test(requestId))
    fail(400, "Start a new checkout.");
  return {
    requestId,
    buyerId,
    newBuyer,
    items,
    paymentMethod: body.paymentMethod,
    paymentReference: text(
      body.paymentReference || "",
      120,
      "payment reference",
      true,
    ),
  };
}
async function hydrateItem(db, item) {
  if (item.expiresOn && item.expiresOn < belgradeToday())
    fail(400, "A new voucher cannot already be expired.");
  const s =
    item.kind === "treatment"
      ? await one(db, "SELECT * FROM services WHERE id=?", item.serviceId)
      : null;
  if (
    item.kind === "treatment" &&
    (!s?.active ||
      s.version !== item.serviceVersion ||
      s.price_cents !== item.priceCents)
  )
    fail(
      409,
      "This treatment or price changed. Refresh Treatments and add it to the cart again.",
    );
  return {
    ...item,
    serviceName: s?.name || "Custom amount",
    duration: s?.duration || null,
  };
}
export function voucherView(row, reception = false) {
  return {
    id: row.id,
    saleId: row.sale_id,
    code: row.code,
    kind: row.kind,
    serviceId: row.service_id,
    serviceName: row.service_name,
    duration: row.duration,
    priceCents: row.price_cents,
    usedCents: row.used_cents || 0,
    remainingCents:
      row.available_cents ?? row.remaining_cents ?? row.price_cents,
    netSaleCents: row.net_sale_cents ?? row.price_cents,
    replacesId: row.replaces_id || null,
    closure: row.closure_kind
      ? {
          kind: row.closure_kind,
          amountCents: row.closure_amount_cents,
          reason: row.closure_reason,
          createdAt: row.closed_at,
          paymentMethod: row.refund_method,
          ...(!reception && {
            createdBy: row.closed_by,
            paymentReference: row.refund_reference,
          }),
          replacementId: row.replacement_id || null,
        }
      : null,
    recipientName: row.recipient_name,
    senderName: row.sender_name,
    message: row.message,
    expiresOn: row.expires_on,
    design: JSON.parse(row.design_json),
    issuedAt: row.issued_at,
    status: row.closure_kind
      ? { void: "voided", refund: "refunded", replaced: "replaced" }[
          row.closure_kind
        ]
      : row.remaining_cents === 0
        ? "redeemed"
        : row.expires_on && row.expires_on < belgradeToday()
          ? "expired"
          : row.used_cents > 0
            ? "partially_redeemed"
            : "issued",
    ...starView(row),
  };
}
function operationalVoucherView(row) {
  const { saleId, netSaleCents, replacesId, ...voucher } = voucherView(
    row,
    true,
  );
  return voucher;
}
const saleDate = (time) => belgradeToday(new Date(time));
// An account without access to earlier sales finds every voucher that still has
// value, and those sold, issued, used or closed today. The rest is history: it
// opens by the complete code only. One with "Starred only" works with every
// voucher that has a star, from any day.
const salesDay = (user) =>
  can(user, "salesHistory") || user.starredOnly ? null : belgradeToday();
const USED_ON =
  "EXISTS(SELECT 1 FROM voucher_redemptions r WHERE r.voucher_id=v.id AND r.redeemed_on=?) AS used_today";
const receptionFinds = (row, today, code) =>
  row.available_cents > 0 ||
  row.used_today === 1 ||
  [row.sale_created_at, row.issued_at, row.closed_at].some(
    (time) => time && saleDate(time) === today,
  ) ||
  (typeof code === "string" && row.code === code.trim().toUpperCase());

async function saleDetail(db, user, id, today = null, optional = false) {
  const sale = await one(db, "SELECT * FROM sales WHERE id=?", id);
  if (!sale || (today && saleDate(sale.created_at) !== today)) {
    if (optional) return {};
    fail(404, "Sale not found.");
  }
  const vouchers = await all(
    db,
    `SELECT v.*${starColumn(user, "voucher", "v.id")} FROM voucher_register v WHERE v.sale_id=? AND ${seen(user, "voucher", "v.id")}
ORDER BY CASE WHEN code GLOB 'R-[0-9]*' AND code=printf('R-%05d',CAST(substr(code,3) AS INTEGER))
 THEN CAST(substr(code,3) AS INTEGER) END,id`,
    id,
  );
  if (!vouchers.length) fail(404, "Sale not found.");
  const views = vouchers.map((row) => voucherView(row, Boolean(today)));
  return {
    sale: {
      id: sale.id,
      reference: sale.reference,
      buyerId: sale.buyer_id,
      buyerName: sale.buyer_name,
      buyerEmail: sale.buyer_email,
      paymentMethod: sale.payment_method,
      ...(!today && { paymentReference: sale.payment_reference }),
      // Of a sale with more vouchers, those without a star are left out.
      totalCents: user.starredOnly
        ? vouchers.reduce(
            (sum, v) =>
              sum + (v.closure_kind === "replaced" ? 0 : v.price_cents),
            0,
          )
        : sale.total_cents,
      netCents: vouchers.reduce((sum, v) => sum + v.net_sale_cents, 0),
      voidedCents: vouchers.reduce(
        (sum, v) =>
          sum + (v.closure_kind === "void" ? v.closure_amount_cents : 0),
        0,
      ),
      refundedCents: vouchers.reduce(
        (sum, v) =>
          sum + (v.closure_kind === "refund" ? v.closure_amount_cents : 0),
        0,
      ),
      createdAt: sale.created_at,
      vouchers: views.map((view) => withOpenLinks(user, view, views)),
    },
  };
}
// A corrected voucher names the one before and after it, for an account with
// "Starred only" when that one has a star too.
export function withOpenLinks(user, voucher, vouchers = []) {
  if (!user.starredOnly || !(voucher.replacesId || voucher.closure))
    return voucher;
  const open = new Set(vouchers.map(({ id }) => id)),
    known = (id) => (open.has(id) ? id : null);
  return {
    ...voucher,
    replacesId: known(voucher.replacesId),
    closure: voucher.closure && {
      ...voucher.closure,
      replacementId: known(voucher.closure.replacementId),
    },
  };
}
export async function checkout(db, user, body) {
  const input = saleInput(user, body),
    requestHash = digest(JSON.stringify(input)),
    today = salesDay(user);
  const lookup = () =>
    one(
      db,
      "SELECT id,request_hash,created_by,created_at FROM sales WHERE request_id=?",
      input.requestId,
    );
  const replayReceipt = async (sale) => {
    if (
      today &&
      (sale.created_by !== user.id || saleDate(sale.created_at) !== today)
    )
      fail(
        409,
        "This checkout request is unavailable. Check the voucher register before trying again.",
      );
    if (sale.request_hash !== requestHash)
      fail(
        409,
        "This checkout was already completed with different contents. Start a new sale.",
      );
    return { ...(await saleDetail(db, user, sale.id, today)), replayed: true };
  };
  const existing = await lookup();
  if (existing) return replayReceipt(existing);
  if (input.buyerId) await requireSeen(db, user, "client", input.buyerId);
  const items = await Promise.all(input.items.map((i) => hydrateItem(db, i)));
  const total = integer(
    items.reduce((sum, i) => sum + i.priceCents, 0),
    1,
    100000000,
    "sale total",
  );
  const buyer = input.newBuyer
    ? { ...input.newBuyer, id: randomUUID() }
    : input.buyerId
      ? await one(db, "SELECT * FROM clients WHERE id=?", input.buyerId)
      : null;
  if (input.buyerId && !buyer)
    fail(400, "The selected buyer no longer exists.");
  const id = randomUUID(),
    time = now(),
    reference = "REI-S-" + randomBytes(6).toString("hex").toUpperCase();
  const queries = [];
  if (input.newBuyer)
    queries.push(
      statement(
        db,
        "INSERT INTO clients(id,name,phone,phone_key,email,email_key,note,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)",
        buyer.id,
        buyer.name,
        buyer.phone,
        buyer.phone_key,
        buyer.email,
        buyer.email_key,
        buyer.note,
        time,
        time,
      ),
    );
  queries.push(
    statement(
      db,
      `INSERT INTO sales(id,reference,request_id,request_hash,buyer_id,buyer_name,buyer_email,payment_method,payment_reference,total_cents,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
      id,
      reference,
      input.requestId,
      requestHash,
      buyer?.id || null,
      buyer?.name || "",
      buyer?.email || "",
      input.paymentMethod,
      input.paymentReference,
      total,
      user.id,
      time,
    ),
  );
  await ensureVoucherCodeSchema(db);
  // Register manual choices first so automatic numbers in the same cart skip them.
  const manual = items.filter((item) => item.code);
  const automatic = items.filter((item) => !item.code);
  for (const item of [...manual, ...automatic]) {
    const voucherId = randomUUID();
    if (!item.code) queries.push(reserveVoucherCode(db));
    queries.push(
      statement(
        db,
        `INSERT INTO gift_vouchers(id,sale_id,code,kind,service_id,service_version,service_name,duration,price_cents,recipient_name,sender_name,message,expires_on,design_json,issued_at) VALUES(?,?,${item.code ? "?" : reservedVoucherCode},?,?,?,?,?,?,?,?,?,?,?,?)`,
        voucherId,
        id,
        ...(item.code ? [item.code] : []),
        item.kind,
        item.serviceId,
        item.serviceVersion,
        item.serviceName,
        item.duration,
        item.priceCents,
        item.recipientName,
        item.senderName,
        item.message,
        item.expiresOn,
        JSON.stringify(item.design),
        time,
      ),
      ...(item.starred
        ? starStatements(db, user, "voucher", voucherId, true, { time })
        : []),
    );
  }
  if (input.newBuyer)
    queries.push(
      statement(
        db,
        "INSERT INTO audit_log(actor_id,action,entity,entity_id,after_json,created_at) VALUES(?,?,?,?,?,?)",
        user.id,
        "create",
        "clients",
        buyer.id,
        JSON.stringify({ source: "voucher_sale", saleId: id }),
        time,
      ),
    );
  queries.push(
    statement(
      db,
      "INSERT INTO audit_log(actor_id,action,entity,entity_id,after_json,created_at) VALUES(?,?,?,?,?,?)",
      user.id,
      "complete_sale",
      "sale",
      id,
      JSON.stringify({
        reference,
        totalCents: total,
        count: items.length,
        paymentMethod: input.paymentMethod,
      }),
      time,
    ),
  );
  try {
    if (input.newBuyer)
      await contactWrite(db, user, buyer, "", () =>
        db.batch([
          ...queries,
          ...instagramStatement(db, buyer.id, buyer.instagram || ""),
          ...(user.starredOnly
            ? starStatements(db, user, "client", buyer.id, true, { time })
            : []),
        ]),
      );
    else await db.batch(queries);
  } catch (error) {
    // A concurrent retry may have completed after the initial lookup. Every other
    // statement (including a staged buyer) rolls back with the unique request ID.
    const saved = await lookup();
    if (saved) return replayReceipt(saved);
    rejectVoucherCodeConflict(error);
    if (String(error.message).includes("voucher_treatment_changed"))
      fail(
        409,
        "A treatment changed during checkout. Refresh it and try again.",
      );
    throw error;
  }
  return {
    ...(await saleDetail(db, user, id, today ? saleDate(time) : null)),
    replayed: false,
  };
}
function filters(params) {
  const q = text(params.get("q") || "", 100, "search", true),
    from = params.get("from") ? isoDate(params.get("from")) : null,
    to = params.get("to") ? isoDate(params.get("to")) : null;
  if (from && to && from > to) fail(400, "End date must follow start date.");
  const view = params.get("view") || "net";
  if (!["net", "all"].includes(view))
    fail(400, "Choose Net sales or All records.");
  return { q, from, to, view };
}
async function register(db, user, params, exporting = false, today = null) {
  const { q, from: requestedFrom, to: requestedTo, view } = filters(params),
    // Without earlier sales the list shows only today; a search looks through
    // every day.
    onlyToday = today && !q ? today : null,
    from = onlyToday || requestedFrom,
    to = onlyToday || requestedTo,
    page = exporting
      ? 0
      : integer(Number(params.get("page") || 0), 0, 1000000, "page");
  if (
    today &&
    [requestedFrom, requestedTo].some((date) => date && date !== today)
  )
    refusePermission("salesHistory");
  // UTC timestamps are converted to Belgrade dates in JS so DST and sale dates agree with the UI.
  // Date conversion is applied after a bounded indexed fetch; too-large exports fail explicitly.
  const candidate = await all(
    db,
    `SELECT v.*,s.reference,s.buyer_name,s.buyer_email,s.payment_method,s.payment_reference,s.created_at AS sale_created_at,
${USED_ON}${starColumn(user, "voucher", "v.id")}
FROM voucher_register v JOIN sales s ON s.id=v.sale_id
WHERE (?='' OR ${["v.code", "s.buyer_name", "v.recipient_name"].map((column) => contains(column)).join(" OR ")})
AND (? IS NULL OR s.created_at>=datetime(?,'-1 day')) AND (? IS NULL OR s.created_at<=datetime(?,'+2 days'))
AND ${seen(user, "voucher", "v.id")}
ORDER BY s.created_at DESC,v.id DESC LIMIT 10001`,
    today,
    ...Array(4).fill(q),
    from,
    from,
    to,
    to,
  );
  if (candidate.length > 10000)
    fail(
      400,
      "Choose a shorter date range or more specific search (maximum 10,000 vouchers).",
    );
  const rows = candidate
    .filter((r) => {
      const date = saleDate(r.sale_created_at);
      return (
        (!from || date >= from) &&
        (!to || date <= to) &&
        (!today || receptionFinds(r, today, q))
      );
    })
    .map((r) => ({
      ...(today
        ? operationalVoucherView(r)
        : withOpenLinks(user, voucherView(r))),
      reference: r.reference,
      soldAt: r.sale_created_at,
      buyerName: r.buyer_name,
      paymentMethod: r.payment_method,
      ...(!today && {
        buyerEmail: r.buyer_email,
        paymentReference: r.payment_reference,
      }),
    }));
  const visible =
    today || view === "all" ? rows : rows.filter((v) => v.netSaleCents > 0);
  // A complete code leads the list, however many other vouchers contain it.
  const exact = visible.findIndex((v) => v.code === q.toUpperCase());
  if (exact > 0) visible.unshift(...visible.splice(exact, 1));
  const result = {
    vouchers: exporting ? visible : visible.slice(page * 50, page * 50 + 50),
    count: visible.length,
    page,
    view,
  };
  // What the salon earned in total belongs to the earlier sales.
  if (today) return result;
  return {
    ...result,
    recordCount: rows.length,
    totalCents: rows.reduce((sum, r) => sum + r.netSaleCents, 0),
    originalCents: rows.reduce(
      (sum, r) => sum + (r.status === "replaced" ? 0 : r.priceCents),
      0,
    ),
    voidedCents: rows.reduce(
      (sum, r) =>
        sum + (r.closure?.kind === "void" ? r.closure.amountCents : 0),
      0,
    ),
    refundedCents: rows.reduce(
      (sum, r) =>
        sum + (r.closure?.kind === "refund" ? r.closure.amountCents : 0),
      0,
    ),
  };
}
function vouchersCSV(rows, starredOnly) {
  const records = (value) => (starredOnly ? [value] : []);
  return (
    "\uFEFF" +
    [
      [
        "Sale",
        "Sold at (UTC)",
        "Issued at (UTC)",
        "Code",
        "Buyer",
        "Recipient name",
        "Type",
        "Treatment",
        "Minutes",
        "Face value (RSD)",
        "Payment method",
        "Payment reference",
        "Expiry",
        "Status",
        "Used voucher value (RSD)",
        "Remaining voucher value (RSD)",
        "Net sale (RSD)",
        "Voided value (RSD)",
        "Refunded value (RSD)",
        "Changed at (UTC)",
        "Changed by",
        "Reason",
        "Refund method",
        "Refund reference",
        "Replacement voucher ID",
        ...records(STARRED_COLUMN),
      ],
      ...rows.map((v) => [
        v.reference,
        v.soldAt,
        v.issuedAt,
        v.code,
        v.buyerName || "Walk-in",
        v.recipientName,
        v.kind,
        v.serviceName,
        v.duration,
        (v.priceCents / 100).toFixed(2),
        v.paymentMethod,
        v.paymentReference,
        v.expiresOn || "No expiry",
        v.status,
        (v.usedCents / 100).toFixed(2),
        (v.remainingCents / 100).toFixed(2),
        (v.netSaleCents / 100).toFixed(2),
        (
          (v.closure?.kind === "void" ? v.closure.amountCents : 0) / 100
        ).toFixed(2),
        (
          (v.closure?.kind === "refund" ? v.closure.amountCents : 0) / 100
        ).toFixed(2),
        v.closure?.createdAt,
        v.closure?.createdBy,
        v.closure?.reason,
        v.closure?.paymentMethod,
        v.closure?.paymentReference,
        v.closure?.replacementId,
        ...records(ONLY_STARRED),
      ]),
    ]
      .map((r) => r.map(csvCell).join(","))
      .join("\r\n")
  );
}
async function findVoucher(db, user, id, today, code) {
  const row = await one(
    db,
    `SELECT v.*,${USED_ON}${starColumn(user, "voucher", "v.id")} FROM voucher_register v WHERE v.id=? AND ${seen(user, "voucher", "v.id")}`,
    today,
    id,
  );
  if (!row || (today && !receptionFinds(row, today, code))) noVoucher(user);
  return row;
}
// The same answer whether the voucher has no star or does not exist.
const noVoucher = (user) =>
  fail(
    404,
    user.starredOnly
      ? "No voucher with a star was found. Check the complete code, or ask the owner to give this voucher a star."
      : "Voucher not found. Check the complete code.",
  );

// A client pays for a visit with a voucher they already have. That belongs to
// the booking, so it needs bookings and no access to voucher sales.
const VOUCHER_USE =
  /^\/api\/sales\/(voucher-lookup|redemption-appointments|appointments\/[^/]+|redemptions(\/[^/]+\/reverse)?)$/;

export async function salesRoutes(request, env, user) {
  const db = env.DB,
    url = new URL(request.url),
    path = url.pathname,
    method = request.method,
    today = salesDay(user),
    voucherCode = url.searchParams.get("code");
  requirePermission(user, VOUCHER_USE.test(path) ? "bookings" : "vouchers");
  await ensureSalesSchema(db);
  await ensureRedemptionSchema(db);
  await ensureVoucherChangeSchema(db);
  const json = (value, status = 200) => Response.json(value, { status });
  const giftLink = path.match(/^\/api\/sales\/vouchers\/([^/]+)\/gift-link$/);
  if (giftLink && method === "POST") {
    const { id } = await findVoucher(db, user, giftLink[1], today, voucherCode);
    return json(await createGiftLink(db, env.APP_ORIGIN, user.id, id));
  }
  const star = path.match(/^\/api\/sales\/vouchers\/([^/]+)\/star$/);
  if (star && method === "PUT") {
    const { id } = await findVoucher(db, user, star[1], today, voucherCode);
    return changeStar(request, db, user, "voucher", id);
  }
  const change = path.match(
    /^\/api\/sales\/vouchers\/([^/]+)\/(change|correction-preview)$/,
  );
  if (change && method === "POST") {
    const body = await readJSON(request, 8192);
    if (change[2] === "change") {
      if (today) await findVoucher(db, user, change[1], today, voucherCode);
      const result = await changeVoucher(
        db,
        user,
        change[1],
        body,
        designInput,
      );
      return json(result, result.replayed ? 200 : 201);
    }
    const row = await findVoucher(db, user, change[1], today, voucherCode);
    if (row.closure_kind || row.used_cents > 0)
      fail(409, "Only an unused, open voucher can be corrected.");
    const details = correctionDetails(row, body, designInput);
    await assertVoucherCodeAvailable(db, details.code);
    return json(
      voucherContent(
        {
          ...voucherView(row),
          ...details,
          code: details.code || "PREVIEW",
        },
        env.APP_ORIGIN,
        { preview: true },
      ),
    );
  }
  if (path === "/api/sales/voucher-lookup" && method === "GET") {
    const code = text(
      url.searchParams.get("code"),
      100,
      "voucher code",
    ).toUpperCase();
    const row = await one(
      db,
      `SELECT v.* FROM voucher_register v WHERE v.code=? AND ${seen(user, "voucher", "v.id")}`,
      code,
    );
    if (!row) noVoucher(user);
    return json({
      voucher: today
        ? operationalVoucherView(row)
        : withOpenLinks(user, voucherView(row)),
    });
  }
  if (path === "/api/sales/redemption-appointments" && method === "GET") {
    const date = isoDate(url.searchParams.get("date"));
    requireOpenDays(user, date);
    return json({ appointments: await redemptionAppointments(db, user, date) });
  }
  const appointment = path.match(/^\/api\/sales\/appointments\/([^/]+)$/);
  if (appointment && method === "GET") {
    const details = await redemptionAppointment(
      db,
      appointment[1],
      Boolean(today),
    );
    requireOpenDays(user, details.appointment.date);
    return json(details);
  }
  if (path === "/api/sales/redemptions" && method === "POST") {
    const body = await readJSON(request, 4096);
    if (today || user.starredOnly)
      await findVoucher(
        db,
        user,
        text(body.voucherId, 100, "voucher"),
        today,
        body.voucherCode,
      );
    await requireSeen(db, user, "appointment", body.appointmentId);
    const result = await redeemVoucher(db, user, body, Boolean(today));
    return json(result, result.replayed ? 200 : 201);
  }
  const correction = path.match(
    /^\/api\/sales\/redemptions\/([^/]+)\/reverse$/,
  );
  if (correction && method === "POST")
    return json(
      await reverseRedemption(
        db,
        user,
        correction[1],
        await readJSON(request, 4096),
        today,
      ),
    );
  // A page opened before 0.24.0 still asks for the checkout options.
  if (
    ["/api/sales/settings", "/api/sales/checkout-options"].includes(path) &&
    method === "GET"
  ) {
    const settings = await one(
      db,
      "SELECT * FROM voucher_settings WHERE id='default'",
    );
    const design = settings ? JSON.parse(settings.design_json) : DEFAULT_DESIGN;
    return json({
      design,
      version: settings?.version || 0,
      emailReady: emailReady(env),
      from: "Rei Thailand Massage <info@reithailandmassage.com>",
    });
  }
  if (path === "/api/sales/settings" && method === "PUT") {
    const body = await readJSON(request, 8192),
      design = designInput(body.design),
      version = integer(body.version, 0, 100000000, "design version"),
      time = now();
    const result = await db.batch([
      statement(
        db,
        `INSERT INTO voucher_settings(id,design_json,version,updated_at) SELECT 'default',?,1,? WHERE ?=0 OR EXISTS(SELECT 1 FROM voucher_settings WHERE id='default' AND version=?)
ON CONFLICT(id) DO UPDATE SET design_json=excluded.design_json,version=voucher_settings.version+1,updated_at=excluded.updated_at WHERE voucher_settings.version=?`,
        JSON.stringify(design),
        time,
        version,
        version,
        version,
      ),
      statement(
        db,
        `INSERT INTO audit_log(actor_id,action,entity,entity_id,after_json,created_at) SELECT ?,'update_template','voucher_settings','default',?,? WHERE changes()=1`,
        user.id,
        JSON.stringify(design),
        time,
      ),
    ]);
    if (!result[0].meta.changes)
      fail(409, "This design changed. Refresh before saving.");
    return json({ ok: true });
  }
  if (path === "/api/sales/preview" && method === "POST") {
    const body = await readJSON(request, 8192),
      item = await hydrateItem(db, itemInput(user, body));
    await assertVoucherCodeAvailable(db, item.code);
    return json(
      voucherContent(
        { ...item, code: item.code || "PREVIEW" },
        env.APP_ORIGIN,
        {
          preview: true,
        },
      ),
    );
  }
  if (path === "/api/sales/checkout" && method === "POST") {
    const result = await checkout(db, user, await readJSON(request, 131072));
    return json(result, result.replayed ? 200 : 201);
  }
  if (
    (path === "/api/sales/vouchers" || path === "/api/sales/vouchers.csv") &&
    method === "GET"
  ) {
    const exporting = path.endsWith(".csv");
    if (exporting) requirePermission(user, "salesHistory");
    const result = await register(db, user, url.searchParams, exporting, today);
    if (exporting)
      return new Response(vouchersCSV(result.vouchers, user.starredOnly), {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${csvFile(user, "gift-vouchers")}.csv"`,
        },
      });
    return json(result);
  }
  const sale = path.match(/^\/api\/sales\/orders\/([^/]+)$/);
  if (sale && method === "GET")
    return json(await saleDetail(db, user, sale[1], today));
  const voucher = path.match(
    /^\/api\/sales\/vouchers\/([^/]+)(\/print|\/email-preview)?$/,
  );
  if (voucher) {
    const row = await findVoucher(db, user, voucher[1], today, voucherCode);
    const value = today ? operationalVoucherView(row) : voucherView(row);
    if (voucher[2] === "/print" && method === "GET")
      return new Response(
        voucherContent(value, env.APP_ORIGIN, { print: true }).html,
        { headers: { "Content-Type": "text/html; charset=utf-8" } },
      );
    if (voucher[2] === "/email-preview" && method === "POST")
      return json(
        await prepareDelivery(
          db,
          env,
          user,
          value,
          await readJSON(request, 4096),
        ),
      );
    if (!voucher[2] && method === "GET") {
      const { sale } = await saleDetail(
        db,
        user,
        row.sale_id,
        today,
        Boolean(today),
      );
      return json({
        voucher: withOpenLinks(user, value, sale?.vouchers),
        ...(sale && { sale }),
        preview: voucherContent(value, env.APP_ORIGIN),
        deliveries: (
          await all(
            db,
            "SELECT * FROM voucher_deliveries WHERE voucher_id=? ORDER BY created_at DESC",
            row.id,
          )
        ).map((d) => ({
          ...deliveryView(d),
          canSend:
            !value.closure &&
            value.status === "issued" &&
            deliveryView(d).canSend,
        })),
        redemptions: await redemptionHistory(
          db,
          "voucher_id",
          row.id,
          Boolean(today),
        ),
      });
    }
  }
  const delivery = path.match(/^\/api\/sales\/deliveries\/([^/]+)(\/send)?$/);
  if (delivery && method === (delivery[2] ? "POST" : "GET")) {
    const row = await one(
      db,
      "SELECT d.*,c.kind AS closure_kind FROM voucher_deliveries d LEFT JOIN voucher_changes c ON c.voucher_id=d.voucher_id WHERE d.id=?",
      delivery[1],
    );
    if (!row) fail(404, "Email preview not found.");
    await findVoucher(db, user, row.voucher_id, today, voucherCode);
    if (delivery[2])
      return json({ delivery: await sendDelivery(db, env, user, row.id) });
    const saved = JSON.parse(row.payload_json);
    return json({
      delivery: {
        ...deliveryView(row),
        canSend: !row.closure_kind && deliveryView(row).canSend,
      },
      preview: { html: saved.html, text: saved.text },
      from: saved.from,
    });
  }
  fail(404, "Sales action not found.");
}
