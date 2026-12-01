-- Calendar corrections. Mirrors src/calendar-corrections-schema.mjs.
CREATE TABLE IF NOT EXISTS calendar_correction_context (
 entity TEXT NOT NULL CHECK(entity IN ('appointment','calendar_blocks')),
 entity_id TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>0),
 actor_id TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL,
 today TEXT NOT NULL, reason TEXT NOT NULL CHECK(length(reason) BETWEEN 3 AND 500),
 PRIMARY KEY(entity,entity_id,version)
);

CREATE INDEX IF NOT EXISTS audit_calendar_corrections ON audit_log(entity,entity_id,id DESC) WHERE action='correct';

DROP TRIGGER IF EXISTS appointment_validate_insert;

CREATE TRIGGER IF NOT EXISTS appointment_validate_insert
BEFORE INSERT ON appointments BEGIN
 SELECT RAISE(ABORT,'room_capacity') WHERE NEW.bed>=(SELECT capacity FROM rooms WHERE id=NEW.room_id);
 SELECT RAISE(ABORT,'therapist_unavailable') WHERE NEW.status NOT IN ('cancelled','no_show')
 AND NOT EXISTS (SELECT 1 FROM calendar_correction_context c WHERE c.entity='appointment' AND c.entity_id=NEW.id AND c.version=NEW.version
   AND c.actor_id=NEW.updated_by AND c.created_at=NEW.updated_at AND NEW.date<c.today) AND EXISTS (
  SELECT 1 FROM therapists t WHERE t.id=NEW.therapist_id AND (
   t.active=0 OR json_extract(t.weekly_json,'$['||strftime('%w',NEW.date)||'].enabled')!=1
   OR NEW.start_minute<json_extract(t.weekly_json,'$['||strftime('%w',NEW.date)||'].start')
   OR NEW.start_minute+NEW.duration>json_extract(t.weekly_json,'$['||strftime('%w',NEW.date)||'].end')
   OR EXISTS(SELECT 1 FROM json_each(t.time_off_json) WHERE value=NEW.date)
  )
 );
END;

DROP TRIGGER IF EXISTS appointment_calendar_block_insert;

CREATE TRIGGER IF NOT EXISTS appointment_calendar_block_insert
BEFORE INSERT ON appointments WHEN NEW.status NOT IN ('cancelled','no_show') BEGIN
 SELECT RAISE(ABORT,'calendar_block_conflict') WHERE NOT EXISTS (SELECT 1 FROM calendar_correction_context c WHERE c.entity='appointment' AND c.entity_id=NEW.id AND c.version=NEW.version
   AND c.actor_id=NEW.updated_by AND c.created_at=NEW.updated_at AND NEW.date<c.today) AND EXISTS (
  SELECT 1 FROM calendar_blocks b WHERE b.deleted_at IS NULL AND b.blocks_availability=1
  AND b.date=NEW.date AND b.start_minute<NEW.start_minute+NEW.duration AND b.start_minute+b.duration>NEW.start_minute AND ((b.resource_type='therapist' AND b.resource_id=NEW.therapist_id) OR (b.resource_type='room' AND b.resource_id=NEW.room_id AND (b.bed IS NULL OR b.bed=NEW.bed)))
 );
END;

DROP TRIGGER IF EXISTS calendar_block_validate_insert;

