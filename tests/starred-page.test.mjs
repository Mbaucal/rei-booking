import assert from "node:assert/strict";
import test from "node:test";
import { permissionFormHTML } from "../public/permission-sets.js";
import {
  permissionNames,
  permissionSwitches,
} from "../public/permission-switches.js";
import {
  accountRole,
  can,
  receptionPermissions,
} from "../public/permissions.js";
import {
  canOpenPage,
  homePage,
  readPageLocation,
} from "../public/navigation.js";
import { starMark, starPlace } from "../public/stars.js";

// The page asks for its first answers while it is still loading.
globalThis.window = { matchMedia: () => ({ matches: false }) };
globalThis.location = { hash: "" };
const { starredView } = await import("../public/starred.js");

const KEYS = Object.keys(receptionPermissions);
const esc = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (sign) => `&#${sign.codePointAt(0).toString()};`,
  );
const clock = (minutes) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const view = starredView({
  esc,
  clock,
  prettyDate: (date) => `day ${date}`,
  stamp: (instant) => `time ${instant}`,
  statusName: (status) => `status ${status}`,
});
const words = (html) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(code))
    .replace(/\s+/g, " ")
    .trim();
const WILD = `<img src=x onerror="alert('x')">`;

test("every permission has one switch, with its own name", () => {
  const html = permissionSwitches();
  for (const key of KEYS)
    assert.equal(html.split(`name="${key}"`).length, 2, key);
  assert.equal(html.split("<input").length - 1, KEYS.length);
  const all = Object.fromEntries(KEYS.map((key) => [key, true])),
    names = permissionNames(all);
  assert.equal(new Set(names).size, KEYS.length);
  // Only what really opens something is named.
  assert.deepEqual(permissionNames({ ...all, calendar: false }), [
    "Earlier days",
    "Client list",
    "Gift vouchers",
    "Massage packages",
    "Void and refund",
    "Earlier sales and totals",
    "Stars",
    "Edit treatments",
    "Working hours and days off",
    "Reports",
  ]);
  assert.deepEqual(
    permissionNames(Object.fromEntries(KEYS.map((key) => [key, false]))),
    [],
  );
});

test("the owner's own name for a permission is only text", () => {
  const html = permissionFormHTML(
    { name: WILD, permissions: receptionPermissions, accounts: 2 },
    { esc, errorField: "" },
  );
  assert.doesNotMatch(html, /<img/);
  assert.match(words(html), /2 accounts have this permission/);
  assert.match(html, /id="permission-delete" disabled/);
  const single = permissionFormHTML(
    { name: "Weekend", permissions: receptionPermissions, accounts: 1 },
    { esc, errorField: "" },
  );
  assert.match(words(single), /1 account has this permission/);
  assert.doesNotMatch(
    permissionFormHTML(null, { esc, errorField: "" }),
    /permission-delete/,
  );
});

test("an account with Starred only has the calendar and its lists", () => {
  const user = { role: "starred" };
  for (const page of [
    "dashboard",
    "clients",
    "team",
    "services",
    "sales",
    "reports",
    "users",
  ])
    assert.equal(canOpenPage(page, user), false, page);
  for (const page of ["calendar", "starred"])
    assert.equal(canOpenPage(page, user), true, page);
  for (const role of ["owner", "reception", "therapist"])
    assert.equal(canOpenPage("starred", { role }), false, role);
  for (const compact of [true, false])
    assert.equal(homePage(user, compact), "calendar");
  // Every day is open to it, also one that has passed.
  const open = (hash) => {
    const { page, date } = readPageLocation(hash, {
      user,
      compact: false,
      date: "2027-07-16",
      mode: "all",
    });
    return [page, date];
  };
  assert.deepEqual(open("#page=calendar&date=2027-07-01&mode=all"), [
    "calendar",
    "2027-07-01",
  ]);
  assert.deepEqual(open("#page=starred"), ["starred", "2027-07-16"]);
  assert.deepEqual(open("#page=reports"), ["calendar", "2027-07-16"]);
  for (const key of KEYS) assert.equal(can(user, key), false, key);
  assert.equal(accountRole(user), "Starred only");
  assert.equal(
    accountRole({ role: "reception", permissionName: "Vikend" }),
    "Vikend",
  );
  assert.equal(
    accountRole({ role: "reception", permissionName: null }),
    "Reception",
  );
});

test("a star has a name for those who do not see it", () => {
  assert.equal(starMark({}), "");
  assert.equal(starMark({ starred: false }), "");
  assert.match(starMark({ starred: true }), /role="img" aria-label="Starred"/);
  assert.match(
    starPlace({ id: '"><b>', starred: true }, esc),
    /^<span data-star-of="&#34;&#62;&#60;b&#62;">/,
  );
});

