import test from "node:test";
import assert from "node:assert/strict";
import { reportOptions } from "../src/reports.mjs";
import {
  dateRange,
  loadedReportQuery,
  monthName,
} from "../public/report-dates.js";

test("a period reads as dates people use", () => {
  assert.equal(dateRange("2026-12-24", "2026-12-24"), "24 Dec 2026");
  assert.equal(monthName("2026-11"), "November 2026");
  assert.equal(dateRange("2026-12-01", "2026-12-24"), "1 – 24 Dec 2026");
  assert.equal(dateRange("2026-11-25", "2026-12-24"), "25 Nov – 24 Dec 2026");
  assert.equal(
    dateRange("2026-11-25", "2027-01-24"),
    "25 Nov 2026 – 24 Jan 2027",
  );
});

test("an export after midnight covers the days and filters on screen", () => {
  for (const preset of ["last7", "last30", "last_month", "custom"]) {
    const query = new URLSearchParams({
      preset,
      from: preset === "custom" ? "2026-11-03" : "",
      to: preset === "custom" ? "2026-11-30" : "",
      source: "native",
      therapist: "t1",
      group: "therapist_day",
    }).toString();
    const shown = reportOptions(new URLSearchParams(query), "2026-11-30");
    const exported = reportOptions(
      new URLSearchParams(loadedReportQuery(query, shown)),
      "2026-12-01",
    );
    for (const key of ["from", "to", "source", "therapist", "group", "status"])
      assert.equal(exported[key], shown[key], `${preset} ${key}`);
  }
});
