import { applySchema } from "./database-setup.mjs";
// Account metadata is additive: existing logins, passwords and sessions stay intact.
export const ACCOUNT_ACCESS_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS account_access_versions (
 user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>0), mutation_token TEXT
)`,
  `INSERT OR IGNORE INTO account_access_versions(user_id) SELECT id FROM users`,
  `CREATE TRIGGER IF NOT EXISTS account_access_user_insert AFTER INSERT ON users BEGIN
 INSERT OR IGNORE INTO account_access_versions(user_id) VALUES(NEW.id);
END`,
  `CREATE TRIGGER IF NOT EXISTS account_access_user_update AFTER UPDATE ON users BEGIN
 INSERT INTO account_access_versions(user_id,version) VALUES(NEW.id,2)
 ON CONFLICT(user_id) DO UPDATE SET version=version+1;
END`,
  `CREATE TABLE IF NOT EXISTS account_previews (
 session_token_hash TEXT PRIMARY KEY REFERENCES sessions(token_hash) ON DELETE CASCADE,
 target_user_id TEXT NOT NULL, target_version INTEGER NOT NULL,
 target_name TEXT NOT NULL, target_role TEXT NOT NULL CHECK(target_role IN ('reception','therapist')),
 target_therapist_id TEXT, mutation_token TEXT NOT NULL, created_at TEXT NOT NULL
)`,
];
// Permissions that the owner has named, and what each account beside the usual
// Reception has: its own choices, one of those named, or only what is starred.
// The account itself stays a reception account in "users", whose roles are fixed.
export const ACCOUNT_PERMISSIONS_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS permission_sets (
 id TEXT PRIMARY KEY,
 name TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK(length(name) BETWEEN 1 AND 60),
 permissions_json TEXT NOT NULL CHECK(json_valid(permissions_json)),
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL
)`,
  `CREATE TABLE IF NOT EXISTS account_permissions (
 user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 permissions_json TEXT CHECK(permissions_json IS NULL OR json_valid(permissions_json)),
 permission_set_id TEXT REFERENCES permission_sets(id),
 starred_only INTEGER NOT NULL DEFAULT 0 CHECK(starred_only IN (0,1)),
 updated_at TEXT NOT NULL, CHECK(starred_only=0 OR permission_set_id IS NULL)
)`,
];
const initialized = new WeakMap();
export async function ensureAccountAccessSchema(db) {
  let pending = initialized.get(db);
  if (!pending) {
    pending = applySchema(db, [
      ...ACCOUNT_ACCESS_SCHEMA,
      ...ACCOUNT_PERMISSIONS_SCHEMA,
    ]).catch((error) => {
      initialized.delete(db);
      throw error;
    });
    initialized.set(db, pending);
  }
  await pending;
}
