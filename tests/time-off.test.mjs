import assert from "node:assert/strict";
import { test } from "node:test";
import {
  dayRanges,
  daysBetween,
  daysLater,
  nextTimeOff,
  rangeLabel,
} from "../public/time-off.js";

test("a first and a last day off become every day between them", () => {
  assert.deepEqual(daysBetween("2026-12-30", "2027-01-02"), [
    "2026-12-30",
    "2026-12-31",
    "2027-01-01",
    "2027-01-02",
  ]);
  assert.deepEqual(daysBetween("2026-12-30", "2026-12-30"), ["2026-12-30"]);
  // The nights on which the clock changes have a day on both sides too.
  assert.equal(daysLater("2026-03-28", 1), "2026-03-29");
  assert.equal(daysLater("2026-03-29", 1), "2026-03-30");
  assert.equal(daysLater("2026-10-25", 1), "2026-10-26");
  assert.equal(daysLater("2028-02-28", 1), "2028-02-29");
  // A slip in the year does not fill the form with thousands of days.
  assert.equal(daysBetween("2026-12-30", "2226-12-30").length, 366);
});

test("days in a row are read as one entry, in any order they were saved", () => {
  const dates = ["2027-01-05", "2026-12-29", "2026-12-28", "2026-12-30"];
  assert.deepEqual(dayRanges([...dates, "2026-12-28"]), [
    ["2026-12-28", "2026-12-30"],
    ["2027-01-05", "2027-01-05"],
  ]);
  assert.deepEqual(dayRanges([]), []);
  assert.deepEqual(
    dayRanges(dates).flatMap(([from, to]) => daysBetween(from, to)),
    [...dates].sort(),
  );
  // The spaces around the dash depend on the browser's own data.
  const plain = (range) => rangeLabel(range).replace(/\s/g, " ");
  assert.equal(plain(["2027-01-05", "2027-01-05"]), "5 Jan 2027");
  assert.match(plain(["2026-12-28", "2026-12-30"]), /^28 ?– ?30 Dec 2026$/);
  assert.match(
    plain(["2026-12-30", "2027-01-02"]),
    /^30 Dec 2026 – 2 Jan 2027$/,
  );
});

test("the team page names the next days off and leaves out those that passed", () => {
  const today = "2026-12-29";
  assert.equal(nextTimeOff([], today), "");
  assert.equal(nextTimeOff(["2026-12-24", "2026-12-28"], today), "");
  assert.equal(
    nextTimeOff(["2026-12-24", "2027-01-05"], today),
    "Time off: 5 Jan 2027",
  );
  assert.equal(
    nextTimeOff(["2027-02-01", today, "2027-01-05"], today),
    "Time off: 29 Dec 2026 and 2 more",
  );
});