CREATE TRIGGER IF NOT EXISTS calendar_block_validate_insert
BEFORE INSERT ON calendar_blocks WHEN NEW.deleted_at IS NULL BEGIN
 SELECT RAISE(ABORT,'calendar_block_resource') WHERE (NEW.resource_type='therapist' AND NOT EXISTS(SELECT 1 FROM therapists WHERE id=NEW.resource_id)) OR (NEW.resource_type='room' AND NOT EXISTS(SELECT 1 FROM rooms WHERE id=NEW.resource_id));
 SELECT RAISE(ABORT,'room_capacity') WHERE NEW.resource_type='room' AND NEW.bed IS NOT NULL AND NEW.bed>=(SELECT capacity FROM rooms WHERE id=NEW.resource_id);
 SELECT RAISE(ABORT,'calendar_block_conflict') WHERE NEW.blocks_availability=1 AND NOT EXISTS (SELECT 1 FROM calendar_correction_context c WHERE c.entity='calendar_blocks' AND c.entity_id=NEW.id AND c.version=NEW.version
   AND c.actor_id=NEW.updated_by AND c.created_at=NEW.updated_at AND NEW.date<c.today) AND EXISTS (
  SELECT 1 FROM appointments a WHERE a.status NOT IN ('cancelled','no_show')
  AND a.date=NEW.date AND a.start_minute<NEW.start_minute+NEW.duration AND a.start_minute+a.duration>NEW.start_minute AND ((NEW.resource_type='therapist' AND NEW.resource_id=a.therapist_id) OR (NEW.resource_type='room' AND NEW.resource_id=a.room_id AND (NEW.bed IS NULL OR NEW.bed=a.bed)))
 );
 SELECT RAISE(ABORT,'calendar_block_conflict') WHERE NEW.blocks_availability=1 AND NOT EXISTS (SELECT 1 FROM calendar_correction_context c WHERE c.entity='calendar_blocks' AND c.entity_id=NEW.id AND c.version=NEW.version
   AND c.actor_id=NEW.updated_by AND c.created_at=NEW.updated_at AND NEW.date<c.today) AND EXISTS (
  SELECT 1 FROM calendar_blocks b WHERE b.id!=NEW.id AND b.deleted_at IS NULL AND b.blocks_availability=1
  AND b.date=NEW.date AND b.start_minute<NEW.start_minute+NEW.duration AND b.start_minute+b.duration>NEW.start_minute AND b.resource_type=NEW.resource_type AND b.resource_id=NEW.resource_id
  AND (NEW.resource_type='therapist' OR b.bed IS NULL OR NEW.bed IS NULL OR b.bed=NEW.bed)
 );
END;

CREATE TRIGGER IF NOT EXISTS calendar_correction_appointment_insert
AFTER INSERT ON appointments WHEN EXISTS (SELECT 1 FROM calendar_correction_context c WHERE c.entity='appointment' AND c.entity_id=NEW.id AND c.version=NEW.version
   AND c.actor_id=NEW.updated_by AND c.created_at=NEW.updated_at) BEGIN
 INSERT INTO audit_log(actor_id,action,entity,entity_id,before_json,after_json,created_at)
 SELECT c.actor_id,'correct',c.entity,c.entity_id,NULL,
 json_set(json_object(
 'date',NEW.date,'start',NEW.start_minute,'duration',NEW.duration,'therapist',NEW.therapist_id,
 'room',NEW.room_id,'bed',NEW.bed,'client',NEW.client_id,'service',NEW.service_name,
 'serviceId',NEW.service_id,'status',NEW.status,'requested',NEW.requested_therapist_id,
 'gross',NEW.gross_cents,'net',NEW.net_cents,'note',NEW.note,'version',NEW.version,
 'cancelledAt',NEW.cancelled_at),'$.reason',c.reason,'$.operation','create'),c.created_at
 FROM calendar_correction_context c WHERE c.entity='appointment' AND c.entity_id=NEW.id AND c.version=NEW.version
   AND c.actor_id=NEW.updated_by AND c.created_at=NEW.updated_at;
 DELETE FROM calendar_correction_context WHERE (entity,entity_id,version) IN (
  SELECT c.entity,c.entity_id,c.version FROM calendar_correction_context c WHERE c.entity='appointment' AND c.entity_id=NEW.id AND c.version=NEW.version
   AND c.actor_id=NEW.updated_by AND c.created_at=NEW.updated_at
 );
END;

