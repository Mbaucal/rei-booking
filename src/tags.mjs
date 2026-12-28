import { text } from "./domain.mjs";
import { requirePermission } from "./permissions.mjs";
import { fail, readJSON } from "./security.mjs";
import { requireSeen, seen } from "./stars.mjs";
import {
  ensureTagSchema,
  MAX_TAG_LENGTH,
  MAX_TAGS_PER_TARGET,
} from "./tag-schema.mjs";

const scopes = {
  client: { parent: "clients", table: "client_tags", field: "client_id" },
  appointment: {
    parent: "appointments",
    table: "appointment_tags",
    field: "appointment_id",
  },
};
const normalizeName = (name) =>
  name.trim().replace(/\s+/gu, " ").normalize("NFC");
const caseKey = (name) => name.toLowerCase().normalize("NFC");
function normalizeTags(input) {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > MAX_TAGS_PER_TARGET)
    fail(400, `Send up to ${MAX_TAGS_PER_TARGET} tags to add or remove.`);
  const normalized = new Map();
  for (const value of input) {
    if (typeof value !== "string") fail(400, "Enter a valid tag name.");
    const name = normalizeName(value);
    if (!name || [...name].length > MAX_TAG_LENGTH || /\p{Cc}/u.test(name))
      fail(400, `Use 1–${MAX_TAG_LENGTH} characters for each tag.`);
    const key = caseKey(name);
    if (!normalized.has(key)) normalized.set(key, name);
  }
  return [...normalized].map(([key, name]) => ({ key, name }));
}
function normalizeChanges(input) {
  if (input === undefined) return { add: [], remove: [] };
  if (!input || typeof input !== "object" || Array.isArray(input))
    fail(400, "Send tags to add or remove.");
  const add = normalizeTags(input.add),
    remove = normalizeTags(input.remove).map(({ key }) => key),
    removed = new Set(remove);
  if (add.some(({ key }) => removed.has(key)))
    fail(400, "A tag cannot be added and removed at the same time.");
  return { add, remove };
}
function tagRead(db, scope, id) {
  const { parent, table, field } = scopes[scope];
  return db
    .prepare(
      `SELECT (SELECT json_group_array(name) FROM (
    SELECT name FROM ${table} WHERE ${field}=target.id ORDER BY tag_key
   )) AS tags FROM ${parent} target WHERE target.id=?`,
    )
    .bind(id);
}
function readTags(row, scope) {
  if (!row)
    fail(
      404,
      scope === "client" ? "Client not found." : "Appointment not found.",
    );
  return JSON.parse(row.tags);
}
function tagStatements(db, scope, id, changes, { user, time, appointment }) {
  const { table, field } = scopes[scope];
  const guarded = appointment
    ? `EXISTS (SELECT 1 FROM appointments a WHERE a.id=? AND a.mutation_id=?${scope === "client" ? " AND a.client_id=?" : ""})`
    : "1";
  const args = appointment
    ? [
        appointment.id,
        appointment.mutationId,
        ...(scope === "client" ? [id] : []),
      ]
    : [];
  const queries = [];
  if (changes.remove.length) {
    const criteria = `${field}=? AND tag_key IN (SELECT value FROM json_each(?)) AND ${guarded}`;
    const remove = [id, JSON.stringify(changes.remove), ...args];
    queries.push(
      db
        .prepare(
          `INSERT INTO audit_log(actor_id,action,entity,entity_id,before_json,created_at)
       SELECT ?,'remove_tag','${scope}',${field},json_object('tag',name),? FROM ${table}
       WHERE ${criteria}`,
        )
        .bind(user.id, time, ...remove),
      db.prepare(`DELETE FROM ${table} WHERE ${criteria}`).bind(...remove),
    );
  }
  if (changes.add.length) {
    queries.push(
      db
        .prepare(
          `INSERT INTO ${table}(${field},tag_key,name,added_by,added_at)
     SELECT ?,json_extract(item.value,'$.key'),COALESCE(
      (SELECT existing.name FROM ${table} existing WHERE existing.tag_key=json_extract(item.value,'$.key')
        AND ${seen(user, scope, `existing.${field}`)} LIMIT 1),
      json_extract(item.value,'$.name')
     ),?,? FROM json_each(?) item WHERE ${guarded}
     ON CONFLICT(${field},tag_key) DO NOTHING`,
        )
        .bind(id, user.id, time, JSON.stringify(changes.add), ...args),
    );
  }
  return queries;
}

