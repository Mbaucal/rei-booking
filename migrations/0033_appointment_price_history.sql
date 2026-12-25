-- Lets the owner open one appointment's price changes without reading the whole audit log.
CREATE INDEX IF NOT EXISTS audit_entity_history ON audit_log(entity,entity_id,id);
