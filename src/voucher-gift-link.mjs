import { belgradeToday } from "./reports.mjs";
import { fail, token } from "./security.mjs";
import { applySchema } from "./database-setup.mjs";

const pathToken = /^\/(?:api\/)?gift\/([A-Za-z0-9_-]{43})$/;
const giftUnavailable = "This gift voucher is unavailable.";

export function giftLinkToken(path) {
  return path.match(pathToken)?.[1];
}

// Keep this additive schema synchronized with 0022_voucher_gift_links.sql.
const schema = `CREATE TABLE IF NOT EXISTS voucher_gift_links (
 voucher_id TEXT PRIMARY KEY NOT NULL REFERENCES gift_vouchers(id),
 secret TEXT NOT NULL UNIQUE CHECK(length(secret)=43 AND secret NOT GLOB '*[^A-Za-z0-9_-]*')
)`;
const initialized = new WeakMap();
async function ensureGiftLinkSchema(db) {
  let pending = initialized.get(db);
  if (!pending) {
    pending = applySchema(db, [schema]).catch((error) => {
      initialized.delete(db);
      throw error;
    });
    initialized.set(db, pending);
  }
  await pending;
}

// The same availability conditions as voucher_register, using the indexed
// redemptions for just this voucher to avoid aggregating the whole register.
const open = `(v.expires_on IS NULL OR v.expires_on>=?)
AND NOT EXISTS(SELECT 1 FROM voucher_changes c WHERE c.voucher_id=v.id)`;
const remaining = `(v.price_cents-COALESCE((
 SELECT SUM(r.debited_cents) FROM active_voucher_redemptions r WHERE r.voucher_id=v.id
),0))`;
const available = `${open} AND ${remaining}>0`;

export async function createGiftLink(db, origin, actorId, voucherId) {
  await ensureGiftLinkSchema(db);
  const today = belgradeToday();
  const [, , read] = await db.batch([
    db
      .prepare(
        `INSERT INTO voucher_gift_links(voucher_id,secret)
SELECT v.id,? FROM gift_vouchers v WHERE v.id=? AND ${available}
ON CONFLICT(voucher_id) DO NOTHING`,
      )
      .bind(token(), voucherId, today),
    db
      .prepare(
        `INSERT INTO audit_log(actor_id,action,entity,entity_id,created_at)
SELECT ?,'create_gift_link','gift_voucher',?,? WHERE changes()=1`,
      )
      .bind(actorId, voucherId, new Date().toISOString()),
    db
      .prepare(
        `SELECT CASE WHEN ${available} THEN l.secret END AS secret
FROM gift_vouchers v LEFT JOIN voucher_gift_links l ON l.voucher_id=v.id
WHERE v.id=?`,
      )
      .bind(today, voucherId),
  ]);
  const row = read.results[0];
  if (!row) fail(404, giftUnavailable);
  if (!row.secret) fail(409, giftUnavailable);
  return { url: new URL(`/gift/${row.secret}`, origin).href };
}

export function giftHeaders(response) {
  const out = new Response(response.body, response);
  out.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
  return out;
}

export async function readGiftLink(db, secret) {
  let row;
  if (secret) {
    try {
      row = await db
        .prepare(
          `SELECT v.kind,v.code,v.service_name,v.duration,v.price_cents,${remaining} AS remaining_cents,v.recipient_name,
 v.sender_name,v.message,v.expires_on,v.design_json
FROM voucher_gift_links l JOIN gift_vouchers v ON v.id=l.voucher_id
WHERE l.secret=? AND ${open}`,
        )
        .bind(secret, belgradeToday())
        .first();
    } catch (error) {
      // Before the first owner creates a link, there may be no link table.
      // Public reads do not initialize the sales or gift link schemas.
      if (
        !/\bno such table: (?:main\.)?voucher_gift_links\b/.test(error.message)
      )
        throw error;
    }
  }
  if (!row || row.remaining_cents <= 0)
    return giftHeaders(
      Response.json({ error: giftUnavailable }, { status: 404 }),
    );
  const { title, terms, showPrice } = JSON.parse(row.design_json);
  return giftHeaders(
    Response.json({
      gift: {
        kind: row.kind,
        code: row.code,
        serviceName: row.service_name,
        duration: row.duration,
        priceCents: row.kind === "amount" || showPrice ? row.price_cents : null,
        ...(row.kind === "amount"
          ? { remainingCents: row.remaining_cents }
          : {}),
        recipientName: row.recipient_name,
        senderName: row.sender_name,
        message: row.message,
        expiresOn: row.expires_on,
        design: { title, terms, showPrice },
      },
    }),
  );
}
