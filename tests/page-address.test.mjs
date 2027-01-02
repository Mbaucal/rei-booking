import test from "node:test";
import assert from "node:assert/strict";
import { pageAddress, readPageLocation } from "../public/navigation.js";
import { pageTabs, voucherReportAddress } from "../public/page-tabs.js";
import { receptionPermissions } from "../public/permissions.js";

const owner = { role: "owner" },
  desk = (changes) => ({
    role: "reception",
    permissions: { ...receptionPermissions, ...changes },
  }),
  read = (hash, user = owner) =>
    readPageLocation(hash, {
      user,
      compact: false,
      date: "2027-07-16",
    }),
  view = (hash, user) => read(hash, user).view,
  // What a page shows, written into its address and read again after a refresh.
  kept = (page, shown) => view(pageAddress({ page, view: shown }));

test("a refresh opens the same tab with the same choices", () => {
  for (const [page, shown] of [
    ["sales", { tab: "packages" }],
    ["sales", { tab: "new-sale" }],
    ["sales", { from: "2027-07-01", to: "2027-07-10", view: "all" }],
    ["sales", { from: "2027-07-01" }],
    ["dashboard", { preset: "last7", source: "native" }],
    [
      "voucher-reports",
      { preset: "custom", from: "2027-07-01", to: "2027-07-10" },
    ],
    [
      "reports",
      {
        preset: "last_month",
        source: "history",
        therapist: "history:therapist:" + "a".repeat(64),
        service: "7d1c2f3a-90ab-4cde-8f01-23456789abcd",
        status: "no_show",
        requested: "yes",
        group: "therapist_day_treatment",
        dayBasis: "calendar",
        view: "details",
        bonuses: "no",
      },
    ],
  ])
    assert.deepEqual(kept(page, shown), shown, page);
  const starred = {
    role: "reception",
    starredOnly: true,
    permissions: { calendar: true },
  };
  for (const tab of ["packages", "vouchers"])
    assert.deepEqual(view("#page=starred&tab=" + tab, starred), { tab });
});

test("the first choice of every list, a search and anything unknown stay out of the address", () => {
  assert.equal(
    pageAddress({
      page: "reports",
      view: {
        preset: "last30",
        source: "all",
        from: "2027-07-01",
        to: "2027-07-10",
        therapist: "",
        service: "",
        status: "all",
        requested: "all",
        group: "therapist",
        dayBasis: "active",
        view: "summary",
        bonuses: "yes",
      },
    }),
    "#page=reports",
  );
  assert.equal(
    pageAddress({
      page: "sales",
      view: { q: "Fictional buyer", from: "", to: "", view: "net" },
    }),
    "#page=sales",
  );
  for (const hash of [
    "#page=clients&q=Fictional",
    "#page=reports&group=price&status=<b>&therapist=a b&preset=last30",
    "#page=reports&preset=custom",
    "#page=reports&preset=custom&from=2027-07-01",
    "#page=reports&preset=custom&from=2027-07-01&to=2027-02-31",
    "#page=dashboard&preset=custom&from=2027-07-01&to=2027-07-10",
    "#page=sales&tab=refunds&from=yesterday&view=net",
    "#page=team&tab=packages",
  ])
    assert.deepEqual(view(hash), {}, hash);
});

test("an address opens no part of a page that the account may not open", () => {
  const packages = "#page=sales&tab=packages",
    sale = "#page=sales&tab=new-sale";
  assert.deepEqual(view(packages, desk()), { tab: "packages" });
  assert.deepEqual(view(packages, desk({ packages: false })), {});
  assert.deepEqual(view(sale, desk({ vouchers: false })), {});
  // Without the page itself nothing of its address is left either.
  assert.deepEqual(read("#page=reports&preset=last7", desk()), {
    page: "calendar",
    reportId: null,
    date: "2027-07-16",
    mode: null,
    view: {},
  });
});

test("the calendar's address names rooms or therapists only after a choice", () => {
  const day = { page: "calendar", date: "2027-07-16" },
    mode = (hash, compact) =>
      readPageLocation(hash, { user: owner, compact, date: day.date }).mode;
  assert.equal(pageAddress(day), "#page=calendar&date=2027-07-16");
  assert.equal(mode(pageAddress(day), true), null);
  for (const chosen of ["all", "rooms", "therapists"])
    for (const compact of [true, false])
      assert.equal(
        mode(pageAddress({ ...day, mode: chosen }), compact),
        chosen,
      );
  assert.equal(mode("#page=calendar&show=tables", true), null);
  assert.equal(mode("#page=clients&show=rooms", true), null);
});

test("an address of an earlier version keeps a choice, but not what everybody started with", () => {
  const mode = (value, compact) =>
    readPageLocation(`#page=calendar&date=2027-07-16&mode=${value}`, {
      user: owner,
      compact,
      date: "2027-07-16",
    }).mode;
  // A phone started with the therapists, a computer with everything.
  assert.equal(mode("therapists", true), null);
  assert.equal(mode("all", false), null);
  assert.equal(mode("all", true), "all");
  assert.equal(mode("rooms", true), "rooms");
  assert.equal(mode("rooms", false), "rooms");
  assert.equal(mode("therapists", false), "therapists");
  assert.equal(mode("tables", false), null);
});

test("tabs name the parts of Sales and Reports that the account may open", () => {
  const names = (page, user, shown = {}) =>
      pageTabs({ page, user, view: shown }).map(
        ({ name, current }) => (current ? "> " : "") + name,
      ),
    sales = ["> Gift vouchers", "Massage packages"];
  assert.deepEqual(names("sales", owner), sales);
  assert.deepEqual(names("sales", desk()), sales);
  assert.deepEqual(names("sales", owner, { tab: "new-sale" }), sales);
  assert.deepEqual(names("sales", owner, { tab: "packages" }), [
    "Gift vouchers",
    "> Massage packages",
  ]);
  // One part alone needs no tabs, and other pages have none.
  assert.deepEqual(names("sales", desk({ packages: false })), []);
  assert.deepEqual(names("sales", desk({ vouchers: false })), []);
  for (const page of ["calendar", "clients", "voucher-import"])
    assert.deepEqual(names(page, owner), []);
  assert.deepEqual(names("monthly", owner), [
    "Overview",
    "Voucher and package sales",
    "> Monthly reports",
    "Google Sheets / API",
    "Imports",
  ]);
  assert.deepEqual(names("voucher-reports", desk({ reports: true })), [
    "Overview",
    "> Voucher and package sales",
  ]);
});

test("the voucher report takes over the period and the source of the overview", () => {
  const shown = {
    preset: "custom",
    source: "native",
    from: "2027-07-01",
    to: "2027-07-10",
    therapist: "t1",
    view: "details",
  };
  const address =
    "#page=voucher-reports&preset=custom&source=native&from=2027-07-01&to=2027-07-10";
  assert.equal(voucherReportAddress(shown), address);
  const tab = (page) =>
    pageTabs({ page, user: owner, view: shown }).find(
      ({ id }) => id === "report-vouchers",
    ).href;
  assert.equal(tab("reports"), address);
  assert.equal(tab("monthly"), "#page=voucher-reports");
});
