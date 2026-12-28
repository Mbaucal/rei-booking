import {
  calendarTop,
  calendarHeight,
  calendarTime,
} from "./calendar-geometry.js";
import {
  calendarEventContent,
  calendarEventLabelAttributes,
  calendarTreatmentColour,
  requestedTherapistHeart,
} from "./calendar-event.js";
import { leadingGraphemes } from "./display-text.js";
import { starMark } from "./stars.js";

const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const operator = (role) => ["owner", "reception"].includes(role);
const color = (value) =>
  /^#[\da-f]{6}$/i.test(value || "")
    ? calendarTreatmentColour(value)
    : "#708f89";
const released = (a) => ["cancelled", "no_show"].includes(a.status);
const statusLabel = (a) =>
  (Object.hasOwn(a, "statusLabel") ? a.statusLabel : a.sourceStatus) ||
  "Status not recorded";
export const isImportedAppointment = (a) => a?.imported === true;

// These resources are for the calendar only. Historical identities never enter
// the catalogue or become eligible booking/move targets through this helper.
export function calendarHistoryTherapists(current = [], historical = []) {
  const result = new Map(current.map((t) => [t.id, { ...t }]));
  for (const t of historical) {
    if (!result.has(t.id))
      result.set(t.id, {
        id: t.id,
        name: t.name,
        active: false,
        historyOnly: true,
        weekly: [],
        timeOff: [],
      });
  }
  return [...result.values()];
}

export function calendarAppointmentCounts(native = [], historical = []) {
  return {
    appointments: [...native, ...historical].filter((a) => !released(a)).length,
    imported: historical.length,
  };
}

export function calendarHistoryEventHTML(
  a,
  role,
  layout = {},
  showClientNames = true,
) {
  const left = layout.left ?? 0,
    width = layout.width ?? 100,
    client = operator(role) ? a.clientName || "Client not recorded" : "",
    status = statusLabel(a),
    time = `${calendarTime(a.start)}–${calendarTime(a.start + a.duration)}`,
    label = calendarEventLabelAttributes(
      [
        "Imported appointment",
        a.serviceName || "Treatment not recorded",
        time,
        `${a.duration} minutes`,
        status,
        ...(a.requestState === "yes" ? ["Requested therapist"] : []),
        ...(a.starred ? ["Starred"] : []),
      ],
      client,
      showClientNames,
    ),
    markers =
      starMark(a) + (a.requestState === "yes" ? requestedTherapistHeart() : ""),
    meta = `${released(a) ? `<span class="event-history-status">${esc(status)}</span>` : ""}<span class="event-origin" title="Imported history">Imported</span>`;
  return `<div class="calendar-event is-imported ${released(a) ? "is-released" : ""} ${a.status === "no_show" ? "is-no-show" : ""} ${width < 100 ? "is-overlapping" : ""}" role="button" tabindex="0" data-appointment="${esc(a.id)}" data-imported="true" style="top:${calendarTop(a.start)}px;height:${Math.max(4, calendarHeight(a.duration, 3))}px;left:calc(${left}% + 3px);width:calc(${width}% - 6px);--service:${color(a.color)}" ${label}>${calendarEventContent(a, { client, markers, meta })}</div>`;
}

export function calendarHistoryDetailsHTML(
  a,
  {
    role,
    variant = "summary",
    showClientName = true,
    canEdit = false,
    clientLink = true,
    inCalendar = true,
  },
) {
  const preview = variant === "preview",
    editable = !preview && operator(role) && canEdit && a.readOnly !== true,
    openClient = clientLink && a.clientId,
    clientName = a.clientName || "Client not recorded",
    status = statusLabel(a),
    date = new Date(a.date + "T12:00:00Z"),
    dateLabel = Number.isNaN(date.getTime())
      ? "Imported appointment"
      : new Intl.DateTimeFormat("en-GB", {
          weekday: "short",
          day: "numeric",
          month: "long",
          year: "numeric",
          timeZone: "UTC",
        }).format(date),
    field = (label, value) =>
      `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`,
    room =
      (a.roomName || "Not recorded") +
      (a.roomId && Number.isInteger(a.bed) ? ` · Table ${a.bed + 1}` : ""),
    statusClass = [
      "booked",
      "confirmed",
      "done",
      "cancelled",
      "no_show",
    ].includes(a.status)
      ? a.status
      : "unknown",
    request =
      a.requestState === "yes"
        ? `<p class="appointment-request is-fulfilled">${requestedTherapistHeart()}<span>Requested therapist</span></p>`
        : `<p class="appointment-no-request">${a.requestState === "no" ? "No specific therapist request" : "Request not recorded"}</p>`;
  // The role decides on the client and the actions, whatever the payload holds.
  return `<article class="appointment-summary is-imported-summary${preview ? " is-preview" : ""}" style="--service:${color(a.color)}">
    <header class="appointment-summary-heading"><p class="appointment-summary-date">${esc(dateLabel)}${preview ? starMark(a) : ""}</p><div><h2>${calendarTime(a.start)}<span>–</span>${calendarTime(a.start + a.duration)}</h2><span class="appointment-status status-${statusClass}">${esc(status)}</span></div></header>
    <p class="history-calendar-label">Imported history${!preview && !editable ? " · read-only" : ""}</p>
    ${operator(role) && showClientName ? `<section class="appointment-summary-client"><span class="appointment-client-symbol" aria-hidden="true">${esc(leadingGraphemes(clientName.trim(), 1).toUpperCase())}</span><div><span class="appointment-detail-label">Client</span><h3>${esc(clientName)}</h3></div></section>` : ""}
    <section class="appointment-summary-treatment"><span class="appointment-detail-label">Treatment</span><h3>${esc(a.serviceName || "Treatment not recorded")}</h3><div class="appointment-treatment-meta"><span>${esc(a.duration)} minutes</span></div></section>
    <dl class="appointment-summary-resources">${field("Therapist", a.therapistName || "Not recorded")}${field(a.roomId ? "Room" : "Room (source)", room)}</dl>
    ${request}
    ${!preview && operator(role) && (editable || openClient || !inCalendar) ? `<div class="appointment-summary-actions">${!inCalendar ? '<button class="btn primary" type="button" id="appointment-summary-show">Show in calendar</button>' : editable ? '<button class="btn primary" type="button" id="appointment-summary-edit-imported">Edit imported appointment</button>' : ""}${openClient ? '<button class="btn" type="button" id="appointment-summary-client">Open client profile</button>' : ""}</div>` : ""}
  </article>`;
}
