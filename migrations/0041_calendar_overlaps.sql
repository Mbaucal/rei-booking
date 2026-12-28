DROP TRIGGER IF EXISTS appointment_slots_insert;

CREATE TRIGGER appointment_slots_insert AFTER INSERT ON appointments BEGIN
 SELECT RAISE(ABORT,'booking_slots.taken') WHERE NEW.status NOT IN ('cancelled','no_show') AND EXISTS (
  SELECT 1 FROM appointments a WHERE a.id!=NEW.id AND a.status NOT IN ('cancelled','no_show')
  AND a.date=NEW.date AND a.start_minute<NEW.start_minute+NEW.duration AND a.start_minute+a.duration>NEW.start_minute
  AND ((a.therapist_id=NEW.therapist_id)
   OR (a.room_id=NEW.room_id AND a.bed=NEW.bed))
  AND (NOT EXISTS(SELECT 1 FROM account_permissions p JOIN users u ON u.id=p.user_id
    WHERE p.user_id=NEW.updated_by AND p.starred_only=1 AND u.role='reception')
   OR EXISTS(SELECT 1 FROM starred_appointments WHERE item_id=a.id))
 );
 INSERT OR IGNORE INTO booking_slots
 WITH RECURSIVE minutes(m) AS (SELECT NEW.start_minute UNION ALL SELECT m+5 FROM minutes WHERE m+5<NEW.start_minute+NEW.duration)
 SELECT NEW.id,NEW.therapist_id,NEW.date,m,NEW.room_id,NEW.bed FROM minutes WHERE NEW.status NOT IN ('cancelled','no_show');
 INSERT INTO audit_log(actor_id,action,entity,entity_id,after_json,created_at)
 VALUES(NEW.updated_by,'create','appointment',NEW.id,json_object('date',NEW.date,'start',NEW.start_minute,'duration',NEW.duration,'therapist',NEW.therapist_id,'room',NEW.room_id,'bed',NEW.bed,'client',NEW.client_id,'service',NEW.service_name,'status',NEW.status,'requested',NEW.requested_therapist_id,'gross',NEW.gross_cents,'net',NEW.net_cents,'version',NEW.version),NEW.updated_at);
END;

DROP TRIGGER IF EXISTS appointment_calendar_block_insert;

CREATE TRIGGER appointment_calendar_block_insert
BEFORE INSERT ON appointments WHEN NEW.status NOT IN ('cancelled','no_show') BEGIN
 SELECT RAISE(ABORT,'calendar_block_conflict') WHERE NOT EXISTS (SELECT 1 FROM calendar_correction_context c WHERE c.entity='appointment' AND c.entity_id=NEW.id AND c.version=NEW.version
   AND c.actor_id=NEW.updated_by AND c.created_at=NEW.updated_at AND NEW.date<c.today) AND EXISTS (
  SELECT 1 FROM calendar_blocks b WHERE b.deleted_at IS NULL AND b.blocks_availability=1
  AND b.date=NEW.date AND b.start_minute<NEW.start_minute+NEW.duration AND b.start_minute+b.duration>NEW.start_minute AND ((b.resource_type='therapist' AND b.resource_id=NEW.therapist_id) OR (b.resource_type='room' AND b.resource_id=NEW.room_id AND (b.bed IS NULL OR b.bed=NEW.bed)))
  AND (NOT EXISTS(SELECT 1 FROM account_permissions p JOIN users u ON u.id=p.user_id
    WHERE p.user_id=NEW.updated_by AND p.starred_only=1 AND u.role='reception')
   OR EXISTS(SELECT 1 FROM starred_calendar_blocks WHERE item_id=b.id))
 );
END;

DROP TRIGGER IF EXISTS calendar_block_validate_insert;

