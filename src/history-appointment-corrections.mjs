import { randomUUID } from "node:crypto";
import { integer, isoDate, text } from "./domain.mjs";
import { ensureClientContacts } from "./client-contacts.mjs";
import { ensureClientTransferSchema } from "./client-transfer-schema.mjs";
import { ensureHistoryPreviewSchema } from "./history-preview-schema.mjs";
import { ensureHistoryArchiveSchema } from "./history-archive-schema.mjs";
import { ensureHistorySalonSchema } from "./history-salon-schema.mjs";
import { ensureHistoryAppointmentCorrectionSchema } from "./history-appointment-correction-schema.mjs";
import { historicalReportStatus } from "./history-reports.mjs";
import {
  historySalonLabelKey,
  resolveHistoryNetSales,
} from "./history-salon.mjs";
import { requirePermission } from "./permissions.mjs";
import { requireOpenDays } from "./reception-days.mjs";
import { digest, fail, readJSON } from "./security.mjs";
import { changeStar, requireSeen } from "./stars.mjs";

const conflict = "This imported appointment changed. Reopen it before saving.";
const placeId = (value, label) =>
  value === null ? null : text(value, 100, label);
const choice = (value, values, label) => {
  if (!values.includes(value)) fail(400, `Choose a valid ${label}.`);
  return value;
};
const price = (value, label) =>
  value === null ? null : integer(value, 0, 100000000, label);
const priceFields = ["grossCents", "netCents"];
const validators = {
  date: isoDate,
  start: (value) => integer(value, 0, 1439, "start time"),
  duration: (value) => integer(value, 1, 1440, "duration"),
  status: (value) =>
    choice(
      value,
      ["booked", "confirmed", "done", "cancelled", "no_show", "unknown"],
      "appointment status",
    ),
  clientId: (value) => placeId(value, "client"),
  therapistId: (value) => placeId(value, "therapist"),
  serviceId: (value) => placeId(value, "treatment"),
  roomId: (value) => placeId(value, "room"),
  bed: (value) => (value === null ? null : integer(value, 0, 1, "table")),
  requestState: (value) =>
    choice(value, ["yes", "no", "unknown"], "request state"),
  grossCents: (value) => price(value, "full price"),
  netCents: (value) => price(value, "price after discount"),
  note: (value) => {
    const note = text(value, 2000, "note", true);
    if (note.includes("\0")) fail(400, "Enter a valid note.");
    return note;
  },
};
const stmt = (db, sql, ...args) => db.prepare(sql).bind(...args);
const version = (row, correctionId = row.correction_id) =>
  digest(
    JSON.stringify([
      row.id,
      row.evidence_hash,
      row.revision_import_id,
      row.source_client_id,
      correctionId,
    ]),
  );
const nonemptyLabel = (...labels) =>
  labels.find((label) => typeof label === "string" && label.trim()) ?? null;

function sourceNetPrice(row) {
  if (row.reference_lines !== 1) return null;
  const amount = resolveHistoryNetSales(
    {
      currency: row.currency,
      sourceNetSalesMinor: row.amount_minor,
      raw: { netSales: row.raw_net_sales },
      interpretation: { money: JSON.parse(row.money_json ?? "null") },
    },
    { currency: row.settings_currency, minorUnitDigits: row.settings_units },
  );
  if (amount.currency !== "RSD" || amount.amountMinor === null) return null;
  const cents =
    amount.minorUnitDigits > 2
      ? amount.amountMinor / 10 ** (amount.minorUnitDigits - 2)
      : amount.amountMinor * 10 ** (2 - amount.minorUnitDigits);
  return Number.isSafeInteger(cents) && cents >= 0 ? cents : null;
}

