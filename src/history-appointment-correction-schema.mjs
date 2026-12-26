import { applySchema } from "./database-setup.mjs";
// Keep synchronized with migrations/0029_history_appointment_corrections.sql.
export const HISTORY_APPOINTMENT_CORRECTION_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS history_appointment_corrections (
    sequence INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE,
    archive_id TEXT NOT NULL REFERENCES history_archive(id),
    source_evidence_hash TEXT NOT NULL, source_revision_import_id TEXT REFERENCES history_imports(id), source_client_id TEXT,
    actor_id TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL,
    override_json TEXT NOT NULL CHECK(json_valid(override_json) AND json_type(override_json)='object')
  )`,
  `CREATE INDEX IF NOT EXISTS history_appointment_correction_latest ON history_appointment_corrections(archive_id,sequence DESC)`,
  `CREATE INDEX IF NOT EXISTS history_appointment_correction_client ON history_appointment_corrections(json_extract(override_json,'$.clientId'),archive_id)
    WHERE json_type(override_json,'$.clientId')='text'`,
  `CREATE TRIGGER IF NOT EXISTS history_appointment_correction_clock AFTER INSERT ON history_appointment_corrections
    BEGIN UPDATE history_archive_state SET revision=revision+1 WHERE id=1; END`,
  ...["UPDATE", "DELETE"].map(
    (operation) =>
      `CREATE TRIGGER IF NOT EXISTS history_appointment_corrections_immutable_${operation.toLowerCase()} BEFORE ${operation} ON history_appointment_corrections
        BEGIN SELECT RAISE(ABORT,'history_appointment_correction_immutable'); END`,
  ),
  `CREATE VIEW IF NOT EXISTS history_appointments_effective AS
    SELECT h.id,h.import_id,h.source,h.ref_hash,h.line_key,
      CASE WHEN json_type(c.override_json,'$.clientId') IS NOT NULL
        THEN json_extract(c.override_json,'$.clientId') ELSE h.client_id END AS client_id,
      h.evidence_hash,h.source_status,h.completion_state,
      COALESCE(json_extract(c.override_json,'$.date'),h.date) AS date,
      COALESCE(json_extract(c.override_json,'$.start'),h.start_minute) AS start_minute,
      COALESCE(json_extract(c.override_json,'$.duration'),h.duration) AS duration,
      h.record_json,h.imported_at,h.revision_import_id,h.revised_at,
      h.client_id AS source_client_id,h.duration AS source_duration,
      c.id AS correction_id,
      json_extract(c.override_json,'$.status') AS correction_status,
      CASE json_extract(c.override_json,'$.status')
        WHEN 'booked' THEN 'Booked' WHEN 'confirmed' THEN 'Confirmed' WHEN 'done' THEN 'Completed'
        WHEN 'cancelled' THEN 'Cancelled' WHEN 'no_show' THEN 'No Show' WHEN 'unknown' THEN NULL
        ELSE h.source_status END AS status_label,
      json_extract(c.override_json,'$.clientId') AS correction_client_id,
      json_type(c.override_json,'$.clientId') IS NOT NULL AS correction_client_overridden,
      json_extract(c.override_json,'$.therapistId') AS correction_therapist_id,
      json_extract(c.override_json,'$.serviceId') AS correction_service_id,
      json_extract(c.override_json,'$.roomId') AS correction_room_id,
      json_type(c.override_json,'$.roomId') IS NOT NULL AS correction_room_overridden,
      json_extract(c.override_json,'$.bed') AS correction_bed,
      json_extract(c.override_json,'$.requestState') AS correction_request_state,
      json_extract(c.override_json,'$.note') AS correction_note
    FROM history_archive_effective h
    LEFT JOIN history_appointment_corrections c ON c.sequence=(
      SELECT latest.sequence FROM history_appointment_corrections latest
      WHERE latest.archive_id=h.id ORDER BY latest.sequence DESC LIMIT 1
    )`,
];

// Keep synchronized with migrations/0037_history_date_indexes.sql.
export const HISTORY_DATE_SCHEMA = [
  `CREATE INDEX IF NOT EXISTS history_archive_date ON history_archive(date,id)`,
  `CREATE INDEX IF NOT EXISTS history_archive_revision_date ON history_archive_revisions(date,archive_id)`,
  `CREATE INDEX IF NOT EXISTS history_appointment_correction_date ON history_appointment_corrections(json_extract(override_json,'$.date'),archive_id)
    WHERE json_type(override_json,'$.date')='text'`,
];

// One period out of many years: the source date, a later export and a correction
// can each name the day. The view then decides which of them applies.
export const historyPeriodCandidates = `WITH candidates(id) AS (
  SELECT id FROM history_archive WHERE date BETWEEN ?1 AND ?2
  UNION SELECT archive_id FROM history_archive_revisions WHERE date BETWEEN ?1 AND ?2
  UNION SELECT archive_id FROM history_appointment_corrections
    WHERE json_type(override_json,'$.date')='text' AND json_extract(override_json,'$.date') BETWEEN ?1 AND ?2
)`;

const initialized = new WeakMap();
// Initialize after the archive schema so the evidence view and its clock exist.
export async function ensureHistoryAppointmentCorrectionSchema(db) {
  let pending = initialized.get(db);
  if (!pending) {
    pending = (async () => {
      await applySchema(db, [
        ...HISTORY_APPOINTMENT_CORRECTION_SCHEMA,
        ...HISTORY_DATE_SCHEMA,
      ]);
    })().catch((error) => {
      initialized.delete(db);
      throw error;
    });
    initialized.set(db, pending);
  }
  await pending;
}
