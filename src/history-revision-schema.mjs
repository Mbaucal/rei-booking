// Keep synchronized with migrations/0027_history_archive_revisions.sql.
export const HISTORY_REVISION_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS history_archive_revisions (
    id INTEGER PRIMARY KEY,
    archive_id TEXT NOT NULL REFERENCES history_archive(id),
    import_id TEXT NOT NULL REFERENCES history_imports(id),
    prior_evidence_hash TEXT NOT NULL,
    evidence_hash TEXT NOT NULL CHECK(evidence_hash<>prior_evidence_hash),
    source_status TEXT,
    completion_state TEXT NOT NULL CHECK(completion_state IN ('completed','not_completed','unknown')),
    date TEXT NOT NULL, start_minute INTEGER NOT NULL CHECK(start_minute BETWEEN 0 AND 1439),
    duration INTEGER NOT NULL CHECK(duration>0 AND start_minute+duration<=1440),
    record_json TEXT NOT NULL CHECK(json_valid(record_json)),
    created_at TEXT NOT NULL,
    UNIQUE(archive_id,import_id)
  )`,
  `CREATE INDEX IF NOT EXISTS history_archive_revision_latest ON history_archive_revisions(archive_id,id DESC)`,
  `CREATE TABLE IF NOT EXISTS history_import_job_refresh_policies (
    job_id TEXT PRIMARY KEY REFERENCES history_import_jobs(id) ON DELETE CASCADE,
    updated_count INTEGER NOT NULL DEFAULT 0 CHECK(updated_count>=0)
  )`,
  `CREATE TRIGGER IF NOT EXISTS history_archive_revision_guard BEFORE INSERT ON history_archive_revisions BEGIN
    SELECT RAISE(ABORT,'history_archive_revision_stale') WHERE NEW.prior_evidence_hash IS NOT (
      SELECT COALESCE((SELECT r.evidence_hash FROM history_archive_revisions r WHERE r.archive_id=h.id ORDER BY r.id DESC LIMIT 1),h.evidence_hash)
      FROM history_archive h WHERE h.id=NEW.archive_id
    );
  END`,
  `CREATE TRIGGER IF NOT EXISTS history_archive_revision_clock AFTER INSERT ON history_archive_revisions BEGIN UPDATE history_archive_state SET revision=revision+1 WHERE id=1; END`,
  ...["UPDATE", "DELETE"].map(
    (operation) =>
      `CREATE TRIGGER IF NOT EXISTS history_archive_revisions_immutable_${operation.toLowerCase()} BEFORE ${operation} ON history_archive_revisions BEGIN SELECT RAISE(ABORT,'history_archive_immutable'); END`,
  ),
  `DROP VIEW IF EXISTS history_archive_effective`,
  `CREATE VIEW history_archive_effective AS SELECT
    h.id,h.import_id,h.source,h.ref_hash,h.line_key,COALESCE(l.client_id,h.client_id) AS client_id,
    COALESCE(r.evidence_hash,h.evidence_hash) AS evidence_hash,
    CASE WHEN r.id IS NULL THEN h.source_status ELSE r.source_status END AS source_status,
    COALESCE(r.completion_state,h.completion_state) AS completion_state,
    COALESCE(r.date,h.date) AS date,COALESCE(r.start_minute,h.start_minute) AS start_minute,
    COALESCE(r.duration,h.duration) AS duration,COALESCE(r.record_json,h.record_json) AS record_json,
    h.imported_at,r.import_id AS revision_import_id,r.created_at AS revised_at
    FROM history_archive h LEFT JOIN history_archive_client_links l ON l.archive_id=h.id
    LEFT JOIN history_archive_revisions r ON r.id=(
      SELECT latest.id FROM history_archive_revisions latest WHERE latest.archive_id=h.id ORDER BY latest.id DESC LIMIT 1
    )`,
];

const initialized = new WeakMap();
export async function ensureHistoryRevisionSchema(db) {
  let promise = initialized.get(db);
  if (!promise) {
    promise = (async () => {
      const [{ results }] = await db.batch([
        db.prepare("PRAGMA table_info(history_archive_effective)"),
      ]);
      if (!results.some((column) => column.name === "revision_import_id"))
        await db.batch(HISTORY_REVISION_SCHEMA.map((q) => db.prepare(q)));
    })().catch((error) => {
      initialized.delete(db);
      throw error;
    });
    initialized.set(db, promise);
  }
  await promise;
}