async function readAppointment(db, id, role) {
  const owner = role === "owner";
  const row = await stmt(
    db,
    `SELECT h.id,h.source,h.date,h.start_minute,h.duration,h.client_id,h.evidence_hash,
      h.revision_import_id,h.source_client_id,h.source_duration,h.source_status,h.completion_state,h.status_label,
      h.correction_id,h.correction_status,h.correction_client_overridden,h.correction_therapist_id,
      h.correction_service_id,h.correction_room_id,h.correction_room_overridden,h.correction_bed,
      h.correction_request_state,h.correction_note,c.name AS client_name,r.name AS room_name,x.override_json,
      json_extract(h.record_json,'$.sourceClientLabel') AS source_client_name,
      json_extract(h.record_json,'$.sourceTherapistLabel') AS source_therapist_name,
      json_extract(h.record_json,'$.sourceServiceLabel') AS source_service_name,
      json_extract(h.record_json,'$.sourceRoomLabel') AS source_room_name,
      json_extract(h.record_json,'$.requestState') AS source_request_state,
      COALESCE(json_extract(h.record_json,'$.note'),json_extract(h.record_json,'$.notes'),
        json_extract(h.record_json,'$.raw.note'),json_extract(h.record_json,'$.raw.notes')) AS source_note
      ${
        owner
          ? `
        ,json_extract(h.record_json,'$.sourceNetSalesMinor') AS amount_minor,
        json_extract(h.record_json,'$.currency') AS currency,
        json_extract(h.record_json,'$.raw.netSales') AS raw_net_sales,
        json_extract(h.record_json,'$.interpretation.money') AS money_json,
        (SELECT currency FROM history_salon_settings WHERE id=1) AS settings_currency,
        (SELECT minor_unit_digits FROM history_salon_settings WHERE id=1) AS settings_units,
        (SELECT COUNT(*) FROM history_archive a WHERE a.source=h.source AND a.ref_hash=h.ref_hash) AS reference_lines
      `
          : ""
      }
     FROM history_appointments_effective h
     LEFT JOIN clients c ON c.id=h.client_id
     LEFT JOIN rooms r ON r.id=h.correction_room_id
     LEFT JOIN history_appointment_corrections x ON x.id=h.correction_id
     WHERE h.id=?`,
    id,
  ).first();
  if (!row) fail(404, "Imported appointment not found.");
  const sourceNetCents = owner ? sourceNetPrice(row) : null;
  const overrides = JSON.parse(row.override_json ?? "{}");
  const [therapist, treatment] = await db.batch([
    stmt(
      db,
      `SELECT t.id,t.name FROM therapists t WHERE t.id=COALESCE(?,(
         SELECT entity_id FROM history_catalogue_links
         WHERE kind='therapist' AND source=? AND label_key=? AND duration=0
       ))`,
      row.correction_therapist_id,
      row.source,
      historySalonLabelKey(row.source_therapist_name),
    ),
    stmt(
      db,
      `SELECT s.id,s.name FROM services s WHERE s.id=COALESCE(?,(
         SELECT entity_id FROM history_catalogue_links
         WHERE kind='service' AND source=? AND label_key=? AND duration=?
       ))`,
      row.correction_service_id,
      row.source,
      historySalonLabelKey(row.source_service_name),
      row.source_duration,
    ),
  ]);
  const members = therapist.results[0];
  const service = treatment.results[0];
  const requestState = row.correction_request_state ?? row.source_request_state;
  return {
    row,
    overrides,
    sourceNetCents,
    values: {
      date: row.date,
      start: row.start_minute,
      duration: row.duration,
      status:
        row.correction_status ??
        historicalReportStatus(row.source_status, row.completion_state),
      statusLabel: row.status_label,
      clientId: row.client_id,
      clientName:
        row.correction_client_overridden && row.client_id === null
          ? "Walk-in"
          : nonemptyLabel(row.client_name, row.source_client_name),
      therapistId: members?.id ?? null,
      therapistName: row.correction_therapist_id
        ? nonemptyLabel(members?.name, row.source_therapist_name)
        : nonemptyLabel(row.source_therapist_name, members?.name),
      serviceId: service?.id ?? null,
      serviceName: row.correction_service_id
        ? nonemptyLabel(service?.name, row.source_service_name)
        : nonemptyLabel(row.source_service_name, service?.name),
      roomId: row.correction_room_id,
      roomName: row.correction_room_overridden
        ? row.room_name
        : nonemptyLabel(row.source_room_name),
      bed: row.correction_bed,
      requestState: ["yes", "no"].includes(requestState)
        ? requestState
        : "unknown",
      note:
        row.correction_note ??
        (typeof row.source_note === "string" ? row.source_note : ""),
      ...(owner
        ? {
            grossCents: overrides.grossCents ?? null,
            netCents: overrides.netCents ?? sourceNetCents,
          }
        : {}),
    },
  };
}

export async function ensureImportedAppointments(db) {
  await ensureClientContacts(db);
  await ensureClientTransferSchema(db);
  await ensureHistoryPreviewSchema(db);
  await ensureHistoryArchiveSchema(db);
  await ensureHistoryAppointmentCorrectionSchema(db);
  await ensureHistorySalonSchema(db);
}
/** One imported appointment as the calendar shows it, with its corrections. */
export async function importedAppointment(db, id, role) {
  await ensureImportedAppointments(db);
  return readAppointment(db, id, role);
}