CREATE TRIGGER calendar_block_validate_insert
BEFORE INSERT ON calendar_blocks WHEN NEW.deleted_at IS NULL BEGIN
 SELECT RAISE(ABORT,'calendar_block_resource') WHERE (NEW.resource_type='therapist' AND NOT EXISTS(SELECT 1 FROM therapists WHERE id=NEW.resource_id)) OR (NEW.resource_type='room' AND NOT EXISTS(SELECT 1 FROM rooms WHERE id=NEW.resource_id));
 SELECT RAISE(ABORT,'room_capacity') WHERE NEW.resource_type='room' AND NEW.bed IS NOT NULL AND NEW.bed>=(SELECT capacity FROM rooms WHERE id=NEW.resource_id);
 SELECT RAISE(ABORT,'calendar_block_conflict') WHERE NEW.blocks_availability=1 AND NOT EXISTS (SELECT 1 FROM calendar_correction_context c WHERE c.entity='calendar_blocks' AND c.entity_id=NEW.id AND c.version=NEW.version
   AND c.actor_id=NEW.updated_by AND c.created_at=NEW.updated_at AND NEW.date<c.today) AND EXISTS (
  SELECT 1 FROM appointments a WHERE a.status NOT IN ('cancelled','no_show')
  AND a.date=NEW.date AND a.start_minute<NEW.start_minute+NEW.duration AND a.start_minute+a.duration>NEW.start_minute AND ((NEW.resource_type='therapist' AND NEW.resource_id=a.therapist_id) OR (NEW.resource_type='room' AND NEW.resource_id=a.room_id AND (NEW.bed IS NULL OR NEW.bed=a.bed)))
  AND (NOT EXISTS(SELECT 1 FROM account_permissions p JOIN users u ON u.id=p.user_id
    WHERE p.user_id=NEW.updated_by AND p.starred_only=1 AND u.role='reception')
   OR EXISTS(SELECT 1 FROM starred_appointments WHERE item_id=a.id))
 );
 SELECT RAISE(ABORT,'calendar_block_conflict') WHERE NEW.blocks_availability=1 AND NOT EXISTS (SELECT 1 FROM calendar_correction_context c WHERE c.entity='calendar_blocks' AND c.entity_id=NEW.id AND c.version=NEW.version
   AND c.actor_id=NEW.updated_by AND c.created_at=NEW.updated_at AND NEW.date<c.today) AND EXISTS (
  SELECT 1 FROM calendar_blocks b WHERE b.id!=NEW.id AND b.deleted_at IS NULL AND b.blocks_availability=1
  AND b.date=NEW.date AND b.start_minute<NEW.start_minute+NEW.duration AND b.start_minute+b.duration>NEW.start_minute AND b.resource_type=NEW.resource_type AND b.resource_id=NEW.resource_id
  AND (NEW.resource_type='therapist' OR b.bed IS NULL OR NEW.bed IS NULL OR b.bed=NEW.bed)
  AND (NOT EXISTS(SELECT 1 FROM account_permissions p JOIN users u ON u.id=p.user_id
    WHERE p.user_id=NEW.updated_by AND p.starred_only=1 AND u.role='reception')
   OR EXISTS(SELECT 1 FROM starred_calendar_blocks WHERE item_id=b.id))
 );
END;

DROP TRIGGER IF EXISTS appointment_slots_update;

CREATE TRIGGER appointment_slots_update AFTER UPDATE ON appointments BEGIN
 SELECT RAISE(ABORT,'booking_slots.taken') WHERE NEW.status NOT IN ('cancelled','no_show') AND EXISTS (
  SELECT 1 FROM appointments a WHERE a.id!=NEW.id AND a.status NOT IN ('cancelled','no_show')
  AND a.date=NEW.date AND a.start_minute<NEW.start_minute+NEW.duration AND a.start_minute+a.duration>NEW.start_minute
  AND ((a.therapist_id=NEW.therapist_id AND NOT (OLD.status NOT IN ('cancelled','no_show') AND a.date=OLD.date AND a.start_minute<OLD.start_minute+OLD.duration AND a.start_minute+a.duration>OLD.start_minute AND a.therapist_id=OLD.therapist_id))
   OR (a.room_id=NEW.room_id AND a.bed=NEW.bed AND NOT (OLD.status NOT IN ('cancelled','no_show') AND a.date=OLD.date AND a.start_minute<OLD.start_minute+OLD.duration AND a.start_minute+a.duration>OLD.start_minute AND a.room_id=OLD.room_id AND a.bed=OLD.bed)))
  AND (NOT EXISTS(SELECT 1 FROM account_permissions p JOIN users u ON u.id=p.user_id
    WHERE p.user_id=NEW.updated_by AND p.starred_only=1 AND u.role='reception')
   OR EXISTS(SELECT 1 FROM starred_appointments WHERE item_id=a.id))
 );
 DELETE FROM booking_slots WHERE appointment_id=OLD.id;
 INSERT OR IGNORE INTO booking_slots
 WITH RECURSIVE minutes(m) AS (SELECT NEW.start_minute UNION ALL SELECT m+5 FROM minutes WHERE m+5<NEW.start_minute+NEW.duration)
 SELECT NEW.id,NEW.therapist_id,NEW.date,m,NEW.room_id,NEW.bed FROM minutes WHERE NEW.status NOT IN ('cancelled','no_show');
 INSERT INTO audit_log(actor_id,action,entity,entity_id,before_json,after_json,created_at)
 VALUES(NEW.updated_by,'update','appointment',NEW.id,json_object('date',OLD.date,'start',OLD.start_minute,'duration',OLD.duration,'therapist',OLD.therapist_id,'room',OLD.room_id,'bed',OLD.bed,'client',OLD.client_id,'service',OLD.service_name,'status',OLD.status,'requested',OLD.requested_therapist_id,'gross',OLD.gross_cents,'net',OLD.net_cents,'version',OLD.version),json_object('date',NEW.date,'start',NEW.start_minute,'duration',NEW.duration,'therapist',NEW.therapist_id,'room',NEW.room_id,'bed',NEW.bed,'client',NEW.client_id,'service',NEW.service_name,'status',NEW.status,'requested',NEW.requested_therapist_id,'gross',NEW.gross_cents,'net',NEW.net_cents,'version',NEW.version),NEW.updated_at);
