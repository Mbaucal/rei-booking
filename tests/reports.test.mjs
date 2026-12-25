import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { defaultWeek } from "../src/domain.mjs";
import {
  GROUPS,
  reportOptions,
  buildReport,
  reportCSV,
  comparison,
  bonusInput,
  belgradeMidnight,
  belgradeToday,
  csvCell,
  withSales,
} from "../src/reports.mjs";
import { comparisonCSV } from "../src/monthly-periods.mjs";
import {
  BONUS_PERIOD_SCHEMA,
  BONUS_RULE_COLUMNS,
  BONUS_RULE_JOIN,
  REPORT_SCHEMA,
} from "../src/report-schema.mjs";
const options = (extra = {}) =>
  reportOptions(
    new URLSearchParams({
      preset: "custom",
      from: "2026-08-01",
      to: "2026-08-31",
      ...extra,
    }),
    "2026-09-22",
  );
const row = (id, extra = {}) => ({
  id,
  therapist_id: "t1",
  therapist_name: "Therapist One",
  service_id: "s1",
  service_name: "Thai 60",
  date: "2026-08-02",
  created_at: "2026-07-01T10:00:00Z",
  cancelled_at: null,
  start_minute: 600,
  duration: 60,
  gross_cents: 470000,
  net_cents: 470000,
  status: "done",
  requested_therapist_id: null,
  requested_name: null,
  bonus_regular_cents_hour: 10000,
  bonus_requested_cents_hour: 50000,
  ...extra,
});

