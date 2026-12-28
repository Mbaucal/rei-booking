import { ensureCalendarBlockSchema } from "./calendar-block-schema.mjs";
import { changeSchema, databaseObjects } from "./database-setup.mjs";

// Keep the runtime upgrade synchronized with 0020_calendar_corrections.sql.
// The context exists only inside the successful correction transaction. It
// gives availability triggers the same Belgrade day used by the API.
const contextMatch = (entity) =>
  `c.entity='${entity}' AND c.entity_id=NEW.id AND c.version=NEW.version
   AND c.actor_id=NEW.updated_by AND c.created_at=NEW.updated_at`;
const checkAvailability = (entity) =>
  `NOT EXISTS (SELECT 1 FROM calendar_correction_context c WHERE ${contextMatch(entity)} AND NEW.date<c.today)`;
const changed = (...fields) =>
  fields.map((field) => `NEW.${field} IS NOT OLD.${field}`).join(" OR ");
const appointmentSchedulingChanged = `(${changed(
  "date",
  "start_minute",
  "duration",
  "therapist_id",
  "room_id",
  "bed",
)} OR OLD.status IN ('cancelled','no_show'))`;
const blockSchedulingChanged = `(${changed(
  "date",
  "start_minute",
  "duration",
  "resource_type",
  "resource_id",
  "bed",
  "blocks_availability",
)})`;
const appointmentOccupies = "NEW.status NOT IN ('cancelled','no_show')";
const roomCapacity = (table) =>
  table === "appointments"
    ? "NEW.bed>=(SELECT capacity FROM rooms WHERE id=NEW.room_id)"
    : "NEW.resource_type='room' AND NEW.bed IS NOT NULL AND NEW.bed>=(SELECT capacity FROM rooms WHERE id=NEW.resource_id)";
export const resourceMatch = (block, appointment) =>
  `((${block}.resource_type='therapist' AND ${block}.resource_id=${appointment}.therapist_id) OR (${block}.resource_type='room' AND ${block}.resource_id=${appointment}.room_id AND (${block}.bed IS NULL OR ${block}.bed=${appointment}.bed)))`;
export const overlaps = (a, b) =>
  `${a}.date=${b}.date AND ${a}.start_minute<${b}.start_minute+${b}.duration AND ${a}.start_minute+${a}.duration>${b}.start_minute`;
const appointmentJSON = (row) => `json_object(
 'date',${row}.date,'start',${row}.start_minute,'duration',${row}.duration,'therapist',${row}.therapist_id,
 'room',${row}.room_id,'bed',${row}.bed,'client',${row}.client_id,'service',${row}.service_name,
 'serviceId',${row}.service_id,'status',${row}.status,'requested',${row}.requested_therapist_id,
 'gross',${row}.gross_cents,'net',${row}.net_cents,'note',${row}.note,'version',${row}.version,
 'cancelledAt',${row}.cancelled_at)`;
const blockJSON = (row) => `json_object(
 'date',${row}.date,'start',${row}.start_minute,'duration',${row}.duration,'resourceType',${row}.resource_type,
 'resourceId',${row}.resource_id,'bed',${row}.bed,'title',${row}.title,'note',${row}.note,
 'blocksAvailability',${row}.blocks_availability,'version',${row}.version,'deletedAt',${row}.deleted_at)`;
