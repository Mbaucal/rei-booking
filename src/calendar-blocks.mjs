import { randomUUID } from "node:crypto";
import { text, integer, isoDate } from "./domain.mjs";
import { fail, readJSON } from "./security.mjs";
import { ensureCalendarCorrectionSchema } from "./calendar-corrections-schema.mjs";
import {
  calendarCorrection,
  calendarCorrectionStatements,
} from "./calendar-corrections.mjs";
import { requirePermission } from "./permissions.mjs";
import { requireOpenDays } from "./reception-days.mjs";
import {
  changeStar,
  ensureStarSchema,
  newStar,
  seen,
  starColumn,
  starStatements,
  starView,
} from "./stars.mjs";

const stale = "This block changed. Refresh the calendar before saving again.";
const statement = (db, sql, ...args) => db.prepare(sql).bind(...args);

export function calendarBlockRange(params) {
  const from = isoDate(params.get("from")),
    to = isoDate(params.get("to") || from);
  if (from > to || (Date.parse(to) - Date.parse(from)) / 86400000 > 30)
    fail(400, "Choose a range of up to 31 days.");
  return { from, to };
}

export function projectCalendarBlock(row, role) {
  const metadata = {
    id: row.id,
    date: row.date,
    start: row.start_minute,
    duration: row.duration,
    resourceType: row.resource_type,
    resourceId: row.resource_id,
    bed: row.bed,
    blocksAvailability: !!row.blocks_availability,
  };
  if (role === "therapist") return metadata;
  return {
    ...metadata,
    title: row.title,
    note: row.note,
    version: row.version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...starView(row),
  };
}

export async function listCalendarBlocks(db, user, from, to) {
  await ensureStarSchema(db);
  const { results } = await statement(
    db,
    `SELECT b.*${starColumn(user, "block", "b.id")} FROM calendar_blocks b
     WHERE b.deleted_at IS NULL AND b.date BETWEEN ? AND ? AND ${seen(user, "block", "b.id")}
     ORDER BY b.date,b.start_minute,b.id`,
    from,
    to,
  ).all();
  return results.map((row) => projectCalendarBlock(row, user.role));
}

function blockInput(body) {
  const date = isoDate(body.date),
    start = integer(body.start, 0, 1435, "start time"),
    duration = integer(body.duration, 5, 1440, "duration");
  if (start % 5 || duration % 5 || start + duration > 1440)
    fail(400, "Use 5-minute steps within a single day, ending by 24:00.");
  if (!["therapist", "room"].includes(body.resourceType))
    fail(400, "Choose a therapist or room.");
  const bed = body.bed === null ? null : integer(body.bed, 0, 1, "table");
  if (body.resourceType === "therapist" && bed !== null)
    fail(400, "A therapist block cannot specify a table.");
  if (typeof body.blocksAvailability !== "boolean")
    fail(400, "Choose whether this entry blocks availability.");
  return {
    date,
    start_minute: start,
    duration,
    resource_type: body.resourceType,
    resource_id: text(body.resourceId, 100, "resource"),
    bed,
    title: text(body.title, 120, "title"),
    note: text(body.note === undefined ? "" : body.note, 2000, "note", true),
    blocks_availability: body.blocksAvailability ? 1 : 0,
  };
}

export async function calendarBlockRoutes(request, db, user) {
  const url = new URL(request.url),
    method = request.method,
    match = url.pathname.match(
      /^\/api\/calendar-blocks(?:\/([^/]+?)(\/star)?)?$/,
    );
  if (!match) return null;
  const [, id, star] = match;
  if (!id && method === "GET") {
    const { from, to } = calendarBlockRange(url.searchParams);
    if (user.role !== "therapist") requirePermission(user, "calendar");
    requireOpenDays(user, from);
    return Response.json({
      blocks: await listCalendarBlocks(db, user, from, to),
    });
  }
  if (star && method === "PUT") {
    requirePermission(user, "calendar");
    const block = await statement(
      db,
      "SELECT id,date FROM calendar_blocks WHERE id=? AND deleted_at IS NULL",
      id,
    ).first();
    if (!block) fail(404, "Calendar block not found.");
    requireOpenDays(user, block.date);
    return changeStar(request, db, user, "block", block.id);
  }
  requirePermission(user, "bookings");
  if (
    star ||
    (!id && method !== "POST") ||
    (id && !["PUT", "DELETE"].includes(method))
  )
    fail(405, "This action is not available for calendar blocks.");
  const body = await readJSON(request, 16384),
    time = new Date().toISOString();
  let old;
  if (id) {
    integer(body.version, 1, 100000000, "record version");
    old = await statement(
      db,
      "SELECT date,version,deleted_at FROM calendar_blocks WHERE id=?",
      id,
    ).first();
    if (!old) fail(404, "Calendar block not found.");
    if (old.deleted_at || old.version !== body.version) fail(409, stale);
  }
  const values = method === "DELETE" ? null : blockInput(body),
    recordId = id || randomUUID();
  requireOpenDays(user, old?.date, values?.date);
  const correction = calendarCorrection(body.correctionReason, {
    sourceDate: old?.date,
    destinationDate: values?.date,
    time,
  });
  await ensureCalendarCorrectionSchema(db);
  const correctionQueries = calendarCorrectionStatements(db, correction, {
    entity: "block",
    id: recordId,
    version: id ? body.version : undefined,
    actorId: user.id,
    time,
  });
  if (method === "DELETE") {
    const query = statement(
      db,
      "UPDATE calendar_blocks SET deleted_at=?,updated_at=?,updated_by=?,version=version+1 WHERE id=? AND version=? AND deleted_at IS NULL RETURNING id",
      time,
      time,
      user.id,
      id,
      body.version,
    );
    const results = await db.batch([...correctionQueries, query]);
    const row = results.at(-1).results[0];
    if (!row) fail(409, stale);
    return Response.json({ ok: true });
  }
  const keys = Object.keys(values);
  const query = id
    ? statement(
        db,
        `UPDATE calendar_blocks SET ${keys.map((k) => k + "=?").join(",")},updated_at=?,updated_by=?,version=version+1 WHERE id=? AND version=? AND deleted_at IS NULL RETURNING id`,
        ...Object.values(values),
        time,
        user.id,
        id,
        body.version,
      )
    : statement(
        db,
        `INSERT INTO calendar_blocks(id,${keys.join(",")},created_at,updated_at,updated_by) VALUES(${Array(
          keys.length + 4,
        )
          .fill("?")
          .join(",")}) RETURNING id`,
        recordId,
        ...Object.values(values),
        time,
        time,
        user.id,
      );
  // A saved entry changes its star on its own, never by the way.
  const starred = !id && newStar(user, body.starred);
  await ensureStarSchema(db);
  const results = await db.batch([
    ...correctionQueries,
    query,
    ...(starred
      ? starStatements(db, user, "block", recordId, true, { time })
      : []),
    statement(
      db,
      `SELECT b.*${starColumn(user, "block", "b.id")} FROM calendar_blocks b WHERE b.id=?`,
      recordId,
    ),
  ]);
  if (!results[correctionQueries.length].results[0]) fail(409, stale);
  return Response.json(
    { block: projectCalendarBlock(results.at(-1).results[0], user.role) },
    { status: id ? 200 : 201 },
  );
}
