import {
  calendarTop,
  calendarHeight,
  calendarTime,
} from "./calendar-geometry.js";
import { starMark } from "./stars.js";

const escape = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[c],
  );
const operator = (role) => role === "owner" || role === "reception";
const overlaps = (a, b) =>
  a.start < b.start + b.duration && b.start < a.start + a.duration;
const holdsPlace = (a) =>
  a.imported !== true && !["cancelled", "no_show"].includes(a.status);

/**
 * What else has the therapist or the table of a booking at the same time. An
 * account with “Starred only” can book over what it does not see; nobody else can.
 * Blocked time stands in nobody's way on an earlier day.
 */
export function bookingClashes(booking, { appointments, blocks, past }) {
  if (!holdsPlace(booking)) return [];
  const others = [
    ...appointments
      .filter((a) => a.id !== booking.id && holdsPlace(a))
      .map((entry) => ({
        entry,
        name: entry.serviceName,
        therapist: entry.therapistId === booking.therapistId,
        table: entry.roomId === booking.roomId && entry.bed === booking.bed,
      })),
    ...blocks
      .filter((b) => b.blocksAvailability && !past)
      .map((entry) => ({
        entry,
        name: ["Blocked time", entry.title].filter(Boolean).join(": "),
        therapist:
          entry.resourceType === "therapist" &&
          entry.resourceId === booking.therapistId,
        table:
          entry.resourceType === "room" &&
          entry.resourceId === booking.roomId &&
          [null, booking.bed].includes(entry.bed),
      })),
  ];
  return others
    .filter(
      ({ entry, therapist, table }) =>
        (therapist || table) &&
        entry.date === booking.date &&
        overlaps(entry, booking),
    )
    .sort((a, b) => a.entry.start - b.entry.start);
}

// Visual lanes describe overlapping entries in the whole resource column.
// Physical table assignments remain on the records, independent of card width.
export function calendarResourceItems(
  resource,
  appointments = [],
  blocks = [],
) {
  const entries = [
    ...appointments
      .filter(
        (a) =>
          (a.imported === true ||
            !["cancelled", "no_show"].includes(a.status)) &&
          (resource.kind === "therapist"
            ? a.therapistId === resource.id
            : a.roomId === resource.id),
      )
      .map((record) => ({
        kind: "appointment",
        record,
        bed: resource.kind === "therapist" ? 0 : record.bed,
      })),
    ...blocks
      .filter(
        (b) => b.resourceType === resource.kind && b.resourceId === resource.id,
      )
      .map((record) => ({
        kind: "block",
        record,
        bed: resource.kind === "therapist" ? 0 : record.bed,
      })),
  ].sort(
    (a, b) =>
      a.record.start - b.record.start ||
      (a.kind === b.kind
        ? String(a.record.id).localeCompare(String(b.record.id))
        : a.kind === "appointment"
          ? -1
          : 1),
  );
  const items = [];
  let cluster = [],
    end = -1;
  const finish = () => {
    const lanes = [];
    for (const item of cluster) {
      let lane = lanes.findIndex((last) => !overlaps(last, item.record));
      if (lane < 0) lane = lanes.length;
      lanes[lane] = item.record;
      item.lane = lane;
    }
    for (const item of cluster)
      items.push({
        ...item,
        left: (item.lane * 100) / lanes.length,
        width: 100 / lanes.length,
      });
  };
  for (const item of entries) {
    if (cluster.length && item.record.start >= end) {
      finish();
      cluster = [];
    }
    cluster.push(item);
    end = Math.max(
      cluster.length === 1 ? -1 : end,
      item.record.start + item.record.duration,
    );
  }
  if (cluster.length) finish();
  return items;
}

export function calendarBlockLabel(block, role) {
  return operator(role) && block.title
    ? block.title
    : block.blocksAvailability
      ? "Blocked time"
      : "Calendar note";
}

export function calendarBlockHTML(item, role) {
  const b = item.record,
    title = calendarBlockLabel(b, role);
  const short = calendarHeight(b.duration) < 32;
  const preview = b.duration <= 15 && operator(role) && b.note ? b.note : title;
  const time = `${calendarTime(b.start)}–${calendarTime(b.start + b.duration)}`;
  const kind = b.blocksAvailability ? "Blocked time" : "Note only";
  return `<button type="button" class="calendar-block ${b.blocksAvailability ? "is-blocking" : "is-note-only"}${short ? " is-short" : ""}${item.width < 100 ? " is-overlapping" : ""}" data-calendar-block="${escape(b.id)}" data-block-bed="${item.bed}" style="top:${calendarTop(b.start)}px;height:${calendarHeight(b.duration, 2)}px;left:calc(${item.left}% + 3px);width:calc(${item.width}% - 6px)" aria-label="${escape(`${kind}: ${title}. ${time}. ${b.duration} minutes.${b.starred ? " Starred." : ""}`)}"><span class="block-time"><span class="block-start">${calendarTime(b.start)}</span><span class="block-time-separator">–</span><span class="block-end">${calendarTime(b.start + b.duration)}</span></span><strong>${b.blocksAvailability ? "" : '<span aria-hidden="true">✎</span> '}${escape(preview)}</strong>${operator(role) && b.note ? `<span class="block-note">${escape(b.note)}</span>` : ""}${starMark(b)}</button>`;
}

export function calendarBlockDetailsHTML(
  block,
  { role, catalogue, canEdit = operator(role) },
) {
  const resource = (
    block.resourceType === "room" ? catalogue.rooms : catalogue.therapists
  ).find((r) => r.id === block.resourceId);
  const place =
    (resource?.name || "Resource unavailable") +
    (block.resourceType === "room"
      ? block.bed === null
        ? " · All tables"
        : ` · Table ${block.bed + 1}`
      : "");
  return `<article class="calendar-block-details"><p class="block-detail-time">${calendarTime(block.start)}–${calendarTime(block.start + block.duration)} <span>· ${block.duration} minutes</span></p><h3>${escape(calendarBlockLabel(block, role))}</h3><p>${escape(place)}</p><p class="block-detail-kind">${block.blocksAvailability ? "Blocked time · appointments cannot overlap this resource." : "Note only · appointments can still be booked."}</p>${operator(role) && block.note ? `<section><span class="appointment-detail-label">Note</span><p class="client-note">${escape(block.note)}</p></section>` : ""}${canEdit ? '<div class="calendar-block-actions"><button type="button" class="btn primary" id="calendar-block-edit">Edit blocked time</button><button type="button" class="btn" id="calendar-block-reschedule">Move calendar entry</button><button type="button" class="btn danger" id="calendar-block-remove">Remove</button></div><p class="error" id="calendar-block-error" role="alert" hidden></p>' : ""}</article>`;
}
