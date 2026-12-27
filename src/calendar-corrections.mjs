import { text } from "./domain.mjs";
import { belgradeToday } from "./reports.mjs";
import { fail, requireRole } from "./security.mjs";
import { applySchema } from "./database-setup.mjs";

const entities = {
  appointment: { table: "appointments", auditName: "appointment" },
  block: { table: "calendar_blocks", auditName: "calendar_blocks" },
};

// The table asks for a text, so a change saved without a reason keeps this one.
const NO_REASON = "No reason given";

// An earlier day is changed like any other. The change is only marked, so the
// owner sees who made it and when. Pages opened before release 0.23 still send
// a reason, which is kept.
export function calendarCorrection(
  input,
  { sourceDate, destinationDate, time },
) {
  const today = belgradeToday(new Date(time));
  if (![sourceDate, destinationDate].some((date) => date && date < today))
    return null;
  const reason = typeof input === "string" ? input.trim() : "";
  if (!reason) return { today, reason: NO_REASON };
  const length = [...reason].length;
  if (length < 3 || length > 500 || reason.includes("\0"))
    fail(400, "Leave the reason empty or use 3–500 characters.");
  return { today, reason };
}

export function calendarCorrectionStatements(
  db,
  correction,
  { entity, id, version, actorId, time },
) {
  if (!correction) return [];
  const { table, auditName } = entities[entity];
  const guard =
    version === undefined
      ? ""
      : `WHERE EXISTS (
    SELECT 1 FROM ${table} WHERE id=? AND version=?${entity === "block" ? " AND deleted_at IS NULL" : ""}
   )`;
  return [
    db
      .prepare(
        `INSERT INTO calendar_correction_context(entity,entity_id,version,actor_id,created_at,today,reason)
   SELECT ?,?,?,?,?,?,? ${guard}`,
      )
      .bind(
        auditName,
        id,
        version === undefined ? 1 : version + 1,
        actorId,
        time,
        correction.today,
        correction.reason,
        ...(version === undefined ? [] : [id, version]),
      ),
  ];
}

// Keep synchronized with migrations/0033_appointment_price_history.sql.
export const PRICE_HISTORY_SCHEMA = [
  "CREATE INDEX IF NOT EXISTS audit_entity_history ON audit_log(entity,entity_id,id)",
];
const priceHistoryReady = new WeakMap();
async function ensurePriceHistorySchema(db) {
  let pending = priceHistoryReady.get(db);
  if (!pending) {
    pending = applySchema(db, PRICE_HISTORY_SCHEMA).catch((error) => {
      priceHistoryReady.delete(db);
      throw error;
    });
    priceHistoryReady.set(db, pending);
  }
  await pending;
}

// The audit log keeps every version of an appointment. A booking entered with a
// discount counts as a change from its full price.
async function appointmentPriceChanges(db, id) {
  await ensurePriceHistorySchema(db);
  const value = (row, key) => `json_extract(a.${row}_json,'$.${key}')`;
  const { results } = await db
    .prepare(
      `SELECT COALESCE(u.name,'Unknown user') AS actorName,a.action,a.created_at AS createdAt,
   ${["before", "after"]
     .flatMap((row) =>
       ["gross", "net", "service", "duration"].map(
         (key) => `${value(row, key)} AS ${row}_${key}`,
       ),
     )
     .join(",")}
   FROM audit_log a LEFT JOIN users u ON u.id=a.actor_id
   WHERE a.entity='appointment' AND a.entity_id=? AND (
    (a.action='create' AND ${value("after", "net")}!=${value("after", "gross")}) OR
    (a.action='update' AND (${["gross", "net"]
      .map((key) => `${value("before", key)}!=${value("after", key)}`)
      .join(" OR ")}))
   ) ORDER BY a.id DESC LIMIT 20`,
    )
    .bind(id)
    .all();
  const version = (row, prefix) => ({
    grossCents: row[prefix + "_gross"],
    netCents: row[prefix + "_net"],
    serviceName: row[prefix + "_service"],
    duration: row[prefix + "_duration"],
  });
  return results.map((row) => ({
    actorName: row.actorName,
    createdAt: row.createdAt,
    from: row.action === "create" ? null : version(row, "before"),
    to: version(row, "after"),
  }));
}

export async function calendarCorrectionResponse(db, user, params) {
  requireRole(user, "owner");
  const entity = params.get("entity");
  if (!Object.hasOwn(entities, entity))
    fail(400, "Choose an appointment or calendar block.");
  const id = text(params.get("id"), 100, "calendar item");
  const row = await db
    .prepare(
      `SELECT COALESCE(u.name,'Unknown user') AS actorName,
   a.created_at AS createdAt,json_extract(a.after_json,'$.reason') AS reason
   FROM audit_log a LEFT JOIN users u ON u.id=a.actor_id
   WHERE a.action='correct' AND a.entity=? AND a.entity_id=? ORDER BY a.id DESC LIMIT 1`,
    )
    .bind(entities[entity].auditName, id)
    .first();
  return Response.json({
    correction: row && {
      ...row,
      reason: row.reason === NO_REASON ? null : row.reason,
    },
    ...(entity === "appointment"
      ? { priceChanges: await appointmentPriceChanges(db, id) }
      : {}),
  });
}
