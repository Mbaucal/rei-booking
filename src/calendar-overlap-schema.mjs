import { ensureAccountAccessSchema } from "./account-access-schema.mjs";
import {
  appointmentBlockValidate,
  blockValidate,
  ensureCalendarCorrectionSchema,
  overlaps,
} from "./calendar-corrections-schema.mjs";
import { applySchema } from "./database-setup.mjs";
import { ensureStarSchema } from "./star-schema.mjs";

// Keep synchronized with migrations/0041_calendar_overlaps.sql.
//
// A booking takes its therapist and its table, and blocked time takes a therapist
// or tables. Nobody puts anything on top of that, with two exceptions:
// - An account with “Starred only” is not stopped by what it does not see. Both
//   then stand side by side in the calendar of the salon, which sorts them out.
// - What overlaps already can still be changed, or neither of the two could be
//   confirmed, shortened or given to somebody else.
const occupies = (row) => `${row}.status NOT IN ('cancelled','no_show')`;
const stars = { a: "starred_appointments", b: "starred_calendar_blocks" };
const seenByWriter = (row) =>
  `(NOT EXISTS(SELECT 1 FROM account_permissions p JOIN users u ON u.id=p.user_id
    WHERE p.user_id=NEW.updated_by AND p.starred_only=1 AND u.role='reception')
   OR EXISTS(SELECT 1 FROM ${stars[row]} WHERE item_id=${row}.id))`;
const newlyInTheWay = (op, occupied) => (row, clash) =>
  `${op === "UPDATE" ? `\n  AND NOT (${occupied} AND ${clash("OLD")})` : ""}
  AND ${seenByWriter(row)}`;

const bookingJSON = (row) =>
  `json_object('date',${row}.date,'start',${row}.start_minute,'duration',${row}.duration,'therapist',${row}.therapist_id,'room',${row}.room_id,'bed',${row}.bed,'client',${row}.client_id,'service',${row}.service_name,'status',${row}.status,'requested',${row}.requested_therapist_id,'gross',${row}.gross_cents,'net',${row}.net_cents,'version',${row}.version)`;
// Every earlier release turns an error that names "booking_slots." into its own
// answer, so the check keeps that name. The table itself no longer decides: it has
// room for one booking at a time, and where two overlap it keeps the first.
const bookingSlots = (op) => {
  const update = op === "UPDATE",
    before = `${occupies("OLD")} AND ${overlaps("a", "OLD")}`,
    taken = (same) =>
      update
        ? `(${same("NEW")} AND NOT (${before} AND ${same("OLD")}))`
        : `(${same("NEW")})`;
  return `CREATE TRIGGER appointment_slots_${op.toLowerCase()} AFTER ${op} ON appointments BEGIN
 SELECT RAISE(ABORT,'booking_slots.taken') WHERE ${occupies("NEW")} AND EXISTS (
  SELECT 1 FROM appointments a WHERE a.id!=NEW.id AND ${occupies("a")}
  AND ${overlaps("a", "NEW")}
  AND (${taken((row) => `a.therapist_id=${row}.therapist_id`)}
   OR ${taken((row) => `a.room_id=${row}.room_id AND a.bed=${row}.bed`)})
  AND ${seenByWriter("a")}
 );${update ? "\n DELETE FROM booking_slots WHERE appointment_id=OLD.id;" : ""}
 INSERT OR IGNORE INTO booking_slots
 WITH RECURSIVE minutes(m) AS (SELECT NEW.start_minute UNION ALL SELECT m+5 FROM minutes WHERE m+5<NEW.start_minute+NEW.duration)
 SELECT NEW.id,NEW.therapist_id,NEW.date,m,NEW.room_id,NEW.bed FROM minutes WHERE ${occupies("NEW")};
 INSERT INTO audit_log(actor_id,action,entity,entity_id,${update ? "before_json," : ""}after_json,created_at)
 VALUES(NEW.updated_by,'${update ? "update" : "create"}','appointment',NEW.id,${update ? `${bookingJSON("OLD")},` : ""}${bookingJSON("NEW")},NEW.updated_at);
END`;
};

export const CALENDAR_OVERLAP_SCHEMA = ["INSERT", "UPDATE"].flatMap((op) =>
  [
    bookingSlots(op),
    appointmentBlockValidate(op, newlyInTheWay(op, occupies("OLD"))),
    blockValidate(op, newlyInTheWay(op, "OLD.blocks_availability=1")),
  ].flatMap((trigger) => {
    const sql = trigger.replace("IF NOT EXISTS ", ""),
      [, name] = /^CREATE TRIGGER (\w+)/.exec(sql);
    return [`DROP TRIGGER IF EXISTS ${name}`, sql];
  }),
);

const initialized = new WeakMap();
/** Everything that a booking or blocked time needs before it is written. */
export async function ensureCalendarOverlapSchema(db) {
  let pending = initialized.get(db);
  if (!pending) {
    pending = (async () => {
      await ensureCalendarCorrectionSchema(db);
      await ensureAccountAccessSchema(db);
      await ensureStarSchema(db);
      await applySchema(db, CALENDAR_OVERLAP_SCHEMA);
    })().catch((error) => {
      initialized.delete(db);
      throw error;
    });
    initialized.set(db, pending);
  }
  await pending;
}
