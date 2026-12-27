import { randomUUID } from "node:crypto";
import { ensureAccountAccessSchema } from "./account-access-schema.mjs";
import { integer, text } from "./domain.mjs";
import {
  RECEPTION_PERMISSIONS,
  permissionsInput,
  receptionPermissions,
} from "./permissions.mjs";
import { fail, readJSON, requireRole } from "./security.mjs";

// The owner's own permissions: a name, what it allows, and the accounts that
// have it. A change counts for all of them at once.
const BUILT_IN = [
  "owner",
  "reception",
  "therapist",
  "starred only",
  "no access",
];
const STALE = "This permission changed. Open it again before saving.";
const stmt = (db, sql, ...args) => db.prepare(sql).bind(...args);
const view = (row) => ({
  id: row.id,
  name: row.name,
  permissions: receptionPermissions(row.permissions_json),
  version: row.version,
  accounts: row.accounts,
});
const READ = `SELECT p.*,(SELECT COUNT(*) FROM account_permissions a WHERE a.permission_set_id=p.id) AS accounts FROM permission_sets p`;
const readAll = async (db) =>
  (await stmt(db, READ).all()).results
    .map(view)
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
const nameKey = (name) => name.normalize("NFC").toLowerCase();

async function permissionInput(db, body, before) {
  const name = text(body.name ?? before?.name, 60, "permission name").replace(
      /\s+/gu,
      " ",
    ),
    others = (await readAll(db)).filter(({ id }) => id !== before?.id);
  if (
    BUILT_IN.includes(nameKey(name)) ||
    others.some((other) => nameKey(other.name) === nameKey(name))
  )
    fail(409, "Another permission has this name. Choose a different one.");
  return {
    name,
    permissions: permissionsInput(
      body.permissions,
      before ? before.permissions : { ...RECEPTION_PERMISSIONS },
    ),
  };
}
const audit = (db, user, action, id, before, after, at) =>
  stmt(
    db,
    "INSERT INTO audit_log(actor_id,action,entity,entity_id,before_json,after_json,created_at) SELECT ?,?,'permission',?,?,?,? WHERE changes()=1",
    user.id,
    action,
    id,
    before && JSON.stringify(before),
    after && JSON.stringify(after),
    at,
  );

export async function permissionSetRoutes(request, db, user) {
  const { pathname } = new URL(request.url),
    match = pathname.match(/^\/api\/permissions(?:\/([^/]+))?$/);
  if (!match) return null;
  requireRole(user, "owner");
  await ensureAccountAccessSchema(db);
  const method = request.method,
    at = new Date().toISOString();
  if (!match[1] && method === "GET")
    return Response.json({ permissions: await readAll(db) });
  if (!match[1] && method === "POST") {
    const { name, permissions } = await permissionInput(
        db,
        await readJSON(request, 8192),
      ),
      id = randomUUID();
    await db.batch([
      stmt(
        db,
        "INSERT INTO permission_sets(id,name,permissions_json,created_at,updated_at) VALUES(?,?,?,?,?)",
        id,
        name,
        JSON.stringify(permissions),
        at,
        at,
      ),
      audit(db, user, "create", id, null, { name, permissions }, at),
    ]);
    return Response.json(
      { permission: await readOne(db, id) },
      { status: 201 },
    );
  }
  if (!match[1] || !["PUT", "DELETE"].includes(method))
    fail(405, "This permission action is not available.");
  const before = await readOne(db, match[1]),
    body = await readJSON(request, 8192),
    version = integer(body.version, 1, 100000000, "permission version"),
    { name, permissions } = before;
  if (method === "PUT") {
    const next = await permissionInput(db, body, before),
      [saved] = await db.batch([
        stmt(
          db,
          "UPDATE permission_sets SET name=?,permissions_json=?,updated_at=?,version=version+1 WHERE id=? AND version=?",
          next.name,
          JSON.stringify(next.permissions),
          at,
          before.id,
          version,
        ),
        audit(db, user, "update", before.id, { name, permissions }, next, at),
      ]);
    if (!saved.meta.changes) fail(409, STALE);
    return Response.json({ permission: await readOne(db, before.id) });
  }
  const [removed] = await db.batch([
    stmt(
      db,
      "DELETE FROM permission_sets WHERE id=? AND version=? AND NOT EXISTS(SELECT 1 FROM account_permissions WHERE permission_set_id=permission_sets.id)",
      before.id,
      version,
    ),
    audit(db, user, "delete", before.id, { name, permissions }, null, at),
  ]);
  if (removed.meta.changes) return Response.json({ ok: true });
  if ((await readOne(db, before.id)).accounts)
    fail(
      409,
      "Accounts still have this permission. Give them another one first.",
    );
  fail(409, STALE);
}
async function readOne(db, id) {
  const row = await stmt(db, READ + " WHERE p.id=?", id).first();
  if (!row) fail(404, "This permission no longer exists.");
  return view(row);
}
