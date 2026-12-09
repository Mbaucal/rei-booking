import { fail } from "./security.mjs";

// Keep synchronized with migrations/0023_voucher_code_sequence.sql.
export const VOUCHER_CODE_SEQUENCE_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS voucher_code_sequence (
 id INTEGER PRIMARY KEY CHECK(id=1),
 last_number INTEGER NOT NULL CHECK(typeof(last_number)='integer' AND last_number>=0)
)`,
  `INSERT OR IGNORE INTO voucher_code_sequence(id,last_number)
SELECT 1,COALESCE((
 SELECT MAX(CAST(substr(code,3) AS INTEGER)) FROM gift_vouchers
 WHERE code GLOB 'R-[0-9]*' AND code=printf('R-%05d',CAST(substr(code,3) AS INTEGER))
),0) WHERE NOT EXISTS(SELECT 1 FROM voucher_code_sequence WHERE id=1)`,
];

// Keep synchronized with migrations/0024_voucher_custom_codes.sql. The
// non-unique index lets existing records retain any legacy casing as stored.
export const VOUCHER_CUSTOM_CODE_SCHEMA = [
  `CREATE INDEX IF NOT EXISTS gift_vouchers_code_nocase ON gift_vouchers(code COLLATE NOCASE)`,
  `CREATE TRIGGER IF NOT EXISTS voucher_code_case_guard BEFORE INSERT ON gift_vouchers
WHEN EXISTS(SELECT 1 FROM gift_vouchers WHERE code COLLATE NOCASE=NEW.code)
BEGIN
 SELECT RAISE(ABORT,'voucher_code_taken');
END`,
];

const initialized = new WeakMap();
export async function ensureVoucherCodeSchema(db) {
  let pending = initialized.get(db);
  if (!pending) {
    pending = db
      .batch(
        [...VOUCHER_CODE_SEQUENCE_SCHEMA, ...VOUCHER_CUSTOM_CODE_SCHEMA].map(
          (sql) => db.prepare(sql),
        ),
      )
      .catch((error) => {
        initialized.delete(db);
        throw error;
      });
    initialized.set(db, pending);
  }
  await pending;
}

export function customVoucherCode(value) {
  const code = typeof value === "string" ? value.trim() : value;
  if (code == null || code === "") return undefined;
  if (
    typeof code !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9-]{1,22}[A-Za-z0-9]$/.test(code)
  )
    fail(
      400,
      "Use 3–24 letters, digits or hyphens, starting and ending with a letter or digit.",
    );
  return code.toUpperCase();
}

const duplicateCode =
  "That voucher code is already in use. Choose a different code.";

export async function assertVoucherCodeAvailable(db, code) {
  if (!code) return;
  const existing = await db
    .prepare("SELECT 1 FROM gift_vouchers WHERE code COLLATE NOCASE=? LIMIT 1")
    .bind(code)
    .first();
  if (existing) fail(409, duplicateCode);
}

export function rejectVoucherCodeConflict(error) {
  if (
    /voucher_code_taken|UNIQUE constraint failed: (gift_vouchers\.code|voucher_changes\.replacement_code)\b/.test(
      String(error?.message || ""),
    )
  )
    fail(409, duplicateCode);
}

export const reserveVoucherCode = (db) =>
  db.prepare(`WITH RECURSIVE candidates(number) AS (
 SELECT last_number+1 FROM voucher_code_sequence WHERE id=1 AND last_number<9223372036854775807
 UNION ALL
 SELECT number+1 FROM candidates WHERE number<9223372036854775807 AND EXISTS(
  SELECT 1 FROM gift_vouchers WHERE code COLLATE NOCASE=printf('R-%05d',number)
 )
)
UPDATE voucher_code_sequence SET last_number=(SELECT MAX(number) FROM candidates) WHERE id=1`);

// Use immediately after reserveVoucherCode in the same transaction.
export const reservedVoucherCode = `(SELECT printf('R-%05d',last_number) FROM voucher_code_sequence WHERE id=1)`;
