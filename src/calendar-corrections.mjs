import { text } from "./domain.mjs";
import { belgradeToday } from "./reports.mjs";
import { fail, requireRole } from "./security.mjs";

const entities = {
  appointment: { table: "appointments", auditName: "appointment" },
  block: { table: "calendar_blocks", auditName: "calendar_blocks" },
};

export function calendarCorrection(
  input,
  { sourceDate, destinationDate, time },
) {
  const today = belgradeToday(new Date(time));
  if (![sourceDate, destinationDate].some((date) => date && date < today))
    return null;
  const reason = typeof input === "string" ? input.trim() : "";
  const length = [...reason].length;
  if (length < 3 || length > 500 || reason.includes("\0"))
    fail(400, "Enter a reason for correcting a closed day (3–500 characters).");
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
  return Response.json({ correction: row ?? null });
}
