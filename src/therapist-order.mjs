import { applySchema } from "./database-setup.mjs";
import { fail, readJSON, requireRole } from "./security.mjs";

// The owner says who stands where in the calendar. Who has no place yet, like a
// new team member, comes after the others, by name.
// Additive only. Keep synchronized with migrations/0042_therapist_order.sql.
export const THERAPIST_ORDER_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS therapist_order (
 therapist_id TEXT PRIMARY KEY REFERENCES therapists(id) ON DELETE CASCADE,
 position INTEGER NOT NULL
)`,
];
const MAX_THERAPISTS = 500;

/** The team in the order of the calendar, each with the order of joining. */
export async function therapistsInOrder(db) {
  await applySchema(db, THERAPIST_ORDER_SCHEMA);
  const { results } = await db
    .prepare(
      `SELECT t.*,row_number() OVER (ORDER BY t.created_at,t.id) AS joined
FROM therapists t LEFT JOIN therapist_order o ON o.therapist_id=t.id
ORDER BY o.position IS NULL,o.position,t.name`,
    )
    .all();
  return results;
}

/** PUT /api/therapist-order {order:[ids, from the left]}. */
export async function therapistOrderRoutes(request, db, user) {
  if (new URL(request.url).pathname !== "/api/therapist-order") return null;
  requireRole(user, "owner");
  if (request.method !== "PUT") fail(405, "This team action is not available.");
  const { order } = await readJSON(request, 64 * 1024),
    before = (await therapistsInOrder(db)).map(({ id }) => id);
  if (
    !Array.isArray(order) ||
    !order.length ||
    order.length > MAX_THERAPISTS ||
    new Set(order).size !== order.length ||
    !order.every((id) => before.includes(id))
  )
    fail(400, "The team changed. Open the order again before saving.");
  const at = new Date().toISOString();
  await db.batch([
    db
      .prepare(
        `INSERT INTO therapist_order(therapist_id,position) SELECT value,key+1 FROM json_each(?) WHERE true
ON CONFLICT(therapist_id) DO UPDATE SET position=excluded.position`,
      )
      .bind(JSON.stringify(order)),
    db
      .prepare(
        "INSERT INTO audit_log(actor_id,action,entity,entity_id,before_json,after_json,created_at) VALUES(?,'update','therapist_order','calendar',?,?,?)",
      )
      .bind(user.id, JSON.stringify(before), JSON.stringify(order), at),
  ]);
  return Response.json({ ok: true });
}
