import { randomUUID } from "node:crypto";
import { email, text } from "./domain.mjs";
import {
  fail,
  hashPassword,
  publicUser,
  readJSON,
  requireRole,
  token,
} from "./security.mjs";
import { ensureAccountAccessSchema } from "./account-access-schema.mjs";
import { databaseObjects } from "./database-setup.mjs";
import {
  permissionsInput,
  permissionsToSave,
  receptionPermissions,
  starredPermissions,
} from "./permissions.mjs";

const stmt = (db, sql, ...args) => db.prepare(sql).bind(...args);
const one = (db, sql, ...args) => stmt(db, sql, ...args).first();
const all = async (db, sql, ...args) =>
  (await stmt(db, sql, ...args).all()).results;
const ACCESS =
  "p.permissions_json,p.permission_set_id,p.starred_only,named.name AS permission_name,named.permissions_json AS named_permissions_json";
const ACCESS_JOIN =
  "LEFT JOIN account_permissions p ON p.user_id=u.id LEFT JOIN permission_sets named ON named.id=p.permission_set_id";
const USER = `SELECT u.*,v.version,${ACCESS} FROM users u JOIN account_access_versions v ON v.user_id=u.id ${ACCESS_JOIN}`;
const STALE = "This account changed. Reload access before saving again.";
const ACTOR = `EXISTS(SELECT 1 FROM sessions s JOIN users actor ON actor.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND actor.id=? AND actor.role='owner' AND actor.active=1 AND actor.must_change_password=0)`;
const actorArgs = (principal) => [
  principal.token_hash,
  Date.now(),
  principal.id,
];
const PROFILE = `(?!='therapist' OR ?=0 OR EXISTS(SELECT 1 FROM therapists WHERE id=? AND active=1))`;

// The original email column is the unique login identifier; contact email stays on Team.
// Keeping the column avoids a destructive users-table migration and preserves recovery tools.
export function loginIdentifier(value) {
  const clean = text(value, 254, "email or username").toLowerCase();
  if (clean.includes("@")) return email(clean, false);
  if (!/^[a-z][a-z0-9._-]{2,63}$/.test(clean))
    fail(
      400,
      "Use an email or a username of 3–64 letters, numbers, dots, underscores or hyphens, starting with a letter.",
    );
  return clean;
}
function bodyLogin(body, fallback) {
  if (
    body.login !== undefined &&
    body.email !== undefined &&
    loginIdentifier(body.login) !== loginIdentifier(body.email)
  )
    fail(400, "Enter one login identifier.");
  return loginIdentifier(body.login ?? body.email ?? fallback);
}
/** The kind of account, as the owner chooses it. */
const accountKind = (row) =>
  row.role === "reception" && row.starred_only ? "starred" : row.role;
/**
 * What an account is to the rest of the app. With "Starred only" it works like
 * Reception, on every day, with nothing but the things that have a star.
 * `starredOnly` sends each of its requests through src/starred.mjs first.
 */
