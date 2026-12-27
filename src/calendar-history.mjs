import { digest, fail } from "./security.mjs";
import { isoDate } from "./domain.mjs";
import {
  historySalonLabelKey,
  readHistorySalonContext,
} from "./history-salon.mjs";
import { historicalReportStatus } from "./history-reports.mjs";
import {
  ensureHistoryAppointmentCorrectionSchema,
  historyPeriodCandidates,
} from "./history-appointment-correction-schema.mjs";
import { ensureStarSchema, starColumn, starView } from "./stars.mjs";
import { suggestedTreatmentColour } from "./treatment-colours.mjs";

export const CALENDAR_HISTORY_LIMIT = 5000;
const stmt = (db, query, ...args) => db.prepare(query).bind(...args);
const key = (kind, source, label, duration) =>
  JSON.stringify([kind, source, historySalonLabelKey(label), duration]);
const syntheticId = (kind, source, label, duration) =>
  `history:${kind}:${digest(key(kind, source, label, duration))}`;
const sourceLabel = (value, fallback) =>
  typeof value === "string" && value.trim() ? value : fallback;

/** The days that a calendar asks for; without the last one, only the first. */
export function calendarPeriod({ from: first, to: last }) {
  const from = isoDate(first),
    to = isoDate(last || from);
  if (from > to || (Date.parse(to) - Date.parse(from)) / 86400000 > 30)
    fail(400, "Choose a range of up to 31 days.");
  return { from, to };
}