END;

DROP TRIGGER IF EXISTS appointment_calendar_block_update;

CREATE TRIGGER appointment_calendar_block_update
BEFORE UPDATE ON appointments WHEN NEW.status NOT IN ('cancelled','no_show') AND (NEW.date IS NOT OLD.date OR NEW.start_minute IS NOT OLD.start_minute OR NEW.duration IS NOT OLD.duration OR NEW.therapist_id IS NOT OLD.therapist_id OR NEW.room_id IS NOT OLD.room_id OR NEW.bed IS NOT OLD.bed OR OLD.status IN ('cancelled','no_show')) BEGIN
 SELECT RAISE(ABORT,'calendar_block_conflict') WHERE NOT EXISTS (SELECT 1 FROM calendar_correction_context c WHERE c.entity='appointment' AND c.entity_id=NEW.id AND c.version=NEW.version
   AND c.actor_id=NEW.updated_by AND c.created_at=NEW.updated_at AND NEW.date<c.today) AND EXISTS (
  SELECT 1 FROM calendar_blocks b WHERE b.deleted_at IS NULL AND b.blocks_availability=1
  AND b.date=NEW.date AND b.start_minute<NEW.start_minute+NEW.duration AND b.start_minute+b.duration>NEW.start_minute AND ((b.resource_type='therapist' AND b.resource_id=NEW.therapist_id) OR (b.resource_type='room' AND b.resource_id=NEW.room_id AND (b.bed IS NULL OR b.bed=NEW.bed)))
  AND NOT (OLD.status NOT IN ('cancelled','no_show') AND b.date=OLD.date AND b.start_minute<OLD.start_minute+OLD.duration AND b.start_minute+b.duration>OLD.start_minute AND ((b.resource_type='therapist' AND b.resource_id=OLD.therapist_id) OR (b.resource_type='room' AND b.resource_id=OLD.room_id AND (b.bed IS NULL OR b.bed=OLD.bed))))
  AND (NOT EXISTS(SELECT 1 FROM account_permissions p JOIN users u ON u.id=p.user_id
    WHERE p.user_id=NEW.updated_by AND p.starred_only=1 AND u.role='reception')
   OR EXISTS(SELECT 1 FROM starred_calendar_blocks WHERE item_id=b.id))
 );
END;

DROP TRIGGER IF EXISTS calendar_block_validate_update;

