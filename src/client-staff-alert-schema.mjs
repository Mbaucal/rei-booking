import { applySchema, prepareOnce } from "./database-setup.mjs";
// Additive only. Keep synchronized with migrations/0021_client_staff_alerts.sql.
export const MAX_STAFF_ALERT_LENGTH = 500;
export const CLIENT_STAFF_ALERT_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS client_staff_alerts (
 client_id TEXT PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
 alert TEXT NOT NULL CHECK(length(alert)<=${MAX_STAFF_ALERT_LENGTH})
)`,
];

export const ensureClientStaffAlertSchema = prepareOnce((db) =>
  applySchema(db, CLIENT_STAFF_ALERT_SCHEMA),
);
