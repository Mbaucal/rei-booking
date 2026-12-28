import { applySchema } from "./database-setup.mjs";
const starTable = ([
  name,
  parent,
]) => `CREATE TABLE IF NOT EXISTS starred_${name} (
 item_id TEXT PRIMARY KEY REFERENCES ${parent}(id) ON DELETE CASCADE,
 starred_by TEXT NOT NULL REFERENCES users(id), starred_at TEXT NOT NULL
)`;
// Additive only. Keep synchronized with migrations/0039_stars.sql.
export const STAR_SCHEMA = [
  ["appointments", "appointments"],
  ["imported_appointments", "history_archive"],
  ["packages", "massage_packages"],
  ["vouchers", "gift_vouchers"],
].map(starTable);
// What an account with “Starred only” needs to work as well as look. Keep
// synchronized with migrations/0040_starred_work.sql.
export const STARRED_WORK_SCHEMA = [
  ["calendar_blocks", "calendar_blocks"],
  ["clients", "clients"],
].map(starTable);

const initialized = new WeakMap();
export async function ensureStarSchema(db) {
  let pending = initialized.get(db);
  if (!pending) {
    pending = applySchema(db, [...STAR_SCHEMA, ...STARRED_WORK_SCHEMA]).catch(
      (error) => {
        initialized.delete(db);
        throw error;
      },
    );
    initialized.set(db, pending);
  }
  await pending;
}
