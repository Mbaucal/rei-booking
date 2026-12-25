import test from "node:test";
import assert from "node:assert/strict";
import {
  addMonths,
  readValidity,
  validityFieldsHTML,
} from "../public/voucher-validity.js";

test("validity ends on the same day number or the last day of a shorter month", () => {
  for (const [from, months, expected] of [
    ["2026-12-25", 1, "2027-01-25"],
    ["2026-12-25", 12, "2027-12-25"],
    ["2027-01-31", 1, "2027-02-28"],
    ["2028-01-31", 1, "2028-02-29"],
    ["2027-12-31", 2, "2028-02-29"],
    ["2028-02-29", 12, "2029-02-28"],
    ["2026-08-31", 1, "2026-09-30"],
    ["2026-08-31", 6, "2027-02-28"],
    ["2026-10-24", 3, "2027-01-24"],
  ])
    assert.equal(addMonths(from, months), expected);
});

test("validity fields recognise a chosen length and leave out lengths that already ended", () => {
  const selected = (html) =>
    html.match(/<option value="([^"]*)" selected/)?.[1];
  const disabled = (html) =>
    [...html.matchAll(/<option value="([^"]*)" +disabled/g)].map(
      ([, value]) => value,
    );
  const fields = (expiresOn, today = "2026-12-25") =>
    validityFieldsHTML(expiresOn, "2026-12-25", today);
  assert.equal(selected(fields(undefined)), "");
  assert.equal(selected(fields(null)), "none");
  assert.equal(selected(fields("2027-03-25")), "3");
  assert.equal(selected(fields("2027-03-26")), "date");
  assert.deepEqual(disabled(fields(null)), []);
  assert.deepEqual(disabled(fields("2027-01-25", "2027-03-01")), ["2"]);
  assert.match(fields("2027-01-25", "2027-03-01"), /min="2027-01-25"/);
  const form = (validity, expiresOn) => ({
    elements: {
      validity: { value: validity },
      expiresOn: { value: expiresOn },
    },
  });
  assert.equal(readValidity(form("none", "")), null);
  assert.equal(readValidity(form("6", "2027-06-25")), "2027-06-25");
});
