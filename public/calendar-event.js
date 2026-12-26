import { calendarTime } from "./calendar-geometry.js";

const escape = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        character
      ],
  );

export function calendarTreatmentColour(value) {
  // Existing amber presets keep their saved value and use the honey swatch.
  return /^#e7a346$/i.test(value) ? "#e3c675" : value;
}

// One entry for all durations of a treatment, also when its name has them.
export function calendarTreatmentKey(services) {
  const entries = new Map();
  for (const { name, duration, color } of services) {
    const treatment =
        name.replace(
          new RegExp(`[\\s·–-]*\\b${duration}\\s*(min\\w*\\.?)?\\s*$`, "i"),
          "",
        ) || name,
      colour = calendarTreatmentColour(color),
      key = JSON.stringify([treatment, colour]);
    entries.set(key, { name: treatment, colour });
  }
  return [...entries.values()];
}

export function calendarEventLabelAttributes(parts, client, showClientNames) {
  const withoutClient = escape(parts.join(" · "));
  if (!client) return `aria-label="${withoutClient}"`;
  const withClient = escape([...parts, client].join(" · "));
  return `aria-label="${showClientNames ? withClient : withoutClient}" data-appointment-label="${withClient}" data-appointment-label-without-client="${withoutClient}"`;
}

export function requestedTherapistHeart() {
  return '<span class="request-heart" title="Requested therapist" aria-hidden="true"><svg viewBox="0 0 24 24" fill="currentColor" focusable="false"><path d="M12 21.3 3.6 13a5.6 5.6 0 0 1 7.9-7.9l.5.5.5-.5a5.6 5.6 0 0 1 7.9 7.9L12 21.3Z"/></svg></span>';
}

const statusMarks = {
  confirmed: [
    "Confirmed",
    '<path d="M7.5 11v9H5a1.6 1.6 0 0 1-1.6-1.6v-5.8A1.6 1.6 0 0 1 5 11h2.5Zm0 0 3.9-7.4a2.1 2.1 0 0 1 2.1 2.1V9h4.9a2 2 0 0 1 2 2.3l-1.1 7a2 2 0 0 1-2 1.7H7.5"/>',
  ],
  done: ["Completed", '<path d="m4.5 12.8 4.7 4.7L19.8 6.7"/>'],
};
export const bookingStatusMarkName = (status) => statusMarks[status]?.[0];
export function bookingStatusMark(status) {
  const mark = statusMarks[status];
  return mark
    ? `<span class="event-status is-${status}" title="${mark[0]}" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" focusable="false">${mark[1]}</svg></span>`
    : "";
}

export function isAppointmentTagPress(event) {
  const badge = event.target.closest("[data-appointment-tags]");
  if (!badge || event.pointerType !== "touch") return Boolean(badge);
  // Touch targeting may shift a nearby tap from the time or treatment to the
  // badge. The original pointer position identifies the actual hit area.
  return badge.contains(
    badge.ownerDocument.elementFromPoint(event.clientX, event.clientY),
  );
}

export function calendarEventContent(a, { client, markers = "", meta = "" }) {
  return `<div class="event-content">
    <span class="event-time"><span class="event-start">${calendarTime(a.start)}</span><span class="event-time-separator">–</span><span class="event-end">${calendarTime(a.start + a.duration)}</span></span>
    <strong class="event-service">${escape(a.serviceName || "Treatment not recorded")}</strong>
    ${client ? `<span class="event-client">${escape(client)}</span>` : ""}
    ${markers ? `<div class="event-markers">${markers}</div>` : ""}
    ${meta ? `<div class="event-meta">${meta}</div>` : ""}
  </div>`;
}

export function fitCalendarCards(root) {
  // Read each layout before changing it, then measure the wrapped rows as a group.
  const text = root.ownerDocument.createRange();
  const below = [...root.querySelectorAll(".event-client")].filter((name) => {
    const width = name.clientWidth;
    if (name.scrollWidth > width) return true;
    if (!width) return false;
    // Integer widths miss the fraction of a pixel that can trigger ellipsis.
    const style = getComputedStyle(name);
    const available =
      name.getBoundingClientRect().width -
      parseFloat(style.paddingLeft) -
      parseFloat(style.paddingRight);
    text.selectNodeContents(name);
    return text.getBoundingClientRect().width > available;
  });
  for (const name of below)
    name.closest(".calendar-event").classList.add("is-client-below");
  // Each fact gets its line before the treatment gets a second one. On a card
  // too short for them all, the treatment stays, then the client.
  let full = [...root.querySelectorAll(".calendar-event")];
  for (const step of [
    "is-service-short",
    "is-meta-clipped",
    "is-client-clipped",
  ]) {
    full = full.filter((card) =>
      [
        ...card.querySelectorAll(".event-service,.event-client,.event-meta"),
      ].some(
        (row) =>
          row.offsetHeight > 0 &&
          row.offsetTop + row.offsetHeight > card.clientHeight,
      ),
    );
    for (const card of full) card.classList.add(step);
  }
  // The marks need their place more than the end time, which the card's own
  // length already shows.
  for (const time of [...root.querySelectorAll(".event-time")].filter(
    (time) => time.scrollWidth > time.clientWidth,
  ))
    time.closest(".calendar-event").classList.add("is-time-short");
}
