import test from "node:test";
import assert from "node:assert/strict";
import {
  bookingStatusChange,
  bookingStatusFormHTML,
  isReleasedBooking,
  releasedBookings,
  releasedBookingsHTML,
  restoredBookingStatus,
} from "../public/booking-status.js";
import { appointmentDetailsHTML } from "../public/appointment-preview.js";

const booking = (id, changes = {}) => ({
  id,
  date: "2026-12-25",
  start: 600,
  duration: 60,
  serviceId: "s1",
  serviceName: "Fictional massage",
  therapistId: "t1",
  roomId: "r1",
  bed: 0,
  status: "cancelled",
  clientId: "c1",
  clientName: "Fictional client",
  requestedTherapistId: null,
  note: "Keep this note",
  grossCents: 470000,
  netCents: 420000,
  version: 3,
  ...changes,
});
const display = {
  esc: (value) =>
    String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll('"', "&quot;"),
  clock: (minute) =>
    `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`,
  statusName: (value) =>
    ({
      booked: "Booked",
      confirmed: "Confirmed",
      done: "Completed",
      cancelled: "Cancelled",
      no_show: "No-show",
    })[value],
  therapistName: () => "Fictional therapist",
  roomName: () => "Room 1",
};

test("the day's list holds native cancelled and no-show bookings in time order", () => {
  const items = [
    booking("late", { start: 900, status: "no_show" }),
    booking("kept", { status: "booked" }),
    booking("done", { status: "done" }),
    booking("imported", { imported: true }),
    booking("early", { clientId: null, clientName: null }),
  ];
  const list = releasedBookings(items);
  assert.deepEqual(
    list.map(({ id }) => id),
    ["early", "late"],
  );
  assert.equal(isReleasedBooking(items[3]), false);
  assert.deepEqual(releasedBookings(), []);
  const html = releasedBookingsHTML(
    [...list, booking("unsafe", { clientName: "<img src=x>" })],
    display,
  );
  assert.match(html, /data-released-booking="early"[\s\S]*10:00–11:00/);
  assert.match(html, /Walk-in[\s\S]*Cancelled[\s\S]*15:00–16:00[\s\S]*No-show/);
  assert.match(html, /Fictional massage · Fictional therapist/);
  assert.doesNotMatch(html, /<img|470000|420000|Keep this note/);
});

test("a visit whose time has passed is restored as completed, a coming one as booked", () => {
  const at = (minute) => ({ today: "2026-12-25", minute });
  assert.equal(restoredBookingStatus(booking("a"), at(659)), "booked");
  assert.equal(restoredBookingStatus(booking("a"), at(660)), "done");
  assert.equal(
    restoredBookingStatus(booking("a", { date: "2026-12-24" }), at(0)),
    "done",
  );
  assert.equal(
    restoredBookingStatus(booking("a", { date: "2026-12-26" }), at(1300)),
    "booked",
  );
});

test("a status change keeps every other detail and leaves the payment alone", () => {
  const saved = booking("a", {
    payment: { method: "package", packageId: "p1", applied: false },
  });
  const before = structuredClone(saved);
  const body = bookingStatusChange(saved, "booked", {
    correctionReason: "Marked by mistake",
  });
  const { payment, ...rest } = before;
  assert.deepEqual(body, {
    ...rest,
    status: "booked",
    correctionReason: "Marked by mistake",
  });
  assert.deepEqual(saved, before);
});

test("the restore form names the booking and says when a package is used again", () => {
  const form = (changes) =>
    bookingStatusFormHTML(booking("a", changes), {
      ...display,
      label: "Restore as",
      statuses: ["booked", "confirmed", "done"],
      selected: "done",
      reasonField: "<reason-field></reason-field>",
      errorField: "<error-field></error-field>",
    });
  const html = form({ clientName: "<b>Client</b>" });
  assert.match(html, /&lt;b>Client/);
  assert.match(html, /10:00–11:00 · Fictional therapist · Room 1 · Table 1/);
  assert.match(html, /<option value="done" selected>Completed/);
  assert.match(html, /<reason-field>[\s\S]*<error-field>/);
  assert.match(html, /id="booking-status-edit" hidden/);
  assert.doesNotMatch(html, /Restoring uses one massage/);
  const payment = { method: "package", name: "Ten massages" };
  assert.match(
    form({ payment: { ...payment, applied: false } }),
    /Paid with Ten massages\. Restoring uses one massage from it again\./,
  );
  // A no-show keeps its massage, so restoring it uses nothing more.
  assert.doesNotMatch(
    form({ status: "no_show", payment: { ...payment, applied: true } }),
    /Restoring uses one massage/,
  );
});

test("details offer Restore for a cancelled booking and a way to its calendar day", () => {
  const ids = (changes, options = {}) =>
    [
      ...appointmentDetailsHTML(booking("a", changes), {
        role: "reception",
        catalogue: { therapists: [], rooms: [] },
        ...options,
      }).matchAll(/id="appointment-summary-([a-z]+)"/g),
    ].map(([, id]) => id);
  assert.deepEqual(ids({}), ["restore", "edit", "client"]);
  assert.deepEqual(ids({ status: "no_show", clientId: null }), [
    "restore",
    "edit",
  ]);
  assert.deepEqual(ids({ status: "booked" }), ["edit", "reschedule", "client"]);
  assert.deepEqual(ids({ status: "done" }), ["edit", "client"]);
  const profile = { inCalendar: false, clientLink: false };
  assert.deepEqual(ids({ status: "booked" }, profile), ["edit", "show"]);
  assert.deepEqual(ids({}, profile), ["restore", "edit"]);
  assert.deepEqual(ids({}, { role: "therapist" }), []);
});
