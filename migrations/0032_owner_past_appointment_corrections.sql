CREATE TABLE IF NOT EXISTS appointment_owner_corrections (
 appointment_id TEXT NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
 mutation_id TEXT PRIMARY KEY,
 belgrade_today TEXT NOT NULL
);

DROP TRIGGER IF EXISTS appointment_validate_update;

CREATE TRIGGER appointment_validate_update BEFORE UPDATE ON appointments BEGIN
 SELECT RAISE(ABORT,'room_capacity') WHERE NEW.bed >= (SELECT capacity FROM rooms WHERE id=NEW.room_id);
 SELECT RAISE(ABORT,'created_at_immutable') WHERE NEW.created_at!=OLD.created_at;
 SELECT RAISE(ABORT,'therapist_unavailable') WHERE NEW.status NOT IN ('cancelled','no_show') AND NOT EXISTS(SELECT 1 FROM appointment_owner_corrections c
 JOIN users u ON u.id=NEW.updated_by
 WHERE c.appointment_id=OLD.id AND c.mutation_id=NEW.mutation_id
 AND OLD.date<c.belgrade_today AND NEW.date<c.belgrade_today AND u.role='owner' AND u.active=1) AND EXISTS (
  SELECT 1 FROM therapists t WHERE t.id=NEW.therapist_id AND (
   t.active=0 OR json_extract(t.weekly_json,'$['||strftime('%w',NEW.date)||'].enabled')!=1
   OR NEW.start_minute<json_extract(t.weekly_json,'$['||strftime('%w',NEW.date)||'].start')
   OR NEW.start_minute+NEW.duration>json_extract(t.weekly_json,'$['||strftime('%w',NEW.date)||'].end')
   OR EXISTS(SELECT 1 FROM json_each(t.time_off_json) WHERE value=NEW.date)
  )
 );
END;