async function normalizeChanges(db, body, appointment, role) {
  const { values, overrides: previous, sourceNetCents } = appointment;
  const { changes } = body;
  if (
    Object.keys(body).some((key) => key !== "version" && key !== "changes") ||
    !changes ||
    typeof changes !== "object" ||
    Array.isArray(changes)
  )
    fail(400, "Send only the imported appointment version and its changes.");

  const edits = {};
  for (const [key, value] of Object.entries(changes)) {
    if (!Object.hasOwn(validators, key))
      fail(400, "Only appointment details can be corrected here.");
    if (priceFields.includes(key) && role !== "owner")
      fail(403, "Only Owner can correct imported appointment prices.");
    const normalized = validators[key](value);
    if (
      (key === "serviceId" || key === "therapistId") &&
      normalized === null &&
      !Object.hasOwn(previous, key)
    )
      continue;
    const clearOriginal =
      (key === "clientId" || key === "roomId") &&
      normalized === null &&
      !Object.hasOwn(previous, key);
    if (priceFields.includes(key) && normalized === null) {
      if (Object.hasOwn(previous, key)) edits[key] = null;
      continue;
    }
    if (normalized !== values[key] || clearOriginal) edits[key] = normalized;
  }

  const merged = { ...values, ...edits };
  if (priceFields.some((field) => Object.hasOwn(edits, field))) {
    const net = edits.netCents === null ? sourceNetCents : merged.netCents;
    if (merged.grossCents !== null && net !== null && net > merged.grossCents)
      fail(400, "The price after discount cannot exceed the full price.");
  }
  if (merged.start + merged.duration > 1440)
    fail(400, "Choose a time and duration that end on the same day.");
  if (edits.roomId === null && !Object.hasOwn(edits, "bed")) edits.bed = null;
  if (Object.hasOwn(edits, "roomId") || Object.hasOwn(edits, "bed")) {
    const bed = Object.hasOwn(edits, "bed") ? edits.bed : values.bed;
    if (merged.roomId === null) {
      if (bed !== null) fail(400, "Choose a room for the selected table.");
    } else {
      const room = await stmt(
        db,
        "SELECT capacity FROM rooms WHERE id=?",
        merged.roomId,
      ).first();
      if (!room || (bed !== null && bed >= room.capacity))
        fail(400, "Choose an existing room and a valid table if specified.");
    }
  }

  for (const [key, table, label] of [
    ["clientId", "clients", "client"],
    ["therapistId", "therapists", "therapist"],
    ["serviceId", "services", "treatment"],
  ]) {
    if (
      edits[key] &&
      !(await stmt(
        db,
        `SELECT id FROM ${table} WHERE id=?`,
        edits[key],
      ).first())
    )
      fail(400, `Choose an existing ${label}.`);
  }
  return edits;
}

async function saveAppointment(db, user, body, appointment) {
  const { row, values, overrides: previous } = appointment;
  if (body.version !== version(row)) fail(409, conflict);
  if (body.changes?.clientId)
    await requireSeen(db, user, "client", body.changes.clientId);
  const edits = await normalizeChanges(db, body, appointment, user.role);
  requireOpenDays(user, edits.date);
  if (!Object.keys(edits).length)
    return Response.json({ date: values.date, version: version(row) });
  const overrides = { ...previous, ...edits };
  for (const field of ["serviceId", "therapistId", ...priceFields])
    if (edits[field] === null) delete overrides[field];
  // Keep the edited time span valid even if a later source file changes duration.
  if (Object.hasOwn(edits, "start") || Object.hasOwn(edits, "duration")) {
    overrides.start = edits.start ?? values.start;
    overrides.duration = edits.duration ?? values.duration;
  }
  const before = Object.fromEntries(
    Object.keys(edits).map((key) => [key, values[key]]),
  );
  const correctionId = randomUUID();
  const time = new Date().toISOString();
  const [saved] = await db.batch([
    stmt(
      db,
      `INSERT INTO history_appointment_corrections(id,archive_id,source_evidence_hash,
         source_revision_import_id,source_client_id,actor_id,created_at,override_json)
       SELECT ?,id,evidence_hash,revision_import_id,source_client_id,?,?,?
       FROM history_appointments_effective
       WHERE id=? AND evidence_hash=? AND revision_import_id IS ? AND source_client_id IS ? AND correction_id IS ?
       RETURNING id`,
      correctionId,
      user.id,
      time,
      JSON.stringify(overrides),
      row.id,
      row.evidence_hash,
      row.revision_import_id,
      row.source_client_id,
      row.correction_id,
    ),
    stmt(
      db,
      `INSERT INTO audit_log(actor_id,action,entity,entity_id,before_json,after_json,created_at)
       SELECT actor_id,'correct','history_appointment',archive_id,?,?,created_at
       FROM history_appointment_corrections WHERE id=?`,
      JSON.stringify(before),
      JSON.stringify(edits),
      correctionId,
    ),
  ]);
  if (!saved.results[0]) fail(409, conflict);
  return Response.json({
    date: overrides.date ?? values.date,
    version: version(row, correctionId),
  });
}

export async function historyAppointmentCorrectionRoutes(
  request,
  db,
  user,
  preview = false,
) {
  const path = new URL(request.url).pathname;
  const match = path.match(/^\/api\/history\/appointments\/([^/]+)(\/star)?$/);
  if (!match) return null;
  const star = Boolean(match[2]);
  requirePermission(user, star ? "calendar" : "bookings");
  if (preview)
    fail(403, "Return to Owner to open the imported appointment editor.");
  if (!(star ? ["PUT"] : ["GET", "PATCH"]).includes(request.method))
    fail(405, "This action is not available for an imported appointment.");
  const id = text(match[1], 100, "imported appointment");
  const appointment = await importedAppointment(db, id, user.role);
  requireOpenDays(user, appointment.values.date);
  if (star) return changeStar(request, db, user, "imported", id);
  if (request.method === "GET")
    return Response.json({
      version: version(appointment.row),
      values: appointment.values,
    });
  const body = await readJSON(request, 16000);
  return saveAppointment(db, user, body, appointment);
}
