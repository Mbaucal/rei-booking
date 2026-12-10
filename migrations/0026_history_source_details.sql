CREATE TABLE IF NOT EXISTS history_archive_source_details (
    archive_id TEXT NOT NULL REFERENCES history_archive(id),
    file_digest TEXT NOT NULL CHECK(length(file_digest)=64 AND file_digest NOT GLOB '*[^0-9a-f]*'),
    import_id TEXT NOT NULL REFERENCES history_imports(id),
    source_row INTEGER NOT NULL CHECK(source_row BETWEEN 2 AND 50001),
    details_json TEXT NOT NULL CHECK(json_valid(details_json) AND json_type(details_json)='object'),
    created_at TEXT NOT NULL,
    PRIMARY KEY(archive_id,file_digest,source_row)
  );

CREATE INDEX IF NOT EXISTS history_archive_source_details_latest ON history_archive_source_details(archive_id,created_at DESC);

CREATE TRIGGER IF NOT EXISTS history_archive_source_details_immutable_update BEFORE UPDATE ON history_archive_source_details BEGIN SELECT RAISE(ABORT,'history_archive_immutable'); END;

CREATE TRIGGER IF NOT EXISTS history_archive_source_details_immutable_delete BEFORE DELETE ON history_archive_source_details BEGIN SELECT RAISE(ABORT,'history_archive_immutable'); END;
