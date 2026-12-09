import { fail } from "./security.mjs";

// Supplemental source observations never replace the canonical archived record.
// Keep synchronized with migrations/0026_history_source_details.sql.
export const HISTORY_SOURCE_DETAILS_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS history_archive_source_details (
    archive_id TEXT NOT NULL REFERENCES history_archive(id),
    file_digest TEXT NOT NULL CHECK(length(file_digest)=64 AND file_digest NOT GLOB '*[^0-9a-f]*'),
    import_id TEXT NOT NULL REFERENCES history_imports(id),
    source_row INTEGER NOT NULL CHECK(source_row BETWEEN 2 AND 50001),
    details_json TEXT NOT NULL CHECK(json_valid(details_json) AND json_type(details_json)='object'),
    created_at TEXT NOT NULL,
    PRIMARY KEY(archive_id,file_digest,source_row)
  )`,
  `CREATE INDEX IF NOT EXISTS history_archive_source_details_latest ON history_archive_source_details(archive_id,created_at DESC)`,
  ...["UPDATE", "DELETE"].map(
    (operation) =>
      `CREATE TRIGGER IF NOT EXISTS history_archive_source_details_immutable_${operation.toLowerCase()} BEFORE ${operation} ON history_archive_source_details BEGIN SELECT RAISE(ABORT,'history_archive_immutable'); END`,
  ),
];

// The caller supplies the reviewed rows and the existing transactional guard.
export function historySourceDetailsStatement(
  db,
  importId,
  createdAt,
  reviewedRows,
  ...bindings
) {
  return db
    .prepare(
      `INSERT INTO history_archive_source_details(archive_id,file_digest,import_id,source_row,details_json,created_at)
  SELECT a.id,json_extract(x.record_json,'$.fileDigest'),?,x.row_num,json_extract(x.record_json,'$.sourceDetails'),?
  FROM (${reviewedRows}) x JOIN history_archive_effective a ON a.id=x.archive_id AND a.source=x.source
    AND a.ref_hash=x.ref_hash AND a.line_key=x.line_key AND a.evidence_hash=x.evidence_hash
  WHERE json_type(x.record_json,'$.sourceDetails')='object'
  ORDER BY x.row_num
  ON CONFLICT(archive_id,file_digest,source_row) DO NOTHING`,
    )
    .bind(importId, createdAt, ...bindings);
}

export async function readHistorySourceDetails(
  db,
  archiveIds,
  existingBytes = 0,
) {
  const limit = 4 * 1048576 - existingBytes;
  const tooLarge = () =>
    fail(
      422,
      "This historical page contains too much source evidence to return safely.",
    );
  if (limit < 0) tooLarge();
  if (!archiveIds.length) return new Map();
  const { results } = await db
    .prepare(
      `WITH latest AS (
     SELECT x.value AS archive_id, (
      SELECT d.details_json FROM history_archive_source_details d WHERE d.archive_id=x.value
      ORDER BY d.created_at DESC,d.rowid DESC LIMIT 1
     ) AS details_json FROM json_each(?) x
    ), size AS (
     SELECT COALESCE(SUM(length(CAST(details_json AS BLOB))),0) AS bytes FROM latest
    )
   SELECT latest.archive_id,CASE WHEN size.bytes<=? THEN latest.details_json END AS details_json,size.bytes
   FROM latest CROSS JOIN size WHERE latest.details_json IS NOT NULL`,
    )
    .bind(JSON.stringify(archiveIds), limit)
    .all();
  if (results[0]?.bytes > limit) tooLarge();
  return new Map(
    results.map((row) => [row.archive_id, JSON.parse(row.details_json)]),
  );
}
