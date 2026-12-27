CREATE TABLE IF NOT EXISTS starred_appointments (
 item_id TEXT PRIMARY KEY REFERENCES appointments(id) ON DELETE CASCADE,
 starred_by TEXT NOT NULL REFERENCES users(id), starred_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS starred_imported_appointments (
 item_id TEXT PRIMARY KEY REFERENCES history_archive(id) ON DELETE CASCADE,
 starred_by TEXT NOT NULL REFERENCES users(id), starred_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS starred_packages (
 item_id TEXT PRIMARY KEY REFERENCES massage_packages(id) ON DELETE CASCADE,
 starred_by TEXT NOT NULL REFERENCES users(id), starred_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS starred_vouchers (
 item_id TEXT PRIMARY KEY REFERENCES gift_vouchers(id) ON DELETE CASCADE,
 starred_by TEXT NOT NULL REFERENCES users(id), starred_at TEXT NOT NULL
);
