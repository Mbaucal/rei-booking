import test from "node:test";
import assert from "node:assert/strict";
import {
  bookingStatusChange,
  bookingStatusFormHTML,
  bookingStatusMessage,
  isReleasedBooking,
  quickBookingStatuses,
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

test("one tap offers completed and no-show once the visit has started", () => {
  const at = (minute) => ({ today: "2026-12-25", minute });
  const quick = (status, now, changes) =>
    quickBookingStatuses(booking("a", { status, ...changes }), now);
  assert.deepEqual(quick("booked", at(599)), ["confirmed", "cancelled"]);
  assert.deepEqual(quick("confirmed", at(599)), ["cancelled"]);
  assert.deepEqual(quick("booked", at(600)), ["done", "no_show", "cancelled"]);
  assert.deepEqual(quick("done", at(700)), [
    "confirmed",
    "no_show",
    "cancelled",
  ]);
  assert.deepEqual(quick("booked", at(0), { date: "2026-12-24" }), [
    "done",
    "no_show",
    "cancelled",
  ]);
  assert.deepEqual(quick("booked", at(1300), { date: "2026-12-26" }), [
    "confirmed",
    "cancelled",
  ]);
  // Cancelled and missed bookings are restored; imported ones are read-only.
  assert.deepEqual(quick("cancelled", at(700)), []);
  assert.deepEqual(quick("no_show", at(700)), []);
  assert.deepEqual(quick("booked", at(700), { imported: true }), []);
});

test("the message after one tap says when a massage is back in the package", () => {
  const paid = (applied) =>
    booking("a", { payment: { method: "package", applied } });
  assert.equal(bookingStatusMessage("done"), "Appointment completed.");
  assert.equal(
    bookingStatusMessage("no_show", paid(true)),
    "Appointment marked as no-show.",
  );
  assert.equal(
    bookingStatusMessage("cancelled", paid(true)),
    "Appointment cancelled. One massage is back in the package.",
  );
  assert.equal(
    bookingStatusMessage("cancelled", paid(false)),
    "Appointment cancelled.",
  );
  assert.equal(
    bookingStatusMessage("cancelled", booking("a", { payment: null })),
    "Appointment cancelled.",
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
  assert.match(
    form({ status: "booked", payment: { ...payment, applied: true } }),
    /A cancelled booking returns its massage to the package; a no-show keeps it used\./,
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
  assert.deepEqual(ids({ status: "done" }), ["edit", "voucher", "client"]);
  assert.deepEqual(ids({ status: "done" }, { readOnly: true }), [
    "edit",
    "client",
  ]);
  // A visit paid from a package cannot be paid with a voucher as well.
  assert.deepEqual(ids({ status: "done", payment: { method: "package" } }), [
    "edit",
    "client",
  ]);
  const profile = { inCalendar: false, clientLink: false };
  assert.deepEqual(ids({ status: "booked" }, profile), ["edit", "show"]);
  assert.deepEqual(ids({}, profile), ["restore", "edit"]);
  assert.deepEqual(ids({}, { role: "therapist" }), []);
});

test("the Mark as row is for booking staff and points at the next step", () => {
  const row = (changes, options = {}) =>
    appointmentDetailsHTML(booking("a", changes), {
      role: "reception",
      catalogue: { therapists: [], rooms: [] },
      quickStatuses: ["done", "no_show", "cancelled"],
      ...options,
    });
  const buttons = (html) =>
    [
      ...html.matchAll(/class="btn ([^"]+)"[^>]*data-booking-status="(\w+)"/g),
    ].map(([, classes, status]) => [status, classes.includes("is-next")]);
  assert.deepEqual(buttons(row({ status: "booked" })), [
    ["done", true],
    ["no_show", false],
    ["cancelled", false],
  ]);
  // Taking a completed visit back is a correction, not the next step.
  assert.deepEqual(
    buttons(row({ status: "done" }, { quickStatuses: ["confirmed"] })),
    [["confirmed", false]],
  );
  for (const options of [
    { role: "therapist" },
    { quickStatuses: [] },
    { variant: "preview" },
  ])
    assert.doesNotMatch(
      row({ status: "booked" }, options),
      /data-booking-status|Mark as/,
    );
});