// History uses the salon's corrections, with source labels as a fallback.
// These records are also displayed independently of live slot reservations.
// `starredOnly` leaves out every record without a star.
export async function loadCalendarHistory(
  db,
  days,
  user,
  { starredOnly = false } = {},
) {
  const { role } = user;
  if (!["owner", "reception", "therapist"].includes(role))
    fail(403, "You do not have access to the calendar.");
  const { from, to } = calendarPeriod(days);
  const operator = role === "owner" || role === "reception";
  // Even the SQL projection omits client identity for therapist requests. Raw
  // source rows, contact details, private notes and financial fields stay out of
  // every calendar-history response.
  const read = async () => {
    await ensureHistoryAppointmentCorrectionSchema(db);
    await ensureStarSchema(db);
    return [
      stmt(
        db,
        `${historyPeriodCandidates} SELECT h.id,h.source,h.date,h.start_minute,h.duration,h.source_duration,h.source_status,h.completion_state,
        h.correction_status,h.status_label,h.correction_therapist_id,h.correction_service_id,
        h.correction_room_id,h.correction_bed,h.correction_room_overridden,
        t.name AS corrected_therapist_name,s.name AS corrected_service_name,
        s.color AS corrected_service_color,r.name AS corrected_room_name,
        json_extract(h.record_json,'$.sourceTherapistLabel') AS therapist_label,
        json_extract(h.record_json,'$.sourceServiceLabel') AS service_label,
        json_extract(h.record_json,'$.sourceRoomLabel') AS room_label,
        COALESCE(h.correction_request_state,json_extract(h.record_json,'$.requestState')) AS request_state
        ${operator ? ",h.client_id,h.correction_client_overridden,c.name AS client_name,json_extract(h.record_json,'$.sourceClientLabel') AS client_label" + (starredOnly ? "" : starColumn(user, "imported", "h.id")) : ""}
       FROM candidates CROSS JOIN history_appointments_effective h ON h.id=candidates.id
       LEFT JOIN therapists t ON t.id=h.correction_therapist_id
       LEFT JOIN services s ON s.id=h.correction_service_id
       LEFT JOIN rooms r ON r.id=h.correction_room_id
       ${operator ? "LEFT JOIN clients c ON c.id=h.client_id" : ""}
       WHERE h.date BETWEEN ?1 AND ?2${starredOnly ? " AND EXISTS(SELECT 1 FROM starred_imported_appointments WHERE item_id=h.id)" : ""}
       ORDER BY h.date,h.start_minute,h.id LIMIT ${CALENDAR_HISTORY_LIMIT + 1}`,
        from,
        to,
      ),
      stmt(
        db,
        "SELECT id,name FROM therapists WHERE id IN(SELECT entity_id FROM history_catalogue_links WHERE kind='therapist')",
      ),
      stmt(
        db,
        "SELECT id,color FROM services WHERE id IN(SELECT entity_id FROM history_catalogue_links WHERE kind='service')",
      ),
    ];
  };
  const context = await readHistorySalonContext(db, read);
  const [selected, therapists, services] = context.results;
  if (selected.results.length > CALENDAR_HISTORY_LIMIT)
    fail(
      422,
      "This calendar period contains more than 5,000 imported records. Choose a shorter period; no records were omitted.",
    );
  const links = new Map(
    context.links.map((link) => [
      JSON.stringify([link.kind, link.source, link.labelKey, link.duration]),
      link.entityId,
    ]),
  );
  const mappedTherapists = new Map(therapists.results.map((t) => [t.id, t]));
  const mappedServices = new Map(services.results.map((s) => [s.id, s]));
  const resources = new Map();
  const appointments = selected.results.map((row) => {
    const therapistId =
      row.correction_therapist_id ||
      links.get(key("therapist", row.source, row.therapist_label, 0)) ||
      syntheticId("therapist", row.source, row.therapist_label, 0);
    const serviceId =
      row.correction_service_id ||
      links.get(
        key("service", row.source, row.service_label, row.source_duration),
      ) ||
      syntheticId(
        "service",
        row.source,
        row.service_label,
        row.source_duration,
      );
    const therapistName = sourceLabel(
      row.corrected_therapist_name || row.therapist_label,
      "Unknown source therapist",
    );
    if (!resources.has(therapistId))
      resources.set(therapistId, {
        id: therapistId,
        name: mappedTherapists.get(therapistId)?.name || therapistName,
        kind: "therapist",
        historyOnly: true,
        active: false,
      });
    const color =
      row.corrected_service_color || mappedServices.get(serviceId)?.color;
    return {
      id: `history:${row.id}`,
      imported: true,
      readOnly: !operator,
      source: row.source,
      date: row.date,
      start: row.start_minute,
      duration: row.duration,
      status:
        row.correction_status ??
        historicalReportStatus(row.source_status, row.completion_state),
      statusLabel: row.status_label,
      sourceStatus: row.source_status,
      therapistId,
      therapistName,
      serviceId,
      serviceName: sourceLabel(
        row.corrected_service_name || row.service_label,
        "Unknown source treatment",
      ),
      roomId: row.correction_room_id,
      bed: row.correction_bed,
      roomName: row.correction_room_overridden
        ? row.corrected_room_name
        : sourceLabel(row.room_label, null),
      requestState: ["yes", "no"].includes(row.request_state)
        ? row.request_state
        : "unknown",
      color: /^#[a-f\d]{6}$/i.test(color || "")
        ? color
        : suggestedTreatmentColour(row.service_label, "#a8863d"),
      ...(operator
        ? {
            ...starView(row),
            clientId: row.client_id,
            clientName: sourceLabel(
              row.client_name,
              row.correction_client_overridden
                ? "Walk-in"
                : sourceLabel(row.client_label, "Client name unavailable"),
            ),
          }
        : {}),
    };
  });
  // Preserve different source records even when a live appointment overlaps.
  // A shared client/time alone is not enough evidence to discard a visit.
  return {
    appointments,
    therapists: [...resources.values()].sort(
      (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
    ),
    metadata: {
      from,
      to,
      loadedRows: appointments.length,
      roomlessRows: appointments.filter((appointment) => !appointment.roomId)
        .length,
      archiveRevision: context.archiveRevision,
      catalogueRevision: context.catalogueRevision,
    },
  };
}
