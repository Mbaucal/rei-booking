-- Additive only. Mirrors src/tag-schema.mjs.
CREATE TABLE IF NOT EXISTS client_tags (
 client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
 tag_key TEXT NOT NULL CHECK(length(tag_key)>0),
 name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 40),
 added_by TEXT NOT NULL REFERENCES users(id), added_at TEXT NOT NULL,
 PRIMARY KEY(client_id,tag_key)
);

CREATE INDEX IF NOT EXISTS client_tags_key ON client_tags(tag_key);

CREATE TRIGGER IF NOT EXISTS client_tags_limit BEFORE INSERT ON client_tags
WHEN NOT EXISTS (SELECT 1 FROM client_tags WHERE client_id=NEW.client_id AND tag_key=NEW.tag_key)
AND (SELECT COUNT(*) FROM client_tags WHERE client_id=NEW.client_id)>=20 BEGIN
 SELECT RAISE(ABORT,'target_tag_limit');
END;

CREATE TRIGGER IF NOT EXISTS client_tags_audit_add AFTER INSERT ON client_tags BEGIN
 INSERT INTO audit_log(actor_id,action,entity,entity_id,after_json,created_at)
 VALUES(NEW.added_by,'add_tag','client',NEW.client_id,json_object('tag',NEW.name),NEW.added_at);
END;

CREATE TABLE IF NOT EXISTS appointment_tags (
 appointment_id TEXT NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
 tag_key TEXT NOT NULL CHECK(length(tag_key)>0),
 name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 40),
 added_by TEXT NOT NULL REFERENCES users(id), added_at TEXT NOT NULL,
 PRIMARY KEY(appointment_id,tag_key)
);

CREATE INDEX IF NOT EXISTS appointment_tags_key ON appointment_tags(tag_key);

CREATE TRIGGER IF NOT EXISTS appointment_tags_limit BEFORE INSERT ON appointment_tags
WHEN NOT EXISTS (SELECT 1 FROM appointment_tags WHERE appointment_id=NEW.appointment_id AND tag_key=NEW.tag_key)
AND (SELECT COUNT(*) FROM appointment_tags WHERE appointment_id=NEW.appointment_id)>=20 BEGIN
 SELECT RAISE(ABORT,'target_tag_limit');
END;

CREATE TRIGGER IF NOT EXISTS appointment_tags_audit_add AFTER INSERT ON appointment_tags BEGIN
 INSERT INTO audit_log(actor_id,action,entity,entity_id,after_json,created_at)
 VALUES(NEW.added_by,'add_tag','appointment',NEW.appointment_id,json_object('tag',NEW.name),NEW.added_at);
END;