test("report periods use complete Belgrade days, month boundaries, leap years and DST", () => {
  const r = reportOptions(
    new URLSearchParams({ preset: "last7" }),
    "2026-03-31",
  );
  assert.deepEqual(
    [r.from, r.to, r.previousFrom, r.previousTo],
    ["2026-03-24", "2026-03-30", "2026-03-17", "2026-03-23"],
  );
  const month = reportOptions(
    new URLSearchParams({ preset: "last_month" }),
    "2028-03-01",
  );
  assert.deepEqual(
    [month.from, month.to, month.previousFrom, month.previousTo],
    ["2028-02-01", "2028-02-29", "2028-01-01", "2028-01-31"],
  );
  const jan = reportOptions(
    new URLSearchParams({ preset: "last_month" }),
    "2026-01-10",
  );
  assert.equal(jan.from, "2025-12-01");
  assert.equal(belgradeToday(new Date("2026-09-22T22:30:00Z")), "2026-09-23");
  assert.equal(options({ to: "2026-09-22" }).compare, false);
  for (const patch of [
    { from: "2026-02-30" },
    { from: "2026-09-01", to: "2026-08-01" },
    { from: "2020-01-01" },
    { group: "__proto__" },
    { status: "unknown" },
    { requested: "unknown" },
  ])
    assert.throws(() => options(patch));
});
test("completed hours and earnings exclude cancelled, uncompleted and no-show prices", () => {
  const r = buildReport(
    [
      row("a", { duration: 90 }),
      row("b", {
        duration: 45,
        therapist_id: "t2",
        therapist_name: "Two",
        requested_therapist_id: "t2",
        requested_name: "Two",
        net_cents: 400000,
      }),
      row("c", { status: "cancelled", cancelled_at: "2026-08-01T10:00:00Z" }),
      row("d", { status: "no_show" }),
      row("e", { status: "confirmed" }),
    ],
    options(),
  );
  assert.deepEqual(
    [
      r.totals.appointments,
      r.totals.completed,
      r.totals.cancelled,
      r.totals.noShow,
      r.totals.pending,
    ],
    [5, 2, 1, 1, 1],
  );
  assert.equal(r.totals.totalMinutes, 135);
  assert.equal(r.totals.revenueCents, 870000);
  assert.equal(r.totals.averageRevenueCents, 435000);
  assert.equal(r.totals.regularBonusCents, 15000);
  assert.equal(r.totals.requestedBonusCents, 37500);
  assert.equal(r.totals.averageMinutesPerDay, 135);
  assert.equal(r.totals.dayCount, 1); // Salon distinct days, not sum of therapists' days.
  assert.equal(r.details.find((r) => r.id === "c").bonusCents, 0);
});
test("money received counts a prepaid treatment with its sale, not again with the treatment", () => {
  const report = buildReport(
    [
      row("direct"),
      row("package", { package_used: 1, voucher_cents: 0 }),
      row("voucher", { package_used: 0, voucher_cents: 170000 }),
      row("later", { package_used: 1, status: "booked" }),
      row("missed", { package_used: 1, status: "no_show" }),
    ],
    options(),
  );
  assert.deepEqual(
    ["direct", "package", "voucher"].map((id) => {
      const { directCents, packageCents, voucherCents } = report.details.find(
        (detail) => detail.id === id,
      );
      return [directCents, packageCents, voucherCents];
    }),
    [
      [470000, 0, 0],
      [0, 470000, 0],
      [300000, 0, 170000],
    ],
  );
  for (const total of [report.totals, report.groups[0]]) {
    assert.equal(total.revenueCents, 1410000);
    assert.equal(total.directCents, 770000);
    assert.equal(total.packageCents, 470000);
    assert.equal(total.voucherCents, 170000);
  }
  assert.equal(withSales(report.totals, null), report.totals);
  const sales = (netCents) => ({ netCents });
  const totals = withSales(report.totals, {
    package: sales(4000000),
    voucher: sales(500000),
  });
  assert.equal(totals.receivedCents, 5270000);
  assert.equal(totals.revenueCents, 1410000);
  const compared = comparison(
    totals,
    withSales(report.totals, { package: sales(0), voucher: sales(0) }),
  );
  assert.equal(compared.receivedCents.difference, 4500000);
  assert.equal(compared.packageSalesCents.difference, 4000000);
  assert.equal(
    Object.hasOwn(comparison(report.totals, report.totals), "receivedCents"),
    false,
  );

  const cells = (csv) =>
    csv.split("\r\n").map((line) => line.slice(1, -1).split('","'));
  const [header, group, total] = cells(
    reportCSV({ ...report, totals }, "summary", false),
  );
  const money = (line) =>
    line.slice(header.indexOf("Treatments paid directly RSD"));
  assert.equal(header.at(-1), "Money received RSD");
  assert.deepEqual(money(group), ["7700.00", "4700.00", "1700.00", "", "", ""]);
  assert.deepEqual(money(total), [
    "7700.00",
    "4700.00",
    "1700.00",
    "40000.00",
    "5000.00",
    "52700.00",
  ]);
  const details = cells(reportCSV(report, "details", false));
  assert.deepEqual(details[0].slice(-3), [
    "Paid directly RSD",
    "Paid from package RSD",
    "Paid from voucher RSD",
  ]);
  const paidWith = Object.fromEntries(
    details
      .slice(1)
      .map((line) => [line[0].replace(/^\W*/, ""), line.slice(-3)]),
  );
  assert.deepEqual(paidWith.voucher, ["3000.00", "0.00", "1700.00"]);
  assert.deepEqual(paidWith.missed, ["", "", ""]);
});
test("Belgrade midnight follows summer and winter time", () => {
  assert.equal(belgradeMidnight("2026-01-15"), "2026-01-14T23:00:00.000Z");
  assert.equal(belgradeMidnight("2026-07-15"), "2026-07-14T22:00:00.000Z");
  assert.equal(belgradeMidnight("2026-03-29"), "2026-03-28T23:00:00.000Z");
  assert.equal(belgradeMidnight("2026-03-30"), "2026-03-29T22:00:00.000Z");
  assert.equal(belgradeMidnight("2026-10-26"), "2026-10-25T23:00:00.000Z");
});
test("fulfilled requests use 500/h; a replacement uses regular; percentages use full price", () => {
  const r = buildReport(
    [
      row("a", {
        duration: 90,
        requested_therapist_id: "t1",
        requested_name: "One",
      }),
      row("b", { requested_therapist_id: "t2", requested_name: "Two" }),
      row("c", {
        gross_cents: 590000,
        net_cents: 300000,
        bonus_mode: "percent",
        regular_rate: 1000,
        requested_rate: 2000,
      }),
    ],
    options(),
  );
  assert.equal(r.details.find((r) => r.id === "a").bonusCents, 75000);
  assert.equal(r.details.find((r) => r.id === "b").bonusCents, 10000);
  assert.equal(r.details.find((r) => r.id === "b").requested, true);
  assert.equal(r.details.find((r) => r.id === "b").requestFulfilled, false);
  assert.equal(r.details.find((r) => r.id === "c").bonusCents, 59000);
  assert.equal(r.totals.requestedMinutes, 90);
  assert.equal(r.totals.regularMinutes, 120);
  assert.equal(
    buildReport(
      [
        row("zero", {
          gross_cents: 0,
          net_cents: 0,
          bonus_mode: "percent",
          regular_rate: 1000,
          requested_rate: 2000,
        }),
      ],
      options(),
    ).totals.totalBonusCents,
    0,
  );
});
test("fractional cents reconcile across detail, every grouping and CSV", () => {
  const items = Array.from({ length: 12 }, (_, i) =>
    row(String(i).padStart(2, "0"), {
      duration: 5,
      date: i % 2 ? "2026-08-03" : "2026-08-02",
    }),
  );
  for (const group of Object.keys(GROUPS)) {
    const r = buildReport(items, options({ group }));
    assert.equal(r.totals.totalBonusCents, 10000);
    assert.equal(
      r.details.reduce((sum, d) => sum + d.bonusCents, 0),
      10000,
    );
    assert.equal(
      r.groups.reduce((sum, g) => sum + g.totalBonusCents, 0),
      10000,
    );
    const sorted = buildReport([...items].reverse(), options({ group }));
    assert.deepEqual(
      r.details.map((d) => d.bonusCents),
      sorted.details.map((d) => d.bonusCents),
    );
    assert.ok(reportCSV(r).includes('"100.00"'));
  }
});
test("filters and partial month denominators keep totals weighted correctly", () => {
  const items = [
    row("a"),
    row("b", {
      date: "2026-08-31",
      duration: 120,
      requested_therapist_id: "t1",
    }),
    row("c", { date: "2026-09-01", therapist_id: "t2", service_id: "s2" }),
  ];
  const r = buildReport(
    items,
    options({
      from: "2026-08-30",
      to: "2026-09-02",
      group: "month",
      dayBasis: "calendar",
    }),
  );
  assert.equal(r.totals.dayCount, 4);
  assert.equal(r.totals.averageMinutesPerDay, 45);
  assert.deepEqual(
    r.groups.map((g) => g.dayCount),
    [2, 2],
  );
  assert.equal(
    buildReport(items, options({ requested: "yes" })).totals.completed,
    1,
  );
  assert.equal(
    buildReport(items, options({ therapist: "t2" })).totals.completed,
    0,
  );
  assert.equal(
    buildReport(items, options({ service: "s2" })).totals.completed,
    0,
  );
  assert.equal(
    buildReport([], options(), [{ id: "t1", name: "One" }]).groups[0]
      .totalMinutes,
    0,
  );
});
test("incomplete records and duplicated IDs are rejected; CSV contains no client identity and escapes formula cells", () => {
  for (const patch of [
    { duration: null },
    { gross_cents: null },
    { requested_therapist_id: undefined },
    { bonus_regular_cents_hour: null },
    { status: "unknown" },
  ])
    assert.throws(
      () => buildReport([row("bad", patch)], options()),
      /incomplete|missing/,
    );
  assert.throws(
    () => buildReport([row("a"), row("a")], options()),
    /Duplicate/,
  );
  const report = buildReport(
    [
      row("a", {
        service_name: '=HYPERLINK("bad")',
        client_name: "SECRET CLIENT",
        note: "PRIVATE NOTE",
      }),
    ],
    options(),
  );
  const csv = reportCSV(report, "details");
  assert.match(csv, /'\=HYPERLINK/);
  assert.doesNotMatch(csv, /SECRET CLIENT|PRIVATE NOTE/);
  assert.match(csv, /2026-07-01 12:00:00/);
  assert.doesNotMatch(reportCSV(report, "details", false), /bonus/i);
  const delta = comparison(
    { revenueCents: 100, completed: 0, totalMinutes: 0, totalBonusCents: 0 },
    { revenueCents: 0, completed: 0, totalMinutes: 0, totalBonusCents: 0 },
  );
  assert.equal(delta.revenueCents.percent, null);
  assert.equal(delta.completed.percent, 0);
  assert.throws(() =>
    bonusInput({ mode: "percent", regularRate: 10001, requestedRate: 0 }),
  );
});
test("CSV keeps negative amounts as numbers and marks text that could run as a formula", () => {
  for (const value of ["-150.00", "-7", -150, "0.00", "2026-08-01", "Ana"])
    assert.equal(csvCell(value), `"${value}"`);
  for (const value of ["=1+1", "+x", "@x", "-x", " =x", "-1+1", "-5.", "- 5"])
    assert.equal(csvCell(value), `"'${value}"`);
  const csv = comparisonCSV({
    options: options(),
    comparison: {
      revenueCents: {
        value: 470000,
        previous: 620000,
        difference: -150000,
        percent: -24.5,
      },
    },
  });
  assert.match(csv, /"4700\.00","6200\.00","-1500\.00","-24\.5000"/);
});
test("automatic additive schema matches migration and is safe to apply repeatedly", async () => {
  const migration = await readFile(
    new URL("../migrations/0002_report_bonuses.sql", import.meta.url),
    "utf8",
  );
  const normalized = (s) => s.replace(/\s/g, "").replaceAll(";", "");
  assert.equal(normalized(migration), normalized(REPORT_SCHEMA.join(";")));
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(
      await readFile(
        new URL("../migrations/0001_core.sql", import.meta.url),
        "utf8",
      ),
    );
    db.exec(REPORT_SCHEMA.join(";"));
    db.exec(migration);
    db.exec(migration);
    assert.equal(db.prepare("SELECT count(*) AS n FROM rooms").get().n, 3);
  } finally {
    db.close();
  }
});

