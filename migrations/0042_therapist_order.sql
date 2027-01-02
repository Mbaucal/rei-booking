CREATE TABLE IF NOT EXISTS therapist_order (
 therapist_id TEXT PRIMARY KEY REFERENCES therapists(id) ON DELETE CASCADE,
 position INTEGER NOT NULL
);
