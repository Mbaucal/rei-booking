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

const initialized = new WeakMap();
export async function ensureVoucherCodeSequence(db) {
  let pending = initialized.get(db);
  if (!pending) {
    pending = db
      .batch(VOUCHER_CODE_SEQUENCE_SCHEMA.map((sql) => db.prepare(sql)))
      .catch((error) => {
        initialized.delete(db);
        throw error;
      });
    initialized.set(db, pending);
  }
  await pending;
}

export const reserveVoucherCodes = (db, count) =>
  db
    .prepare(
      "UPDATE voucher_code_sequence SET last_number=last_number+? WHERE id=1",
    )
    .bind(count);

// Use only after reserveVoucherCodes in the same transaction. Bind the offset
// backward from the last number in that transaction's reserved range.
export const reservedVoucherCode = `(SELECT printf('R-%05d',last_number-?) FROM voucher_code_sequence WHERE id=1)`;
