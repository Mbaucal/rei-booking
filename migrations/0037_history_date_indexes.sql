-- The calendar and reports read one period of the imported history at a time.
CREATE INDEX IF NOT EXISTS history_archive_date ON history_archive(date,id);
CREATE INDEX IF NOT EXISTS history_archive_revision_date ON history_archive_revisions(date,archive_id);
CREATE INDEX IF NOT EXISTS history_appointment_correction_date ON history_appointment_corrections(json_extract(override_json,'$.date'),archive_id)
    WHERE json_type(override_json,'$.date')='text';