export async function appointmentTagStatements(
  db,
  input,
  { id, mutationId, clientId, user, time },
) {
  if (input === undefined) return [];
  if (!input || typeof input !== "object" || Array.isArray(input))
    fail(400, "Send changes for client or appointment tags.");
  const client = normalizeChanges(input.client),
    appointment = normalizeChanges(input.appointment),
    clientChanged = client.add.length || client.remove.length,
    appointmentChanged = appointment.add.length || appointment.remove.length;
  if (clientChanged && !clientId)
    fail(400, "Choose a client before saving client tags.");
  if (!clientChanged && !appointmentChanged) return [];
  await ensureTagSchema(db);
  const context = { user, time, appointment: { id, mutationId } };
  return [
    ...tagStatements(db, "client", clientId, client, context),
    ...tagStatements(db, "appointment", id, appointment, context),
  ];
}

export async function tagRoutes(request, db, user) {
  const { pathname, searchParams } = new URL(request.url);
  if (!(pathname === "/api/tags" || pathname.startsWith("/api/tags/")))
    return null;
  requirePermission(
    user,
    "clients",
    request.method === "GET" ? "calendar" : "bookings",
  );

  if (pathname === "/api/tags" && request.method === "GET") {
    const result = { clientTags: [], appointmentTags: [] };
    const targets = Object.keys(scopes).flatMap((scope) => {
      const id = searchParams.get(`${scope}Id`);
      return id?.trim() ? [{ scope, id: text(id, 100, scope) }] : [];
    });
    if (targets.length) {
      await ensureTagSchema(db);
      for (const { scope, id } of targets)
        await requireSeen(db, user, scope, id);
      const rows = await db.batch(
        targets.map(({ scope, id }) => tagRead(db, scope, id)),
      );
      targets.forEach(({ scope }, index) => {
        result[`${scope}Tags`] = readTags(rows[index].results[0], scope);
      });
    }
    return Response.json(result);
  }
  if (pathname === "/api/tags/suggestions" && request.method === "GET") {
    const scope = searchParams.get("scope");
    if (!Object.hasOwn(scopes, scope))
      fail(400, "Choose client or appointment tags.");
    const query = normalizeName(searchParams.get("q") || "");
    if ([...query].length > MAX_TAG_LENGTH || /\p{Cc}/u.test(query))
      fail(400, `Search up to ${MAX_TAG_LENGTH} characters.`);
    await ensureTagSchema(db);
    const { table, field } = scopes[scope];
    const rows = await db
      .prepare(
        `SELECT MIN(name) AS name FROM ${table}
     WHERE instr(tag_key,?)>0 AND ${seen(user, scope, `${table}.${field}`)}
     GROUP BY tag_key ORDER BY tag_key LIMIT 20`,
      )
      .bind(caseKey(query))
      .all();
    return Response.json({ tags: rows.results.map(({ name }) => name) });
  }
  const match = pathname.match(/^\/api\/tags\/clients\/([^/]+)$/);
  if (match && request.method === "PATCH") {
    const id = text(match[1], 100, "client"),
      changes = normalizeChanges(await readJSON(request));
    await ensureTagSchema(db);
    const select = tagRead(db, "client", id);
    const before = readTags(await select.first(), "client");
    const writes = tagStatements(db, "client", id, changes, {
      user,
      time: new Date().toISOString(),
    });
    if (!writes.length) return Response.json({ tags: before });
    const results = await db.batch([...writes, select]);
    return Response.json({
      tags: readTags(results.at(-1).results[0], "client"),
    });
  }
  return null;
}