const appointmentValidate = (
  op,
) => `CREATE TRIGGER IF NOT EXISTS appointment_validate_${op.toLowerCase()}
BEFORE ${op} ON appointments BEGIN
 SELECT RAISE(ABORT,'room_capacity') WHERE ${roomCapacity("appointments")};${op === "UPDATE" ? "\n SELECT RAISE(ABORT,'created_at_immutable') WHERE NEW.created_at!=OLD.created_at;" : ""}
 SELECT RAISE(ABORT,'therapist_unavailable') WHERE ${appointmentOccupies}${op === "UPDATE" ? `\n AND ${appointmentSchedulingChanged}` : ""}
 AND ${checkAvailability("appointment")} AND EXISTS (
  SELECT 1 FROM therapists t WHERE t.id=NEW.therapist_id AND (
   t.active=0 OR json_extract(t.weekly_json,'$['||strftime('%w',NEW.date)||'].enabled')!=1
   OR NEW.start_minute<json_extract(t.weekly_json,'$['||strftime('%w',NEW.date)||'].start')
   OR NEW.start_minute+NEW.duration>json_extract(t.weekly_json,'$['||strftime('%w',NEW.date)||'].end')
   OR EXISTS(SELECT 1 FROM json_each(t.time_off_json) WHERE value=NEW.date)
  )
 );
END`;
// src/calendar-overlap-schema.mjs sets these two again, with one more condition on
// what stands in the way: `also(row, clash)`, for a booking `a` or blocked time `b`.
const nothingElse = () => "";
export const appointmentBlockValidate = (op, also = nothingElse) => {
  const clash = (booking) =>
    `${overlaps("b", booking)} AND ${resourceMatch("b", booking)}`;
  return `CREATE TRIGGER IF NOT EXISTS appointment_calendar_block_${op.toLowerCase()}
BEFORE ${op} ON appointments WHEN ${appointmentOccupies}${op === "UPDATE" ? ` AND ${appointmentSchedulingChanged}` : ""} BEGIN
 SELECT RAISE(ABORT,'calendar_block_conflict') WHERE ${checkAvailability("appointment")} AND EXISTS (
  SELECT 1 FROM calendar_blocks b WHERE b.deleted_at IS NULL AND b.blocks_availability=1
  AND ${clash("NEW")}${also("b", clash)}
 );
END`;
};
export const blockValidate = (op, also = nothingElse) => {
  const withBooking = (block) =>
      `${overlaps("a", block)} AND ${resourceMatch(block, "a")}`,
    withBlock = (block) =>
      `${overlaps("b", block)} AND b.resource_type=${block}.resource_type AND b.resource_id=${block}.resource_id
  AND (${block}.resource_type='therapist' OR b.bed IS NULL OR ${block}.bed IS NULL OR b.bed=${block}.bed)`;
  const applies = `NEW.blocks_availability=1${op === "UPDATE" ? ` AND ${blockSchedulingChanged}` : ""} AND ${checkAvailability("calendar_blocks")}`;
  return `CREATE TRIGGER IF NOT EXISTS calendar_block_validate_${op.toLowerCase()}
BEFORE ${op} ON calendar_blocks WHEN NEW.deleted_at IS NULL BEGIN
 SELECT RAISE(ABORT,'calendar_block_resource') WHERE (NEW.resource_type='therapist' AND NOT EXISTS(SELECT 1 FROM therapists WHERE id=NEW.resource_id)) OR (NEW.resource_type='room' AND NOT EXISTS(SELECT 1 FROM rooms WHERE id=NEW.resource_id));
 SELECT RAISE(ABORT,'room_capacity') WHERE ${roomCapacity("calendar_blocks")};
 SELECT RAISE(ABORT,'calendar_block_conflict') WHERE ${applies} AND EXISTS (
  SELECT 1 FROM appointments a WHERE a.status NOT IN ('cancelled','no_show')
  AND ${withBooking("NEW")}${also("a", withBooking)}
 );
 SELECT RAISE(ABORT,'calendar_block_conflict') WHERE ${applies} AND EXISTS (
  SELECT 1 FROM calendar_blocks b WHERE b.id!=NEW.id AND b.deleted_at IS NULL AND b.blocks_availability=1
  AND ${withBlock("NEW")}${also("b", withBlock)}
 );
END`;
};
const correctionAudit = (op, entity, table, snapshot) => {
  const match = contextMatch(entity);
  const operation =
    op === "INSERT"
      ? "'create'"
      : entity === "appointment"
        ? "'update'"
        : "CASE WHEN NEW.deleted_at IS NOT NULL THEN 'delete' ELSE 'update' END";
  return `CREATE TRIGGER IF NOT EXISTS calendar_correction_${entity}_${op.toLowerCase()}
AFTER ${op} ON ${table} WHEN EXISTS (SELECT 1 FROM calendar_correction_context c WHERE ${match}) BEGIN
 INSERT INTO audit_log(actor_id,action,entity,entity_id,before_json,after_json,created_at)
 SELECT c.actor_id,'correct',c.entity,c.entity_id,${op === "INSERT" ? "NULL" : snapshot("OLD")},
 json_set(${snapshot("NEW")},'$.reason',c.reason,'$.operation',${operation}),c.created_at
 FROM calendar_correction_context c WHERE ${match};
 DELETE FROM calendar_correction_context WHERE (entity,entity_id,version) IN (
  SELECT c.entity,c.entity_id,c.version FROM calendar_correction_context c WHERE ${match}
 );
END`;
};
export const CALENDAR_CORRECTION_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS calendar_correction_context (
 entity TEXT NOT NULL CHECK(entity IN ('appointment','calendar_blocks')),
 entity_id TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>0),
 actor_id TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL,
 today TEXT NOT NULL, reason TEXT NOT NULL CHECK(length(reason) BETWEEN 3 AND 500),
 PRIMARY KEY(entity,entity_id,version)
)`,
  `CREATE INDEX IF NOT EXISTS audit_calendar_corrections ON audit_log(entity,entity_id,id DESC) WHERE action='correct'`,
  ...["INSERT", "UPDATE"].flatMap((op) => [
    `DROP TRIGGER IF EXISTS appointment_validate_${op.toLowerCase()}`,
    appointmentValidate(op),
    `DROP TRIGGER IF EXISTS appointment_calendar_block_${op.toLowerCase()}`,
    appointmentBlockValidate(op),
    `DROP TRIGGER IF EXISTS calendar_block_validate_${op.toLowerCase()}`,
    blockValidate(op),
    correctionAudit(op, "appointment", "appointments", appointmentJSON),
    correctionAudit(op, "calendar_blocks", "calendar_blocks", blockJSON),
  ]),
];

const initialized = new WeakMap();
export async function ensureCalendarCorrectionSchema(db) {
  let pending = initialized.get(db);
  if (!pending) {
    pending = (async () => {
      await ensureCalendarBlockSchema(db);
      const objects = await databaseObjects(db);
      if (!objects.has("calendar_correction_context"))
        await changeSchema(db, CALENDAR_CORRECTION_SCHEMA);
    })().catch((error) => {
      initialized.delete(db);
      throw error;
    });
    initialized.set(db, pending);
  }
  await pending;
}
