CREATE TABLE IF NOT EXISTS starred_calendar_blocks (
 item_id TEXT PRIMARY KEY REFERENCES calendar_blocks(id) ON DELETE CASCADE,
 starred_by TEXT NOT NULL REFERENCES users(id), starred_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS starred_clients (
 item_id TEXT PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
 starred_by TEXT NOT NULL REFERENCES users(id), starred_at TEXT NOT NULL
);
