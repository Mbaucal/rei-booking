import test from "node:test";
import assert from "node:assert/strict";
import {
  bookingStatusMark,
  bookingStatusMarkName,
  calendarTreatmentKey,
} from "../public/calendar-event.js";
import {
  calendarResourceColours,
  calendarResourceDot,
} from "../public/calendar-resources.js";

test("the key names a treatment once, whatever its durations", () => {
  const blue = "#3aa6bf",
    rose = "#d982ab";
  assert.deepEqual(
    calendarTreatmentKey([
      { name: "Combination massage", duration: 60, color: blue },
      { name: "Combination massage", duration: 90, color: blue },
      { name: "Thai massage 60 min", duration: 60, color: rose },
      { name: "Thai massage 90 min.", duration: 90, color: rose },
      { name: "Thai massage · 120 minutes", duration: 120, color: rose },
      { name: "Oil - 60", duration: 60, color: blue },
      { name: "Four hands 4x4", duration: 60, color: blue },
      { name: "60", duration: 60, color: rose },
    ]),
    [
      { name: "Combination massage", colour: blue },
      { name: "Thai massage", colour: rose },
      { name: "Oil", colour: blue },
      { name: "Four hands 4x4", colour: blue },
      { name: "60", colour: rose },
    ],
  );
  assert.equal(
    calendarTreatmentKey([
      { name: "Thai", duration: 60, color: blue },
      { name: "Thai", duration: 90, color: rose },
    ]).length,
    2,
    "Two colours stay two entries, because the key explains colours",
  );
});

test("only a confirmed and a completed booking carry a mark, with its name", () => {
  for (const [status, name] of [
    ["confirmed", "Confirmed"],
    ["done", "Completed"],
  ]) {
    assert.equal(bookingStatusMarkName(status), name);
    assert.match(
      bookingStatusMark(status),
      new RegExp(`is-${status}" title="${name}" aria-hidden="true"`),
    );
  }
  for (const status of ["booked", "cancelled", "no_show", undefined]) {
    assert.equal(bookingStatusMark(status), "");
    assert.equal(bookingStatusMarkName(status), undefined);
  }
});

test("a person keeps one colour through new names, new colleagues and departures", () => {
  const person = (joined, extra = {}) => ({
      id: "id-" + ((joined * 7) % 11),
      name: "Fictional " + joined,
      active: true,
      joined,
      ...extra,
    }),
    rooms = [{ id: "r1" }, { id: "r2" }, { id: "r3" }],
    team = [1, 2, 3, 4, 5, 6].map((joined) => person(joined)),
    before = calendarResourceColours({ therapists: team, rooms });
  assert.equal(new Set(before.values()).size, 9, "No two look the same");
  const same = (therapists, ids) => {
    const after = calendarResourceColours({ therapists, rooms });
    for (const id of ids) assert.equal(after.get(id), before.get(id), id);
    return after;
  };
  const ids = team.map(({ id }) => id);
  same(
    team.toReversed().map((one) => ({ ...one, name: "Renamed" })),
    ids,
  );
  same([person(7), person(8), ...team], ids);
  same(
    team.map((one) => (one.joined === 2 ? { ...one, active: false } : one)),
    ids,
  );
  // Many people from the imported history share the list with today's team.
  const crowd = Array.from({ length: 30 }, (_, index) => ({
      id: "old-" + index,
      active: false,
      joined: index + 1,
    })),
    now = [31, 33, 39, 41, 47].map((joined) => ({
      id: "now-" + joined,
      active: true,
      joined,
    })),
    mixed = calendarResourceColours({ therapists: [...crowd, ...now], rooms });
  assert.equal(new Set(now.map(({ id }) => mixed.get(id))).size, now.length);
  for (const { id } of crowd) assert.match(mixed.get(id), /^#[0-9a-f]{6}$/);
});

test("a page that still talks to an older server also gets its colours", () => {
  const colours = calendarResourceColours({
    therapists: [
      { id: "b", active: true },
      { id: "a", active: true },
    ],
    rooms: [],
  });
  assert.equal(new Set(colours.values()).size, 2);
  assert.match(calendarResourceDot(colours.get("a")), /--tone:#/);
  assert.equal(calendarResourceDot(undefined), "");
});
