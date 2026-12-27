import { applySchema } from "./database-setup.mjs";
// Additive only. Keep synchronized with migrations/0039_stars.sql.
export const STAR_SCHEMA = [
  ["appointments", "appointments"],
  ["imported_appointments", "history_archive"],
  ["packages", "massage_packages"],
  ["vouchers", "gift_vouchers"],
].map(
  ([name, parent]) => `CREATE TABLE IF NOT EXISTS starred_${name} (
 item_id TEXT PRIMARY KEY REFERENCES ${parent}(id) ON DELETE CASCADE,
 starred_by TEXT NOT NULL REFERENCES users(id), starred_at TEXT NOT NULL
)`,
);

const initialized = new WeakMap();
export async function ensureStarSchema(db) {
  let pending = initialized.get(db);
  if (!pending) {
    pending = applySchema(db, STAR_SCHEMA).catch((error) => {
      initialized.delete(db);
      throw error;
    });
    initialized.set(db, pending);
  }
  await pending;
}
