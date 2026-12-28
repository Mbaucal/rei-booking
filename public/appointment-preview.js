import {
  isImportedAppointment,
  calendarHistoryDetailsHTML,
} from "./calendar-history.js";
import {
  canViewClientCalendarContext,
  clientCalendarContextHTML,
} from "./client-calendar-context.js";
import {
  calendarTreatmentColour,
  isAppointmentTagPress,
  requestedTherapistHeart,
} from "./calendar-event.js";
import { renderTagSummary } from "./tag-editor.js";
import { leadingGraphemes } from "./display-text.js";
import { isReleasedBooking } from "./booking-status.js";
import { starMark } from "./stars.js";

const escape = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const statuses = {
  booked: "Booked",
  confirmed: "Confirmed",
  done: "Completed",
  cancelled: "Cancelled",
  no_show: "No-show",
};
const clock = (minute) =>
  `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
const money = (cents) =>
  new Intl.NumberFormat("en-GB", { style: "currency", currency: "RSD" }).format(
    cents / 100,
  );
const dateLabel = (date) => {
  const parsed = new Date(date + "T12:00:00Z");
  return Number.isNaN(parsed.getTime())
    ? "Appointment"
    : new Intl.DateTimeFormat("en-GB", {
        weekday: "short",
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      }).format(parsed);
};

export function appointmentTagIndicator({
  accessible = false,
  trigger = false,
} = {}) {
  return `<span class="appointment-tag-indicator" ${accessible ? 'role="img" aria-label="Has tags"' : 'aria-hidden="true"'}${trigger ? " data-appointment-tags" : ""}><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true" focusable="false"><path d="M2 3v4.4l5.8 5.8a1.2 1.2 0 0 0 1.7 0l3.7-3.7a1.2 1.2 0 0 0 0-1.7L7.4 2H3a1 1 0 0 0-1 1Z"/><circle cx="5.1" cy="5.1" r=".8" fill="currentColor" stroke="none"/></svg></span>`;
}

const tagsRegion =
  '<div class="appointment-preview-tags tag-groups tag-summary" aria-live="polite"><p class="hint">Loading tags…</p></div>';

const statusIcons = {
  confirmed: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  done: '<circle cx="12" cy="12" r="9"/><path d="m8 12.3 2.8 2.8L16 9.7"/>',
  no_show:
    '<circle cx="10" cy="8" r="4"/><path d="M3.5 20v-1a6.5 6.5 0 0 1 9-6m3.5 2 5 5m0-5-5 5"/>',
  cancelled: '<circle cx="12" cy="12" r="9"/><path d="m6 18 12-12"/>',
};

// What else has this therapist or this table meanwhile (`bookingClashes`).
function clashesHTML(clashes) {
  if (!clashes.length) return "";
  const rows = clashes.map(({ entry, name, therapist, table }) => {
    const shared = [therapist && "therapist", table && "table"].filter(Boolean);
    return `<li><strong>${escape(clock(entry.start))}–${escape(clock(entry.start + entry.duration))}</strong> ${escape(name)} · same ${shared.join(" and ")}</li>`;
  });
  return `<section class="appointment-clashes"><svg viewBox="0 0 24 24" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 3.6 21.8 20.4H2.2Z" fill="currentColor" stroke="currentColor"/><path d="M12 9.4v5M12 17.6v.1"/></svg><div><h3>Double booked</h3><ul>${rows.join("")}</ul></div></section>`;
}

