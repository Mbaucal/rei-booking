// Additive schema; keep synchronized with 0011_calendar_blocks.sql.
const blockJSON = (row) =>
  `json_object('date',${row}.date,'start',${row}.start_minute,'duration',${row}.duration,'resourceType',${row}.resource_type,'resourceId',${row}.resource_id,'bed',${row}.bed,'title',${row}.title,'note',${row}.note,'blocksAvailability',${row}.blocks_availability,'version',${row}.version,'deletedAt',${row}.deleted_at)`;
const resourceMatch = (block, appointment) =>
  `((${block}.resource_type='therapist' AND ${block}.resource_id=${appointment}.therapist_id) OR (${block}.resource_type='room' AND ${block}.resource_id=${appointment}.room_id AND (${block}.bed IS NULL OR ${block}.bed=${appointment}.bed)))`;
export const CALENDAR_BLOCK_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS calendar_blocks (
 id TEXT PRIMARY KEY,
 date TEXT NOT NULL,
 start_minute INTEGER NOT NULL CHECK(typeof(start_minute)='integer' AND start_minute>=0 AND start_minute<1440 AND start_minute%5=0),
 duration INTEGER NOT NULL CHECK(typeof(duration)='integer' AND duration>=5 AND duration%5=0 AND start_minute+duration<=1440),
 resource_type TEXT NOT NULL CHECK(resource_type IN ('therapist','room')),
 resource_id TEXT NOT NULL,
 bed INTEGER CHECK(bed IS NULL OR (typeof(bed)='integer' AND bed BETWEEN 0 AND 1)),
 title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 120),
 note TEXT NOT NULL DEFAULT '' CHECK(length(note)<=2000),
 blocks_availability INTEGER NOT NULL CHECK(blocks_availability IN (0,1)),
 version INTEGER NOT NULL DEFAULT 1 CHECK(typeof(version)='integer' AND version>0),
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 updated_by TEXT NOT NULL REFERENCES users(id),
 deleted_at TEXT,
 CHECK(resource_type!='therapist' OR bed IS NULL)
)`,
  `CREATE INDEX IF NOT EXISTS calendar_blocks_active_resource ON calendar_blocks(date,resource_type,resource_id,start_minute) WHERE deleted_at IS NULL`,
  ...["INSERT", "UPDATE"].map(
    (
      op,
    ) => `CREATE TRIGGER IF NOT EXISTS calendar_block_validate_${op.toLowerCase()} BEFORE ${op} ON calendar_blocks WHEN NEW.deleted_at IS NULL BEGIN
 SELECT RAISE(ABORT,'calendar_block_resource') WHERE (NEW.resource_type='therapist' AND NOT EXISTS(SELECT 1 FROM therapists WHERE id=NEW.resource_id)) OR (NEW.resource_type='room' AND NOT EXISTS(SELECT 1 FROM rooms WHERE id=NEW.resource_id));
 SELECT RAISE(ABORT,'room_capacity') WHERE NEW.resource_type='room' AND NEW.bed IS NOT NULL AND NEW.bed>=(SELECT capacity FROM rooms WHERE id=NEW.resource_id);
 SELECT RAISE(ABORT,'calendar_block_conflict') WHERE NEW.blocks_availability=1 AND EXISTS(SELECT 1 FROM appointments a WHERE a.date=NEW.date AND a.status NOT IN ('cancelled','no_show') AND a.start_minute<NEW.start_minute+NEW.duration AND a.start_minute+a.duration>NEW.start_minute AND ${resourceMatch("NEW", "a")});
 SELECT RAISE(ABORT,'calendar_block_conflict') WHERE NEW.blocks_availability=1 AND EXISTS(SELECT 1 FROM calendar_blocks b WHERE b.id!=NEW.id AND b.deleted_at IS NULL AND b.blocks_availability=1 AND b.date=NEW.date AND b.start_minute<NEW.start_minute+NEW.duration AND b.start_minute+b.duration>NEW.start_minute AND b.resource_type=NEW.resource_type AND b.resource_id=NEW.resource_id AND (NEW.resource_type='therapist' OR b.bed IS NULL OR NEW.bed IS NULL OR b.bed=NEW.bed));
