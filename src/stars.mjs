import { can, requirePermission } from "./permissions.mjs";
import { fail, readJSON } from "./security.mjs";
import { ensureStarSchema } from "./star-schema.mjs";

export { ensureStarSchema };
// A star says that an account with "Starred only" sees this booking, package,
// voucher or blocked time. Whoever may use stars sees and changes it; nobody else
// learns of it. A client has no star to click: the account sees whoever belongs
// to something with a star, and here also whom it added or found itself.
const kinds = {
  appointment: { table: "starred_appointments", entity: "appointment" },
  imported: {
    table: "starred_imported_appointments",
    entity: "imported_appointment",
  },
  package: { table: "starred_packages", entity: "massage_package" },
  voucher: { table: "starred_vouchers", entity: "voucher" },
  block: { table: "starred_calendar_blocks", entity: "calendar_blocks" },
  client: { table: "starred_clients", entity: "clients" },
};
// In two lists, because D1 takes no more than five parts in one.
const CLIENTS_WITH_STARS = [
  `SELECT item_id AS id FROM starred_clients
 UNION ALL SELECT a.client_id FROM starred_appointments x JOIN appointments a ON a.id=x.item_id
 UNION ALL SELECT h.client_id FROM starred_imported_appointments x CROSS JOIN history_appointments_effective h ON h.id=x.item_id`,
  `SELECT p.buyer_client_id AS id FROM starred_packages x JOIN massage_packages p ON p.id=x.item_id
 UNION ALL SELECT m.client_id FROM starred_packages x JOIN massage_package_shared m ON m.package_id=x.item_id
 UNION ALL SELECT s.buyer_id FROM starred_vouchers x CROSS JOIN gift_vouchers v ON v.id=x.item_id JOIN sales s ON s.id=v.sale_id`,
];

/**
 * A condition for every query that reads bookings, packages, vouchers, blocked
 * time or clients: an account with "Starred only" gets what has a star, everyone
 * else everything. `id` is a column of that query. The tables are there: every
 * request of such an account starts in src/starred.mjs.
 */
export const seen = (user, kind, id) =>
  !user.starredOnly
    ? "1"
    : kind === "client"
      ? `(${CLIENTS_WITH_STARS.map((list) => `${id} IN (${list})`).join(" OR ")})`
      : `EXISTS(SELECT 1 FROM ${kinds[kind].table} WHERE item_id=${id})`;

export async function isSeen(db, user, kind, id) {
  if (!user.starredOnly) return true;
  if (typeof id !== "string") return false;
  return Boolean(
    await db
      .prepare(
        kind === "client"
          ? CLIENTS_WITH_STARS.map(
              (list) => `SELECT 1 FROM (${list}) WHERE id=?1`,
            ).join(" UNION ALL ")
          : `SELECT 1 FROM ${kinds[kind].table} WHERE item_id=?1`,
      )
      .bind(id)
      .first(),
  );
}
const unseen = {
  client:
    "This client is not open to your account. Find them by their full phone number, email or Instagram first.",
};
/** Refuses what a request names when the account may not see it. */
export async function requireSeen(db, user, kind, id) {
  if (!(await isSeen(db, user, kind, id)))
    fail(
      404,
      unseen[kind] ??
        "This no longer has a star, so it is not open to your account.",
    );
}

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
/**
 * The star of something new, chosen in the form that creates it. What an account
 * with "Starred only" adds has one always, or it would not see its own work.
 */
export function newStar(user, value) {
  if (user.starredOnly) return true;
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
