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

export function calendarEventLabelAttributes(parts, client, showClientNames) {
  const withoutClient = escape(parts.join(" · "));
  if (!client) return `aria-label="${withoutClient}"`;
  const withClient = escape([...parts, client].join(" · "));
  return `aria-label="${showClientNames ? withClient : withoutClient}" data-appointment-label="${withClient}" data-appointment-label-without-client="${withoutClient}"`;
}

export function requestedTherapistHeart() {
  return '<span class="request-heart" title="Requested therapist" aria-hidden="true"><svg viewBox="0 0 24 24" fill="currentColor" focusable="false"><path d="M12 21.3 3.6 13a5.6 5.6 0 0 1 7.9-7.9l.5.5.5-.5a5.6 5.6 0 0 1 7.9 7.9L12 21.3Z"/></svg></span>';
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

export function fitCalendarClientNames(root) {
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
  const clipped = below.filter((name) => {
    const card = name.closest(".calendar-event");
    const footer = card.querySelector(".event-meta")?.offsetHeight || 0;
    return (
      name.offsetHeight > 0 &&
      name.offsetTop + name.offsetHeight + (footer ? footer + 1 : 0) >
        card.clientHeight
    );
  });
  for (const name of clipped)
    name.closest(".calendar-event").classList.add("is-client-clipped");
}
