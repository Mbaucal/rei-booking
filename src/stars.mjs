import { can, requirePermission } from "./permissions.mjs";
import { fail, readJSON } from "./security.mjs";
import { ensureStarSchema } from "./star-schema.mjs";

export { ensureStarSchema };
// A star says that an account with "Starred only" sees this booking, package or
// voucher. Whoever may use stars sees and changes it; nobody else learns of it.
const kinds = {
  appointment: { table: "starred_appointments", entity: "appointment" },
  imported: {
    table: "starred_imported_appointments",
    entity: "imported_appointment",
  },
  package: { table: "starred_packages", entity: "massage_package" },
  voucher: { table: "starred_vouchers", entity: "voucher" },
};

/** One more column for a query, only for an account that may see stars. */
export const starColumn = (user, kind, id) =>
  can(user, "stars")
    ? `,EXISTS(SELECT 1 FROM ${kinds[kind].table} WHERE item_id=${id}) AS starred`
    : "";
export const starView = (row) =>
  row.starred === undefined ? {} : { starred: Boolean(row.starred) };

function starInput(value) {
  if (typeof value !== "boolean") fail(400, "Choose whether this has a star.");
  return value;
}
/** The star of something new, chosen in the form that creates it. */
export function newStar(user, value) {
  if (value === undefined || starInput(value) === false) return false;
  requirePermission(user, "stars");
  return true;
}

/** `guard` keeps a star out when what it belongs to was not saved after all. */
export function starStatements(
  db,
  user,
  kind,
  id,
  starred,
  { time = new Date().toISOString(), guard = "1", args = [] } = {},
) {
  const { table, entity } = kinds[kind];
  return [
    starred
      ? db
          .prepare(
            `INSERT INTO ${table}(item_id,starred_by,starred_at) SELECT ?,?,? WHERE ${guard} ON CONFLICT(item_id) DO NOTHING`,
          )
          .bind(id, user.id, time, ...args)
      : db
          .prepare(`DELETE FROM ${table} WHERE item_id=? AND ${guard}`)
          .bind(id, ...args),
    db
      .prepare(
        `INSERT INTO audit_log(actor_id,action,entity,entity_id,created_at) SELECT ?,?,'${entity}',?,? WHERE changes()=1`,
      )
      .bind(user.id, starred ? "add_star" : "remove_star", id, time),
  ];
}

/** The star goes from what was replaced to what replaces it. */
export const moveStarStatements = (db, kind, from, to) => [
  db
    .prepare(
      `INSERT INTO ${kinds[kind].table}(item_id,starred_by,starred_at) SELECT ?,starred_by,starred_at FROM ${kinds[kind].table} WHERE item_id=?`,
    )
    .bind(to, from),
  db.prepare(`DELETE FROM ${kinds[kind].table} WHERE item_id=?`).bind(from),
];

/** Saves the star at once. The caller has checked that the account may see it. */
export async function changeStar(request, db, user, kind, id) {
  requirePermission(user, "stars");
  const { starred } = await readJSON(request, 1024);
  starInput(starred);
  await ensureStarSchema(db);
  await db.batch(starStatements(db, user, kind, id, starred));
  return Response.json({ starred });
}