// The next step of a visit, next to its current status: one tap instead of the
// whole form.
function quickStatusesHTML(current, quickStatuses) {
  if (!quickStatuses.length) return "";
  const next =
    current !== "done" &&
    ["done", "confirmed"].find((status) => quickStatuses.includes(status));
  return `<section class="appointment-quick-status"><span class="appointment-detail-label" id="appointment-quick-status-label">Mark as</span><div role="group" aria-labelledby="appointment-quick-status-label">${quickStatuses
    .map(
      (status) =>
        `<button class="btn is-${status}${status === next ? " is-next" : ""}" type="button" data-booking-status="${status}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${statusIcons[status]}</svg>${escape(statuses[status])}</button>`,
    )
    .join("")}</div></section>`;
}

// Cancelled and no-show bookings are outside the schedule: they can be restored,
// not moved. Details opened away from their calendar day link to that day.
function actionsHTML(a, { inCalendar, clientLink, canBook, readOnly }) {
  const released = isReleasedBooking(a);
  const action = (id, label, extra = "") =>
    `<button class="btn${extra}" type="button" id="appointment-summary-${id}">${label}</button>`;
  return `<div class="appointment-summary-actions">${[
    canBook && released ? action("restore", "Restore booking", " primary") : "",
    canBook
      ? action("edit", "Edit appointment", released ? "" : " primary")
      : "",
    !released && !inCalendar ? action("show", "Show in calendar") : "",
    canBook && inCalendar && ["booked", "confirmed"].includes(a.status)
      ? action("reschedule", "Reschedule")
      : "",
    // A voucher covers a completed visit that no package has paid for.
    canBook &&
    a.status === "done" &&
    a.payment?.method !== "package" &&
    !readOnly
      ? action("voucher", "Pay with voucher")
      : "",
    clientLink && a.clientId ? action("client", "Open client profile") : "",
  ].join("")}</div>`;
}

// Whitelist again at rendering time, including when a caller accidentally passes
// an owner-shaped object to a therapist or reception view. No client fetches.
export function appointmentDetailsHTML(
  appointment,
  {
    role,
    catalogue,
    variant = "summary",
    clientContext = null,
    showClientName = true,
    showTags = false,
    inCalendar = true,
    clientLink = true,
    canBook = true,
    quickStatuses = [],
    readOnly = false,
    clashes = [],
  },
) {
  if (isImportedAppointment(appointment))
    return calendarHistoryDetailsHTML(appointment, {
      role,
      variant,
      showClientName,
    });
  const a = appointment,
    preview = variant === "preview";
  const operator = role === "owner" || role === "reception";
  const therapist =
    catalogue.therapists.find((t) => t.id === a.therapistId)?.name ||
    "Therapist unavailable";
  const room =
    catalogue.rooms.find((r) => r.id === a.roomId)?.name || "Room unavailable";
  const requestedName =
    catalogue.therapists.find((t) => t.id === a.requestedTherapistId)?.name ||
    "Requested therapist";
  const requested = Boolean(a.requestedTherapistId);
  const fulfilled = a.requestedTherapistId === a.therapistId;
  const color = /^#[\da-f]{6}$/i.test(a.color || "")
    ? calendarTreatmentColour(a.color)
    : "#a8863d";
  const status = statuses[a.status] || "Appointment";
  const clientName =
    a.clientName || (a.clientId ? "Client name unavailable" : "Walk-in");
  const context =
    operator && a.clientId && clientCalendarContextHTML(clientContext, role);
  const price = operator && Number.isSafeInteger(a.netCents) && a.netCents >= 0;
  const fullPrice =
    price && Number.isSafeInteger(a.grossCents) && a.grossCents > a.netCents;
  const packagePayment =
    operator && a.payment?.method === "package" ? a.payment : null;
  const field = (name, value) =>
    `<div><dt>${escape(name)}</dt><dd>${escape(value)}</dd></div>`;
  return `<article class="appointment-summary${preview ? " is-preview" : ""}" style="--service:${color}">
    <header class="appointment-summary-heading"><p class="appointment-summary-date">${escape(dateLabel(a.date))}${preview ? starMark(a) : ""}</p><div><h2>${escape(clock(a.start))}<span>–</span>${escape(clock(a.start + a.duration))}</h2><span class="appointment-status status-${Object.hasOwn(statuses, a.status) ? a.status : "unknown"}">${escape(status)}</span></div></header>
    ${clashesHTML(clashes)}
    ${!preview && operator ? quickStatusesHTML(a.status, quickStatuses) : ""}
    ${operator && showClientName ? `<section class="appointment-summary-client"><span class="appointment-client-symbol" aria-hidden="true">${a.clientId ? escape(leadingGraphemes(clientName.trim(), 1).toUpperCase()) : "◇"}</span><div><span class="appointment-detail-label">Client</span><h3>${escape(clientName)}${preview && a.hasTags === true ? appointmentTagIndicator({ accessible: true }) : ""}</h3></div></section>` : ""}
    ${preview && operator && showTags && a.hasTags === true ? tagsRegion : ""}
    ${operator && a.clientId ? `<div${preview ? "" : ' id="summary-client-context"'} class="appointment-client-context" aria-live="polite"${context ? "" : " hidden"}>${context || ""}</div>` : ""}
    <section class="appointment-summary-treatment"><span class="appointment-detail-label">Treatment</span><h3>${escape(a.serviceName)}</h3><div class="appointment-treatment-meta"><span>${escape(a.duration)} minutes</span>${price ? `<span class="appointment-treatment-price">${escape(money(a.netCents))}${fullPrice ? `<small>Full price ${escape(money(a.grossCents))}</small>` : ""}</span>` : ""}</div></section>
    <dl class="appointment-summary-resources">${field("Therapist", therapist)}${field("Room", room + ` · Table ${a.bed + 1}`)}</dl>
    ${!preview && packagePayment ? `<dl class="appointment-summary-resources appointment-summary-package"><div><dt>Massage package</dt><dd>${escape(packagePayment.name || "Massage package")}${packagePayment.code ? `<small>${escape(packagePayment.code)}</small>` : ""}</dd></div>${field("Package use", packagePayment.applied ? "Counted" : "Returned")}</dl>` : ""}
    ${requested ? `<p class="appointment-request ${fulfilled ? "is-fulfilled" : "is-reassigned"}">${requestedTherapistHeart()}<span><strong>${escape(requestedName)} requested</strong>${!fulfilled ? `<small>Assigned to ${escape(therapist)}</small>` : ""}</span></p>` : '<p class="appointment-no-request">No specific therapist request</p>'}
    ${!preview && operator && a.note ? `<section class="appointment-summary-note"><span class="appointment-detail-label">Appointment note</span><p>${escape(a.note)}</p></section>` : ""}
    ${!preview && operator && a.createdAt && !Number.isNaN(Date.parse(a.createdAt)) ? `<p class="appointment-created">Booked on ${escape(new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Belgrade" }).format(new Date(a.createdAt)))}</p>` : ""}
    ${!preview && operator ? actionsHTML(a, { inCalendar, clientLink, canBook, readOnly }) : ""}
  </article>`;
}

export function appointmentPreviewPosition(anchor, size, viewport) {
  const margin = 10,
    gap = 10;
  const left = viewport.left || 0,
    top = viewport.top || 0;
  const minX = left + margin,
    minY = top + margin;
  const maxX = Math.max(minX, left + viewport.width - size.width - margin);
  const maxY = Math.max(minY, top + viewport.height - size.height - margin);
  const preferredX =
    anchor.right + gap <= maxX
      ? anchor.right + gap
      : anchor.left - size.width - gap;
  return {
    left: Math.max(minX, Math.min(maxX, preferredX)),
    top: Math.max(minY, Math.min(maxY, anchor.top)),
  };
}

export function mountAppointmentPreview({
  root,
  appointments,
  role,
  catalogue,
  loadClientContext,
  loadTags,
  showClientNames = () => true,
  clashesOf = () => [],
  isCurrent,
  isBusy = () => false,
}) {
  const doc = root.ownerDocument,
    win = doc.defaultView,
    lifecycle = new AbortController();
  const listen = (el, name, fn, options = {}) =>
    el.addEventListener(name, fn, { ...options, signal: lifecycle.signal });
  const card = doc.createElement("aside");
  card.id = "appointment-hover";
  card.className = "appointment-hover";
  card.setAttribute("role", "tooltip");
  card.hidden = true;
  doc.body.append(card);
  let anchor = null,
    showTimer,
    hideTimer,
    previewVersion = 0,
    pinnedTags = false,
    touchPress = null,
    suppressed = null,
    inputModality = "keyboard";
  const hoverCapability = win.matchMedia?.("(any-hover: hover)");
  const scrollPositionsAtShow = new Map();
  const clientContexts = new Map();
  const appointmentTags = new Map();
  const available = () => isCurrent() && !isBusy();
  const stillShowing = (element, version) =>
    version === previewVersion &&
    anchor === element &&
    element.isConnected &&
    !card.hidden &&
    available();
  const canLoadTags = (appointment) =>
    loadTags &&
    (role === "owner" || role === "reception") &&
    appointment.hasTags === true &&
    !isImportedAppointment(appointment);
  function dismiss() {
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    if (anchor?.getAttribute("aria-describedby") === card.id)
      anchor.removeAttribute("aria-describedby");
    anchor = null;
    previewVersion++;
    pinnedTags = false;
    scrollPositionsAtShow.clear();
    card.hidden = true;
    card.innerHTML = "";
  }
  function positionCard() {
    const viewport = {
      left: win.visualViewport?.offsetLeft || 0,
      top: win.visualViewport?.offsetTop || 0,
      width: win.visualViewport?.width || doc.documentElement.clientWidth,
      height: win.visualViewport?.height || win.innerHeight,
    };
    card.style.maxWidth = `${Math.max(1, viewport.width - 20)}px`;
    card.style.maxHeight = `${Math.max(1, viewport.height - 20)}px`;
    card.hidden = false;
    const target = pinnedTags
      ? anchor.querySelector("[data-appointment-tags]") || anchor
      : anchor;
    const rect = target.getBoundingClientRect();
    const size = card.getBoundingClientRect();
    const position = appointmentPreviewPosition(rect, size, viewport);
    if (
      pinnedTags &&
      rect.right + size.width + 20 > viewport.left + viewport.width &&
      rect.left - size.width - 20 < viewport.left
    ) {
      // On phones, keep the badge reachable for a second tap.
      const gap = 10;
      const above = rect.top - viewport.top - gap * 2;
      const below = viewport.top + viewport.height - rect.bottom - gap * 2;
      if (Math.max(above, below) > 0) {
        const placeBelow = above < size.height && below >= above;
        card.style.maxHeight = `${placeBelow ? below : above}px`;
        position.top = placeBelow
          ? rect.bottom + gap
          : rect.top - gap - card.getBoundingClientRect().height;
      }
    }
    card.style.left = `${position.left}px`;
    card.style.top = `${position.top}px`;
  }
  async function showClientContext(appointment, eventElement, version) {
    if (
      !loadClientContext ||
      !canViewClientCalendarContext(role) ||
      !appointment.clientId ||
      isImportedAppointment(appointment)
    )
      return;
    const id = appointment.clientId;
    let request = clientContexts.get(id);
    if (!request) {
      request = Promise.resolve().then(() => loadClientContext(id));
      clientContexts.set(id, request);
    }
    try {
      const data = await request;
      if (!stillShowing(eventElement, version)) return;
      const region = card.querySelector(".appointment-client-context");
      region.innerHTML = clientCalendarContextHTML(data, role);
      region.hidden = !region.firstElementChild;
      if (!region.hidden) positionCard();
    } catch {
      if (clientContexts.get(id) === request) clientContexts.delete(id);
    }
  }
  async function showAppointmentTags(appointment, eventElement, version) {
    const id = appointment.id;
    let request = appointmentTags.get(id);
    if (!request) {
      request = Promise.resolve().then(() => loadTags(appointment));
      appointmentTags.set(id, request);
    }
    try {
      const data = await request;
      if (!stillShowing(eventElement, version)) return;
      const region = card.querySelector(".appointment-preview-tags");
      renderTagSummary(region, data);
      if (!region.firstElementChild) region.textContent = "No tags";
      positionCard();
    } catch {
      if (appointmentTags.get(id) === request) appointmentTags.delete(id);
      if (!stillShowing(eventElement, version)) return;
      card.querySelector(".appointment-preview-tags").textContent =
        "Tags could not be loaded.";
      positionCard();
    }
  }
  function show(eventElement, tagsOnly = false) {
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    if (
      !eventElement?.isConnected ||
      !available() ||
      suppressed === eventElement
    )
      return;
    const appointment = appointments.find(
      (a) => a.id === eventElement.dataset.appointment,
    );
    if (!appointment || (tagsOnly && !canLoadTags(appointment))) return;
    if (anchor !== eventElement) dismiss();
    anchor = eventElement;
    pinnedTags = tagsOnly;
    const version = ++previewVersion;
    const withTags = Boolean(canLoadTags(appointment));
    card.className = tagsOnly
      ? "appointment-hover is-tags-only"
      : "appointment-hover";
    card.innerHTML = tagsOnly
      ? tagsRegion
      : appointmentDetailsHTML(appointment, {
          role,
          catalogue,
          variant: "preview",
          showClientName: showClientNames(),
          showTags: withTags,
          clashes: clashesOf(appointment),
        });
    positionCard();
    for (let node = root; node; node = node.parentElement)
      scrollPositionsAtShow.set(node, {
        top: node.scrollTop,
        left: node.scrollLeft,
      });
    anchor.setAttribute("aria-describedby", card.id);
    if (!tagsOnly) void showClientContext(appointment, eventElement, version);
    if (withTags) void showAppointmentTags(appointment, eventElement, version);
  }
  function leave() {
    if (pinnedTags) return;
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    hideTimer = setTimeout(dismiss, 180);
  }
  const eventAt = (target) => target?.closest?.("[data-appointment]");
  listen(root, "pointerover", (event) => {
    if (
      pinnedTags ||
      event.pointerType === "touch" ||
      event.buttons ||
      hoverCapability?.matches === false
    )
      return;
    const item = eventAt(event.target);
    if (!item || eventAt(event.relatedTarget) === item) return;
    suppressed = null;
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    if (item === anchor) return;
    if (anchor) dismiss();
    showTimer = setTimeout(() => show(item), 110);
  });
  listen(root, "pointerout", (event) => {
    // Touch leaves the element when the finger lifts, before compatibility
    // focus/click events. Keep the tap dismissed through that whole sequence.
    if (event.pointerType === "touch") return;
    const item = eventAt(event.target);
    if (!item || eventAt(event.relatedTarget) === item) return;
    if (suppressed === item) suppressed = null;
    if (card.contains(event.relatedTarget)) {
      clearTimeout(hideTimer);
      return;
    }
    leave();
  });
  listen(card, "pointerenter", () => clearTimeout(hideTimer));
  listen(card, "pointerleave", (event) => {
    if (!anchor?.contains(event.relatedTarget)) leave();
  });
  listen(root, "focusin", (event) => {
    // A tap can focus a card before its click. Showing a clamped tooltip here
    // would cover the finger and may steal that click from the appointment.
    if (
      pinnedTags ||
      inputModality === "touch" ||
      (hoverCapability?.matches === false && inputModality !== "keyboard")
    )
      return;
    const item = eventAt(event.target);
    if (item) show(item);
  });
  listen(root, "focusout", (event) => {
    const item = eventAt(event.target);
    // Dismissal suppresses only the current interaction. A fresh keyboard visit
    // must show details again, just as leaving and re-entering with a pointer.
    if (item && eventAt(event.relatedTarget) !== item && suppressed === item)
      suppressed = null;
    if (item && !card.contains(event.relatedTarget)) leave();
  });
  listen(
    doc,
    "pointerdown",
    (event) => {
      inputModality = event.pointerType === "touch" ? "touch" : "pointer";
      const item = eventAt(event.target);
      const tag = Boolean(item && isAppointmentTagPress(event));
      touchPress = event.pointerType === "touch" ? { item, tag } : null;
      if (card.contains(event.target) || (pinnedTags && item === anchor && tag))
        return;
      suppressed = item;
      dismiss();
    },
    { capture: true },
  );
  listen(
    root,
    "keydown",
    (event) => {
      if (["Enter", " "].includes(event.key) && eventAt(event.target)) {
        suppressed = eventAt(event.target);
        dismiss();
      }
    },
    { capture: true },
  );
  listen(
    doc,
    "keydown",
    (event) => {
      inputModality = "keyboard";
      if (event.key === "Escape") {
        suppressed = anchor;
        dismiss();
      }
    },
    { capture: true },
  );
  listen(
    doc,
    "scroll",
    (event) => {
      if (card.contains(event.target)) return;
      const scroller =
        event.target === doc ? doc.scrollingElement : event.target;
      const previous = scrollPositionsAtShow.get(scroller);
      if (
        !card.hidden &&
        previous &&
        previous.top === scroller.scrollTop &&
        previous.left === scroller.scrollLeft
      )
        return;
      dismiss();
    },
    { capture: true, passive: true },
  );
  listen(win, "resize", dismiss);
  if (win.visualViewport) {
    listen(win.visualViewport, "resize", dismiss);
    listen(win.visualViewport, "scroll", dismiss);
  }
  return {
    dismiss,
    handleTagClick(eventElement, event) {
      const press = touchPress;
      touchPress = null;
      const tag =
        press?.item === eventElement
          ? press.tag
          : event.target.closest("[data-appointment-tags]");
      if (!tag) return false;
      if (pinnedTags && anchor === eventElement) {
        suppressed = eventElement;
        dismiss();
      } else {
        suppressed = null;
        show(eventElement, true);
      }
      return true;
    },
    dispose() {
      dismiss();
      lifecycle.abort();
      card.remove();
    },
  };
}
