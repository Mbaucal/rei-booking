-- Additive only. Mirrors src/client-staff-alert-schema.mjs.
CREATE TABLE IF NOT EXISTS client_staff_alerts (
 client_id TEXT PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
 alert TEXT NOT NULL CHECK(length(alert)<=500)
);