END`,
  ),
  `CREATE TRIGGER IF NOT EXISTS calendar_block_immutable BEFORE UPDATE ON calendar_blocks BEGIN
 SELECT RAISE(ABORT,'calendar_block_deleted') WHERE OLD.deleted_at IS NOT NULL;
 SELECT RAISE(ABORT,'calendar_block_immutable') WHERE NEW.id!=OLD.id OR NEW.created_at!=OLD.created_at;
END`,
  ...["INSERT", "UPDATE"].map(
    (
      op,
    ) => `CREATE TRIGGER IF NOT EXISTS appointment_calendar_block_${op.toLowerCase()} BEFORE ${op} ON appointments WHEN NEW.status NOT IN ('cancelled','no_show') BEGIN
 SELECT RAISE(ABORT,'calendar_block_conflict') WHERE EXISTS(SELECT 1 FROM calendar_blocks b WHERE b.deleted_at IS NULL AND b.blocks_availability=1 AND b.date=NEW.date AND b.start_minute<NEW.start_minute+NEW.duration AND b.start_minute+b.duration>NEW.start_minute AND ${resourceMatch("b", "NEW")});
END`,
  ),
  `CREATE TRIGGER IF NOT EXISTS calendar_block_audit_insert AFTER INSERT ON calendar_blocks BEGIN
 INSERT INTO audit_log(actor_id,action,entity,entity_id,after_json,created_at) VALUES(NEW.updated_by,'create','calendar_blocks',NEW.id,${blockJSON("NEW")},NEW.updated_at);
END`,
  `CREATE TRIGGER IF NOT EXISTS calendar_block_audit_update AFTER UPDATE ON calendar_blocks BEGIN
 INSERT INTO audit_log(actor_id,action,entity,entity_id,before_json,after_json,created_at) VALUES(NEW.updated_by,CASE WHEN NEW.deleted_at IS NOT NULL THEN 'delete' ELSE 'update' END,'calendar_blocks',NEW.id,${blockJSON("OLD")},${blockJSON("NEW")},NEW.updated_at);
END`,
];

const initialized = new WeakMap();
export async function ensureCalendarBlockSchema(db) {
  let pending = initialized.get(db);
  if (!pending) {
    pending = db
      .batch(CALENDAR_BLOCK_SCHEMA.map((sql) => db.prepare(sql)))
      .catch((error) => {
        initialized.delete(db);
        throw error;
      });
    initialized.set(db, pending);
  }
  await pending;
}

// Keep synchronized with 0032_owner_past_appointment_corrections.sql.
// Current staff availability may differ from the schedule that existed on a past date.
// Dated blocks and slot conflicts still have their own constraints.
const OWNER_PAST_CORRECTION_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS appointment_owner_corrections (
 appointment_id TEXT NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
 mutation_id TEXT PRIMARY KEY,
 belgrade_today TEXT NOT NULL
)`,
  `DROP TRIGGER IF EXISTS appointment_validate_update`,
  `CREATE TRIGGER appointment_validate_update BEFORE UPDATE ON appointments BEGIN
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
END`,
];

const pastCorrectionInitialized = new WeakMap();
export async function ensureOwnerPastCorrectionSchema(db) {
  let pending = pastCorrectionInitialized.get(db);
  if (!pending) {
    pending = db
      .batch(OWNER_PAST_CORRECTION_SCHEMA.map((sql) => db.prepare(sql)))
      .catch((error) => {
        pastCorrectionInitialized.delete(db);
        throw error;
      });
    pastCorrectionInitialized.set(db, pending);
  }
  await pending;
}