CREATE TRIGGER IF NOT EXISTS calendar_correction_calendar_blocks_insert
AFTER INSERT ON calendar_blocks WHEN EXISTS (SELECT 1 FROM calendar_correction_context c WHERE c.entity='calendar_blocks' AND c.entity_id=NEW.id AND c.version=NEW.version
   AND c.actor_id=NEW.updated_by AND c.created_at=NEW.updated_at) BEGIN
 INSERT INTO audit_log(actor_id,action,entity,entity_id,before_json,after_json,created_at)
 SELECT c.actor_id,'correct',c.entity,c.entity_id,NULL,
 json_set(json_object(
 'date',NEW.date,'start',NEW.start_minute,'duration',NEW.duration,'resourceType',NEW.resource_type,
 'resourceId',NEW.resource_id,'bed',NEW.bed,'title',NEW.title,'note',NEW.note,
 'blocksAvailability',NEW.blocks_availability,'version',NEW.version,'deletedAt',NEW.deleted_at),'$.reason',c.reason,'$.operation','create'),c.created_at
 FROM calendar_correction_context c WHERE c.entity='calendar_blocks' AND c.entity_id=NEW.id AND c.version=NEW.version
   AND c.actor_id=NEW.updated_by AND c.created_at=NEW.updated_at;
 DELETE FROM calendar_correction_context WHERE (entity,entity_id,version) IN (
  SELECT c.entity,c.entity_id,c.version FROM calendar_correction_context c WHERE c.entity='calendar_blocks' AND c.entity_id=NEW.id AND c.version=NEW.version
   AND c.actor_id=NEW.updated_by AND c.created_at=NEW.updated_at
 );
END;

DROP TRIGGER IF EXISTS appointment_validate_update;

CREATE TRIGGER IF NOT EXISTS appointment_validate_update
BEFORE UPDATE ON appointments BEGIN
 SELECT RAISE(ABORT,'room_capacity') WHERE NEW.bed>=(SELECT capacity FROM rooms WHERE id=NEW.room_id);
 SELECT RAISE(ABORT,'created_at_immutable') WHERE NEW.created_at!=OLD.created_at;
 SELECT RAISE(ABORT,'therapist_unavailable') WHERE NEW.status NOT IN ('cancelled','no_show')
 AND (NEW.date IS NOT OLD.date OR NEW.start_minute IS NOT OLD.start_minute OR NEW.duration IS NOT OLD.duration OR NEW.therapist_id IS NOT OLD.therapist_id OR NEW.room_id IS NOT OLD.room_id OR NEW.bed IS NOT OLD.bed OR OLD.status IN ('cancelled','no_show'))
 AND NOT EXISTS (SELECT 1 FROM calendar_correction_context c WHERE c.entity='appointment' AND c.entity_id=NEW.id AND c.version=NEW.version
   AND c.actor_id=NEW.updated_by AND c.created_at=NEW.updated_at AND NEW.date<c.today) AND EXISTS (
  SELECT 1 FROM therapists t WHERE t.id=NEW.therapist_id AND (
   t.active=0 OR json_extract(t.weekly_json,'$['||strftime('%w',NEW.date)||'].enabled')!=1
   OR NEW.start_minute<json_extract(t.weekly_json,'$['||strftime('%w',NEW.date)||'].start')
   OR NEW.start_minute+NEW.duration>json_extract(t.weekly_json,'$['||strftime('%w',NEW.date)||'].end')
   OR EXISTS(SELECT 1 FROM json_each(t.time_off_json) WHERE value=NEW.date)
  )
 );
END;

DROP TRIGGER IF EXISTS appointment_calendar_block_update;

CREATE TRIGGER IF NOT EXISTS appointment_calendar_block_update
BEFORE UPDATE ON appointments WHEN NEW.status NOT IN ('cancelled','no_show') AND (NEW.date IS NOT OLD.date OR NEW.start_minute IS NOT OLD.start_minute OR NEW.duration IS NOT OLD.duration OR NEW.therapist_id IS NOT OLD.therapist_id OR NEW.room_id IS NOT OLD.room_id OR NEW.bed IS NOT OLD.bed OR OLD.status IN ('cancelled','no_show')) BEGIN
 SELECT RAISE(ABORT,'calendar_block_conflict') WHERE NOT EXISTS (SELECT 1 FROM calendar_correction_context c WHERE c.entity='appointment' AND c.entity_id=NEW.id AND c.version=NEW.version
   AND c.actor_id=NEW.updated_by AND c.created_at=NEW.updated_at AND NEW.date<c.today) AND EXISTS (
  SELECT 1 FROM calendar_blocks b WHERE b.deleted_at IS NULL AND b.blocks_availability=1
  AND b.date=NEW.date AND b.start_minute<NEW.start_minute+NEW.duration AND b.start_minute+b.duration>NEW.start_minute AND ((b.resource_type='therapist' AND b.resource_id=NEW.therapist_id) OR (b.resource_type='room' AND b.resource_id=NEW.room_id AND (b.bed IS NULL OR b.bed=NEW.bed)))
 );
