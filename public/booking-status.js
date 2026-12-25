import { isImportedAppointment } from "./calendar-history.js";

const released = new Set(["cancelled", "no_show"]);

/** Cancelled and no-show bookings leave the schedule, so they need their own way back. */
export const isReleasedBooking = (booking) =>
  !isImportedAppointment(booking) && released.has(booking.status);

export const releasedBookings = (bookings = []) =>
  bookings
    .filter(isReleasedBooking)
    .sort((a, b) => a.start - b.start || String(a.id).localeCompare(b.id));

/** A visit whose time has passed was most likely completed; a coming one is booked. */
export const restoredBookingStatus = (booking, { today, minute }) =>
  booking.date < today ||
  (booking.date === today && booking.start + booking.duration <= minute)
    ? "done"
    : "booked";

/** The saved record with another status. An unchanged payment stays out, as in calendar moves. */
export function bookingStatusChange(booking, status, extra = {}) {
  const body = { ...booking, ...extra, status };
  delete body.payment;
  return body;
}

export function releasedBookingsHTML(
  bookings,
  { esc, clock, statusName, therapistName },
) {
  return `<ul class="released-bookings">${bookings
    .map(
      (a) =>
        `<li><button type="button" class="released-booking" data-released-booking="${esc(a.id)}"><span class="released-booking-time">${esc(clock(a.start))}–${esc(clock(a.start + a.duration))}</span><span class="released-booking-details"><strong>${esc(a.clientName || "Walk-in")}</strong><span>${esc(a.serviceName)} · ${esc(therapistName(a.therapistId))}</span></span><span class="status ${esc(a.status)}">${esc(statusName(a.status))}</span></button></li>`,
    )
    .join("")}</ul>`;
}

export function bookingStatusFormHTML(
  booking,
  {
    esc,
    clock,
    statusName,
    therapistName,
    roomName,
    label,
    statuses,
    selected,
    reasonField,
    errorField,
  },
) {
  const packageUse =
    booking.payment?.method === "package" && !booking.payment.applied
      ? `<p class="hint">Paid with ${esc(booking.payment.name || "a massage package")}. Restoring uses one massage from it again.</p>`
      : "";
  return `<form id="booking-status-form" class="booking-status-form">
    <div class="booking-status-summary"><strong>${esc(booking.clientName || "Walk-in")}</strong><span>${esc(booking.serviceName)} · ${esc(booking.duration)} min</span><span>${esc(clock(booking.start))}–${esc(clock(booking.start + booking.duration))} · ${esc(therapistName(booking.therapistId))} · ${esc(roomName(booking.roomId))} · Table ${booking.bed + 1}</span></div>
    <label><span>${esc(label)}</span><select name="status">${statuses.map((status) => `<option value="${esc(status)}"${status === selected ? " selected" : ""}>${esc(statusName(status))}</option>`).join("")}</select></label>
    ${packageUse}${reasonField}${errorField}
    <button class="btn" type="button" id="booking-status-edit" hidden>Change time or details</button>
  </form>`;
}