CREATE TRIGGER calendar_block_validate_update
BEFORE UPDATE ON calendar_blocks WHEN NEW.deleted_at IS NULL BEGIN
 SELECT RAISE(ABORT,'calendar_block_resource') WHERE (NEW.resource_type='therapist' AND NOT EXISTS(SELECT 1 FROM therapists WHERE id=NEW.resource_id)) OR (NEW.resource_type='room' AND NOT EXISTS(SELECT 1 FROM rooms WHERE id=NEW.resource_id));
 SELECT RAISE(ABORT,'room_capacity') WHERE NEW.resource_type='room' AND NEW.bed IS NOT NULL AND NEW.bed>=(SELECT capacity FROM rooms WHERE id=NEW.resource_id);
 SELECT RAISE(ABORT,'calendar_block_conflict') WHERE NEW.blocks_availability=1 AND (NEW.date IS NOT OLD.date OR NEW.start_minute IS NOT OLD.start_minute OR NEW.duration IS NOT OLD.duration OR NEW.resource_type IS NOT OLD.resource_type OR NEW.resource_id IS NOT OLD.resource_id OR NEW.bed IS NOT OLD.bed OR NEW.blocks_availability IS NOT OLD.blocks_availability) AND NOT EXISTS (SELECT 1 FROM calendar_correction_context c WHERE c.entity='calendar_blocks' AND c.entity_id=NEW.id AND c.version=NEW.version
   AND c.actor_id=NEW.updated_by AND c.created_at=NEW.updated_at AND NEW.date<c.today) AND EXISTS (
  SELECT 1 FROM appointments a WHERE a.status NOT IN ('cancelled','no_show')
  AND a.date=NEW.date AND a.start_minute<NEW.start_minute+NEW.duration AND a.start_minute+a.duration>NEW.start_minute AND ((NEW.resource_type='therapist' AND NEW.resource_id=a.therapist_id) OR (NEW.resource_type='room' AND NEW.resource_id=a.room_id AND (NEW.bed IS NULL OR NEW.bed=a.bed)))
  AND NOT (OLD.blocks_availability=1 AND a.date=OLD.date AND a.start_minute<OLD.start_minute+OLD.duration AND a.start_minute+a.duration>OLD.start_minute AND ((OLD.resource_type='therapist' AND OLD.resource_id=a.therapist_id) OR (OLD.resource_type='room' AND OLD.resource_id=a.room_id AND (OLD.bed IS NULL OR OLD.bed=a.bed))))
  AND (NOT EXISTS(SELECT 1 FROM account_permissions p JOIN users u ON u.id=p.user_id
    WHERE p.user_id=NEW.updated_by AND p.starred_only=1 AND u.role='reception')
   OR EXISTS(SELECT 1 FROM starred_appointments WHERE item_id=a.id))
 );
 SELECT RAISE(ABORT,'calendar_block_conflict') WHERE NEW.blocks_availability=1 AND (NEW.date IS NOT OLD.date OR NEW.start_minute IS NOT OLD.start_minute OR NEW.duration IS NOT OLD.duration OR NEW.resource_type IS NOT OLD.resource_type OR NEW.resource_id IS NOT OLD.resource_id OR NEW.bed IS NOT OLD.bed OR NEW.blocks_availability IS NOT OLD.blocks_availability) AND NOT EXISTS (SELECT 1 FROM calendar_correction_context c WHERE c.entity='calendar_blocks' AND c.entity_id=NEW.id AND c.version=NEW.version
   AND c.actor_id=NEW.updated_by AND c.created_at=NEW.updated_at AND NEW.date<c.today) AND EXISTS (
  SELECT 1 FROM calendar_blocks b WHERE b.id!=NEW.id AND b.deleted_at IS NULL AND b.blocks_availability=1
  AND b.date=NEW.date AND b.start_minute<NEW.start_minute+NEW.duration AND b.start_minute+b.duration>NEW.start_minute AND b.resource_type=NEW.resource_type AND b.resource_id=NEW.resource_id
  AND (NEW.resource_type='therapist' OR b.bed IS NULL OR NEW.bed IS NULL OR b.bed=NEW.bed)
  AND NOT (OLD.blocks_availability=1 AND b.date=OLD.date AND b.start_minute<OLD.start_minute+OLD.duration AND b.start_minute+b.duration>OLD.start_minute AND b.resource_type=OLD.resource_type AND b.resource_id=OLD.resource_id
  AND (OLD.resource_type='therapist' OR b.bed IS NULL OR OLD.bed IS NULL OR b.bed=OLD.bed))
  AND (NOT EXISTS(SELECT 1 FROM account_permissions p JOIN users u ON u.id=p.user_id
    WHERE p.user_id=NEW.updated_by AND p.starred_only=1 AND u.role='reception')
   OR EXISTS(SELECT 1 FROM starred_calendar_blocks WHERE item_id=b.id))
 );
END;