END;

DROP TRIGGER IF EXISTS calendar_block_validate_update;

CREATE TRIGGER IF NOT EXISTS calendar_block_validate_update
BEFORE UPDATE ON calendar_blocks WHEN NEW.deleted_at IS NULL BEGIN
 SELECT RAISE(ABORT,'calendar_block_resource') WHERE (NEW.resource_type='therapist' AND NOT EXISTS(SELECT 1 FROM therapists WHERE id=NEW.resource_id)) OR (NEW.resource_type='room' AND NOT EXISTS(SELECT 1 FROM rooms WHERE id=NEW.resource_id));
 SELECT RAISE(ABORT,'room_capacity') WHERE NEW.resource_type='room' AND NEW.bed IS NOT NULL AND NEW.bed>=(SELECT capacity FROM rooms WHERE id=NEW.resource_id);
 SELECT RAISE(ABORT,'calendar_block_conflict') WHERE NEW.blocks_availability=1 AND (NEW.date IS NOT OLD.date OR NEW.start_minute IS NOT OLD.start_minute OR NEW.duration IS NOT OLD.duration OR NEW.resource_type IS NOT OLD.resource_type OR NEW.resource_id IS NOT OLD.resource_id OR NEW.bed IS NOT OLD.bed OR NEW.blocks_availability IS NOT OLD.blocks_availability) AND NOT EXISTS (SELECT 1 FROM calendar_correction_context c WHERE c.entity='calendar_blocks' AND c.entity_id=NEW.id AND c.version=NEW.version
   AND c.actor_id=NEW.updated_by AND c.created_at=NEW.updated_at AND NEW.date<c.today) AND EXISTS (
  SELECT 1 FROM appointments a WHERE a.status NOT IN ('cancelled','no_show')
  AND a.date=NEW.date AND a.start_minute<NEW.start_minute+NEW.duration AND a.start_minute+a.duration>NEW.start_minute AND ((NEW.resource_type='therapist' AND NEW.resource_id=a.therapist_id) OR (NEW.resource_type='room' AND NEW.resource_id=a.room_id AND (NEW.bed IS NULL OR NEW.bed=a.bed)))
 );
 SELECT RAISE(ABORT,'calendar_block_conflict') WHERE NEW.blocks_availability=1 AND (NEW.date IS NOT OLD.date OR NEW.start_minute IS NOT OLD.start_minute OR NEW.duration IS NOT OLD.duration OR NEW.resource_type IS NOT OLD.resource_type OR NEW.resource_id IS NOT OLD.resource_id OR NEW.bed IS NOT OLD.bed OR NEW.blocks_availability IS NOT OLD.blocks_availability) AND NOT EXISTS (SELECT 1 FROM calendar_correction_context c WHERE c.entity='calendar_blocks' AND c.entity_id=NEW.id AND c.version=NEW.version
   AND c.actor_id=NEW.updated_by AND c.created_at=NEW.updated_at AND NEW.date<c.today) AND EXISTS (
  SELECT 1 FROM calendar_blocks b WHERE b.id!=NEW.id AND b.deleted_at IS NULL AND b.blocks_availability=1
  AND b.date=NEW.date AND b.start_minute<NEW.start_minute+NEW.duration AND b.start_minute+b.duration>NEW.start_minute AND b.resource_type=NEW.resource_type AND b.resource_id=NEW.resource_id
  AND (NEW.resource_type='therapist' OR b.bed IS NULL OR NEW.bed IS NULL OR b.bed=NEW.bed)
 );
END;

