import { randomUUID } from "node:crypto";
import { integer, isoDate, text } from "./domain.mjs";
import {
  digest,
  fail,
  HttpError,
  readJSON,
  requireRole,
  token,
} from "./security.mjs";
import { applySchema } from "./database-setup.mjs";

const maxRows = 1000;
const maxAmount = 100000000;
const bodyBytes = 1200000;
const reviewTtl = 15 * 60 * 1000;
const source = "fresha";

// Keep synchronized with migrations/0028_historical_voucher_sales.sql.
export const HISTORICAL_VOUCHER_SALES_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS historical_voucher_sale_reviews (
    id TEXT PRIMARY KEY NOT NULL, owner_id TEXT NOT NULL REFERENCES users(id),
    token_hash TEXT NOT NULL UNIQUE, payload_hash TEXT NOT NULL,
    plan_json TEXT CHECK(plan_json IS NULL OR json_valid(plan_json)),
    new_count INTEGER NOT NULL CHECK(new_count>=0), duplicate_count INTEGER NOT NULL CHECK(duplicate_count>=0),
    expires_at INTEGER NOT NULL, commit_token TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS historical_voucher_sale_review_expiry ON historical_voucher_sale_reviews(expires_at) WHERE commit_token IS NULL`,
  `CREATE TABLE IF NOT EXISTS historical_voucher_sales (
    source TEXT NOT NULL CHECK(source='fresha'), reference_hash TEXT NOT NULL,
    sold_on TEXT NOT NULL, original_cents INTEGER NOT NULL CHECK(original_cents BETWEEN 0 AND 100000000),
    refunded_cents INTEGER CHECK(refunded_cents BETWEEN 0 AND 100000000),
    voided_cents INTEGER CHECK(voided_cents BETWEEN 0 AND 100000000),
    import_id TEXT NOT NULL REFERENCES historical_voucher_sale_reviews(id),
    CHECK(COALESCE(refunded_cents,0)+COALESCE(voided_cents,0)<=original_cents),
    PRIMARY KEY(source,reference_hash)
  )`,
  `CREATE INDEX IF NOT EXISTS historical_voucher_sales_sold_on ON historical_voucher_sales(sold_on)`,
  ...["UPDATE", "DELETE"].map(
    (operation) =>
      `CREATE TRIGGER IF NOT EXISTS historical_voucher_sales_immutable_${operation.toLowerCase()} BEFORE ${operation} ON historical_voucher_sales BEGIN SELECT RAISE(ABORT,'historical_voucher_sale_immutable'); END`,
  ),
];

const initialized = new WeakMap();
export async function ensureHistoricalVoucherSalesSchema(db) {
  let promise = initialized.get(db);
  if (!promise) {
    promise = applySchema(db, HISTORICAL_VOUCHER_SALES_SCHEMA).catch(
      (error) => {
        initialized.delete(db);
        throw error;
      },
    );
    initialized.set(db, promise);
  }
  await promise;
}

const stmt = (db, sql, ...args) => db.prepare(sql).bind(...args);
const json = (value, status = 200) =>
  Response.json(value, { status, headers: { "Cache-Control": "no-store" } });

function normalizeRows(rows) {
  if (!Array.isArray(rows) || !rows.length || rows.length > maxRows)
    fail(400, `Provide between 1 and ${maxRows} historical voucher sales.`);
  return rows.map((row, index) => {
    try {
      if (
        !row ||
        typeof row !== "object" ||
        Array.isArray(row) ||
        Object.keys(row).some(
          (key) =>
            ![
              "reference",
              "soldOn",
              "originalCents",
              "refundCents",
              "voidCents",
            ].includes(key),
        )
      )
        fail(400, "Use only the reference, sale date and voucher amounts.");
      const reference = text(row.reference, 160, "voucher reference");
      if (reference.includes("\0"))
        fail(400, "Enter a valid voucher reference.");
      const soldOn = isoDate(row.soldOn);
      const originalCents = integer(
        row.originalCents,
        0,
        maxAmount,
        "original amount",
      );
      const refundCents =
        row.refundCents === null
          ? null
          : integer(row.refundCents, 0, originalCents, "refunded amount");
      const voidCents =
        row.voidCents === null
          ? null
          : integer(row.voidCents, 0, originalCents, "voided amount");
      if ((refundCents ?? 0) + (voidCents ?? 0) > originalCents)
        fail(
          400,
          "Refunded and voided amounts cannot exceed the original amount.",
        );
      return {
        referenceHash: digest(`${source}\0${reference}`),
        soldOn,
        originalCents,
        refundCents: originalCents === 0 ? 0 : refundCents,
        voidCents: originalCents === 0 ? 0 : voidCents,
      };
    } catch (error) {
      if (error instanceof HttpError)
        fail(error.status, `Row ${index + 1}. ${error.message}`);
      throw error;
    }
  });
}

const sameSale = (a, b) =>
  a.soldOn === b.soldOn &&
  a.originalCents === b.originalCents &&
  a.refundCents === b.refundCents &&
  a.voidCents === b.voidCents;

async function preview(db, user, rows, payloadHash) {
  const byReference = new Map();
  rows.forEach((sale, index) => {
    if (!byReference.has(sale.referenceHash))
      byReference.set(sale.referenceHash, []);
    byReference.get(sale.referenceHash).push({ sale, row: index + 1 });
  });
  const saved = await stmt(
    db,
    `SELECT s.reference_hash AS referenceHash,s.sold_on AS soldOn,s.original_cents AS originalCents,
      s.refunded_cents AS refundCents,s.voided_cents AS voidCents
     FROM json_each(?) k JOIN historical_voucher_sales s ON s.source=? AND s.reference_hash=k.value`,
    JSON.stringify([...byReference.keys()]),
    source,
  ).all();
  const existing = new Map(
    saved.results.map((sale) => [sale.referenceHash, sale]),
  );
  const counts = { new: 0, duplicates: 0, conflicts: 0 };
  const totals = {
    originalCents: 0,
    refundCents: 0,
    voidCents: 0,
    netCents: 0,
    unknownNetRows: 0,
  };
  const issues = [];
  const plan = [];
  for (const [referenceHash, occurrences] of byReference) {
    const [{ sale }] = occurrences;
    const previous = existing.get(referenceHash);
    const message = occurrences.some((entry) => !sameSale(sale, entry.sale))
      ? "This reference has different sale information in the file."
      : previous && !sameSale(sale, previous)
        ? "This reference was already imported with different sale information."
        : null;
    if (message) {
      counts.conflicts++;
      issues.push(...occurrences.map(({ row }) => ({ row, message })));
      continue;
    }
    counts[previous ? "duplicates" : "new"]++;
    plan.push({ ...sale, existing: Boolean(previous) });
    totals.originalCents += sale.originalCents;
    totals.refundCents += sale.refundCents ?? 0;
    totals.voidCents += sale.voidCents ?? 0;
    if (sale.refundCents === null || sale.voidCents === null)
      totals.unknownNetRows++;
    else
      totals.netCents += sale.originalCents - sale.refundCents - sale.voidCents;
  }
  issues.sort((a, b) => a.row - b.row);
  const canConfirm = counts.conflicts === 0;
  const reviewToken = token(),
    now = Date.now();
  await db.batch([
    stmt(
      db,
      "DELETE FROM historical_voucher_sale_reviews WHERE commit_token IS NULL AND expires_at<=?",
      now,
    ),
    stmt(
      db,
      `INSERT INTO historical_voucher_sale_reviews(id,owner_id,token_hash,payload_hash,plan_json,new_count,duplicate_count,expires_at)
       VALUES(?,?,?,?,?,?,?,?)`,
      randomUUID(),
      user.id,
      digest(reviewToken),
      payloadHash,
      canConfirm ? JSON.stringify(plan) : null,
      counts.new,
      counts.duplicates,
      now + reviewTtl,
    ),
  ]);
  return json({ reviewToken, counts, totals, canConfirm, issues });
}

async function confirm(db, user, reviewToken, payloadHash) {
  const unavailable =
    "Preview these voucher sales before confirming the import.";
  if (
    typeof reviewToken !== "string" ||
    !/^[A-Za-z0-9_-]{43}$/.test(reviewToken)
  )
    fail(409, unavailable);
  const read = () =>
    stmt(
      db,
      `SELECT id,payload_hash,plan_json IS NOT NULL AS confirmable,new_count,duplicate_count,expires_at,commit_token
     FROM historical_voucher_sale_reviews WHERE owner_id=? AND token_hash=?`,
      user.id,
      digest(reviewToken),
    ).first();
  const review = await read();
  if (!review) fail(409, unavailable);
  if (review.payload_hash !== payloadHash)
    fail(
      409,
      "The voucher sales changed after review. Preview the file again.",
    );
  const result = {
    created: review.new_count,
    duplicates: review.duplicate_count,
  };
  if (review.commit_token) return json(result);
  const now = Date.now();
  if (review.expires_at <= now)
    fail(410, "The voucher sales review expired. Preview the file again.");
  if (!review.confirmable)
    fail(409, "Resolve the conflicting voucher references before importing.");

  const commitToken = randomUUID();
  const guard =
    "EXISTS(SELECT 1 FROM historical_voucher_sale_reviews WHERE id=? AND commit_token=?)";
  await db.batch([
    stmt(
      db,
      `UPDATE historical_voucher_sale_reviews SET commit_token=?
       WHERE id=? AND owner_id=? AND payload_hash=? AND expires_at>? AND commit_token IS NULL AND plan_json IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM json_each(historical_voucher_sale_reviews.plan_json) p
         LEFT JOIN historical_voucher_sales s ON s.source=? AND s.reference_hash=json_extract(p.value,'$.referenceHash')
         WHERE (s.reference_hash IS NOT NULL) IS NOT json_extract(p.value,'$.existing')
         OR (s.reference_hash IS NOT NULL AND (
           s.sold_on IS NOT json_extract(p.value,'$.soldOn') OR
           s.original_cents IS NOT json_extract(p.value,'$.originalCents') OR
           s.refunded_cents IS NOT json_extract(p.value,'$.refundCents') OR
           s.voided_cents IS NOT json_extract(p.value,'$.voidCents')
         ))
       )`,
      commitToken,
      review.id,
      user.id,
      payloadHash,
      now,
      source,
    ),
    stmt(
      db,
      `INSERT INTO historical_voucher_sales(source,reference_hash,sold_on,original_cents,refunded_cents,voided_cents,import_id)
       SELECT ?,json_extract(p.value,'$.referenceHash'),json_extract(p.value,'$.soldOn'),
        json_extract(p.value,'$.originalCents'),json_extract(p.value,'$.refundCents'),json_extract(p.value,'$.voidCents'),r.id
       FROM historical_voucher_sale_reviews r CROSS JOIN json_each(r.plan_json) p
       WHERE r.id=? AND r.commit_token=? AND json_extract(p.value,'$.existing')=0`,
      source,
      review.id,
      commitToken,
    ),
    stmt(
      db,
      `INSERT INTO audit_log(actor_id,action,entity,entity_id,after_json,created_at)
       SELECT ?,'import_historical_voucher_sales','historical_voucher_sale_import',?,?,? WHERE ${guard}`,
      user.id,
      review.id,
      JSON.stringify(result),
      new Date(now).toISOString(),
      review.id,
      commitToken,
    ),
    stmt(
      db,
      "UPDATE historical_voucher_sale_reviews SET plan_json=NULL WHERE id=? AND commit_token=?",
      review.id,
      commitToken,
    ),
  ]);
  const saved = await read();
  if (!saved?.commit_token)
    fail(
      409,
      "Voucher sales changed while confirming. Preview the file again.",
    );
  return json(result, saved.commit_token === commitToken ? 201 : 200);
}

export async function voucherSalesImportRoutes(request, db, user) {
  const path = new URL(request.url).pathname;
  const previewPath = path === "/api/reports/voucher-import/preview";
  if (!previewPath && path !== "/api/reports/voucher-import/confirm")
    return null;
  requireRole(user, "owner");
  if (request.method !== "POST")
    fail(405, "Use POST for historical voucher sales imports.");
  const body = await readJSON(request, bodyBytes);
  if (
    Object.keys(body).some(
      (key) => key !== "rows" && (previewPath || key !== "reviewToken"),
    )
  )
    fail(400, "Use only the voucher rows and their review token.");
  const rows = normalizeRows(body.rows);
  const payloadHash = digest(JSON.stringify(rows));
  await ensureHistoricalVoucherSalesSchema(db);
  return previewPath
    ? preview(db, user, rows, payloadHash)
    : confirm(db, user, body.reviewToken, payloadHash);
}