function accessOf(row) {
  if (row.role !== "reception") return { role: row.role };
  if (row.starred_only)
    return {
      role: "reception",
      starredOnly: true,
      permissions: {
        ...starredPermissions(row.permissions_json),
        calendar: true,
        earlierDays: true,
        salesHistory: true,
        stars: false,
      },
      permissionName: null,
    };
  return {
    role: "reception",
    permissions: receptionPermissions(
      row.permission_set_id ? row.named_permissions_json : row.permissions_json,
    ),
    permissionName: row.permission_name ?? null,
  };
}
export function accountView(row) {
  const { permissionName = null } = accessOf(row);
  return {
    id: row.id,
    name: row.name,
    login: row.email,
    role: accountKind(row),
    permissionId: permissionName && row.permission_set_id,
    permissionName,
    therapistId: row.therapist_id,
    active: !!row.active,
    mustChangePassword: !!row.must_change_password,
    permissions: receptionPermissions(row.permissions_json),
    starredPermissions: starredPermissions(row.permissions_json),
    version: row.version,
  };
}
export const accountSession = (
  principal,
  effective = principal,
  preview = null,
) => ({
  user: publicUser(effective),
  csrf: principal.csrf_token,
  mustChangePassword: preview ? false : !!principal.must_change_password,
  preview,
});
// Needs only the account or its sign-in token, so both can be read together. The
// tables come first: a server that has not seen them yet would take an account
// with "Starred only" for a usual reception account.
export async function accountAccess(db, { userId = null, tokenHash = null }) {
  await ensureAccountAccessSchema(db);
  const row = await one(
    db,
    `SELECT u.role,${ACCESS} FROM users u ${ACCESS_JOIN} WHERE u.id=COALESCE(?,(SELECT user_id FROM sessions WHERE token_hash=?))`,
    userId,
    tokenHash,
  );
  return row ? accessOf(row) : null;
}
export async function savedAccountPreview(db, tokenHash) {
  if (!(await databaseObjects(db)).has("account_previews")) return null;
  return one(
    db,
    "SELECT * FROM account_previews WHERE session_token_hash=?",
    tokenHash,
  );
}
export async function resolveAccountPreview(db, principal, saved) {
  if (!saved) return { user: principal, preview: null };
  const target = await one(
    db,
    `${USER} LEFT JOIN therapists t ON t.id=u.therapist_id WHERE u.id=? AND u.active=1 AND v.version=? AND u.role=? AND (u.role!='therapist' OR t.active=1)`,
    saved.target_user_id,
    saved.target_version,
    saved.target_role,
  );
  const available =
    principal.role === "owner" && !principal.must_change_password && !!target;
  return {
    user: available
      ? { ...target, ...accessOf(target) }
      : {
          id: saved.target_user_id,
          name: saved.target_name,
          role: saved.target_role,
          therapist_id: saved.target_therapist_id,
        },
    preview: {
      ownerName: principal.name,
      targetName: saved.target_name,
      targetId: saved.target_user_id,
      role: available ? accountKind(target) : saved.target_role,
      unavailable: !available,
    },
  };
}
function previewEndAudit(db, principal, reason) {
  return stmt(
    db,
    `INSERT INTO audit_log(actor_id,action,entity,entity_id,after_json,created_at) SELECT ?,'end_preview','user',target_user_id,?,? FROM account_previews WHERE session_token_hash=?`,
    principal.id,
    JSON.stringify({ readOnly: true, reason }),
    new Date().toISOString(),
    principal.token_hash,
  );
}
export async function logoutAccount(db, principal) {
  await db.batch([
    previewEndAudit(db, principal, "logout"),
    stmt(db, "DELETE FROM sessions WHERE token_hash=?", principal.token_hash),
  ]);
}
export async function previewRoute(request, db, principal, currentPreview) {
  requireRole(principal, "owner");
  if (principal.must_change_password)
    fail(403, "Change your temporary password before continuing.");
  if (request.method === "DELETE") {
    const saved = await one(
      db,
      "SELECT * FROM account_previews WHERE session_token_hash=?",
      principal.token_hash,
    );
    if (saved)
      await db.batch([
        previewEndAudit(db, principal, "return_to_owner"),
        stmt(
          db,
          "DELETE FROM account_previews WHERE session_token_hash=?",
          principal.token_hash,
        ),
      ]);
    return Response.json(accountSession(principal));
  }
  if (request.method !== "POST") fail(405, "Use the preview controls.");
  if (currentPreview)
    fail(403, "Return to Owner before opening another member preview.");
  const body = await readJSON(request, 4096),
    id = text(body.userId, 100, "account");
  const target = await one(db, `${USER} WHERE u.id=?`, id);
  if (
    !target ||
    !target.active ||
    !["reception", "therapist"].includes(target.role) ||
    target.id === principal.id
  )
    fail(400, "Choose an active reception or therapist account to preview.");
  if (
    target.role === "therapist" &&
    !(await one(
      db,
      "SELECT id FROM therapists WHERE id=? AND active=1",
      target.therapist_id,
    ))
  )
    fail(400, "Activate the therapist profile before previewing this account.");
  const marker = token(),
    at = new Date().toISOString();
  const results = await db.batch([
    stmt(
      db,
      `INSERT INTO account_previews(session_token_hash,target_user_id,target_version,target_name,target_role,target_therapist_id,mutation_token,created_at)
 SELECT ?,u.id,v.version,u.name,u.role,u.therapist_id,?,? FROM users u JOIN account_access_versions v ON v.user_id=u.id LEFT JOIN therapists t ON t.id=u.therapist_id
 WHERE u.id=? AND v.version=? AND u.active=1 AND u.role IN ('reception','therapist') AND (u.role!='therapist' OR t.active=1)
 AND EXISTS(SELECT 1 FROM sessions s JOIN users owner ON owner.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND owner.id=? AND owner.role='owner' AND owner.active=1 AND owner.must_change_password=0)`,
      principal.token_hash,
      marker,
      at,
      id,
      target.version,
      principal.token_hash,
      Date.now(),
      principal.id,
    ),
    stmt(
      db,
      `INSERT INTO audit_log(actor_id,action,entity,entity_id,after_json,created_at) SELECT ?,'start_preview','user',target_user_id,?,? FROM account_previews WHERE session_token_hash=? AND mutation_token=?`,
      principal.id,
      JSON.stringify({ role: target.role, readOnly: true }),
      at,
      principal.token_hash,
      marker,
    ),
  ]);
  if (!results[0].meta.changes) fail(409, STALE);
  const effective = await resolveAccountPreview(
    db,
    principal,
    await savedAccountPreview(db, principal.token_hash),
  );
  return Response.json(
    accountSession(principal, effective.user, effective.preview),
  );
}
async function input(db, body, before = null) {
  const chosen = body.role ?? (before && accountKind(before));
  if (!["owner", "reception", "therapist", "starred"].includes(chosen))
    fail(400, "Choose a user role.");
  const starredOnly = chosen === "starred",
    role = starredOnly ? "reception" : chosen;
  const active =
    body.active !== undefined ? body.active : before ? !!before.active : true;
  if (typeof active !== "boolean") fail(400, "Set account access.");
  let therapistId =
    body.therapistId !== undefined
      ? body.therapistId
      : (before?.therapist_id ?? null);
  if (therapistId === "") therapistId = null;
  if (therapistId !== null)
    therapistId = text(therapistId, 100, "therapist profile");
  if (role === "therapist" && !therapistId)
    fail(400, "Choose a therapist profile.");
  if (therapistId) {
    const profile = await one(
      db,
      "SELECT id,active FROM therapists WHERE id=?",
      therapistId,
    );
    if (!profile) fail(400, "Choose an existing therapist profile.");
    if (role === "therapist" && active && !profile.active)
      fail(400, "Choose an active therapist profile.");
  }
  return {
    values: {
      email: bodyLogin(body, before?.email),
      name: text(body.name ?? before?.name, 100, "name"),
      role,
      therapist_id: therapistId,
      active: active ? 1 : 0,
    },
    access: await accessInput(db, body, before, { role, starredOnly }),
  };
}
// The account's own choices stay saved while it has another permission, and
// count again when it returns to Reception or to "Starred only".
async function accessInput(db, body, before, { role, starredOnly }) {
  const saved = before?.permissions_json ?? null,
    allowed = (starredOnly ? starredPermissions : receptionPermissions)(saved),
    chosen =
      role === "reception" && body.permissions !== undefined
        ? permissionsInput(body.permissions, allowed)
        : allowed;
  let setId = null;
  if (role === "reception" && !starredOnly) {
    setId =
      body.permissionId !== undefined
        ? body.permissionId
        : (before?.permission_set_id ?? null);
    if (
      setId !== null &&
      !(await one(
        db,
        "SELECT id FROM permission_sets WHERE id=?",
        text(setId, 100, "permission"),
      ))
    )
      fail(400, "Choose one of your permissions.");
  }
  return {
    // Without a choice of its own an account follows the usual permissions.
    permissions_json:
      JSON.stringify(chosen) === JSON.stringify(allowed)
        ? saved
        : permissionsToSave(saved, starredOnly, chosen),
    permission_set_id: setId,
    starred_only: starredOnly ? 1 : 0,
  };
}
async function saveAccount(db, principal, body, id = null) {
  const before = id ? await one(db, `${USER} WHERE u.id=?`, id) : null;
  if (id && !before) fail(404, "Account not found.");
  if (
    id &&
    (!Number.isSafeInteger(body.version) ||
      body.version < 1 ||
      before.version !== body.version)
  )
    fail(409, STALE);
  const { values, access } = await input(db, body, before),
    accessChanged = Object.entries(access).some(
      ([key, value]) =>
        value !== (before?.[key] ?? (key === "starred_only" ? 0 : null)),
    );
  if (id === principal.id) {
    if (!values.active || values.role !== "owner")
      fail(400, "You cannot remove your own owner access.");
    if (body.password) fail(400, "Use Change password for your own account.");
    if (values.email !== before.email)
      fail(400, "Keep your owner login unchanged here.");
  }
  const replacingPassword = body.password !== undefined && body.password !== "";
  const hash =
    before && !replacingPassword
      ? before.password_hash
      : await hashPassword(body.password);
  const required =
    before && !replacingPassword ? before.must_change_password : 1;
  const accountId = id || randomUUID(),
    at = new Date().toISOString(),
    record = JSON.stringify({
      ...values,
      ...(accessChanged && {
        permissions: JSON.parse(access.permissions_json),
        permissionId: access.permission_set_id,
        starredOnly: !!access.starred_only,
      }),
      passwordReset: replacingPassword || !id,
    });
  if (!id) {
    const results = await db.batch([
      stmt(
        db,
        `INSERT INTO users(id,email,name,password_hash,role,therapist_id,active,must_change_password,created_at) SELECT ?,?,?,?,?,?,?,?,? WHERE ${ACTOR} AND ${PROFILE}`,
        accountId,
        values.email,
        values.name,
        hash,
        values.role,
        values.therapist_id,
        values.active,
        required,
        at,
        ...actorArgs(principal),
        values.role,
        values.active,
        values.therapist_id,
      ),
      stmt(
        db,
        `INSERT INTO audit_log(actor_id,action,entity,entity_id,after_json,created_at) SELECT ?,'create','user',?,?,? WHERE changes()=1`,
        principal.id,
        accountId,
        record,
        at,
      ),
      ...(accessChanged
        ? [
            stmt(
              db,
              "INSERT INTO account_permissions(user_id,permissions_json,permission_set_id,starred_only,updated_at) SELECT id,?,?,?,? FROM users WHERE id=?",
              ...Object.values(access),
              at,
              accountId,
            ),
          ]
        : []),
    ]);
    if (!results[0].meta.changes) fail(409, STALE);
  } else {
    const marker = token(),
      guard =
        "EXISTS(SELECT 1 FROM account_access_versions WHERE user_id=? AND mutation_token=?)",
      // New permissions apply at once. Only a new name, login, role, profile,
      // status or password asks the person to sign in again.
      staysSignedIn =
        !replacingPassword &&
        access.starred_only === (before.starred_only ?? 0) &&
        Object.entries(values).every(([key, value]) => value === before[key]);
    const result = await db.batch([
      stmt(
        db,
        `UPDATE account_access_versions SET mutation_token=? WHERE user_id=? AND version=? AND ${ACTOR} AND ${PROFILE}`,
        marker,
        id,
        body.version,
        ...actorArgs(principal),
        values.role,
        values.active,
        values.therapist_id,
      ),
      stmt(
        db,
        `UPDATE users SET email=?,name=?,role=?,therapist_id=?,active=?,password_hash=?,must_change_password=? WHERE id=? AND ${guard}`,
        values.email,
        values.name,
        values.role,
        values.therapist_id,
        values.active,
        hash,
        required,
        id,
        id,
        marker,
      ),
      ...(accessChanged
        ? [
            stmt(
              db,
              `INSERT INTO account_permissions(user_id,permissions_json,permission_set_id,starred_only,updated_at) SELECT ?,?,?,?,? WHERE ${guard} ON CONFLICT(user_id) DO UPDATE SET permissions_json=excluded.permissions_json,permission_set_id=excluded.permission_set_id,starred_only=excluded.starred_only,updated_at=excluded.updated_at`,
              id,
              ...Object.values(access),
              at,
              id,
              marker,
            ),
          ]
        : []),
      ...(staysSignedIn
        ? []
        : [
            stmt(
              db,
              `DELETE FROM sessions WHERE user_id=? AND ${guard} AND token_hash!=?`,
              id,
              id,
              marker,
              id === principal.id ? principal.token_hash : "",
            ),
          ]),
      stmt(
        db,
        `INSERT INTO audit_log(actor_id,action,entity,entity_id,before_json,after_json,created_at) SELECT ?,'update_access','user',?,?,?,? WHERE ${guard}`,
        principal.id,
        id,
        JSON.stringify(accountView(before)),
        record,
        at,
        id,
        marker,
      ),
    ]);
    if (!result[0].meta.changes || !result[1].meta.changes) fail(409, STALE);
  }
  return accountView(await one(db, `${USER} WHERE u.id=?`, accountId));
}
export async function accountAccessRoutes(request, db, principal) {
  const { pathname: path } = new URL(request.url),
    method = request.method;
  const team = path.match(/^\/api\/therapists\/([^/]+)\/access$/),
    account = path.match(/^\/api\/users\/([^/]+)$/),
    active = path.match(/^\/api\/users\/([^/]+)\/active$/);
  if (!(team || path === "/api/users" || account || active)) return null;
  requireRole(principal, "owner");
  await ensureAccountAccessSchema(db);
  if (team && method === "GET") {
    if (!(await one(db, "SELECT id FROM therapists WHERE id=?", team[1])))
      fail(404, "Team member not found.");
    return Response.json({
      accounts: (
        await all(
          db,
          `${USER} WHERE u.therapist_id=? ORDER BY u.name,u.id`,
          team[1],
        )
      ).map(accountView),
    });
  }
  if (path === "/api/users" && method === "GET")
    return Response.json({
      users: (await all(db, `${USER} ORDER BY u.name,u.id`)).map((row) => ({
        ...accountView(row),
        email: row.email,
        therapist_id: row.therapist_id,
        must_change_password: row.must_change_password,
      })),
    });
  if (path === "/api/users" && method === "POST") {
    const account = await saveAccount(
      db,
      principal,
      await readJSON(request, 8192),
    );
    return Response.json({ id: account.id, account }, { status: 201 });
  }
  if (account && method === "PUT")
    return Response.json({
      account: await saveAccount(
        db,
        principal,
        await readJSON(request, 8192),
        account[1],
      ),
    });
  if (active && method === "PUT") {
    const body = await readJSON(request, 4096);
    if (typeof body.active !== "boolean") fail(400, "Set active status.");
    const target = await one(db, `${USER} WHERE u.id=?`, active[1]);
    if (!target) fail(404, "User not found.");
    if (target.id === principal.id)
      fail(400, "You cannot disable your own account.");
    await saveAccount(
      db,
      principal,
      { active: body.active, version: body.version ?? target.version },
      target.id,
    );
    return Response.json({ ok: true });
  }
  fail(405, "This account action is not available.");
}