test("what has a star is shown complete and only as text", () => {
  const booking = {
    kind: "booking",
    id: WILD,
    date: "2026-10-02",
    start: 600,
    duration: 90,
    status: "confirmed",
    serviceName: WILD,
    clientName: WILD,
    therapistName: WILD,
    roomName: WILD,
    netCents: 590000,
  };
  const uses = [
      {
        id: "use",
        clientName: WILD,
        date: "2026-10-01",
        source: "manual",
        status: "recorded",
        consumesUse: true,
      },
    ],
    pack = {
      id: "p",
      code: WILD,
      name: WILD,
      buyerName: WILD,
      buyer: { name: WILD, phone: WILD, email: "", instagram: WILD },
      total: 10,
      remaining: 9,
      treatments: [{ name: WILD, duration: 60 }],
      shared: [{ name: WILD, limit: 2 }],
      sale: { amountCents: 3900000, paymentMethod: "cash", date: "2026-10-01" },
      voided: false,
      refundedCents: 0,
      closedUnits: 0,
      uses,
      changes: [],
      createdAt: "2026-10-01T08:00:00Z",
    },
    voucher = {
      id: "v",
      code: WILD,
      kind: "amount",
      serviceName: WILD,
      duration: null,
      recipientName: WILD,
      senderName: WILD,
      message: WILD,
      priceCents: 300000,
      remainingCents: 100000,
      status: "partially_redeemed",
      expiresOn: "2027-04-01",
      soldAt: "2026-10-01T08:00:00Z",
      buyerName: WILD,
      buyerEmail: WILD,
      paymentMethod: "card",
      paymentReference: WILD,
      saleReference: WILD,
      closure: null,
      uses: [],
    };
  const complete = {
    ...booking,
    client: { name: WILD, phone: WILD, email: WILD, instagram: WILD },
    requestedTherapistName: WILD,
    bed: 1,
    grossCents: 590000,
    payment: { method: "package", name: WILD, code: WILD },
    vouchers: [{ code: WILD, appliedCents: 100000 }],
    tags: [WILD],
    note: WILD,
    createdAt: "2026-09-29T08:00:00Z",
  };
  for (const [section, item, full] of [
    ["bookings", booking, complete],
    ["packages", pack, pack],
    ["vouchers", voucher, voucher],
  ]) {
    const row = view.row(section, item),
      details = view.details(section, full);
    for (const html of [row, details]) {
      assert.doesNotMatch(html, /<img/, section);
      assert.doesNotMatch(words(html), /undefined|null|NaN|\[object/, section);
      assert.match(words(html), /<img src=x/, section);
    }
    // There is nothing to press or to fill in.
    assert.doesNotMatch(details, /<(button|input|select|textarea|a) /, section);
  }
  assert.match(words(view.details("bookings", complete)), /Table 2/);
  assert.match(words(view.details("packages", pack)), /9 of 10/);
});

test("what is not known leaves no empty place", () => {
  const imported = {
    kind: "imported",
    id: "i",
    date: "2026-10-02",
    start: 600,
    duration: 60,
    status: "done",
    serviceName: null,
    client: null,
    therapistName: "Fictional Ana",
    requestedTherapistName: null,
    roomName: null,
    bed: null,
    grossCents: null,
    netCents: null,
    payment: null,
    vouchers: [],
    tags: [],
    note: "",
    createdAt: null,
  };
  const text = words(view.details("bookings", imported));
  assert.match(text, /Walk-in/);
  assert.match(text, /Treatment not recorded/);
  assert.match(text, /Therapist Fictional Ana/);
  assert.doesNotMatch(
    text,
    /undefined|null|NaN|RSD|Room|Requested|Payment|Voucher|Tags|note|Booked on/,
  );
  // The price before the discount is only there when it is a different one.
  const priced = (grossCents) =>
    words(
      view.details("bookings", { ...imported, netCents: 400000, grossCents }),
    );
  assert.match(priced(470000), /Full price/);
  assert.doesNotMatch(priced(400000), /Full price/);
  assert.doesNotMatch(priced(null), /Full price/);

  const row = words(
    view.row("packages", {
      id: "p",
      code: "PKG",
      name: "Fictional package",
      buyerName: "Fictional buyer",
      total: 10,
      remaining: 10,
      sale: null,
      voided: false,
      refundedCents: 0,
      closedUnits: 0,
    }),
  );
  assert.match(row, /Sale not recorded/);
  assert.doesNotMatch(row, /RSD|undefined|null/);
});

test("the line above the calendar names every sale of the day", () => {
  const pack = {
      id: "p1",
      buyerName: "Fictional buyer",
      total: 10,
      remaining: 10,
      sale: { amountCents: 4000000 },
      voided: false,
      refundedCents: 0,
    },
    voucher = { id: "v1", code: "R-1", priceCents: 500000, status: "issued" },
    line = (packages, vouchers = []) => view.sold({ packages, vouchers });
  assert.equal(line([]), "");
  const html = line([pack], [voucher]);
  assert.equal(
    words(html).replace(/\u00a0/g, " "),
    "Package Fictional buyer RSD 40,000 Voucher R-1 RSD 5,000",
  );
  assert.deepEqual(
    [...html.matchAll(/data-section="(\w+)" data-sold="(\w+)"/g)].map(
      ([, ...found]) => found,
    ),
    [
      ["packages", "p1"],
      ["vouchers", "v1"],
    ],
  );
  // A sale that no longer counts says so. One that was never recorded has no
  // amount.
  for (const [packages, vouchers, expected] of [
    [[{ ...pack, voided: true }], [], /Voided$/],
    [[{ ...pack, remaining: 0, refundedCents: 4000000 }], [], /Refunded$/],
    [[{ ...pack, remaining: 0 }], [], /40,000$/],
    [[{ ...pack, sale: null }], [], /^Package Fictional buyer$/],
    [[], [{ ...voucher, status: "refunded" }], /Refunded$/],
    [[], [{ ...voucher, status: "replaced" }], /Replaced$/],
    [[], [{ ...voucher, status: "partially_redeemed" }], /5,000$/],
  ])
    assert.match(words(line(packages, vouchers)), expected);
  const wild = line(
    [{ ...pack, id: WILD, buyerName: WILD }],
    [{ ...voucher, id: WILD, code: WILD }],
  );
  assert.doesNotMatch(wild, /<img/);
});