CREATE TRIGGER IF NOT EXISTS calendar_correction_appointment_update
AFTER UPDATE ON appointments WHEN EXISTS (SELECT 1 FROM calendar_correction_context c WHERE c.entity='appointment' AND c.entity_id=NEW.id AND c.version=NEW.version
   AND c.actor_id=NEW.updated_by AND c.created_at=NEW.updated_at) BEGIN
 INSERT INTO audit_log(actor_id,action,entity,entity_id,before_json,after_json,created_at)
 SELECT c.actor_id,'correct',c.entity,c.entity_id,json_object(
 'date',OLD.date,'start',OLD.start_minute,'duration',OLD.duration,'therapist',OLD.therapist_id,
 'room',OLD.room_id,'bed',OLD.bed,'client',OLD.client_id,'service',OLD.service_name,
 'serviceId',OLD.service_id,'status',OLD.status,'requested',OLD.requested_therapist_id,
 'gross',OLD.gross_cents,'net',OLD.net_cents,'note',OLD.note,'version',OLD.version,
 'cancelledAt',OLD.cancelled_at),
 json_set(json_object(
 'date',NEW.date,'start',NEW.start_minute,'duration',NEW.duration,'therapist',NEW.therapist_id,
 'room',NEW.room_id,'bed',NEW.bed,'client',NEW.client_id,'service',NEW.service_name,
 'serviceId',NEW.service_id,'status',NEW.status,'requested',NEW.requested_therapist_id,
 'gross',NEW.gross_cents,'net',NEW.net_cents,'note',NEW.note,'version',NEW.version,
 'cancelledAt',NEW.cancelled_at),'$.reason',c.reason,'$.operation','update'),c.created_at
 FROM calendar_correction_context c WHERE c.entity='appointment' AND c.entity_id=NEW.id AND c.version=NEW.version
   AND c.actor_id=NEW.updated_by AND c.created_at=NEW.updated_at;
 DELETE FROM calendar_correction_context WHERE (entity,entity_id,version) IN (
  SELECT c.entity,c.entity_id,c.version FROM calendar_correction_context c WHERE c.entity='appointment' AND c.entity_id=NEW.id AND c.version=NEW.version
   AND c.actor_id=NEW.updated_by AND c.created_at=NEW.updated_at
 );
END;

CREATE TRIGGER IF NOT EXISTS calendar_correction_calendar_blocks_update
AFTER UPDATE ON calendar_blocks WHEN EXISTS (SELECT 1 FROM calendar_correction_context c WHERE c.entity='calendar_blocks' AND c.entity_id=NEW.id AND c.version=NEW.version
   AND c.actor_id=NEW.updated_by AND c.created_at=NEW.updated_at) BEGIN
 INSERT INTO audit_log(actor_id,action,entity,entity_id,before_json,after_json,created_at)
 SELECT c.actor_id,'correct',c.entity,c.entity_id,json_object(
 'date',OLD.date,'start',OLD.start_minute,'duration',OLD.duration,'resourceType',OLD.resource_type,
 'resourceId',OLD.resource_id,'bed',OLD.bed,'title',OLD.title,'note',OLD.note,
 'blocksAvailability',OLD.blocks_availability,'version',OLD.version,'deletedAt',OLD.deleted_at),
 json_set(json_object(
 'date',NEW.date,'start',NEW.start_minute,'duration',NEW.duration,'resourceType',NEW.resource_type,
 'resourceId',NEW.resource_id,'bed',NEW.bed,'title',NEW.title,'note',NEW.note,
 'blocksAvailability',NEW.blocks_availability,'version',NEW.version,'deletedAt',NEW.deleted_at),'$.reason',c.reason,'$.operation',CASE WHEN NEW.deleted_at IS NOT NULL THEN 'delete' ELSE 'update' END),c.created_at
 FROM calendar_correction_context c WHERE c.entity='calendar_blocks' AND c.entity_id=NEW.id AND c.version=NEW.version
   AND c.actor_id=NEW.updated_by AND c.created_at=NEW.updated_at;
 DELETE FROM calendar_correction_context WHERE (entity,entity_id,version) IN (
  SELECT c.entity,c.entity_id,c.version FROM calendar_correction_context c WHERE c.entity='calendar_blocks' AND c.entity_id=NEW.id AND c.version=NEW.version
   AND c.actor_id=NEW.updated_by AND c.created_at=NEW.updated_at
 );
END;
