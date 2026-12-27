CREATE TABLE IF NOT EXISTS account_permissions (
 user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 permissions_json TEXT NOT NULL CHECK(json_valid(permissions_json)),
 updated_at TEXT NOT NULL
);