test("dated bonus migration keeps earned bonuses and starts from the rate saved in Team", async () => {
  const [core, migration] = await Promise.all(
    ["0001_core", "0035_therapist_bonus_periods"].map((name) =>
      readFile(new URL(`../migrations/${name}.sql`, import.meta.url), "utf8"),
    ),
  );
  const normalized = (s) => s.replace(/\s/g, "").replaceAll(";", "");
  assert.equal(
    normalized(migration),
    normalized(BONUS_PERIOD_SCHEMA.join(";")),
  );
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(core);
    db.exec(REPORT_SCHEMA.join(";"));
    const week = JSON.stringify(defaultWeek());
    db.exec(`
      INSERT INTO users(id,email,name,password_hash,role,created_at) VALUES('u','owner@example.test','Test Owner','-','owner','t');
      INSERT INTO services(id,name,duration,price_cents,created_at,updated_at) VALUES('s','Test massage',60,470000,'t','t');
      INSERT INTO therapists(id,name,weekly_json,created_at,updated_at)
        SELECT value,value,'${week}','t','t' FROM json_each('["same","changed","none","today","waiting"]');
      INSERT INTO therapist_bonus_rules VALUES('same','hourly',10000,50000,'t'),('changed','hourly',15000,50000,'t'),
        ('today','hourly',15000,50000,'t'),('waiting','hourly',15000,50000,'t');
    `);
    const { today, tomorrow } = db
      .prepare("SELECT date('now') AS today,date('now','+1 day') AS tomorrow")
      .get();
    const insertBooking = db.prepare(
      `INSERT INTO appointments(id,therapist_id,service_id,service_name,date,start_minute,duration,room_id,bed,status,gross_cents,net_cents,bonus_regular_cents_hour,created_at,updated_at,updated_by,mutation_id)
       VALUES(?,?,'s','Test massage',?,?,60,'r1',0,?,470000,470000,?,'t','t','u',?)`,
    );
    const saveRate = db.prepare(
      "INSERT INTO appointment_bonus_rules VALUES(?,'hourly',?,50000,'t')",
    );
    const book = (
      id,
      therapist,
      date,
      rate,
      status = "done",
      saved = true,
      start = 600,
    ) => {
      insertBooking.run(id, therapist, date, start, status, rate, id);
      if (saved) saveRate.run(id, rate);
    };
    book("a", "same", "2026-02-10", 10000);
    book("b", "changed", "2026-02-11", 10000);
    book("c", "changed", "2026-02-27", 10000, "done", false);
    book("d", "changed", "2026-03-05", 15000);
    book("e", "changed", "2026-03-06", 10000, "cancelled");
    book("f", "changed", "2099-01-01", 10000);
    // Done today before the update: earned at the old rate.
    book("g", "today", today, 10000);
    book("h", "waiting", today, 10000, "confirmed", true, 660);
    for (let run = 0; run < 2; run++) db.exec(migration);
    assert.deepEqual(
      db
        .prepare(
          "SELECT therapist_id,valid_from,regular_rate FROM therapist_bonus_periods ORDER BY therapist_id",
        )
        .all()
        .map((row) => Object.values(row)),
      [
        ["changed", "2026-02-28", 15000],
        ["same", "2000-01-01", 10000],
        ["today", tomorrow, 15000],
        ["waiting", "2000-01-01", 15000],
      ],
    );
    assert.deepEqual(
      db
        .prepare(
          `SELECT a.id,${BONUS_RULE_COLUMNS} FROM appointments a ${BONUS_RULE_JOIN} ORDER BY a.id`,
        )
        .all()
        .map((row) => [row.id, row.regular_rate]),
      [
        ["a", 10000],
        ["b", 10000],
        ["c", null],
        ["d", 15000],
        ["e", 15000],
        ["f", 15000],
        ["g", 10000],
        ["h", 15000],
      ],
    );
  } finally {
    db.close();
  }
});
