CREATE TABLE IF NOT EXISTS permission_sets (
 id TEXT PRIMARY KEY,
 name TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK(length(name) BETWEEN 1 AND 60),
 permissions_json TEXT NOT NULL CHECK(json_valid(permissions_json)),
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS account_permissions (
 user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 permissions_json TEXT CHECK(permissions_json IS NULL OR json_valid(permissions_json)),
 permission_set_id TEXT REFERENCES permission_sets(id),
 starred_only INTEGER NOT NULL DEFAULT 0 CHECK(starred_only IN (0,1)),
 updated_at TEXT NOT NULL, CHECK(starred_only=0 OR permission_set_id IS NULL)
);
