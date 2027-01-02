// Independent browser acceptance with fictional API data; never contacts a salon account.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { resolve, extname, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { TREATMENT_COLOURS } from "../src/treatment-colours.mjs";
import {
  buildReport,
  comparison,
  reportCSV,
  reportOptions,
} from "../src/reports.mjs";
import { openAddress } from "../src/starred.mjs";
import {
  receptionPermissions,
  starredPermissions,
} from "../public/permissions.js";
import { version as pageVersion } from "../public/new-version.js";
import { reportFailure } from "./browser-failure.mjs";

const modulePath = process.env.REI_PLAYWRIGHT_MODULE;
if (!modulePath)
  throw new Error(
    "Set REI_PLAYWRIGHT_MODULE to the installed Playwright index.mjs.",
  );
const { chromium } = await import(pathToFileURL(resolve(modulePath)).href);
const root = resolve("public"),
  fixtures = new Map();
const date = "2026-10-01",
  nextDate = "2026-10-02";
// Measure the rendered 24-hour column. Density itself is asserted separately:
// one pixel per minute on the compact phone UI; elsewhere the largest step that
// still shows the working day at once.
const displayStart = 0;
const expectedDensity = (page) =>
  page.evaluate(() => {
    if (
      matchMedia("(max-width:700px), (max-height:560px) and (pointer:coarse)")
        .matches
    )
      return 1;
    const least = matchMedia("(pointer: coarse)").matches ? 1 : 0.8;
    return [2, 1.8, 1.6, 1.4, 1.2, 1, 0.8].find(
      (scale) => scale === least || scale * 740 <= innerHeight - 200,
    );
  });
async function pixelsPerMinute(page) {
  return page.evaluate(
    () =>
      document
        .querySelector("#calendar-body .calendar-column")
        .getBoundingClientRect().height / 1440,
  );
}
function calendarDensityReady({
  fixtureDate,
  summaryDate,
  expectedScale,
  diagnostic = false,
}) {
  // Re-query and measure in one browser task: renderCalendar replaces columns.
  // A previously resolved element handle may describe the detached old grid.
  const column = document.querySelector("#calendar-body .calendar-column"),
    rect = column?.getBoundingClientRect(),
    snapshot = {
      date: document.querySelector("#calendar-date")?.value ?? null,
      summary: document.querySelector("#calendar-summary")?.textContent ?? null,
      connected: column?.isConnected ?? false,
      width: rect?.width ?? 0,
      height: rect?.height ?? 0,
      density: (rect?.height ?? 0) / 1440,
      expectedScale,
    };
  if (diagnostic) return snapshot;
  return snapshot.date === fixtureDate &&
    snapshot.summary?.includes(summaryDate) &&
    snapshot.connected &&
    snapshot.width > 0 &&
    snapshot.height > 0 &&
    Math.abs(snapshot.density - expectedScale) < 0.001
    ? snapshot
    : false;
}
const pixelAt = async (page, minute) =>
  (minute - displayStart) * (await pixelsPerMinute(page));
const pixels = async (page, minutes) => minutes * (await pixelsPerMinute(page));
const week = () =>
  Array.from({ length: 7 }, () => ({ enabled: true, start: 600, end: 1320 }));
function fixture() {
  const therapists = ["A", "B", "C"].map((letter) => ({
    id: "t" + letter,
    name: "QA Therapist " + letter,
    active: true,
    weekly: week(),
    timeOff: [],
    version: 1,
  }));
  return {
    catalogue: {
      treatmentColours: TREATMENT_COLOURS,
      therapists,
      rooms: [
        { id: "r1", name: "QA Couple", capacity: 2 },
        { id: "r2", name: "QA Single", capacity: 1 },
      ],
      services: [
        {
          id: "s60",
          name: "QA Massage",
          duration: 60,
          priceCents: 470000,
          color: "#2e87a0",
          active: true,
        },
        {
          id: "s90",
          name: "QA Longer Massage",
          duration: 90,
          priceCents: 590000,
          color: "#836da4",
          active: true,
        },
      ],
    },
    role: "owner",
    // What the owner chose for a signed-in reception account, and the name of
    // that choice when it is one of the owner's own permissions.
    permissions: undefined,
    permissionName: null,
    permissionSets: [],
    permissionWrites: [],
    // For an account with “Starred only”: which of its switches are not as at the
    // start. It sees the bookings and the blocked time that are `starred`, these
    // packages and vouchers, the clients of all that and those it opened itself.
    starredOnly: null,
    starred: { packages: [], vouchers: [] },
    starredDetails: new Map(),
    starredPageSize: 50,
    openedClients: new Set(),
    refused: [],
    starWrites: [],
    starFailure: false,
    accounts: [
      {
        id: "qa-owner",
        name: "Fictional QA Owner",
        login: "owner@example.test",
        role: "owner",
        therapistId: null,
        active: true,
        mustChangePassword: false,
        version: 1,
      },
    ],
    accountPasswords: new Map([["qa-owner", "FictionalQAOwner123"]]),
    validateLogins: false,
    signedUserId: "qa-owner",
    loginAttempts: [],
    accountWrites: [],
    accessResponses: [],
    accountWriteFailure: null,
    preview: null,
    previewFailure: false,
    previewExitFailure: false,
    previewCatalogueResponses: [],
    authenticated: true,
    // A release replaces the server and the files of the page. How often the page
    // itself was asked for tells whether it opened again.
    serverVersion: pageVersion,
    filesVersion: null,
    opened: 0,
    mustChangePassword: false,
    serviceWrites: [],
    clientResponses: [],
    clientProfileResponses: [],
    clients: [
      {
        id: "c1",
        name: "Fictional QA Client",
        phone: "+381600000001",
        email: "qa@example.test",
        instagram: "",
        note: "Fixture only",
      },
    ],
    appointments: [],
    appointmentTags: new Map(),
    calendarHistory: [],
    blocks: [],
    blockWrites: [],
    blockWriteWait: null,
    // The first day reception may open. The page itself decides what today is.
    firstOpenDay: undefined,
    photoWrites: [],
    clientPhotos: new Map(),
    writes: [],
    requests: [],
    reportRows: null,
    reportResults: [],
    reportWait: null,
    reportFailure: false,
    reportHistory: null,
    voucherReport: null,
    reportCredentials: [],
    reportCredentialWrites: [],
    reportCredentialSecrets: new Map(),
    reportCredentialResponses: [],
    reportCredentialWriteResponses: [],
    reportCredentialSequence: 0,
    delayed: new Map(),
    failDates: new Set(),
    failNextWrite: false,
    writeWait: null,
  };
}
function booking(
  id,
  therapistId,
  roomId,
  bed,
  start = 600,
  duration = 60,
  day = date,
) {
  return {
    id,
    therapistId,
    roomId,
    bed,
    start,
    duration,
    date: day,
    serviceId: "s60",
    serviceName: "QA Massage",
    color: "#2e87a0",
    status: "booked",
    clientId: "c1",
    clientName: "Fictional QA Client",
    note: "",
    requestedTherapistId: null,
    grossCents: 470000,
    netCents: 470000,
    version: 1,
    createdAt: "2026-09-01T10:00:00Z",
  };
}
function calendarBlock(id, extra = {}) {
  return {
    id,
    date,
    start: 495,
    duration: 45,
    resourceType: "room",
    resourceId: "r1",
    bed: 1,
    title: "QA room preparation",
    note: "Fictional calendar note",
    blocksAvailability: true,
    version: 1,
    createdAt: "2026-10-01T07:00:00Z",
    updatedAt: "2026-10-01T07:00:00Z",
    ...extra,
  };
}
function accessUser(f) {
  return (
    f.accounts.find((account) => account.id === f.signedUserId) || f.accounts[0]
  );
}
function accessPreviewUnavailable(f) {
  if (!f.preview) return false;
  const target = f.accounts.find(
    (account) => account.id === f.preview.targetId,
  );
  return (
    !target?.active ||
    target.version !== f.preview.version ||
    (target.role === "therapist" &&
      !f.catalogue.therapists.find((member) => member.id === target.therapistId)
        ?.active)
  );
}
// What the server makes of an account with “Starred only”.
const starredAccount = (switches) => ({
  role: "reception",
  starredOnly: true,
  permissions: {
    ...starredPermissions,
    ...switches,
    calendar: true,
    earlierDays: true,
    salesHistory: true,
    stars: false,
  },
  permissionName: null,
});
function accessSession(f) {
  const owner = accessUser(f);
  const target = f.preview
    ? f.accounts.find((account) => account.id === f.preview.targetId)
    : null;
  const own = f.permissionSets.find(({ id }) => id === target?.permissionId);
  return {
    user: f.preview
      ? {
          id: f.preview.targetId,
          name: f.preview.targetName,
          therapistId: target?.therapistId || null,
          ...(f.preview.role === "starred"
            ? starredAccount(target?.starredPermissions)
            : {
                role: f.preview.role,
                permissions: own?.permissions ?? target?.permissions,
                permissionName: own?.name ?? null,
              }),
        }
      : {
          id: owner.id,
          name: owner.name,
          therapistId: owner.therapistId,
          ...(f.starredOnly
            ? starredAccount(f.starredOnly)
            : {
                role: f.role,
                permissions: f.permissions,
                permissionName: f.permissionName,
              }),
        },
    csrf: "fixture-csrf",
    mustChangePassword: f.preview ? false : f.mustChangePassword,
    preview: f.preview
      ? {
          ownerName: owner.name,
          targetName: f.preview.targetName,
          targetId: f.preview.targetId,
          role: f.preview.role,
          unavailable: accessPreviewUnavailable(f),
        }
      : null,
  };
}
async function accessBody(req) {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  return raw ? JSON.parse(raw) : {};
}
// Nothing but what has a star reaches an account with “Starred only”. Which other
// addresses are open to it says the server itself, so a page that asks for a closed
// one gets the same refusal here, and `refused` keeps it for the scenario.
async function starredAnswer(f, req, url) {
  const path = url.pathname.replace(/^\/api/, ""),
    address = `${req.method} ${path}`,
    value = (name) => url.searchParams.get(name) || "",
    number = (name) => Number(value(name)),
    marked = (list) => list.filter((item) => item.starred),
    bookings = marked([...f.appointments, ...f.calendarHistory]),
    seen = ({ id }) =>
      f.openedClients.has(id) || bookings.some((a) => a.clientId === id),
    gone = [
      {
        error: "This no longer has a star, so it is not open to your account.",
      },
      404,
    ];
  if (address === "GET /appointments") {
    const within = (day) => value("from") <= day && day <= value("to"),
      // To this account everything has one, so nothing says so.
      ofDays = (list) =>
        marked(list)
          .filter((item) => within(item.date))
          .map(({ starred, ...item }) => item);
    await f.delayed.get(value("from"))?.promise;
    return [
      {
        appointments: ofDays(f.appointments),
        blocks: ofDays(f.blocks),
        history: { appointments: ofDays(f.calendarHistory) },
        packages: f.starred.packages.filter(({ sale }) => within(sale.date)),
        vouchers: f.starred.vouchers.filter(({ soldAt }) =>
          within(soldAt.slice(0, 10)),
        ),
      },
    ];
  }
  if (address === "GET /calendar-free") {
    const time = {
        date: value("date"),
        start: number("start"),
        duration: number("duration"),
      },
      then = (item) =>
        item.date === time.date &&
        item.start < time.start + time.duration &&
        item.start + item.duration > time.start,
      tables = (id) =>
        Array.from(
          { length: f.catalogue.rooms.find((r) => r.id === id).capacity },
          (_, bed) => bed,
        ),
      booked = (list) =>
        list
          .filter(
            (a) => then(a) && !["cancelled", "no_show"].includes(a.status),
          )
          .flatMap(({ therapistId, roomId, bed }) => [
            { therapistId },
            { roomId, bed },
          ]),
      closed = (list) =>
        list
          .filter((block) => then(block) && block.blocksAvailability)
          .flatMap(({ resourceType, resourceId, bed }) =>
            resourceType === "therapist"
              ? { therapistId: resourceId }
              : (bed === null ? tables(resourceId) : [bed]).map((one) => ({
                  roomId: resourceId,
                  bed: one,
                })),
          ),
      // What has a star stops this account. The rest is only told apart.
      taken = (starred) => {
        const of = (list) => list.filter((item) => !!item.starred === starred);
        return [...booked(of(f.appointments)), ...closed(of(f.blocks))].map(
          (place) => ({ ...time, ...place }),
        );
      };
    return [{ appointments: taken(true), hidden: taken(false) }];
  }
  if (address === "GET /clients")
    return [
      {
        clients: f.clients.filter(
          (client) =>
            seen(client) &&
            (url.searchParams.has("id")
              ? client.id === value("id")
              : JSON.stringify(client)
                  .toLowerCase()
                  .includes(value("q").toLowerCase())),
        ),
      },
    ];
  if (address === "GET /clients/matches")
    return [
      {
        matches: f.clients
          .filter(({ phone }) => phone && phone === value("phone"))
          .map(({ id, name, phone, ...client }) => ({
            id,
            name,
            phone,
            matchedOn: ["phone"],
            ...(seen({ id }) ? client : { closed: true }),
          })),
      },
    ];
  const [, opened] = address.match(/^POST \/clients\/([^/]+)\/open$/) || [];
  if (opened) {
    const { phone } = await accessBody(req),
      client = f.clients.find((c) => c.id === opened && c.phone === phone);
    assert.equal(req.headers["x-csrf-token"], "fixture-csrf");
    if (!client)
      return [{ error: "No client has these contact details." }, 404];
    f.openedClients.add(opened);
    return [{ client }];
  }
  const [, section, id] =
    address.match(
      /^GET \/starred\/(bookings|packages|vouchers)(?:\/([^/]+))?$/,
    ) || [];
  if (section) {
    const listed = (a) => ({
        ...a,
        kind: a.imported ? "imported" : "booking",
        id: a.id.replace("history:", ""),
        therapistName:
          a.therapistName ??
          f.catalogue.therapists.find((t) => t.id === a.therapistId)?.name,
        roomName:
          a.roomName ?? f.catalogue.rooms.find((r) => r.id === a.roomId)?.name,
      }),
      lists = {
        ...f.starred,
        // What is coming first, then the days behind from the latest one.
        bookings: bookings
          .map(listed)
          .sort((a, b) =>
            a.date >= "2026-09-30" && b.date >= "2026-09-30"
              ? a.date.localeCompare(b.date) || a.start - b.start
              : b.date.localeCompare(a.date),
          ),
      };
    if (id) {
      const item = lists[section].find((entry) => entry.id === id);
      return item
        ? [
            {
              item: {
                client: null,
                payment: null,
                vouchers: [],
                ...item,
                ...f.starredDetails.get(id),
              },
            },
          ]
        : gone;
    }
    const q = value("q").toLowerCase(),
      page = number("page"),
      pageSize = f.starredPageSize,
      found = lists[section].filter((item) =>
        JSON.stringify(item).toLowerCase().includes(q),
      );
    await f.delayed.get("starred:" + q)?.promise;
    return [
      {
        items: found.slice(page * pageSize, (page + 1) * pageSize),
        count: found.length,
        page,
        pageSize,
        counts: Object.fromEntries(
          Object.entries(lists).map(([key, all]) => [key, all.length]),
        ),
      },
    ];
  }
  const route = openAddress(address);
  if (!route) {
    f.refused.push(address);
    return [{ error: "You do not have access to this action." }, 403];
  }
  const [, own] = address.match(route.pattern),
    kinds = {
      appointment: [f.appointments, own],
      imported: [f.calendarHistory, "history:" + own],
      block: [f.blocks, own],
    };
  if (route.kind === "client" && !seen({ id: own })) return gone;
  if (!kinds[route.kind]) return null;
  const [list, wanted] = kinds[route.kind];
  return marked(list).some((item) => item.id === wanted) ? null : gone;
}
function accountAnswer(f, account) {
  const own = f.permissionSets.find(({ id }) => id === account.permissionId);
  return {
    ...account,
    permissionId: own?.id ?? null,
    permissionName: own?.name ?? null,
  };
}
function accessAccount(f, extra = {}) {
  const account = {
    id: `qa-member-${f.accounts.length}`,
    name: "QA Therapist A",
    login: "qa.therapist",
    role: "therapist",
    therapistId: "tA",
    active: true,
    mustChangePassword: false,
    version: 1,
    ...extra,
  };
  f.accounts.push(account);
  f.accountPasswords.set(account.id, "FictionalQAMember123");
  return account;
}
const mime = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".png": "image/png",
};
const csp =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
const server = createServer(async (req, res) => {
  res.setHeader("Content-Security-Policy", csp);
  const url = new URL(req.url, "http://localhost"),
    f = fixtures.get(req.headers["x-rei-fixture"]);
  if (f) res.setHeader("X-App-Version", f.serverVersion);
  const json = (value, status = 200) => {
    res.writeHead(status, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    res.end(JSON.stringify(value));
  };
  try {
    if (url.pathname.startsWith("/api/")) {
      if (!f) return json({ error: "Unknown fictional test session" }, 401);
      f.requests.push({
        path: url.pathname,
        query: url.search,
        method: req.method,
      });
      if (!f.authenticated && url.pathname !== "/api/login")
        return json({ error: "Fictional signed-out session" }, 401);
      if (url.pathname === "/api/login") {
        const body = await accessBody(req),
          login = String(body.login || body.email || "")
            .trim()
            .toLowerCase();
        f.loginAttempts.push(login);
        if (f.validateLogins) {
          const account = f.accounts.find(
            (candidate) => candidate.login === login && candidate.active,
          );
          if (!account || f.accountPasswords.get(account.id) !== body.password)
            return json(
              { error: "Email or username and password are incorrect." },
              401,
            );
          f.signedUserId = account.id;
          f.role = account.role;
          f.mustChangePassword = account.mustChangePassword;
        }
        f.authenticated = true;
      }
      if (["/api/session", "/api/login"].includes(url.pathname))
        return json(accessSession(f));
      if (url.pathname === "/api/account-preview" && req.method === "DELETE") {
        assert.equal(req.headers["x-csrf-token"], "fixture-csrf");
        if (f.previewExitFailure)
          return json({ error: "Fictional preview exit outage" }, 503);
        f.preview = null;
        return json(accessSession(f));
      }
      if (url.pathname === "/api/logout") {
        f.authenticated = false;
        f.preview = null;
        return json({ ok: true });
      }
      if (f.preview && !["GET", "HEAD"].includes(req.method))
        return json(
          { error: "Preview is read-only. Return to Owner to make changes." },
          403,
        );
      if (f.preview && accessPreviewUnavailable(f))
        return json(
          { error: "Preview is no longer available. Return to Owner." },
          409,
        );
      if (url.pathname === "/api/account-preview" && req.method === "POST") {
        assert.equal(req.headers["x-csrf-token"], "fixture-csrf");
        if (f.role !== "owner")
          return json({ error: "Owner access required" }, 403);
        if (f.previewFailure)
          return json({ error: "Fictional preview start outage" }, 503);
        const body = await accessBody(req),
          target = f.accounts.find((account) => account.id === body.userId);
        if (
          !target?.active ||
          !["therapist", "reception", "starred"].includes(target.role)
        )
          return json({ error: "Choose an active staff account" }, 400);
        f.preview = {
          targetId: target.id,
          targetName: target.name,
          role: target.role,
          version: target.version,
        };
        return json(accessSession(f));
      }
      if (/^\/api\/therapists\/[^/]+\/access$/.test(url.pathname)) {
        if (f.role !== "owner" || f.preview)
          return json({ error: "Owner access required" }, 403);
        const therapistId = url.pathname.split("/").at(-2),
          response = f.accessResponses.shift();
        if (response?.wait) await response.wait.promise;
        if (response?.fail)
          return json({ error: "Fictional access outage" }, 503);
        return json({
          accounts: structuredClone(
            f.accounts
              .filter((account) => account.therapistId === therapistId)
              .map((account) => accountAnswer(f, account)),
          ),
        });
      }
      if (/^\/api\/users(?:\/[^/]+)?$/.test(url.pathname)) {
        if (f.role !== "owner" || f.preview)
          return json({ error: "Owner access required" }, 403);
        if (req.method === "GET")
          return json({
            users: f.accounts.map((account) => ({
              ...accountAnswer(f, account),
              email: account.login,
              therapist_id: account.therapistId,
              must_change_password: account.mustChangePassword,
            })),
          });
        const body = await accessBody(req);
        assert.equal(req.headers["x-csrf-token"], "fixture-csrf");
        if (f.accountWriteFailure) {
          const status = f.accountWriteFailure;
          f.accountWriteFailure = null;
          return json(
            {
              error:
                status === 409
                  ? "This account changed. Reload access before saving again."
                  : "Fictional account save outage",
            },
            status,
          );
        }
        const previous = f.accounts.find(
          (account) => account.id === url.pathname.split("/").at(-1),
        );
        if (
          req.method === "PUT" &&
          (!previous || body.version !== previous.version)
        )
          return json(
            {
              error: "This account changed. Reload access before saving again.",
            },
            409,
          );
        const login = String(body.login ?? body.email ?? previous?.login ?? "")
          .trim()
          .toLowerCase();
        if (
          f.accounts.some(
            (account) => account.login === login && account.id !== previous?.id,
          )
        )
          return json(
            { error: "This email or username is already in use." },
            409,
          );
        const { permissions, ...fields } = body,
          saved = {
            ...previous,
            ...fields,
            // Each kind of account keeps its own switches.
            ...(permissions && {
              [body.role === "starred" ? "starredPermissions" : "permissions"]:
                permissions,
            }),
            login,
            id: previous?.id || `qa-created-${f.accounts.length}`,
            active: body.active ?? true,
            mustChangePassword: body.password
              ? true
              : previous?.mustChangePassword || false,
            version: (previous?.version || 0) + 1,
          };
        delete saved.password;
        if (body.password) f.accountPasswords.set(saved.id, body.password);
        if (previous) f.accounts[f.accounts.indexOf(previous)] = saved;
        else f.accounts.push(saved);
        f.accountWrites.push({
          path: url.pathname,
          method: req.method,
          body: structuredClone(body),
        });
        return json({ id: saved.id, account: saved }, previous ? 200 : 201);
      }
      if (/^\/api\/permissions(?:\/[^/]+)?$/.test(url.pathname)) {
        if (f.role !== "owner" || f.preview)
          return json({ error: "Owner access required" }, 403);
        const answer = (item) => ({
          ...item,
          accounts: f.accounts.filter((a) => a.permissionId === item.id).length,
        });
        if (req.method === "GET")
          return json({ permissions: f.permissionSets.map(answer) });
        const body = await accessBody(req),
          index = f.permissionSets.findIndex(
            ({ id }) => id === url.pathname.split("/").at(-1),
          ),
          previous = f.permissionSets[index];
        assert.equal(req.headers["x-csrf-token"], "fixture-csrf");
        f.permissionWrites.push([req.method, url.pathname, body]);
        if (req.method !== "POST" && previous?.version !== body.version)
          return json(
            {
              error: "This permission changed. Open it again before saving.",
            },
            409,
          );
        if (req.method === "DELETE") {
          f.permissionSets.splice(index, 1);
          return json({ ok: true });
        }
        const saved = {
          id: previous?.id || `qa-permission-${f.permissionWrites.length}`,
          name: body.name,
          permissions: body.permissions,
          version: (previous?.version || 0) + 1,
        };
        if (previous) f.permissionSets[index] = saved;
        else f.permissionSets.push(saved);
        return json(
          { permission: answer(saved) },
          req.method === "POST" ? 201 : 200,
        );
      }
      if (accessSession(f).user.starredOnly) {
        const answer = await starredAnswer(f, req, url);
        if (answer) return json(...answer);
      }
      if (
        /^\/api\/report-access\/tokens(?:\/[^/]+(?:\/rotate)?)?$/.test(
          url.pathname,
        )
      ) {
        if (f.role !== "owner" || f.preview)
          return json({ error: "Owner access required" }, 403);
        if (req.method === "GET") {
          const response = f.reportCredentialResponses.shift();
          if (response?.wait) await response.wait.promise;
          if (response?.fail)
            return json({ error: "Fictional report access outage" }, 503);
          return json({
            tokens: structuredClone(f.reportCredentials),
            apiBase: origin + "/api",
            scriptPath: "/rei-reports-sync.gs",
            schemaVersion: "1",
          });
        }
        const body = await accessBody(req),
          response = f.reportCredentialWriteResponses.shift();
        assert.equal(req.headers["x-csrf-token"], "fixture-csrf");
        if (response?.wait) await response.wait.promise;
        if (response?.fail)
          return json({ error: "Fictional credential save outage" }, 503);
        const targetId = url.pathname.split("/")[4],
          previous = f.reportCredentials.find((item) => item.id === targetId);
        if (targetId && !previous)
          return json({ error: "Credential not found" }, 404);
        if (req.method === "DELETE") {
          previous.revokedAt = "2026-10-26T12:00:00.000Z";
          previous.active = false;
          f.reportCredentialWrites.push({
            method: req.method,
            path: url.pathname,
            body,
          });
          return json({ ok: true });
        }
        if (req.method !== "POST")
          return json({ error: "Read-only action" }, 405);
        if (previous) {
          previous.revokedAt = "2026-10-26T12:00:00.000Z";
          previous.active = false;
        }
        const id = `qa-report-key-${++f.reportCredentialSequence}`,
          secret = `rei_rpt_FICTIONAL_SECRET_${String(f.reportCredentialSequence).padStart(32, "0")}`,
          credential = {
            id,
            name: body.name || previous?.name || "QA Sheets",
            scope: "reports:read",
            createdAt: "2026-10-26T12:00:00.000Z",
            expiresAt:
              body.expiresInDays === null ? null : "2027-01-24T12:00:00.000Z",
            lastUsedAt: null,
            revokedAt: null,
            active: true,
          };
        f.reportCredentials.push(credential);
        f.reportCredentialSecrets.set(id, secret);
        f.reportCredentialWrites.push({
          method: req.method,
          path: url.pathname,
          body,
        });
        return json({ token: secret, credential }, 201);
      }
      if (
        f.preview &&
        f.preview.role !== "starred" &&
        (url.pathname.startsWith("/api/reports/") ||
          url.pathname.startsWith("/api/sales/") ||
          (f.preview.role === "therapist" &&
            (url.pathname.startsWith("/api/clients") ||
              url.pathname.startsWith("/api/photos/clients/"))))
      )
        return json({ error: "This role cannot access this data" }, 403);
      if (url.pathname === "/api/catalogue") {
        if (!f.preview) return json(f.catalogue);
        const response = f.previewCatalogueResponses.shift();
        if (response?.wait) await response.wait.promise;
        if (response?.fail)
          return json({ error: "Fictional preview catalogue outage" }, 503);
        const catalogue = structuredClone(f.catalogue);
        for (const service of catalogue.services) delete service.priceCents;
        for (const member of catalogue.therapists)
          for (const field of ["fullName", "email", "phone", "note", "bonus"])
            delete member[field];
        return json(catalogue);
      }
      if (
        /^\/api\/services(?:\/[^/]+)?$/.test(url.pathname) &&
        ["POST", "PUT"].includes(req.method)
      ) {
        let raw = "";
        for await (const chunk of req) raw += chunk;
        const body = JSON.parse(raw);
        assert.equal(req.headers["x-csrf-token"], "fixture-csrf");
        f.serviceWrites.push({ method: req.method, body, path: url.pathname });
        const index = f.catalogue.services.findIndex(
          (s) => s.id === url.pathname.split("/").at(-1),
        );
        if (req.method === "PUT" && index < 0)
          return json({ error: "Fixture treatment not found" }, 404);
        const saved = {
          ...body,
          id: index < 0 ? "qa-created-service" : f.catalogue.services[index].id,
          version: (f.catalogue.services[index]?.version || 0) + 1,
        };
        if (index < 0) f.catalogue.services.push(saved);
        else f.catalogue.services[index] = saved;
        return json({ id: saved.id }, req.method === "POST" ? 201 : 200);
      }
      if (url.pathname === "/api/clients" && url.searchParams.has("id")) {
        const id = url.searchParams.get("id"),
          late = f.delayed.get("client:" + id);
        await late?.promise;
        if (late?.fail) return json({ error: "Fictional client outage" }, 503);
        return json({ clients: f.clients.filter((c) => c.id === id) });
      }
      if (url.pathname === "/api/clients") {
        const response = f.clientResponses.shift();
        if (response?.wait) await response.wait.promise;
        if (response?.fail)
          return json({ error: "Fictional client-list outage" }, 503);
        return json({ clients: response?.clients || f.clients });
      }
      if (url.pathname === "/api/clients/matches") return json({ matches: [] });
      if (url.pathname === "/api/tags" && req.method === "GET") {
        const id = url.searchParams.get("appointmentId");
        await f.delayed.get("tags:" + id)?.promise;
        return json(
          f.appointmentTags.get(id) ?? { clientTags: [], appointmentTags: [] },
        );
      }
      if (url.pathname === "/api/calendar-corrections" && req.method === "GET")
        return json({ correction: null });
      if (
        req.method === "GET" &&
        /^\/api\/clients\/[^/]+\/calendar-context$/.test(url.pathname)
      )
        return json(
          f.clientCalendarContext || { staffAlert: "", noShowCount: 0 },
        );
      if (
        /^\/api\/clients\/[^/]+\/history$/.test(url.pathname) &&
        req.method === "GET"
      )
        return json({
          clientId: url.pathname.split("/").at(-2),
          page: 0,
          pageSize: 25,
          total: 0,
          totalPages: 0,
          statusCounts: [],
          rows: [],
        });
      if (
        /^\/api\/clients\/[^/]+$/.test(url.pathname) &&
        req.method === "GET"
      ) {
        const client = f.clients.find(
          (c) => c.id === url.pathname.split("/").at(-1),
        );
        if (!client) return json({ error: "Fixture client not found" }, 404);
        const appointments = f.appointments
            .filter((a) => a.clientId === client.id)
            .sort(
              (a, b) =>
                b.date.localeCompare(a.date) ||
                b.start - a.start ||
                b.id.localeCompare(a.id),
            ),
          from = f.firstOpenDay,
          listed = appointments.filter((a) => !from || a.date >= from),
          page = Number(url.searchParams.get("appointments_page") || 0),
          pageSize = 50,
          totalPages = Math.max(1, Math.ceil(listed.length / pageSize));
        if (!Number.isInteger(page) || page < 0 || page >= totalPages)
          return json({ error: "Fictional appointment page not found" }, 400);
        const response = f.clientProfileResponses.shift();
        if (response?.wait) await response.wait.promise;
        if (response?.fail)
          return json({ error: "Fictional booking-history outage" }, 503);
        return json({
          client,
          appointments: listed.slice(page * pageSize, (page + 1) * pageSize),
          appointmentSummary: {
            total: appointments.length,
            completed: appointments.filter((a) => a.status === "done").length,
            cancelled: appointments.filter((a) => a.status === "cancelled")
              .length,
            noShow: appointments.filter((a) => a.status === "no_show").length,
          },
          appointmentPagination: { page, pageSize, totalPages, from },
        });
      }
      if (
        url.pathname.startsWith("/api/photos/clients/") &&
        req.method === "PUT"
      ) {
        let raw = "";
        for await (const chunk of req) raw += chunk;
        const body = JSON.parse(raw);
        assert.equal(req.headers["x-csrf-token"], "fixture-csrf");
        f.photoWrites.push(body);
        const id = url.pathname.split("/").at(-1);
        f.clientPhotos.set(id, body.data);
        const client = f.clients.find((c) => c.id === id);
        client.hasPhoto = !!body.data;
        client.photoVersion = (client.photoVersion || 0) + 1;
        return json({ ok: true });
      }

      if (
        url.pathname.startsWith("/api/photos/clients/") &&
        req.method === "GET"
      ) {
        const data = f.clientPhotos.get(url.pathname.split("/").at(-1));
        if (!data) return json({ error: "Fixture photo not found" }, 404);
        res.writeHead(200, { "Content-Type": "image/jpeg" });
        return res.end(Buffer.from(data, "base64"));
      }
      if (url.pathname.startsWith("/api/photos/therapists/")) {
        // One grey pixel. Like the real answer, it may not be stored.
        res.writeHead(200, {
          "Content-Type": "image/gif",
          "Cache-Control": "no-store",
        });
        return res.end(
          Buffer.from(
            "R0lGODdhAQABAIAAAMzMzAAAACwAAAAAAQABAAACAkQBADs=",
            "base64",
          ),
        );
      }
      if (url.pathname === "/api/reports/monthly")
        return json({
          schedules: [],
          recipients: [],
          verificationJobs: [],
          emailReady: false,
          accountEmail: "qa@example.test",
        });
      if (url.pathname === "/api/reports/archive")
        return json({ snapshots: [], nextOffset: null });
      if (/^\/api\/reports\/archive\/[a-f0-9]{64}$/.test(url.pathname))
        return json({
          id: url.pathname.split("/").at(-1),
          name: "Fictional saved report",
          period: "2026-09",
          version: 1,
          generated_at: "2026-10-01T08:00:00Z",
          cutoff_at: "2026-10-01T08:00:00Z",
          template_revision: 1,
          report: {
            warnings: [],
            options: {
              from: "2026-09-01",
              to: "2026-09-30",
              group: "therapist",
              source: "native",
              dayBasis: "active",
            },
            comparison: null,
            groups: [],
            details: [],
            totals: Object.fromEntries(
              [
                "appointments",
                "completed",
                "cancelled",
                "noShow",
                "pending",
                "totalMinutes",
                "regularMinutes",
                "requestedMinutes",
                "revenueCents",
                "averageRevenueCents",
                "dayCount",
                "averageMinutesPerDay",
                "regularBonusCents",
                "requestedBonusCents",
                "totalBonusCents",
              ].map((key) => [key, 0]),
            ),
          },
        });
      if (
        f.reportRows &&
        ["/api/reports/appointments", "/api/reports/appointments.csv"].includes(
          url.pathname,
        )
      ) {
        const options = reportOptions(
            url.searchParams,
            f.reportToday ?? "2026-10-26",
          ),
          result = buildReport(f.reportRows, options),
          previous = buildReport(f.reportRows, {
            ...options,
            from: options.previousFrom,
            to: options.previousTo,
          });
        result.comparison = comparison(result.totals, previous.totals);
        result.filters = f.catalogue;
        result.history = f.reportHistory;
        f.reportResults.push(result);
        const delay = f.reportWait;
        if (delay) await delay.promise;
        if (f.reportFailure)
          return json({ error: "Fictional report outage" }, 503);
        if (url.pathname.endsWith(".csv")) {
          res.writeHead(200, { "Content-Type": "text/csv" });
          return res.end(
            reportCSV(
              result,
              url.searchParams.get("view") || "summary",
              url.searchParams.get("bonuses") !== "0",
            ),
          );
        }
        return json(result);
      }
      if (url.pathname === "/api/reports/appointments")
        return json({
          options: { from: date, to: date },
          comparison: null,
          totals: { revenueCents: 0, completed: 0, totalMinutes: 0 },
        });
      if (url.pathname === "/api/reports/vouchers" && req.method === "GET")
        return json(
          f.voucherReport ?? {
            from: date,
            to: date,
            totals: {
              count: 0,
              originalCents: 0,
              netCents: 0,
              refundCents: 0,
              voidCents: 0,
            },
            days: [],
          },
        );
      if (url.pathname === "/api/history/previews" && req.method === "GET")
        return json({ previews: [] });
      if (url.pathname === "/api/history/jobs" && req.method === "GET")
        return json({ jobs: [] });
      if (url.pathname === "/api/appointments" && req.method === "GET") {
        const from = url.searchParams.get("from"),
          to = url.searchParams.get("to");
        if (from < f.firstOpenDay)
          return json(
            {
              error:
                "Your account has no access to earlier days. The owner can change that.",
            },
            403,
          );
        const result = structuredClone(
          f.appointments.filter(
            (a) => (!from || a.date >= from) && (!to || a.date <= to),
          ),
        );
        if (f.preview)
          for (const appointment of result) {
            delete appointment.grossCents;
            delete appointment.netCents;
            if (f.preview.role === "therapist")
              for (const field of [
                "clientId",
                "clientName",
                "note",
                "createdAt",
                "updatedAt",
                "cancelledAt",
              ])
                delete appointment[field];
          }
        const delay = f.delayed.get(from);
        if (delay) await delay.promise;
        if (f.failDates.has(from))
          return json({ error: "Fictional availability outage" }, 503);
        return json({
          appointments: result,
          blocks: f.blocks.filter(
            (b) => (!from || b.date >= from) && (!to || b.date <= to),
          ),
          history: {
            appointments: f.calendarHistory.filter(
              (a) => (!from || a.date >= from) && (!to || a.date <= to),
            ),
          },
        });
      }
      const star = url.pathname.match(
        /^\/api\/(history\/)?(?:appointments|calendar-blocks)\/([^/]+)\/star$/,
      );
      if (star && req.method === "PUT") {
        const { starred } = await accessBody(req),
          id = (star[1] ? "history:" : "") + star[2],
          item = [...f.appointments, ...f.calendarHistory, ...f.blocks].find(
            (a) => a.id === id,
          );
        assert.equal(req.headers["x-csrf-token"], "fixture-csrf");
        f.starWrites.push([url.pathname, starred]);
        if (f.starFailure) return json({ error: "Fictional star outage" }, 503);
        if (!item) return json({ error: "This was not found." }, 404);
        item.starred = starred;
        return json({ starred });
      }
      if (
        url.pathname.startsWith("/api/calendar-blocks") &&
        ["POST", "PUT", "DELETE"].includes(req.method)
      ) {
        let raw = "";
        for await (const chunk of req) raw += chunk;
        const body = raw ? JSON.parse(raw) : {};
        assert.equal(req.headers["x-csrf-token"], "fixture-csrf");
        f.blockWrites.push({ body, method: req.method, path: url.pathname });
        if (f.role === "therapist")
          return json(
            { error: "Calendar entries are read-only for therapists." },
            403,
          );
        if (f.blockWriteWait) await f.blockWriteWait.promise;
        const id = url.pathname.split("/").at(-1);
        const index = f.blocks.findIndex((b) => b.id === id);
        if (req.method !== "POST" && index < 0)
          return json({ error: "Fixture block not found" }, 404);
        if (req.method !== "POST" && body.version !== f.blocks[index].version)
          return json({ error: "Fixture block version changed" }, 409);
        if (req.method === "DELETE") {
          f.blocks.splice(index, 1);
          return json({ ok: true });
        }
        const resource = (
          body.resourceType === "room"
            ? f.catalogue.rooms
            : f.catalogue.therapists
        ).find((entry) => entry.id === body.resourceId);
        if (
          !resource ||
          !Number.isInteger(body.start) ||
          !Number.isInteger(body.duration) ||
          body.start < 0 ||
          body.duration < 5 ||
          body.start % 5 ||
          body.duration % 5 ||
          body.start + body.duration > 1440 ||
          (body.resourceType === "therapist" && body.bed !== null) ||
          (body.resourceType === "room" &&
            body.bed !== null &&
            (!Number.isInteger(body.bed) ||
              body.bed < 0 ||
              body.bed >= resource.capacity))
        )
          return json(
            {
              error:
                "Use a valid resource and 5-minute steps within a single day.",
            },
            400,
          );
        const overlaps = (entry) =>
          entry.date === body.date &&
          entry.start < body.start + body.duration &&
          entry.start + entry.duration > body.start;
        const occupied = f.appointments.some(
          (entry) =>
            !["cancelled", "no_show"].includes(entry.status) &&
            overlaps(entry) &&
            (body.resourceType === "therapist"
              ? entry.therapistId === body.resourceId
              : entry.roomId === body.resourceId &&
                (body.bed === null || body.bed === entry.bed)),
        );
        const blocked = f.blocks.some(
          (entry) =>
            entry.id !== id &&
            entry.blocksAvailability &&
            overlaps(entry) &&
            entry.resourceType === body.resourceType &&
            entry.resourceId === body.resourceId &&
            (body.resourceType === "therapist" ||
              body.bed === null ||
              entry.bed === null ||
              entry.bed === body.bed),
        );
        if (body.blocksAvailability && (occupied || blocked))
          return json(
            {
              error:
                "This time overlaps a booking or blocked time. Choose another time or resource.",
            },
            409,
          );
        const previous = f.blocks[index];
        const saved = {
          ...body,
          starred: previous?.starred ?? (body.starred || !!f.starredOnly),
          id: previous?.id || "block-" + f.blockWrites.length,
          version: (previous?.version || 0) + 1,
          createdAt: previous?.createdAt || "2026-10-01T08:00:00Z",
          updatedAt: "2026-10-01T08:01:00Z",
        };
        if (index >= 0) f.blocks[index] = saved;
        else f.blocks.push(saved);
        return json({ block: saved }, req.method === "POST" ? 201 : 200);
      }
      if (
        url.pathname.startsWith("/api/appointments") &&
        ["POST", "PUT"].includes(req.method)
      ) {
        let raw = "";
        for await (const chunk of req) raw += chunk;
        const body = JSON.parse(raw);
        f.writes.push({ body, method: req.method, path: url.pathname });
        assert.equal(req.headers["x-csrf-token"], "fixture-csrf");
        if (body.date < f.firstOpenDay)
          return json(
            {
              error:
                "Your account has no access to earlier days. The owner can change that.",
            },
            403,
          );
        if (f.writeWait) await f.writeWait.promise;
        if (f.failNextWrite) {
          f.failNextWrite = false;
          return json(
            {
              error:
                "That therapist or table is already booked. Choose another time or resource.",
            },
            409,
          );
        }
        const existingIndex =
          req.method === "PUT"
            ? f.appointments.findIndex(
                (a) => a.id === url.pathname.split("/").at(-1),
              )
            : -1;
        const previous = f.appointments[existingIndex];
        const saved = {
          ...booking(
            "new-" + f.writes.length,
            body.therapistId,
            body.roomId,
            body.bed,
          ),
          ...previous,
          ...body,
          // What this account makes gets a star by itself.
          ...(f.starredOnly && { starred: true }),
          version: (previous?.version || 0) + 1,
        };
        if (body.newClient) {
          const client = {
            ...body.newClient,
            id: "inline-client-" + f.writes.length,
          };
          f.clients.push(client);
          saved.clientId = client.id;
          saved.clientName = client.name;
        }
        if (existingIndex >= 0) f.appointments[existingIndex] = saved;
        else f.appointments.push(saved);
        return json({ appointment: saved }, req.method === "POST" ? 201 : 200);
      }
      return json({ error: "Unimplemented fixture API: " + url.pathname }, 404);
    }
    if (url.pathname === "/qa-unconstrained-zoom") {
      res.writeHead(200, { "Content-Type": "text/html" });
      return res.end(
        '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;min-height:200vh;touch-action:auto}main{height:100vh;background:linear-gradient(#fff,#ccc)}</style><main>Fictional unconstrained zoom control</main>',
      );
    }
    // The scripts stand in a folder named after the release.
    const name = decodeURIComponent(url.pathname).replace(
        /^\/v[\d.]+(?=\/)/,
        "",
      ),
      path = resolve(root, "." + (name === "/" ? "/index.html" : name));
    if (!path.startsWith(root + sep)) {
      res.writeHead(403);
      return res.end();
    }
    let body = await readFile(path);
    if (f && url.pathname === "/") f.opened++;
    // The files of a release, as far as the page can tell.
    if (f?.filesVersion && name === "/new-version.js") {
      body = String(body).replace(`"${pageVersion}"`, `"${f.filesVersion}"`);
      assert.ok(body.includes(f.filesVersion));
    }
    res.writeHead(200, {
      "Content-Type": mime[extname(path)] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    res.end(body);
  } catch (error) {
    if (!res.headersSent) json({ error: String(error.message) }, 500);
    else res.end();
  }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true });
let passed = 0;
const failures = [];

async function scenario(name, device, run) {
  if (
    process.env.REI_BROWSER_SCENARIO &&
    !name.includes(process.env.REI_BROWSER_SCENARIO)
  )
    return;
  const id = name + "-" + device.name,
    f = fixture();
  fixtures.set(id, f);
  const context = await browser.newContext({
    viewport: device.viewport,
    isMobile: device.mobile || false,
    hasTouch: device.mobile || false,
    extraHTTPHeaders: { "x-rei-fixture": id },
    timezoneId: "Europe/Belgrade",
    // Positions are measured right after a screen opens.
    reducedMotion: "reduce",
  });
  await context.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.abort(),
  );
  const page = await context.newPage(),
    errors = [];
  await page.clock.install({ time: new Date("2026-09-30T12:00:00Z") });
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(10000);
  const open = async () => {
    await page.goto(origin);
    const compact = await page.evaluate(
      () =>
        matchMedia("(max-width:700px), (max-height:560px) and (pointer:coarse)")
          .matches,
    );
    if (f.role === "owner" && !compact) {
      await page.locator("#report-metrics .report-metric").first().waitFor();
      await navigate(page, "calendar");
    } else await page.locator("#calendar-grid").waitFor();
    // Filling a date field also reports the change, so the day is asked for once.
    await page.locator("#calendar-date").fill(date);
    const geometryArgs = {
      fixtureDate: date,
      summaryDate: "1 Oct 2026",
      expectedScale: await expectedDensity(page),
    };
    let geometry;
    try {
      const ready = await page.waitForFunction(
        calendarDensityReady,
        geometryArgs,
        { polling: "raf", timeout: 10000 },
      );
      geometry = await ready.jsonValue();
      await ready.dispose();
    } catch (error) {
      const actual = await page.evaluate(calendarDensityReady, {
        ...geometryArgs,
        diagnostic: true,
      });
      throw new Error(
        `Calendar did not reach the expected date and density: ${JSON.stringify(
          {
            fixtureDate: date,
            ...actual,
            pageErrors: errors,
          },
        )}`,
        { cause: error },
      );
    }
    assert.ok(
      Math.abs(geometry.density - geometryArgs.expectedScale) < 0.001,
      "Rendered calendar density matches compact 60px/hour or the day-on-screen step",
    );
  };
  try {
    await run({ page, f, open, device });
    assert.deepEqual(
      errors,
      [],
      "The actual application emitted a browser exception",
    );
    assert.deepEqual(
      f.refused,
      [],
      "An account with Starred only asked for what is closed to it",
    );
    passed++;
    console.log(`PASS ${device.name}: ${name}`);
  } catch (error) {
    await capture(
      page,
      id.toLowerCase().replace(/[^a-z0-9]+/g, "-") + "-failure",
    ).catch(() => {});
    failures.push({ name, device: device.name, message: error.message });
    reportFailure(`${device.name}: ${name}`, error);
  } finally {
    for (const delay of f.delayed.values()) delay.release();
    f.writeWait?.release();
    f.blockWriteWait?.release();
    f.reportWait?.release();
    await context.close();
    fixtures.delete(id);
  }
}

const desktop = { name: "desktop", viewport: { width: 1440, height: 1100 } };
const phone = {
  name: "phone",
  viewport: { width: 390, height: 844 },
  mobile: true,
};
const tablet = {
  name: "tablet",
  viewport: { width: 820, height: 1180 },
  mobile: true,
};
const control = (page, name) =>
  page.locator(`#appointment-form [name="${name}"]`);
async function stateIs(page, state) {
  await page.locator(`#booking-availability[data-state="${state}"]`).waitFor();
}
async function selected(page) {
  return page
    .locator("#appointment-form")
    .evaluate((form) =>
      Object.fromEntries(
        [
          "date",
          "start",
          "duration",
          "therapistId",
          "roomId",
          "bed",
          "clientId",
          "requestedTherapistId",
          "note",
          "serviceId",
          "grossCents",
          "netCents",
        ].map((name) => [name, form.elements[name]?.value]),
      ),
    );
}
async function capture(page, name) {
  if (!process.env.REI_BROWSER_ARTIFACTS) return;
  const dir = resolve(process.env.REI_BROWSER_ARTIFACTS);
  await mkdir(dir, { recursive: true });
  await page.screenshot({ path: resolve(dir, name + ".png") });
}
async function withinViewport(page, locator, description) {
  const rect = await locator.boundingBox(),
    viewport = await page.evaluate(() => ({
      width: innerWidth,
      height: innerHeight,
    }));
  assert.ok(
    rect && rect.width > 0 && rect.height > 0,
    description + " is rendered",
  );
  assert.ok(
    rect.x >= -1 &&
      rect.y >= -1 &&
      rect.x + rect.width <= viewport.width + 1 &&
      rect.y + rect.height <= viewport.height + 1,
    description + " fits the viewport: " + JSON.stringify({ rect, viewport }),
  );
  return rect;
}
async function editableFonts(page, scope, label) {
  const controls = await page
    .locator(scope)
    .locator("input,select,textarea")
    .evaluateAll((nodes) =>
      nodes
        .filter(
          (el) =>
            !["checkbox", "radio", "color", "file", "hidden"].includes(
              el.type,
            ) && el.getClientRects().length,
        )
        .map((el) => ({
          name: el.name || el.id,
          font: parseFloat(getComputedStyle(el).fontSize),
        })),
    );
  assert.ok(controls.length > 0, label + " has editable controls");
  assert.deepEqual(
    controls.filter((el) => el.font < 16),
    [],
    label + " uses at least 16px for every rendered editable field",
  );
}
// An account with “Starred only” that may do everything, but for these switches.
function starredSession(f, ...off) {
  f.role = "reception";
  f.starredOnly = Object.fromEntries(off.map((key) => [key, false]));
}
async function noPageOverflow(page, label) {
  const sizes = await page.evaluate(() => ({
    page: document.documentElement.scrollWidth,
    width: innerWidth,
    drawer: document.querySelector("#drawer[open]")?.scrollWidth,
    drawerWidth: document.querySelector("#drawer[open]")?.clientWidth,
  }));
  assert.ok(
    sizes.page <= sizes.width + 1,
    label + " has no outer horizontal overflow: " + JSON.stringify(sizes),
  );
  if (sizes.drawer != null)
    assert.ok(
      sizes.drawer <= sizes.drawerWidth + 1,
      label + " has no horizontal drawer overflow: " + JSON.stringify(sizes),
    );
}
async function pinch(page, point) {
  await page.bringToFront();
  await renderedFrames(page);
  const cdp = await page.context().newCDPSession(page);
  try {
    // A genuine two-contact gesture, not a forced page-scale override. This
    // advertises two available contacts; the application's touch-action still
    // decides whether the browser may pan or pinch.
    await cdp.send("Emulation.setTouchEmulationEnabled", {
      enabled: true,
      maxTouchPoints: 2,
    });
    const contacts = (spread) => [
      {
        id: 1,
        x: point.x - spread,
        y: point.y,
        radiusX: 3,
        radiusY: 3,
        force: 0.5,
      },
      {
        id: 2,
        x: point.x + spread,
        y: point.y,
        radiusX: 3,
        radiusY: 3,
        force: 0.5,
      },
    ];
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: contacts(25),
    });
    for (let step = 1; step <= 12; step++) {
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: contacts(25 + step * 6),
      });
      await renderedFrames(page);
    }
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await renderedFrames(page);
  } finally {
    await cdp.detach();
  }
  const scale = await page.evaluate(() => visualViewport.scale);
  console.log(`Touch pinch ${new URL(page.url()).pathname}: scale=${scale}`);
  return scale;
}
async function calendarScaleStable(page) {
  assert.ok(
    Math.abs((await page.evaluate(() => visualViewport.scale)) - 1) < 0.02,
    "Application starts at natural scale",
  );
  const box = await page.locator("#calendar-scroll").boundingBox();
  const center = {
    x: box.x + box.width / 2,
    y: Math.min(box.y + box.height / 2, page.viewportSize().height - 100),
  };
  const scale = await pinch(page, center);
  assert.ok(
    Math.abs(scale - 1) < 0.02,
    "Pinching the calendar preserves viewport scale: " + scale,
  );
}
async function chooseClient(
  page,
  id,
  { field = "booking-client", q = "client" } = {},
) {
  const remove = page.locator(`#${field}-chosen .client-picker-remove`);
  if (await remove.isVisible()) await remove.click();
  await page.locator(`#${field}-search`).fill(q);
  await page.locator(`#${field}-results [data-client-option="${id}"]`).click();
}
async function bookingLayout(page) {
  const headings = await page
    .locator("#appointment-form .booking-section-heading")
    .allTextContents();
  assert.deepEqual(
    headings.map((text) => text.trim()),
    [
      "Client",
      "Treatment & time",
      "Room & therapist",
      "Pricing",
      "Requests & notes",
    ],
  );
  await withinViewport(
    page,
    page.locator("#drawer-footer"),
    "Appointment save footer",
  );
  await withinViewport(
    page,
    page.locator("#form-save"),
    "Appointment save action",
  );
  await withinViewport(
    page,
    page.locator("#form-cancel"),
    "Appointment cancel action",
  );
  const overflow = await page
    .locator("#drawer")
    .evaluate((el) => ({ width: el.clientWidth, scroll: el.scrollWidth }));
  assert.ok(
    overflow.scroll <= overflow.width + 1,
    "Booking drawer has no horizontal overflow",
  );
}
async function liveSummary(page, { time, duration, treatment, resources }) {
  const summary = page.locator("#booking-summary");
  await summary.waitFor();
  assert.match(
    await summary.locator(".booking-summary-time").textContent(),
    time,
  );
  assert.match(
    await summary.locator(".booking-summary-duration").textContent(),
    duration,
  );
  assert.match(
    await summary.locator(".booking-summary-treatment").textContent(),
    treatment,
  );
  for (const resource of resources)
    assert.match(
      await summary.locator(".booking-summary-resources").textContent(),
      resource,
    );
  assert.doesNotMatch(
    await summary.textContent(),
    /Fictional QA Client|4700|5900|RSD|Private QA/,
  );
}
async function menuAt(page, point) {
  const menu = page.locator("#calendar-slot-menu");
  await menu.waitFor();
  const rect = await withinViewport(page, menu, "Quick-action popup");
  const dx = Math.max(rect.x - point.x, point.x - rect.x - rect.width, 0);
  const dy = Math.max(rect.y - point.y, point.y - rect.y - rect.height, 0);
  assert.ok(
    Math.hypot(dx, dy) <= 32,
    "Popup stays near the chosen slot rather than the page bottom",
  );
  assert.equal(
    await page.locator("#appointment-form").count(),
    0,
    "Slot click opens quick actions first",
  );
}
async function formAtTop(page) {
  await withinViewport(page, page.locator("#drawer"), "Booking dialog");
  const result = await page.locator("#drawer-content").evaluate((content) => {
    const field = content.querySelector("#booking-client-search"),
      box = content.getBoundingClientRect(),
      input = field.getBoundingClientRect();
    return {
      scroll: content.scrollTop,
      visible: input.top >= box.top - 1 && input.bottom <= box.bottom + 1,
    };
  });
  assert.ok(
    result.scroll <= 1 && result.visible,
    "A newly opened form starts at its visible top, before any auto-scrolling: " +
      JSON.stringify(result),
  );
}
async function roomSlot(page, device, id = "r1", lane = 1) {
  await selectMode(page, "rooms");
  const column = page.locator(`[data-resource="${id}"]`);
  await column.evaluate(
    (el, top) => {
      const scroller = el.closest(".calendar-scroll");
      scroller.scrollTop = top;
      scroller.scrollLeft = el.offsetLeft - 60;
    },
    await pixelAt(page, 540),
  );
  await renderedFrames(page);
  const box = await column.boundingBox();
  const point = {
    x: box.x + box.width * (id === "r1" ? (lane === 1 ? 0.75 : 0.25) : 0.5),
    y: Math.ceil(box.y + (await pixelAt(page, 585))),
  };
  if (device.mobile) await page.touchscreen.tap(point.x, point.y);
  else await page.mouse.click(point.x, point.y);
  await menuAt(page, point);
  await capture(page, `${device.name}-calendar-popup`);
  await page.locator("#calendar-slot-add").click();
  await page.locator("#appointment-form").waitFor();
  await formAtTop(page);
  if (device.name === "desktop") await capture(page, "desktop-opened-booking");
}
const blockControl = (page, name) =>
  page.locator(`#calendar-block-form [name="${name}"]`);
async function roomPoint(page, device, minute, roomId = "r1", lane = 1) {
  await selectMode(page, "rooms");
  const column = page.locator(`[data-resource="${roomId}"]`);
  await column.evaluate(
    (el, top) => {
      const scroller = el.closest(".calendar-scroll");
      scroller.scrollTop = top;
      scroller.scrollLeft = el.offsetLeft - 60;
    },
    await pixelAt(page, Math.max(0, minute - 60)),
  );
  await renderedFrames(page);
  const box = await column.boundingBox();
  const point = {
    x: box.x + box.width * (roomId === "r1" ? (lane ? 0.75 : 0.25) : 0.5),
    // Click MouseEvents round CSS coordinates; choose the first integer
    // pixel inside this minute, keeping the last-minute boundary probes intact.
    y: Math.ceil(box.y + (await pixelAt(page, minute))),
  };
  if (device.mobile) await page.touchscreen.tap(point.x, point.y);
  else await page.mouse.click(point.x, point.y);
  await menuAt(page, point);
}
async function mobileNavigation(page) {
  return page.locator("#mobile-navigation").isVisible();
}
async function navigate(page, destination) {
  if (!(await mobileNavigation(page))) {
    await page.locator(`nav [data-page="${destination}"]`).click();
    return;
  }
  const direct = page.locator(
    `#mobile-navigation [data-mobile-page="${destination}"]`,
  );
  if (await direct.isVisible()) await direct.click();
  else {
    await page.locator("#mobile-more").click();
    await page.locator(`#drawer [data-mobile-page="${destination}"]`).click();
  }
}
async function openPages(page) {
  const read = (selector, key) =>
    page
      .locator(selector)
      .evaluateAll(
        (all, name) =>
          all.filter((el) => el.offsetParent).map((el) => el.dataset[name]),
        key,
      );
  if (!(await mobileNavigation(page))) return read("nav [data-page]", "page");
  await page.locator("#mobile-more").click();
  const pages = await read("#drawer [data-mobile-page]", "mobilePage");
  await page.locator("#drawer-close").click();
  return pages;
}
async function selectMode(page, mode) {
  if (await page.locator(`[data-mode="${mode}"]`).isVisible())
    await page.locator(`[data-mode="${mode}"]`).click();
  else {
    await page.locator("#calendar-view-options").click();
    await page.locator(`[data-mobile-mode="${mode}"]`).click();
    await page.locator("#drawer").waitFor({ state: "hidden" });
  }
}
const shownMode = (page) =>
  page.evaluate(() => {
    const kinds = new Set(
      [...document.querySelectorAll("#calendar-headers > [data-kind]")].map(
        (header) => header.dataset.kind,
      ),
    );
    if (kinds.size > 1) return "all";
    return kinds.has("room") ? "rooms" : "therapists";
  });
async function openAdd(page, kind) {
  const desktop = page.locator(
    kind === "block" ? "#calendar-block-add" : "#appointment-add",
  );
  if (await desktop.isVisible()) await desktop.click();
  else {
    await page.locator("#mobile-add").click();
    await page
      .locator(
        kind === "block" ? "#mobile-add-block" : "#mobile-add-appointment",
      )
      .click();
  }
}
async function refreshCalendar(page) {
  if (await page.locator("#calendar-refresh").isVisible())
    await page.locator("#calendar-refresh").click();
  else {
    await page.locator("#calendar-view-options").click();
    await page.locator("#mobile-calendar-refresh").click();
    await page.locator("#drawer").waitFor({ state: "hidden" });
  }
}
async function add(page) {
  await openAdd(page, "appointment");
  await page.locator("#appointment-form").waitFor();
}
function deferred() {
  let release;
  const promise = new Promise((r) => {
    release = r;
  });
  return { promise, release };
}
function denseSchedule(f) {
  f.catalogue.rooms = [
    { id: "r1", name: "QA Garden Room", capacity: 2 },
    { id: "r2", name: "QA Orchid Room", capacity: 2 },
    { id: "r3", name: "QA Quiet Room", capacity: 1 },
  ];
  for (const letter of ["D", "E", "F"])
    f.catalogue.therapists.push({
      ...structuredClone(f.catalogue.therapists[0]),
      id: "t" + letter,
      name: "QA Therapist " + letter,
    });
  f.appointments = [];
  for (const [therapistId, roomId, bed] of [
    ["tB", "r1", 1],
    ["tC", "r2", 0],
    ["tD", "r2", 1],
    ["tE", "r3", 0],
  ]) {
    for (let start = 1020; start < 1260; start += 60) {
      const a = booking(
        `dense-${therapistId}-${start}`,
        therapistId,
        roomId,
        bed,
        start,
      );
      Object.assign(a, {
        clientName: `Fictional Guest ${therapistId.slice(1)} ${start}`,
        serviceName:
          start % 120
            ? "Relaxing Aroma Oil Massage"
            : "Traditional Thai Massage",
        color: start % 120 ? "#ad7185" : "#6f9472",
        requestedTherapistId: start === 1140 ? therapistId : null,
      });
      f.appointments.push(a);
    }
  }
  f.appointments.push(booking("dense-before", "tA", "r1", 0, 1035));
  const target = {
    ...booking("dense-target", "tA", "r1", 0, 1140, 90),
    serviceName: "QA Signature Thai and Aroma Massage",
    clientName: "Fictional Long-Name Calendar Guest",
    requestedTherapistId: "tA",
    note: "PRIVATE QA appointment note",
    grossCents: 680000,
    netCents: 590000,
    color: "#8c70a5",
  };
  f.appointments.push(target, booking("dense-after", "tA", "r1", 0, 1230));
  return target;
}
async function denseView(page) {
  await selectMode(page, "rooms");
  await page.locator("#calendar-scroll").evaluate(
    (el, top) => {
      el.scrollTop = top;
      el.scrollLeft = 0;
    },
    await pixelAt(page, 1080),
  );
  await page.locator('[data-appointment="dense-target"]').waitFor();
}
async function bodyPoint(locator) {
  // The day is drawn again after a save: measure the card that stays.
  let box = null;
  for (let tries = 0; !box && tries < 5; tries++) {
    await locator.waitFor();
    box = await locator.boundingBox();
  }
  assert.ok(box, "Appointment is rendered");
  return { x: box.x + Math.min(40, box.width / 2), y: box.y + 24 };
}
function waitForCalendarRead(page) {
  return page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      response.request().method() === "GET" &&
      url.pathname === "/api/appointments" &&
      url.searchParams.get("from") === date
    );
  });
}
async function touchStart(page, point) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type, at = point) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints:
        type === "touchEnd" ? [] : [{ x: at.x, y: at.y, id: 1, force: 0.5 }],
    });
  await send("touchStart");
  return {
    move: (at) => send("touchMove", at),
    end: async () => {
      await send("touchEnd");
      await cdp.detach();
    },
  };
}
// Several steps and a rest before lifting, like a finger. After two quick steps
// the browser can miss one, or guess a throw the other way and scroll back.
async function swipe(page, from, x, y) {
  const touch = await touchStart(page, from);
  for (let step = 1; step <= 6; step++)
    await touch.move({
      x: from.x + (x * step) / 6,
      y: from.y + (y * step) / 6,
    });
  await new Promise((done) => setTimeout(done, 100));
  await touch.end();
  await renderedFrames(page);
}
const release = (f, version) =>
  Object.assign(f, { serverVersion: version, filesVersion: version });
// The page looks at the server every half a minute and whenever the window comes
// forward. Nothing else tells it the time here.
function clockOf(page, start = Date.parse("2026-10-01T06:00:00Z")) {
  return (seconds) => page.clock.setFixedTime(new Date(start + seconds * 1000));
}
function sessionAnswer(page) {
  return page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/session",
  );
}
async function look(page) {
  const answer = sessionAnswer(page);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await answer;
  // Long enough for a page that opens itself again to be gone.
  await page.waitForTimeout(150);
}
// A page reads up to three times before it says that an answer is missing.
const outage = () => [1, 2, 3].map(() => ({ fail: true }));
// Loses the next answers of one address, half of them on the way and half as a
// failure of the server.
async function losing(page, path) {
  let left = 0,
    asked = 0;
  await page.route(
    (url) => url.pathname === path,
    (route) => {
      asked++;
      if (left <= 0) return route.continue();
      left--;
      return asked % 2
        ? route.abort()
        : route.fulfill({
            status: 500,
            json: { error: "Rei Booking could not answer." },
          });
    },
  );
  return {
    asked: () => asked,
    next(answers) {
      left = answers;
      asked = 0;
    },
    async reaches(count) {
      for (let wait = 0; asked < count && wait < 100; wait++)
        await page.waitForTimeout(50);
    },
  };
}
const mark = (page) => page.evaluate(() => void (window.qaBefore = true));
async function openedAgain(page) {
  await page.waitForFunction(() => !window.qaBefore);
  await page.locator("#calendar-headers > [data-kind]").first().waitFor();
}
async function signIn(page) {
  await page.locator('#login-form [name="email"]').fill("owner@example.test");
  await page
    .locator('#login-form [name="password"]')
    .fill("FictionalQAOwner123");
  await page.locator('#login-form button[type="submit"]').click();
}
async function longPress(page, locator) {
  const touch = await touchStart(page, await bodyPoint(locator));
  await new Promise((done) => setTimeout(done, 520));
  await touch.end();
  await page.locator("#calendar-reschedule-bar").waitFor();
}
async function shiftKeyboardDraft(page, key) {
  await page.locator("#calendar-reschedule-save").focus();
  await page.keyboard.press(key);
}
async function compactMoveBar(page) {
  const bar = page.locator("#calendar-reschedule-bar");
  assert.deepEqual(await bar.locator("button:visible").allTextContents(), [
    "Cancel",
    "Save",
  ]);
  assert.ok(
    (await bar.boundingBox()).height <= 80,
    "Move footer stays compact",
  );
}
async function shiftTouchDraft(page) {
  const preview = page.locator(
    '.calendar-reschedule-preview[data-appointment="dense-target"]',
  );
  const point = await bodyPoint(preview);
  const touch = await touchStart(page, point);
  await touch.move({
    x: point.x,
    y: point.y - 5 * (await pixelsPerMinute(page)) - 0.25,
  });
  await touch.end();
  await page
    .locator("#calendar-reschedule-time")
    .filter({ hasText: "18:55–20:25 · 90 min" })
    .waitFor();
}
// The browser reports a swipe some frames later when the computer is busy.
async function scrolledPast(page, { top = -1, left = -1 }, message) {
  await page
    .waitForFunction(
      (past) => {
        const scroll = document.querySelector("#calendar-scroll");
        return scroll.scrollTop > past.top && scroll.scrollLeft > past.left;
      },
      { top, left },
      { timeout: 3000 },
    )
    .catch(() => assert.fail(message));
}
async function renderedFrames(page) {
  await page.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done)),
      ),
  );
}

async function blockMoveView(page, mode = "rooms", minute = 600) {
  await selectMode(page, mode);
  await page.locator("#calendar-scroll").evaluate(
    (el, top) => {
      el.scrollTop = top;
      el.scrollLeft = 0;
    },
    await pixelAt(page, Math.max(0, minute - 60)),
  );
  await renderedFrames(page);
}
async function moveBlockPointer(
  page,
  id,
  resourceType,
  resourceId,
  start,
  touch = false,
) {
  const preview = page.locator(
      `.calendar-reschedule-preview[data-calendar-block="${id}"]`,
    ),
    card = (await preview.count())
      ? preview
      : page.locator(`[data-calendar-block="${id}"]`),
    source = await bodyPoint(card),
    sourceBox = await card.boundingBox(),
    target = await page
      .locator(`[data-kind="${resourceType}"][data-resource="${resourceId}"]`)
      .boundingBox();
  assert.ok(target, "Move target column is rendered");
  const point = {
    x: target.x + target.width / 2,
    y: target.y + (await pixelAt(page, start)) + source.y - sourceBox.y,
  };
  if (touch) {
    const gesture = await touchStart(page, source);
    await gesture.move(point);
    await gesture.end();
  } else {
    await page.mouse.move(source.x, source.y);
    await page.mouse.down();
    await page.mouse.move(point.x, point.y, { steps: 8 });
    await page.mouse.up();
  }
}

function assertBlockSnapshot(saved, original, target) {
  for (const key of [
    "date",
    "duration",
    "title",
    "note",
    "blocksAvailability",
    "createdAt",
  ])
    assert.equal(
      saved[key],
      original[key],
      `${key} survives the calendar move`,
    );
  for (const [key, value] of Object.entries(target))
    assert.equal(saved[key], value, key);
}

function reportHandoffFixture(f) {
  const native = (id, extra = {}) => ({
    id,
    therapist_id: "tA",
    therapist_name: "QA Therapist A",
    service_id: "s60",
    service_name: "QA Massage",
    date: "2026-10-20",
    start_minute: 600,
    duration: 60,
    created_at: "2026-10-01T10:00:00Z",
    cancelled_at: null,
    gross_cents: 470000,
    net_cents: 470000,
    status: "done",
    requested_therapist_id: null,
    bonus_regular_cents_hour: 10000,
    bonus_requested_cents_hour: 50000,
    ...extra,
  });
  const history = (id, extra = {}) => ({
    id: `history:${id}`,
    report_source: "history",
    source: "fictional",
    visit_key: JSON.stringify(["fictional", id]),
    therapist_id: "tA",
    therapist_name: "QA Therapist A",
    service_id: "s60",
    service_name: "QA Massage",
    date: "2026-10-23",
    start_minute: 600,
    duration: 45,
    status: "booked",
    source_status: "New",
    completion_state: "unknown",
    counts_as_visit: true,
    request_state: "unknown",
    source_net_sales_minor: 230000,
    currency: "RSD",
    minor_unit_digits: 2,
    money_basis: "source",
    source_time_zone: null,
    native_overlap: false,
    ...extra,
  });
  f.reportRows = [
    native("qa-regular"),
    native("qa-requested", {
      start_minute: 720,
      duration: 90,
      gross_cents: 590000,
      net_cents: 590000,
      requested_therapist_id: "tA",
    }),
    native("qa-cancelled", { status: "cancelled" }),
    native("qa-no-show", { status: "no_show" }),
    native("qa-previous-month", { date: "2026-09-05" }),
    history("qa-history"),
    history("qa-history-cancelled", {
      status: "cancelled",
      source_status: "Cancelled",
      counts_as_visit: false,
    }),
  ];
}
const reportControl = (page, name) =>
  page.locator(`#report-filter [name="${name}"]`);
async function waitForReport(page, dashboard = false) {
  await page
    .locator(dashboard ? "#open-reports:enabled" : "#report-export:enabled")
    .waitFor();
}
async function narrowSavedReport(page) {
  await navigate(page, "reports");
  await waitForReport(page);
  const moreFilters = page.getByRole("button", { name: /^More filters/ });
  if (await moreFilters.isVisible()) await moreFilters.click();
  for (const [name, value] of Object.entries({
    therapist: "tB",
    service: "s90",
    status: "cancelled",
    requested: "yes",
    group: "therapist_day",
    dayBasis: "calendar",
  }))
    await reportControl(page, name).selectOption(value);
  await page.locator('#report-filter [type="submit"]').click();
  await waitForReport(page);
  await page.locator('[name="view"]').selectOption("details");
}
async function assertUnrestrictedDetails(page, f, dashboardReport) {
  await waitForReport(page);
  for (const [name, expected] of Object.entries({
    preset: dashboardReport.options.preset,
    source: dashboardReport.options.source,
    from: dashboardReport.options.from,
    to: dashboardReport.options.to,
    group: dashboardReport.options.group,
    dayBasis: dashboardReport.options.dayBasis,
    therapist: "",
    service: "",
    status: "all",
    requested: "all",
  }))
    assert.equal(await reportControl(page, name).inputValue(), expected, name);
  assert.equal(await page.locator('[name="view"]').inputValue(), "summary");
  const detailReport = f.reportResults.at(-1);
  assert.deepEqual(detailReport.options, dashboardReport.options);
  assert.deepEqual(detailReport.totals, dashboardReport.totals);
  // The export keeps the days on screen after midnight has moved "today" on.
  f.reportToday = "2026-10-27";
  const downloadPromise = page.waitForEvent("download");
  await page.locator("#report-export").click();
  const download = await downloadPromise;
  f.reportToday = undefined;
  const chunks = [];
  for await (const chunk of await download.createReadStream())
    chunks.push(chunk);
  const csv = Buffer.concat(chunks)
    .toString("utf8")
    .replace(/^\uFEFF/, "");
  assert.equal(
    csv.replace(/\r\n/g, "\n"),
    reportCSV(detailReport)
      .replace(/^\uFEFF/, "")
      .replace(/\r\n/g, "\n"),
  );
  const exported = f.reportResults.at(-1).options;
  assert.equal(exported.preset, "custom");
  for (const key of [
    "from",
    "to",
    "source",
    "group",
    "dayBasis",
    "therapist",
    "service",
    "status",
    "requested",
  ])
    assert.equal(exported[key], dashboardReport.options[key], key);
}

async function openTeamAccess(page, therapistId = "tA") {
  await page.goto(origin + "#page=team");
  await page.locator(`[data-team="${therapistId}"]`).click();
  await page.locator("#access-role").waitFor();
}
// Every password field of a form: how it is now and what its eye offers.
const passwordFields = (page, form) =>
  page.locator(`${form} .password-field`).evaluateAll((fields) =>
    fields.map((field) => {
      const input = field.querySelector("input"),
        eye = field.querySelector(".password-eye"),
        [outer, inner] = [input, eye].map((el) => el.getBoundingClientRect());
      if (
        inner.width < 44 ||
        inner.height < 44 ||
        inner.left < outer.left ||
        inner.right > outer.right + 0.5 ||
        inner.top < outer.top - 0.5 ||
        inner.bottom > outer.bottom + 0.5
      )
        return "the eye is too small or outside its field";
      return `${input.type}: ${eye.getAttribute("aria-label")}`;
    }),
  );
async function savedAccess(page) {
  await page
    .locator("#access-result")
    .filter({ hasText: "Access saved." })
    .waitFor();
  assert.equal(await page.locator("#access-password").inputValue(), "");
}
async function previewCalendarDate(page) {
  await page.locator("#calendar-date").fill(date);
  await page.locator("#calendar-date").dispatchEvent("change");
  await page.waitForFunction(
    (expected) =>
      document
        .querySelector("#calendar-summary")
        ?.textContent.includes(expected),
    "1 Oct 2026",
  );
}
async function anonymousPreview(page) {
  assert.equal(
    await page.locator("#app").getAttribute("data-page"),
    "calendar",
  );
  assert.doesNotMatch(
    await page.locator("#page-content").innerText(),
    /Fictional QA Client|PRIVATE_QA_NOTE|qa@example.test|4700|5900/,
  );
  const copies = await page
    .locator('[data-appointment="preview-booking"]')
    .count();
  assert.ok(
    copies > 0,
    "Requested booking is visible in each selected resource",
  );
  assert.equal(
    await page.locator(".calendar-event .request-heart").count(),
    copies,
  );
  assert.equal(await page.locator("#account-preview-banner").isVisible(), true);
  assert.match(
    await page.locator("#account-preview-banner").innerText(),
    /QA Therapist A/,
  );
}
async function openReportAccess(page) {
  await page.goto(origin + "#page=reports");
  await page.locator("#report-access-open").click();
  await page.locator("#report-access-create").waitFor();
}
async function issueReportCredential(page, name = "QA spreadsheet") {
  await page.locator("#report-access-name").fill(name);
  await page.locator("#report-access-expiry").selectOption("90");
  await page.locator("#report-access-submit").click();
  await page.locator("#report-token-secret").waitFor();
  return page.locator("#report-token-secret").inputValue();
}
async function secretAbsent(page, secret) {
  assert.equal(await page.locator("#report-token-secret").isVisible(), false);
  assert.equal(
    await page.evaluate((value) => {
      const inputs = [...document.querySelectorAll("input,textarea")].map(
        (el) => el.value,
      );
      return [
        document.documentElement.outerHTML,
        location.href,
        JSON.stringify(Object.entries(localStorage)),
        JSON.stringify(Object.entries(sessionStorage)),
        ...inputs,
      ].some((s) => s.includes(value));
    }, secret),
    false,
    "A secret is not retained in the DOM, URL or browser storage",
  );
}

async function mockEmptyGiftVoucherRegister(page) {
  await page.route("**/api/sales/settings", (route) =>
    route.fulfill({ json: { design: {} } }),
  );
  await page.route(/\/api\/sales\/vouchers\?/, (route) =>
    route.fulfill({
      json: {
        count: 0,
        totalCents: 0,
        originalCents: 0,
        voidedCents: 0,
        refundedCents: 0,
        vouchers: [],
      },
    }),
  );
}

try {
  await scenario(
    "Reception sells, finds, sends and uses vouchers on the phone without totals or other days",
    phone,
    async ({ page, f, open }) => {
      f.role = "reception";
      await page.clock.setFixedTime(new Date("2026-10-01T12:00:00Z"));
      const issuedAt = date + "T10:00:00Z";
      const issued = {
        id: "reception-new-gift",
        code: "R-00043",
        kind: "treatment",
        serviceName: "QA Massage",
        serviceId: "s60",
        duration: 60,
        priceCents: 470000,
        remainingCents: 470000,
        usedCents: 0,
        status: "issued",
        issuedAt,
        soldAt: issuedAt,
        reference: "Fictional reception sale",
      };
      const older = {
        ...issued,
        id: "old-gift",
        code: "R-00042",
        kind: "amount",
        serviceName: "Fictional older gift",
        buyerName: "Fictional older buyer",
        issuedAt: "2026-09-20T10:00:00Z",
        soldAt: "2026-09-20T10:00:00Z",
      };
      const completed = {
        ...booking("reception-voucher-visit", "tA", "r1", 0),
        status: "done",
        therapistName: "QA Therapist A",
        coveredCents: 0,
        uncoveredCents: 470000,
      };
      f.appointments = [completed];
      const preview = { html: "<p>Fictional gift preview</p>" };
      const design = {
        title: "QA Gift",
        theme: "ivory",
        layout: "classic",
        terms: "",
        showPrice: false,
      };
      const requests = [],
        checkouts = [],
        designs = [],
        emails = [],
        redemptions = [];
      await page.route("**/api/sales/**", (route) => {
        const request = route.request();
        const url = new URL(request.url());
        const path = url.pathname;
        const params = Object.fromEntries(url.searchParams);
        requests.push({ path, params });
        const respond = (json, status = 200) => route.fulfill({ json, status });
        const found = params.code === older.code;
        if (path.endsWith("/settings")) {
          if (request.method() === "PUT") designs.push(request.postDataJSON());
          return respond({
            design: designs.at(-1)?.design || design,
            version: 3 + designs.length,
            emailReady: true,
          });
        }
        if (path.endsWith("/vouchers")) {
          const q = (params.q || "").toLowerCase();
          const vouchers = q
            ? [issued, older].filter((v) =>
                [v.code, v.buyerName].some((value) =>
                  value?.toLowerCase().includes(q),
                ),
              )
            : checkouts.map(() => issued);
          return respond({
            count: vouchers.length,
            page: 0,
            view: "net",
            vouchers,
          });
        }
        if (path.endsWith("/preview")) return respond(preview);
        if (path.endsWith("/checkout")) {
          checkouts.push(request.postDataJSON());
          return respond(
            {
              sale: {
                reference: issued.reference,
                createdAt: issuedAt,
                paymentMethod: "card",
                totalCents: 470000,
                netCents: 470000,
                voidedCents: 0,
                refundedCents: 0,
                vouchers: [issued],
              },
            },
            201,
          );
        }
        if (path.endsWith("/voucher-lookup"))
          return found
            ? respond({ voucher: older })
            : respond({ error: "No voucher matches that code." }, 404);
        if (path.endsWith("/redemption-appointments"))
          return params.date === date
            ? respond({ appointments: [completed] })
            : respond(
                { error: "Only today's appointments are available." },
                403,
              );
        if (path.endsWith("/appointments/" + completed.id))
          return respond({ appointment: completed, redemptions: [] });
        if (path.endsWith("/redemptions")) {
          redemptions.push(request.postDataJSON());
          return respond({ ok: true }, 201);
        }
        const delivery = {
          id: "older-delivery",
          recipient: emails[0]?.recipientEmail,
          subject: emails[0]?.subject,
          status: "prepared",
          updatedAt: issuedAt,
          canSend: true,
        };
        if (path.endsWith(`/vouchers/${older.id}/email-preview`) && found) {
          emails.push(request.postDataJSON());
          return respond({
            delivery: {
              ...delivery,
              recipient: emails[0].recipientEmail,
              subject: emails[0].subject,
            },
            preview,
            from: "Fictional salon <salon@example.test>",
          });
        }
        if (path.endsWith(`/deliveries/${delivery.id}/send`) && found)
          return respond({ delivery: { ...delivery, status: "accepted" } });
        if (path.endsWith("/vouchers/" + older.id) && found)
          return respond({
            voucher: older,
            preview,
            redemptions: [],
            deliveries: emails.length ? [delivery] : [],
          });
        return respond({ error: "Owner access required" }, 403);
      });

      await open();
      await navigate(page, "sales");
      const content = page.locator("#page-content");
      await content.getByText("No voucher sales today").waitFor();
      for (const id of [
        "sales-massage-packages",
        "redeem-voucher",
        "voucher-design",
        "new-sale",
      ])
        assert.equal(await page.locator("#" + id).isVisible(), true, id);
      assert.equal(
        await content
          .locator('#voucher-export,#voucher-more,input[type="date"],select')
          .count(),
        0,
      );
      await page.locator("#new-sale").click();
      await page.locator('[data-service="s60"]').click();
      await page.locator("#voucher-validity").selectOption("none");
      await page
        .getByRole("button", { name: "Preview gift", exact: true })
        .click();
      await page.locator("#save-cart-item").click();
      await page.locator("#sale-payment").selectOption("card");
      await page.locator("#payment-confirmed").check();
      await page.locator("#complete-sale").click();
      await page
        .getByText("Sale " + issued.reference, { exact: true })
        .waitFor();
      assert.equal(checkouts.length, 1);
      assert.equal(checkouts[0].paymentMethod, "card");
      assert.equal(checkouts[0].items[0].serviceId, "s60");

      await page.locator("#back-to-sales").click();
      const listed = (v) =>
        page.getByRole("button", { name: v.code, exact: true });
      await listed(issued).waitFor();
      assert.equal(await listed(older).count(), 0);
      assert.equal(
        await page.locator("#voucher-count").textContent(),
        "1 voucher",
      );
      assert.doesNotMatch(await content.innerText(), /net sale|undefined|NaN/i);
      await noPageOverflow(page, "Reception's vouchers");

      const search = page.locator('#voucher-filters [name="q"]');
      const find = async (q) => {
        await search.fill(q);
        await page.getByRole("button", { name: "Search", exact: true }).click();
        await page.locator("#voucher-search-clear").waitFor();
      };
      await find("nobody");
      await content.getByText("No vouchers found", { exact: true }).waitFor();
      await find("older");
      await listed(older).waitFor();
      assert.equal(await listed(issued).count(), 0);
      await capture(page, "phone-reception-voucher-search");
      await page.locator("#voucher-search-clear").click();
      await content.getByText("Today’s voucher sales").waitFor();
      await listed(issued).waitFor();
      assert.equal(await page.locator("#voucher-search-clear").count(), 0);
      // The complete code opens its voucher without another tap.
      await find(older.code.toLowerCase());
      await page.locator("#use-this-voucher").waitFor();
      assert.equal(await page.locator("#open-voucher-sale").count(), 0);
      assert.equal(await page.locator("#void-voucher").isVisible(), true);
      assert.equal(await page.locator("#refund-voucher").isVisible(), true);

      const email = page.locator("#voucher-email-form");
      await email.locator('[name="recipientEmail"]').fill("gift@example.test");
      await email.getByRole("button", { name: "Review email" }).click();
      await page.locator("#send-voucher-email").click();
      await page
        .locator("#delivery-status")
        .filter({ hasText: /accepted/i })
        .waitFor();
      assert.deepEqual(
        emails.map(({ recipientEmail }) => recipientEmail),
        ["gift@example.test"],
      );
      await page.locator("#back-to-voucher").click();
      await page
        .locator("#delivery-history")
        .getByText("gift@example.test", { exact: true })
        .waitFor();

      await page.locator("#use-this-voucher").click();
      const use = page.locator("#voucher-use");
      await use.getByText(older.serviceName, { exact: true }).waitFor();
      // Reception has only today's treatments, so there is no date to choose.
      await use.getByLabel("Completed today").selectOption(completed.id);
      assert.equal(await use.locator('input[type="date"]').count(), 0);
      await use.locator('[name="amount"]').fill("1200.50");
      await use.locator('[name="confirmed"]').check();
      await use
        .getByRole("button", { name: "Confirm voucher use", exact: true })
        .click();
      await page
        .locator("#toast")
        .filter({ hasText: "Voucher use saved" })
        .waitFor();
      assert.equal(redemptions.length, 1);
      assert.equal(redemptions[0].voucherId, older.id);
      assert.equal(redemptions[0].voucherCode, older.code);
      assert.equal(redemptions[0].appointmentId, completed.id);
      assert.equal(redemptions[0].appliedCents, 120050);

      await page.locator("#drawer-close").click();
      await page.locator("#voucher-design").click();
      await page.locator('#design-form [name="title"]').fill("QA Winter Gift");
      await page
        .getByRole("button", { name: "Save default design", exact: true })
        .click();
      await page
        .locator("#toast")
        .filter({ hasText: "Default voucher design saved." })
        .waitFor();
      assert.equal(designs.length, 1);
      assert.equal(designs[0].version, 3);
      assert.equal(designs[0].design.title, "QA Winter Gift");

      const asked = (end) => requests.filter(({ path }) => path.endsWith(end));
      for (const { params } of asked("/vouchers"))
        assert.deepEqual(Object.keys(params).sort(), ["page", "q"]);
      assert.ok(
        requests
          .filter(({ path }) => /old-gift|older-delivery/.test(path))
          .every(({ params }) => params.code === older.code),
      );
      const dates = asked("/redemption-appointments");
      assert.ok(
        dates.length > 0 && dates.every(({ params }) => params.date === date),
      );
      assert.equal(asked(".csv").length, 0);
    },
  );
  for (const device of [desktop, phone])
    await scenario(
      "Reception works with packages in use, without totals or the dates of earlier visits",
      device,
      async ({ page, f, open }) => {
        f.role = "reception";
        const now = "2026-10-01";
        await page.clock.setFixedTime(new Date(now + "T12:00:00Z"));
        const [buyer] = f.clients;
        const visit = (id, day, status) => ({
          id,
          clientId: buyer.id,
          clientName: buyer.name,
          date: day,
          source: status === "recorded" ? "manual" : "appointment",
          status,
          consumesUse: true,
        });
        let saved = {
          id: "p-desk",
          code: "PKG-QA-DESK-1",
          name: "Fictional desk package",
          buyerClientId: buyer.id,
          buyerName: buyer.name,
          total: 10,
          remaining: 6,
          serviceIds: ["s60"],
          services: [{ id: "s60", duration: 60 }],
          shared: [],
          sale: {
            amountCents: 3900000,
            paymentMethod: "cash",
            date: "2026-09-02",
          },
          voided: false,
          refundedCents: 0,
          closedUnits: 0,
          version: 1,
          uses: [visit("visit-ahead", "2026-10-07", "booked")],
          earlierUses: 3,
          changes: [],
        };
        let packages = [];
        const writes = [];
        await mockEmptyGiftVoucherRegister(page);
        await page.route(/\/api\/packages(?:\/.*)?$/, (route) => {
          const request = route.request(),
            parts = new URL(request.url()).pathname.split("/");
          const answer = (status = 200) =>
            route.fulfill({ status, json: { package: saved } });
          if (request.method() === "GET") {
            if (parts[3]) return answer();
            return route.fulfill({
              json: {
                packages: packages.map(
                  ({ uses, earlierUses, changes, ...item }) => item,
                ),
              },
            });
          }
          const body =
            request.method() === "DELETE" ? null : request.postDataJSON();
          writes.push([request.method(), parts.slice(4).join("/"), body]);
          if (parts[4] === "uses")
            saved = body
              ? {
                  ...saved,
                  remaining: 5,
                  uses: [
                    visit("visit-today", body.date, "recorded"),
                    ...saved.uses,
                  ],
                }
              : {
                  ...saved,
                  remaining: 6,
                  uses: saved.uses.filter(({ id }) => id !== parts[5]),
                };
          else
            saved = {
              ...saved,
              remaining: 0,
              closedUnits: 6,
              refundedCents: body.amountCents,
              changes: [
                {
                  id: "change",
                  kind: "refund",
                  units: 6,
                  amountCents: body.amountCents,
                  paymentMethod: body.paymentMethod,
                  reason: body.reason,
                  createdAt: now + "T12:00:00Z",
                },
              ],
            };
          return answer(201);
        });

        await open();
        await navigate(page, "sales");
        await page.locator("#sales-massage-packages").click();
        const content = page.locator("#page-content"),
          drawer = page.locator("#drawer");
        await content
          .getByText("No packages in use", { exact: true })
          .waitFor();
        assert.match(await content.innerText(), /not open to your account/);
        packages = [saved];
        await page.locator("#package-refresh").click();
        await page.locator('[data-package-id="p-desk"]').waitFor();
        assert.equal(await page.locator("#package-issue").isVisible(), true);
        assert.equal(
          await page.locator("#package-sales-total").isVisible(),
          false,
        );
        assert.doesNotMatch(
          await content.innerText(),
          /recorded package sales/i,
        );
        await noPageOverflow(page, "Reception's packages");
        await page.locator('[data-package-id="p-desk"]').click();
        const slot = (number) =>
          drawer.locator(`[data-package-use-slot="${number}"]`);
        await slot(10).waitFor();
        for (const number of [1, 2, 3]) {
          assert.match(
            await slot(number).innerText(),
            /Used on an earlier day/,
          );
          assert.equal(await slot(number).locator("input").isDisabled(), true);
        }
        assert.match(await slot(4).innerText(), /7 Oct 2026/);
        await capture(page, `${device.name}-reception-package`);

        // Today's visit needs no date, and can be taken back.
        await page.locator("#package-record-use").click();
        const form = page.locator("#package-use-form");
        assert.equal(await form.locator('input[type="date"]').count(), 0);
        assert.match(await form.innerText(), /Record today’s visit/);
        await page.locator("#package-use-submit").click();
        await drawer.getByText("Manual visit recorded.").waitFor();
        assert.match(await slot(4).innerText(), /1 Oct 2026/);
        assert.equal(await slot(5).getAttribute("data-state"), "reserved");
        await drawer
          .locator('[data-package-reverse-use="visit-today"]')
          .click();
        await drawer.getByText("Manual visit unchecked.").waitFor();

        await page.locator("#package-refund").click();
        await page
          .locator('#package-change-form [name="reason"]')
          .fill("Fictional refund at the desk");
        await page.locator('#package-change-form [name="confirmed"]').check();
        await page.locator("#package-change-save").click();
        const change = drawer.locator("#package-change-list li");
        await change.waitFor();
        assert.match(await change.innerText(), /Refunded RSD\s*23,400 · Cash/);
        assert.doesNotMatch(await change.innerText(), /undefined|null/);
        assert.deepEqual(
          writes.map(([method, path, body]) => [
            method,
            path,
            body?.date ?? body?.amountCents ?? null,
          ]),
          [
            ["POST", "uses", now],
            ["DELETE", "uses/visit-today", null],
            ["POST", "changes", 2340000],
          ],
        );

        // The owner's View as member opens the same page and refuses changes
        // for good, without offering to send them again.
        const member = accessAccount(f, { role: "reception" });
        f.role = "owner";
        f.preview = {
          targetId: member.id,
          targetName: member.name,
          role: member.role,
          version: member.version,
        };
        saved = packages[0];
        await page.reload();
        await page.locator("#account-preview-banner").waitFor();
        await page.locator("#sales-massage-packages").click();
        await page.locator('[data-package-id="p-desk"]').click();
        await page.locator("#package-record-use").click();
        await page.locator("#package-use-submit").click();
        const refusal = page.locator("#package-usage-error");
        await refusal.waitFor();
        assert.equal(
          await refusal.innerText(),
          "Preview is read-only. Return to Owner to make changes.",
        );
        assert.equal(writes.length, 3);
      },
    );
  for (const device of [desktop, phone])
    await scenario(
      "the owner chooses with switches what a reception account may do",
      device,
      async ({ page, f, open }) => {
        const desk = accessAccount(f, {
          name: "QA Reception",
          login: "qa.reception",
          role: "reception",
          therapistId: null,
        });
        const edit = page.locator(`[data-user-edit="${desk.id}"]`),
          panel = page.locator("#access-reception"),
          choice = (key) => panel.locator(`input[name="${key}"]`),
          chosen = () =>
            panel
              .locator("input")
              .evaluateAll((all) =>
                Object.fromEntries(
                  all.map(({ name, checked }) => [name, checked]),
                ),
              ),
          save = page.locator("#access-save"),
          discard = page.locator("#access-discard"),
          saved = page
            .locator("#access-result")
            .filter({ hasText: "Access saved." });
        await open();
        await navigate(page, "users");
        await edit.click();
        await choice("earlierDays").waitFor();
        assert.deepEqual(await chosen(), receptionPermissions);
        await noPageOverflow(page, "Permission switches");
        await capture(page, `${device.name}-reception-permissions`);

        // Saving is at hand right beside the first switch.
        await choice("earlierDays").check();
        await withinViewport(page, choice("earlierDays"), "The first switch");
        await withinViewport(page, save, "Saving the permissions");
        assert.ok(
          await page.locator(".account-access-actions").evaluate((bar) => {
            const edge = bar.closest("#drawer-content").getBoundingClientRect();
            return (
              Math.abs(bar.getBoundingClientRect().bottom - edge.bottom) <= 1
            );
          }),
          "Nothing shows below the bar that saves",
        );
        await discard.click();
        await discard.waitFor({ state: "hidden" });
        assert.deepEqual(await chosen(), receptionPermissions);

        // Without vouchers and packages two more switches have nothing to do.
        // They keep their choice until one of them comes back.
        await choice("vouchers").uncheck();
        assert.equal(await choice("refunds").isDisabled(), false);
        await choice("packages").uncheck();
        for (const key of ["refunds", "salesHistory"])
          assert.equal(await choice(key).isDisabled(), true, key);
        await choice("prices").uncheck();
        await choice("reports").check();
        await save.click();
        await saved.waitFor();
        await withinViewport(page, saved, "The result of saving");
        const wanted = {
          ...receptionPermissions,
          vouchers: false,
          packages: false,
          prices: false,
          reports: true,
        };
        assert.equal(wanted.refunds, true);
        assert.equal(f.accountWrites.length, 1);
        assert.deepEqual(f.accountWrites[0].body.permissions, wanted);
        assert.equal("password" in f.accountWrites[0].body, false);
        await page.locator("#access-close").click();
        await edit.click();
        await choice("earlierDays").waitFor();
        assert.deepEqual(await chosen(), wanted);

        // View as member shows what is left.
        await page.locator("#access-preview").click();
        await page.locator("#account-preview-banner").waitFor();
        assert.deepEqual(await openPages(page), [
          "calendar",
          "clients",
          "services",
          "reports",
        ]);
        await page.locator("#preview-return").click();
        await page.locator('#app[data-page="team"]').waitFor();

        // The switches belong to reception alone.
        await navigate(page, "users");
        await edit.click();
        await page.locator("#access-role").selectOption("owner");
        await panel.waitFor({ state: "hidden" });
        await save.click();
        await saved.waitFor();
        assert.equal(f.accountWrites.length, 2);
        assert.equal(f.accountWrites[1].body.role, "owner");
        assert.equal("permissions" in f.accountWrites[1].body, false);
      },
    );
  for (const device of [desktop, phone])
    await scenario(
      "reception with every permission has earlier days, working hours, treatments and reports",
      device,
      async ({ page, f }) => {
        const earlier = "2026-09-28",
          content = page.locator("#page-content"),
          count = (selector) => content.locator(selector).count();
        f.role = "reception";
        f.permissions = Object.fromEntries(
          Object.keys(receptionPermissions).map((key) => [key, true]),
        );
        f.appointments = [
          { ...booking("earlier", "tA", "r1", 0, 600, 60, earlier) },
        ];
        f.catalogue.therapists[2].active = false;
        await page.goto(origin + `#page=calendar&date=${earlier}&mode=all`);
        await page.locator('[data-appointment="earlier"]').first().waitFor();
        assert.equal(await page.locator("#calendar-prev").isDisabled(), false);
        assert.deepEqual(await openPages(page), [
          "calendar",
          "clients",
          "team",
          "services",
          "sales",
          "reports",
        ]);

        // Working hours and days off, and nothing else of a profile.
        const hours = [];
        await page.route("**/api/therapists/*", (route) => {
          const request = route.request();
          hours.push([
            request.method(),
            new URL(request.url()).pathname,
            request.postDataJSON(),
          ]);
          return route.fulfill({ json: { id: "tA" } });
        });
        await navigate(page, "team");
        await page.locator('[data-team="tA"]').waitFor();
        assert.equal(await count("[data-team]"), 2);
        assert.equal(await count("#team-add,#team-history,#team-order"), 0);
        await noPageOverflow(page, "Reception's team");
        await page.locator('[data-team="tA"]').click();
        const form = page.locator("#hours-form");
        await form.waitFor();
        assert.equal(await form.locator('[name="name"]').count(), 0);
        await capture(page, `${device.name}-reception-working-hours`);
        await form.locator('[name="day-0"]').uncheck();
        await form.locator('[name="start-1"]').fill("11:00");
        // Days off are picked, one or several in a row, and taken away again.
        const daysOff = form.locator("#time-off"),
          pick = async (from, to = "") => {
            await daysOff.locator("[data-from]").fill(from);
            await daysOff.locator("[data-to]").fill(to);
          },
          listed = async () =>
            (await daysOff.locator("[data-days] li").allInnerTexts()).map(
              (text) => text.replace(/[\s×]+/g, ""),
            );
        await daysOff.locator("[data-add]").click();
        await daysOff.getByText("Choose the first day off.").waitFor();
        await pick("2030-03-30", "2030-04-01");
        await daysOff.locator("[data-add]").click();
        await pick("2030-05-09");
        await daysOff.locator("[data-add]").click();
        assert.deepEqual(await listed(), ["30Mar–1Apr2030", "9May2030"]);
        assert.equal(await daysOff.locator("[data-from]").inputValue(), "");
        await noPageOverflow(page, "Days off");
        await daysOff.locator("[data-days] li button").nth(1).click();
        assert.deepEqual(await listed(), ["30Mar–1Apr2030"]);
        // What is picked and not yet added is saved as well.
        await pick("2030-06-14");
        await page.locator("#form-save").click();
        await page
          .locator("#toast")
          .filter({ hasText: "Working hours saved." })
          .waitFor();
        const weekly = week();
        weekly[0].enabled = false;
        weekly[1].start = 660;
        assert.deepEqual(hours, [
          [
            "PUT",
            "/api/therapists/tA",
            {
              weekly,
              timeOff: ["2030-03-30", "2030-03-31", "2030-04-01", "2030-06-14"],
              version: 1,
            },
          ],
        ]);

        await navigate(page, "services");
        await page.locator("#service-add").waitFor();
        assert.equal(await count("#service-history"), 0);
        await page.locator('[data-service="s60"]').click();
        await page.locator('#service-form [name="price"]').waitFor();
        await page.locator("#drawer-close").click();

        // Reports without the pages that stay with the owner.
        await navigate(page, "reports");
        await page.locator("#report-metrics .report-metric").first().waitFor();
        assert.equal(await count("#report-export"), 1);
        const reportTabs = () => page.locator("#page-tabs a").allInnerTexts();
        assert.deepEqual(await reportTabs(), [
          "Overview",
          "Voucher and package sales",
        ]);
        await page.locator("#report-vouchers").click();
        await page.locator("#voucher-report-filter").waitFor();
        assert.equal((await reportTabs()).length, 2);
        assert.equal(
          f.requests.some(({ path }) =>
            /^\/api\/(users|report-access|history|reports\/(monthly|archive))/.test(
              path,
            ),
          ),
          false,
        );
      },
    );
  for (const device of [desktop, phone])
    await scenario(
      "reception with bookings and clients alone books at the listed price and applies a client's voucher",
      device,
      async ({ page, f, open }) => {
        f.role = "reception";
        f.permissions = Object.fromEntries(
          Object.keys(receptionPermissions).map((key) => [
            key,
            ["calendar", "bookings", "clients"].includes(key),
          ]),
        );
        await page.clock.setFixedTime(new Date(date + "T12:00:00Z"));
        const visit = {
          ...booking("discounted", "tA", "r1", 0),
          status: "done",
          netCents: 400000,
        };
        f.appointments = [visit];
        const card = page.locator('[data-appointment="discounted"]').first();
        for (const [index, hash] of ["sales", "team", "reports"].entries()) {
          await page.goto(origin + `?qa-closed=${index}#page=${hash}`);
          await card.waitFor();
          assert.equal(
            await page.locator("#app").getAttribute("data-page"),
            "calendar",
          );
        }
        assert.deepEqual(await openPages(page), [
          "calendar",
          "clients",
          "services",
        ]);

        // The price is there to read, and follows the treatment.
        await open();
        const price = page.locator("#booking-price"),
          amounts = '[name="grossCents"],[name="netCents"]',
          form = page.locator("#appointment-form");
        await openAdd(page, "appointment");
        await stateIs(page, "available");
        assert.equal(await form.locator(amounts).count(), 0);
        assert.match(await price.innerText(), /^RSD\s*4,700$/);
        await page.locator("#booking-service").selectOption("s90");
        assert.match(await price.innerText(), /^RSD\s*5,900$/);
        await capture(page, `${device.name}-reception-listed-price`);
        await stateIs(page, "available");
        await page.locator("#form-save").click();
        await page
          .locator("#toast")
          .filter({ hasText: "Appointment saved." })
          .waitFor();
        assert.equal(f.writes.length, 1);
        assert.equal(f.writes[0].body.serviceId, "s90");
        for (const key of ["grossCents", "netCents"])
          assert.equal(key in f.writes[0].body, false, key);

        // A saved booking keeps its own price until its treatment changes.
        await card.click();
        await page.locator("#appointment-summary-edit").click();
        await form.waitFor();
        const own = /^RSD\s*4,000 \(full price RSD\s*4,700\)$/;
        assert.match(await price.innerText(), own);
        await page.locator("#booking-service").selectOption("s90");
        assert.match(await price.innerText(), /^RSD\s*5,900$/);
        await page.locator("#booking-service").selectOption("s60");
        assert.match(await price.innerText(), own);
        page.once("dialog", (dialog) => dialog.accept());
        await page.locator("#drawer-close").click();
        await page.locator("#drawer").waitFor({ state: "hidden" });

        // The client pays with a voucher they already have.
        const voucher = {
            id: "client-gift",
            code: "R-00077",
            kind: "amount",
            serviceName: "Fictional gift",
            priceCents: 500000,
            remainingCents: 500000,
            usedCents: 0,
            status: "issued",
          },
          asked = [],
          uses = [];
        await page.route("**/api/sales/**", (route) => {
          const request = route.request(),
            url = new URL(request.url()),
            path = url.pathname.replace("/api/sales/", "");
          asked.push(path);
          if (path === "appointments/" + visit.id)
            return route.fulfill({
              json: {
                appointment: {
                  ...visit,
                  therapistName: "QA Therapist A",
                  coveredCents: uses.length ? 400000 : 0,
                  uncoveredCents: uses.length ? 0 : 400000,
                },
                redemptions: [],
              },
            });
          if (path === "voucher-lookup") {
            assert.equal(url.searchParams.get("code"), voucher.code);
            return route.fulfill({ json: { voucher } });
          }
          if (path === "redemptions") {
            uses.push(request.postDataJSON());
            voucher.remainingCents = 100000;
            voucher.status = "partially_redeemed";
            return route.fulfill({ status: 201, json: { ok: true } });
          }
          return route.fulfill({
            status: 403,
            json: {
              error:
                "Your account has no access to gift voucher sales. The owner can change that.",
            },
          });
        });
        await card.click();
        await page.locator("#appointment-summary-voucher").click();
        const use = page.locator("#voucher-use");
        await use.getByText("Treatment value", { exact: true }).waitFor();
        await use.locator('[name="code"]').fill(voucher.code);
        await use.getByRole("button", { name: "Find voucher" }).click();
        await use.locator('[name="confirmed"]').check();
        await use.getByRole("button", { name: "Confirm voucher use" }).click();
        await use
          .getByText("This appointment has no remaining value")
          .waitFor();
        assert.match(
          await use.locator("[data-gift]").innerText(),
          /Partly used[\s\S]*RSD\s*1,000/,
        );
        assert.equal(await use.locator("[data-error]").isVisible(), false);
        assert.equal(uses.length, 1);
        assert.equal(uses[0].appliedCents, 400000);
        assert.ok(
          asked.every((path) =>
            /^(appointments\/|voucher-lookup$|redemptions$)/.test(path),
          ),
          asked.join(", "),
        );
        assert.equal(
          f.requests.some(({ path }) =>
            /^\/api\/(packages|reports|users)/.test(path),
          ),
          false,
        );
      },
    );
  await scenario(
    "packages open by themselves when reception has no vouchers, and nothing can be refunded",
    desktop,
    async ({ page, f, open }) => {
      f.role = "reception";
      f.permissions = {
        ...receptionPermissions,
        vouchers: false,
        refunds: false,
        salesHistory: true,
        earlierDays: true,
      };
      const [buyer] = f.clients,
        item = {
          id: "p-only",
          code: "PKG-QA-ONLY-1",
          name: "Fictional only package",
          buyerClientId: buyer.id,
          buyerName: buyer.name,
          total: 10,
          remaining: 10,
          serviceIds: ["s60"],
          services: [{ id: "s60", duration: 60 }],
          shared: [],
          sale: { amountCents: 3900000, paymentMethod: "cash", date },
          voided: false,
          refundedCents: 0,
          version: 1,
          uses: [],
          changes: [],
        };
      await page.route(/\/api\/packages(?:\/[^/?]+)?$/, (route) =>
        route.fulfill({
          json: new URL(route.request().url()).pathname.split("/")[3]
            ? { package: item }
            : { packages: [item] },
        }),
      );
      await open();
      await navigate(page, "sales");
      await page.locator('[data-package-id="p-only"]').waitFor();
      assert.equal(await page.locator("#page-tabs a").count(), 0);
      assert.match(
        await page.locator("#package-sales-total").innerText(),
        /RSD\s*39,000/,
      );
      await page.locator('[data-package-id="p-only"]').click();
      await page.locator('[data-package-use-slot="10"]').waitFor();
      await page.locator("#package-record-use").click();
      assert.equal(
        await page.locator('#package-use-form input[type="date"]').isVisible(),
        true,
      );
      assert.equal(
        await page.locator("#package-corrections").isVisible(),
        false,
      );
      assert.equal(
        f.requests.some(({ path }) => path.startsWith("/api/sales/")),
        false,
      );
    },
  );
  await scenario(
    "a change by the owner reaches an open page, but never closes a form or an unfinished sale",
    desktop,
    async ({ page, f, open }) => {
      f.role = "reception";
      const change = (extra) => {
          f.permissions = { ...receptionPermissions, ...extra };
        },
        // The page asks every half a minute, and when its window is used again.
        check = async () => {
          const asked = page.waitForResponse(
            (response) => new URL(response.url()).pathname === "/api/session",
          );
          await page.evaluate(() => dispatchEvent(new Event("focus")));
          await asked;
          await renderedFrames(page);
        },
        notice = page
          .locator("#toast")
          .filter({ hasText: "The owner changed what your account can do." }),
        usual = ["calendar", "clients", "services", "sales"];
      await open();
      assert.deepEqual(await openPages(page), usual);

      await openAdd(page, "appointment");
      await stateIs(page, "available");
      await control(page, "note").fill("Fictional call back");
      change({ reports: true });
      await check();
      assert.equal(
        await control(page, "note").inputValue(),
        "Fictional call back",
      );
      assert.deepEqual(await openPages(page), usual);
      page.once("dialog", (dialog) => dialog.accept());
      await page.locator("#drawer-close").click();
      await page.locator("#drawer").waitFor({ state: "hidden" });
      await check();
      await notice.waitFor();
      await page.locator("#calendar-grid .calendar-column").first().waitFor();
      assert.deepEqual(await openPages(page), [...usual, "reports"]);
      assert.equal(await page.locator("#calendar-date").inputValue(), date);

      await mockEmptyGiftVoucherRegister(page);
      await navigate(page, "sales");
      await page.locator("#new-sale").click();
      await page.locator("#complete-sale").waitFor();
      change({ vouchers: false, packages: false });
      await check();
      assert.equal(await page.locator("#complete-sale").isVisible(), true);
      await page.locator("#back-to-sales").click();
      await page.locator("#voucher-register .empty").waitFor();
      await check();
      await notice.waitFor();
      await page.locator('#app[data-page="calendar"]').waitFor();
      assert.deepEqual(await openPages(page), [
        "calendar",
        "clients",
        "services",
      ]);
      assert.equal(await page.locator("#app-error").isVisible(), false);
    },
  );
  for (const device of [desktop, phone])
    await scenario(
      "the owner makes a permission with its own name and gives it to an account",
      device,
      async ({ page, f, open }) => {
        const desk = accessAccount(f, {
          name: "QA Reception",
          login: "qa.reception",
          role: "reception",
          therapistId: null,
        });
        const form = page.locator("#permission-form"),
          name = form.locator('[name="name"]'),
          choice = (key) => form.locator(`input[name="${key}"]`),
          list = page.locator(".permission-sets"),
          edit = page.locator(`[data-user-edit="${desk.id}"]`),
          role = page.locator("#access-role"),
          remove = page.locator("#permission-delete"),
          said = (text) =>
            page.locator("#toast").filter({ hasText: text }).waitFor(),
          access = async () => {
            await page.locator("#access-save").click();
            await page
              .locator("#access-result")
              .filter({ hasText: "Access saved." })
              .waitFor();
            await page.locator("#drawer-close").click();
            await page.locator("#drawer").waitFor({ state: "hidden" });
          };
        await open();
        await navigate(page, "users");
        await page.locator("#permission-add").click();
        await form.waitFor();
        assert.equal(await remove.count(), 0);
        for (const [key, value] of Object.entries(receptionPermissions))
          assert.equal(await choice(key).isChecked(), value, key);
        await name.fill("Vikend recepcija");
        // Without the calendar there is nothing to book, and no price to change.
        await choice("calendar").uncheck();
        for (const key of ["bookings", "prices"])
          assert.equal(await choice(key).isDisabled(), true, key);
        assert.equal(await choice("stars").isDisabled(), false);
        await choice("calendar").check();
        for (const key of ["bookings", "prices"])
          assert.equal(await choice(key).isDisabled(), false, key);
        await choice("clients").uncheck();
        await choice("vouchers").uncheck();
        await noPageOverflow(page, "A new permission");
        await capture(page, `${device.name}-new-permission`);
        await page.locator("#form-save").click();
        await said("Permission saved.");
        const wanted = {
          ...receptionPermissions,
          clients: false,
          vouchers: false,
        };
        assert.deepEqual(f.permissionWrites, [
          [
            "POST",
            "/api/permissions",
            { name: "Vikend recepcija", permissions: wanted },
          ],
        ]);
        const [{ id }] = f.permissionSets,
          row = list.locator("tbody tr");
        assert.equal(await row.count(), 1);
        const text = await row.innerText();
        assert.match(text, /Vikend recepcija/);
        assert.match(text, /Massage packages/);
        assert.match(text, /0 accounts/);
        assert.doesNotMatch(text, /Gift vouchers|Client list|Reports/);
        await noPageOverflow(page, "The owner's permissions");

        // The account shows what the permission allows, without switches.
        await edit.click();
        await role.selectOption("set:" + id);
        await page.locator("#access-reception").waitFor({ state: "hidden" });
        const allows = await page.locator("#access-named li").allTextContents();
        assert.ok(allows.includes("Add and change bookings"));
        assert.equal(allows.includes("Gift vouchers"), false);
        await capture(page, `${device.name}-given-permission`);
        await access();
        assert.deepEqual(
          f.accountWrites.map(({ body }) => [
            body.role,
            body.permissionId,
            "permissions" in body,
          ]),
          [["reception", id, false]],
        );
        await list.getByText("1 account", { exact: true }).waitFor();
        assert.match(
          await page.locator("#page-content").innerText(),
          /qa\.reception\s*Vikend recepcija/,
        );

        // Somebody has it now, so it can be changed but not deleted.
        await list.locator("[data-permission]").click();
        await form.waitFor();
        assert.equal(await remove.isDisabled(), true);
        await name.fill("Vikend");
        await choice("packages").uncheck();
        for (const key of ["refunds", "salesHistory"])
          assert.equal(await choice(key).isDisabled(), true, key);
        await page.locator("#form-save").click();
        await said("Permission saved.");
        assert.deepEqual(f.permissionWrites[1], [
          "PUT",
          "/api/permissions/" + id,
          {
            name: "Vikend",
            permissions: { ...wanted, packages: false },
            version: 1,
          },
        ]);

        // View as member opens what it allows, under the owner's name for it.
        await edit.click();
        await page.locator("#access-preview").click();
        await page.locator("#account-preview-banner").waitFor();
        assert.equal(
          await page.locator("#preview-account-role").textContent(),
          "Vikend",
        );
        assert.deepEqual(await openPages(page), ["calendar", "services"]);
        await page.locator("#preview-return").click();
        await page.locator('#app[data-page="team"]').waitFor();

        // Back to the usual reception, the permission can go.
        await navigate(page, "users");
        await edit.click();
        assert.equal(await role.inputValue(), "set:" + id);
        await role.selectOption("reception");
        await access();
        assert.equal(f.accountWrites[1].body.permissionId, null);
        await list.getByText("0 accounts", { exact: true }).waitFor();
        await list.locator("[data-permission]").click();
        page.once("dialog", (dialog) => dialog.dismiss());
        await remove.click();
        assert.equal(f.permissionWrites.length, 2);
        page.once("dialog", (dialog) => dialog.accept());
        await remove.click();
        await said("Permission deleted.");
        assert.deepEqual(f.permissionWrites[2], [
          "DELETE",
          "/api/permissions/" + id,
          { version: 2 },
        ]);
        assert.equal(await row.count(), 0);
      },
    );
  for (const device of [desktop, phone])
    await scenario(
      "a star on a booking is saved at once, or together with a new one",
      device,
      async ({ page, f, open }) => {
        f.role = "reception";
        f.permissions = { ...receptionPermissions };
        f.appointments = [booking("visit", "tA", "r1", 0)];
        f.calendarHistory = [
          {
            ...booking("history:import-1", "tB", "r1", 1, 720),
            imported: true,
            clientName: "Fictional imported client",
          },
        ];
        const star = page.locator("#drawer-star"),
          pressed = () => star.getAttribute("aria-pressed"),
          card = (id = "visit") =>
            page.locator(`[data-appointment="${id}"]`).first(),
          mark = (id) => card(id).locator(".star-mark"),
          said = (text) =>
            page.locator("#toast").filter({ hasText: text }).waitFor(),
          close = async () => {
            await page.locator("#drawer-close").click();
            await page.locator("#drawer").waitFor({ state: "hidden" });
          };
        await open();
        assert.equal(await mark().count(), 0);
        await card().click();
        await star.waitFor();
        await withinViewport(page, star, "The star");
        assert.equal(await pressed(), "false");
        // What was not saved does not look saved.
        f.starFailure = true;
        await star.click();
        await said("Fictional star outage");
        assert.equal(await pressed(), "false");
        f.starFailure = false;
        await star.click();
        await said("Star added.");
        assert.equal(await pressed(), "true");
        await capture(page, `${device.name}-booking-star`);
        await close();
        await mark().waitFor();
        assert.match(await card().getAttribute("aria-label"), /Starred/);
        await refreshCalendar(page);
        await mark().waitFor();

        await card().click();
        await star.waitFor();
        assert.equal(await pressed(), "true");
        await star.click();
        await said("Star removed.");
        await close();
        await mark().waitFor({ state: "detached" });

        // A booking imported from Fresha takes one in the same way.
        await card("history:import-1").click();
        await star.click();
        await said("Star added.");
        await close();
        await mark("history:import-1").waitFor();
        assert.deepEqual(f.starWrites, [
          ["/api/appointments/visit/star", true],
          ["/api/appointments/visit/star", true],
          ["/api/appointments/visit/star", false],
          ["/api/history/appointments/import-1/star", true],
        ]);
        assert.deepEqual(f.writes, []);

        // In a new booking it waits for the rest, also through a new sign-in.
        await openAdd(page, "appointment");
        await stateIs(page, "available");
        assert.equal(await pressed(), "false");
        await star.click();
        f.authenticated = false;
        await page.evaluate(() => {
          window.dispatchEvent(new Event("focus"));
        });
        await page.locator("#login-screen").waitFor();
        await page
          .locator('#login-form [name="email"]')
          .fill("owner@example.test");
        await page
          .locator('#login-form [name="password"]')
          .fill("FictionalQAOwner123");
        await page.locator('#login-form button[type="submit"]').click();
        await star.waitFor();
        assert.equal(await pressed(), "true");
        await star.click();
        assert.equal(await pressed(), "false");
        await star.click();
        await page.locator("#form-save").click();
        await said("Appointment saved.");
        assert.equal(f.writes.length, 1);
        assert.equal(f.writes[0].body.starred, true);
        assert.equal(f.starWrites.length, 4);
        await openAdd(page, "appointment");
        await stateIs(page, "available");
        assert.equal(await pressed(), "false");
        await page.locator("#form-save").click();
        await page.locator("#drawer").waitFor({ state: "hidden" });
        assert.equal("starred" in f.writes[1].body, false);

        // Without the right to use stars there is none to see.
        f.permissions = { ...receptionPermissions, stars: false };
        for (const appointment of f.appointments) delete appointment.starred;
        await page.reload();
        await card().click();
        await page.locator("#appointment-summary-edit").waitFor();
        assert.equal(await star.isVisible(), false);
        await page.locator("#appointment-summary-edit").click();
        await page.locator("#appointment-form").waitFor();
        assert.equal(await star.isVisible(), false);
      },
    );
  for (const device of [desktop, phone])
    await scenario(
      "a star on a voucher and on a package is kept from the sale to the list",
      device,
      async ({ page, f, open }) => {
        const star = page.locator("#drawer-star"),
          pressed = () => star.getAttribute("aria-pressed"),
          said = (text) =>
            page.locator("#toast").filter({ hasText: text }).waitFor(),
          issuedAt = date + "T10:00:00Z",
          design = {
            title: "QA Gift",
            theme: "ivory",
            layout: "classic",
            terms: "",
            showPrice: false,
          },
          preview = { html: "<p>Fictional gift preview</p>" },
          stars = [],
          sold = [];
        let vouchers = [],
          packages = [];
        await page.route("**/api/sales/**", (route) => {
          const request = route.request(),
            path = new URL(request.url()).pathname.replace("/api/sales/", ""),
            respond = (json, status = 200) => route.fulfill({ json, status }),
            voucher = vouchers.find(({ id }) => path.includes(id));
          if (path === "settings")
            return respond({ design, version: 1, emailReady: false });
          if (path === "preview") return respond(preview);
          if (path === "checkout") {
            const body = request.postDataJSON();
            sold.push(...body.items);
            vouchers = body.items.map((item, index) => ({
              id: `gift-${index}`,
              code: `R-0004${index}`,
              kind: "treatment",
              serviceName: "QA Massage",
              serviceId: "s60",
              duration: 60,
              priceCents: item.priceCents,
              remainingCents: item.priceCents,
              usedCents: 0,
              netSaleCents: item.priceCents,
              status: "issued",
              buyerName: "Fictional buyer",
              issuedAt,
              soldAt: issuedAt,
              reference: "Fictional sale",
              starred: item.starred === true,
            }));
            const totalCents = 470000 * vouchers.length;
            return respond(
              {
                sale: {
                  reference: "Fictional sale",
                  createdAt: issuedAt,
                  paymentMethod: "cash",
                  totalCents,
                  netCents: totalCents,
                  voidedCents: 0,
                  refundedCents: 0,
                  vouchers,
                },
              },
              201,
            );
          }
          if (path === "vouchers")
            return respond({
              count: vouchers.length,
              page: 0,
              view: "net",
              totalCents: 0,
              originalCents: 0,
              voidedCents: 0,
              refundedCents: 0,
              vouchers,
            });
          if (voucher && path.endsWith("/star")) {
            voucher.starred = request.postDataJSON().starred;
            stars.push([path, voucher.starred]);
            return respond({ starred: voucher.starred });
          }
          if (voucher)
            return respond({
              voucher,
              preview,
              redemptions: [],
              deliveries: [],
            });
          return respond({ error: "Unexpected request: " + path }, 404);
        });
        await page.route(/\/api\/packages(?:\/.*)?$/, (route) => {
          const request = route.request(),
            [, , , id, end] = new URL(request.url()).pathname.split("/"),
            item = packages.find((entry) => entry.id === id);
          if (request.method() === "POST") {
            const body = request.postDataJSON();
            sold.push(body);
            packages = [
              {
                id: "pack-new",
                code: "PKG-QA-STAR-1",
                name: "Fictional starred package",
                buyerClientId: "c1",
                buyerName: "Fictional QA Client",
                total: 10,
                remaining: 10,
                serviceIds: ["s60"],
                services: [{ id: "s60", duration: 60 }],
                shared: [],
                sale: { amountCents: 3900000, paymentMethod: "cash", date },
                voided: false,
                refundedCents: 0,
                closedUnits: 0,
                version: 1,
                starred: body.starred === true,
              },
            ];
            return route.fulfill({
              status: 201,
              json: { package: { ...packages[0], uses: [], changes: [] } },
            });
          }
          if (end === "star") {
            item.starred = request.postDataJSON().starred;
            stars.push([`${id}/star`, item.starred]);
            return route.fulfill({ json: { starred: item.starred } });
          }
          return route.fulfill({
            json: item
              ? { package: { ...item, uses: [], changes: [] } }
              : { packages },
          });
        });
        const addVoucher = async (starred) => {
          await page.locator('[data-service="s60"]').click();
          await page.locator("#voucher-validity").selectOption("none");
          assert.equal(await pressed(), "false");
          if (starred) await star.click();
          await page
            .getByRole("button", { name: "Preview gift", exact: true })
            .click();
          await page.locator("#save-cart-item").waitFor();
          assert.equal(await pressed(), String(starred));
          await page.locator("#save-cart-item").click();
          await page.locator("#drawer").waitFor({ state: "hidden" });
        };
        const marks = (selector) => page.locator(selector + " .star-mark");
        await open();
        await navigate(page, "sales");
        await page.locator("#new-sale").click();
        await addVoucher(true);
        await addVoucher(false);
        assert.equal(await marks(".cart-items").count(), 1);
        await capture(page, `${device.name}-starred-cart`);
        await page.locator("#sale-payment").selectOption("cash");
        await page.locator("#payment-confirmed").check();
        await page.locator("#complete-sale").click();
        await page.getByText("Sale Fictional sale", { exact: true }).waitFor();
        assert.deepEqual(
          sold.map((item) => item.starred),
          [true, undefined],
        );
        assert.equal(await marks(".voucher-catalogue").count(), 1);
        await page.locator("#back-to-sales").click();
        const listed = (code) =>
          page.getByRole("button", { name: code, exact: true });
        await listed("R-00041").waitFor();
        assert.equal(await marks("#voucher-register").count(), 1);
        await noPageOverflow(page, "Starred vouchers");

        // The mark in the list follows the star in the drawer.
        await listed("R-00041").click();
        await star.waitFor();
        assert.equal(await pressed(), "false");
        await star.click();
        await said("Star added.");
        await page.locator("#drawer-close").click();
        assert.equal(await marks("#voucher-register").count(), 2);
        await listed("R-00040").click();
        await star.waitFor();
        assert.equal(await pressed(), "true");
        await star.click();
        await said("Star removed.");
        await page.locator("#drawer-close").click();
        assert.equal(await marks("#voucher-register").count(), 1);

        await page.locator("#sales-massage-packages").click();
        await page.locator("#package-issue").click();
        const issue = page.locator("#package-form"),
          pack = page.locator('[data-package-id="pack-new"]');
        await issue.locator('[name="name"]').fill("Fictional starred package");
        await chooseClient(page, "c1", { field: "package-buyer" });
        await issue.locator('[name="serviceId"][value="s60"]').check();
        await issue.locator('[name="amount"]').fill("39000");
        await issue.locator('[name="paymentMethod"]').selectOption("cash");
        assert.equal(await pressed(), "false");
        await star.click();
        assert.equal(await pressed(), "true");
        await capture(page, `${device.name}-new-starred-package`);
        await page.locator("#package-save").click();
        await pack.locator(".star-mark").waitFor();
        assert.equal(sold.at(-1).starred, true);
        assert.match(await pack.getAttribute("aria-label"), /starred/);
        await noPageOverflow(page, "Starred packages");
        await pack.click();
        await page.locator('[data-package-use-slot="1"]').waitFor();
        assert.equal(await pressed(), "true");
        await star.click();
        await said("Star removed.");
        await page.locator("#drawer-close").click();
        await pack.locator(".star-mark").waitFor({ state: "detached" });
        assert.deepEqual(stars, [
          ["vouchers/gift-1/star", true],
          ["vouchers/gift-0/star", false],
          ["pack-new/star", false],
        ]);
      },
    );
  for (const device of [desktop, phone])
    await scenario(
      "blocked time takes a star in its details and in its form",
      device,
      async ({ page, f, open }) => {
        f.role = "reception";
        f.permissions = { ...receptionPermissions };
        f.blocks = [
          calendarBlock("pause", {
            start: 660,
            duration: 60,
            resourceType: "therapist",
            resourceId: "tA",
            bed: null,
          }),
        ];
        const star = page.locator("#drawer-star"),
          pressed = () => star.getAttribute("aria-pressed"),
          card = (id) => page.locator(`[data-calendar-block="${id}"]`).first(),
          mark = (id) => card(id).locator(".star-mark"),
          said = (text) =>
            page.locator("#toast").filter({ hasText: text }).waitFor(),
          saved = async () => {
            await page.locator("#form-save").click();
            await page.locator("#drawer").waitFor({ state: "hidden" });
          };
        await open();
        if (device.mobile) await selectMode(page, "therapists");
        assert.equal(await mark("pause").count(), 0);
        await card("pause").click();
        await star.waitFor();
        assert.equal(await pressed(), "false");
        await star.click();
        await said("Star added.");
        await page.locator("#drawer-close").click();
        await mark("pause").waitFor();
        assert.match(await card("pause").getAttribute("aria-label"), /Starred/);

        // A new one takes it along, and keeps it when it is changed.
        await openAdd(page, "block");
        await blockControl(page, "title").fill("Fictional starred pause");
        await blockControl(page, "start").fill("15:00");
        assert.equal(await pressed(), "false");
        await star.click();
        await saved();
        assert.equal(f.blockWrites[0].body.starred, true);
        await mark("block-1").waitFor();
        await capture(page, `${device.name}-starred-blocked-time`);
        await card("block-1").click();
        await page.locator("#calendar-block-edit").click();
        await blockControl(page, "title").fill("Fictional longer pause");
        assert.equal(await pressed(), "true");
        await saved();
        assert.equal("starred" in f.blockWrites[1].body, false);
        await card("block-1").getByText("Fictional longer pause").waitFor();
        await mark("block-1").waitFor();
        await card("block-1").click();
        await star.click();
        await said("Star removed.");
        await page.locator("#drawer-close").click();
        await mark("block-1").waitFor({ state: "detached" });
        assert.deepEqual(f.starWrites, [
          ["/api/calendar-blocks/pause/star", true],
          ["/api/calendar-blocks/block-1/star", false],
        ]);
      },
    );
  for (const device of [desktop, phone])
    await scenario(
      "an account with Starred only finds everything that has a star in one list",
      device,
      async ({ page, f }) => {
        const visit = (id, day, extra) => ({
          ...booking(id, "tA", "r1", 1, 600, 60, day),
          status: "confirmed",
          starred: true,
          ...extra,
        });
        starredSession(f);
        f.starredPageSize = 2;
        f.appointments = [
          visit("b1", "2026-10-02", { note: "Fictional <b>note</b>" }),
          visit("b2", "2026-10-05", {
            clientId: null,
            clientName: "Fictional Jelena",
          }),
          visit("b3", "2026-09-20", {
            status: "done",
            clientId: null,
            clientName: null,
          }),
          visit("b4", "2026-10-03", {
            starred: false,
            clientName: "Fictional stranger",
          }),
        ];
        f.starred.vouchers = [
          {
            id: "v1",
            code: "R-00077",
            kind: "treatment",
            serviceName: "QA Massage",
            duration: 60,
            recipientName: "Fictional recipient",
            senderName: "Fictional sender",
            message: "Fictional wish",
            priceCents: 470000,
            remainingCents: 470000,
            status: "issued",
            expiresOn: null,
            soldAt: "2026-09-30T10:00:00Z",
            buyerName: "Fictional buyer",
            paymentMethod: "card",
          },
        ];
        f.starredDetails
          .set("b1", {
            client: {
              name: "Fictional QA Client",
              phone: "+381600000001",
              email: "qa@example.test",
              instagram: "fictional.qa",
            },
            payment: { method: "cash" },
            vouchers: [{ code: "R-00077", appliedCents: 100000 }],
          })
          .set("v1", {
            buyerEmail: "buyer@example.test",
            paymentReference: "Fictional slip",
            saleReference: "S-00012",
            closure: null,
            uses: [],
          });
        await page.route("**/api/sales/**", (route) => {
          const path = new URL(route.request().url()).pathname,
            [voucher] = f.starred.vouchers;
          return route.fulfill({
            json: path.endsWith("/settings")
              ? { design: {}, version: 1, emailReady: false }
              : path.endsWith("/v1")
                ? {
                    voucher: { ...voucher, issuedAt: voucher.soldAt },
                    preview: { html: "<p>Fictional gift preview</p>" },
                    redemptions: [],
                    deliveries: [],
                  }
                : {
                    count: 1,
                    page: 0,
                    view: "net",
                    totalCents: 470000,
                    originalCents: 470000,
                    voidedCents: 0,
                    refundedCents: 0,
                    vouchers: [{ ...voucher, issuedAt: voucher.soldAt }],
                  },
          });
        });
        const list = page.locator("#starred-list"),
          drawer = page.locator("#drawer"),
          row = (id) => page.locator(`[data-starred-id="${id}"]`),
          section = (key) => page.locator(`[data-starred-section="${key}"]`),
          shown = () =>
            list
              .locator("[data-starred-id]")
              .evaluateAll((all) => all.map((el) => el.dataset.starredId)),
          status = (text) =>
            page.locator("#starred-status").filter({ hasText: text }).waitFor(),
          close = async () => {
            await page.locator("#drawer-close").click();
            await drawer.waitFor({ state: "hidden" });
          };
        await page.goto(origin + "#page=starred");
        await row("b1").waitFor();
        assert.deepEqual(await shown(), ["b1", "b2"]);
        assert.match(await section("bookings").innerText(), /Bookings\s*3/);
        assert.match(await section("packages").innerText(), /Packages\s*0/);
        await noPageOverflow(page, "Starred bookings");
        await capture(page, `${device.name}-starred-bookings`);

        // A booking opens like everywhere else, with every detail at once.
        await row("b1").click();
        await drawer.locator(".starred-contact").first().waitFor();
        // The space in an amount is one that does not break.
        const text = (await drawer.innerText())
          .replace(/\s+/g, " ")
          .toLowerCase();
        for (const expected of [
          "2 Oct 2026",
          "+381600000001",
          "qa@example.test",
          "@fictional.qa",
          "QA Couple · Table 2",
          "Cash",
          "R-00077 · RSD 1,000",
          "Fictional <b>note</b>",
        ])
          assert.ok(text.includes(expected.toLowerCase()), expected);
        assert.equal(
          await drawer.locator(".appointment-summary-note b").count(),
          0,
        );
        assert.equal(await drawer.locator("#drawer-star").isVisible(), false);
        await noPageOverflow(page, "Starred booking");
        await capture(page, `${device.name}-starred-booking`);

        // It is changed from here, and the list says so by itself.
        await page.locator("#appointment-summary-edit").click();
        await control(page, "start").fill("12:00");
        await page.locator("#form-save").click();
        await drawer.waitFor({ state: "hidden" });
        await row("b1").getByText("12:00–13:00").waitFor();
        assert.deepEqual(
          f.writes.map(({ path, body }) => [path, body.date, body.start]),
          [["/api/appointments/b1", "2026-10-02", 720]],
        );

        // Two at a time, and what is behind stands apart.
        await page.locator("#starred-next").click();
        await row("b3").waitFor();
        assert.deepEqual(await shown(), ["b3"]);
        assert.match(await list.innerText(), /Earlier[\s\S]*Walk-in/);
        await page.locator("#starred-prev").click();
        await row("b1").waitFor();
        await page.locator("#starred-search").fill("jelena");
        await status("1 booking found");
        assert.deepEqual(await shown(), ["b2"]);
        // A slow answer to an older search does not replace the newer one.
        const slow = deferred();
        f.delayed.set("starred:qa", slow);
        await page.locator("#starred-search").fill("qa");
        await page.waitForTimeout(400);
        await page.locator("#starred-search").fill("nobody");
        await list.getByText("No booking matches this search").waitFor();
        slow.release();
        await page.waitForTimeout(200);
        assert.deepEqual(await shown(), []);
        await page.locator("#starred-search").fill("");
        await row("b1").waitFor();

        // A refresh stays with the vouchers and asks for no other list.
        await section("packages").click();
        await list.getByText("No package has a star").waitFor();
        await section("vouchers").click();
        await row("v1").waitFor();
        f.requests.length = 0;
        assert.equal(new URL(page.url()).hash, "#page=starred&tab=vouchers");
        await page.reload();
        await row("v1").waitFor();
        assert.deepEqual(
          f.requests
            .filter(({ path }) => path.startsWith("/api/starred/"))
            .map(({ path }) => path),
          ["/api/starred/vouchers"],
        );
        await page.goBack();
        await list.getByText("No package has a star").waitFor();

        // A voucher shows everything too. It is used and corrected in Sales.
        await section("vouchers").click();
        await row("v1").click();
        await page.locator("#starred-open-sales").waitFor();
        assert.match(
          await drawer.innerText(),
          /R-00077[\s\S]*Fictional recipient[\s\S]*Fictional buyer[\s\S]*Card/,
        );
        await page.locator("#starred-open-sales").click();
        await page.locator('#app[data-page="sales"]').waitFor();
        await page.locator("#voucher-preview").waitFor();
        assert.match(await drawer.innerText(), /R-00077/);
        await close();

        // A new star comes by itself. What has just lost its own says so, and
        // then leaves the list.
        await navigate(page, "starred");
        await row("b1").waitFor();
        f.appointments.push(visit("b0", "2026-10-01"));
        const asked = page.waitForResponse((response) =>
          response.url().includes("/api/starred/bookings?"),
        );
        await page.evaluate(() => dispatchEvent(new Event("focus")));
        await asked;
        await row("b0").waitFor();
        assert.deepEqual(await shown(), ["b0", "b1"]);
        f.appointments.at(-1).starred = false;
        await row("b0").click();
        await drawer.getByText(/no longer has a star/).waitFor();
        await close();
        await row("b2").waitFor();
        assert.deepEqual(await shown(), ["b1", "b2"]);
      },
    );
  for (const device of [desktop, phone])
    await scenario(
      "an account with Starred only has the same calendar, without what has no star",
      device,
      async ({ page, f }) => {
        const marked = (id, ...place) => ({
            ...booking(id, ...place),
            note: "Fictional marked note",
            starred: true,
          }),
          pack = {
            id: "p1",
            code: "PKG-1",
            name: "Fictional package",
            buyerName: "Fictional owner",
            total: 10,
            remaining: 8,
            sale: { amountCents: 4000000, paymentMethod: "card", date },
            voided: false,
            refundedCents: 0,
            closedUnits: 0,
          },
          voucher = {
            id: "v1",
            code: "R-00077",
            kind: "amount",
            serviceName: "Custom amount",
            duration: null,
            recipientName: "",
            senderName: "",
            message: "",
            priceCents: 500000,
            remainingCents: 500000,
            status: "issued",
            expiresOn: null,
            soldAt: `${date}T10:00:00Z`,
            buyerName: "Fictional buyer",
            paymentMethod: "card",
          },
          client = {
            name: "Fictional QA Client",
            phone: "+381600000001",
            email: null,
            instagram: null,
          };
        starredSession(f);
        f.appointments = [
          marked("a1", "tA", "r1", 0),
          { ...marked("a2", "tB", "r1", 1, 720), status: "cancelled" },
          marked("a3", "tC", "r2", 0, 1200, 60, "2026-10-05"),
          {
            ...booking("other", "tC", "r2", 0, 660),
            clientName: "Fictional stranger",
          },
        ];
        f.calendarHistory = [
          {
            ...marked("history:h1", "tB", "r1", 1, 780),
            imported: true,
            sourceStatus: "Confirmed",
            clientName: "Fictional imported",
          },
        ];
        f.blocks = [
          calendarBlock("closed", { title: "Fictional closure" }),
          calendarBlock("pause", {
            title: "Fictional pause",
            start: 900,
            resourceType: "therapist",
            resourceId: "tA",
            bed: null,
            starred: true,
          }),
        ];
        f.starred.packages = [pack];
        f.starred.vouchers = [voucher];
        for (const id of ["a1", "a2", "a3", "h1"])
          f.starredDetails.set(id, { client });
        f.starredDetails
          .set("p1", {
            buyer: { name: "Fictional owner", phone: "+381600000002" },
            treatments: [{ name: "QA Massage", duration: 60 }],
            shared: [],
            uses: [],
            changes: [],
            createdAt: `${date}T10:00:00Z`,
          })
          .set("v1", {
            buyerEmail: "",
            paymentReference: "",
            saleReference: "S-00012",
            closure: null,
            uses: [],
          });
        const drawer = page.locator("#drawer"),
          article = page.locator("#starred-details article"),
          card = (id) => page.locator(`[data-appointment="${id}"]`),
          sold = (id) => page.locator(`[data-sold="${id}"]`),
          line = page.locator("#calendar-stars"),
          ids = async (key) => [
            ...new Set(
              await page
                .locator(`#calendar-body [data-${key}]`)
                .evaluateAll(
                  (all, name) => all.map((el) => el.getAttribute(name)),
                  "data-" + key,
                ),
            ),
          ],
          cards = async () => (await ids("appointment")).sort(),
          close = async () => {
            await page.locator("#drawer-close").click();
            await drawer.waitFor({ state: "hidden" });
          },
          focusOn = (id) =>
            page.waitForFunction(
              (wanted) =>
                [
                  document.activeElement?.id,
                  ...Object.values(document.activeElement?.dataset || {}),
                ].includes(wanted),
              id,
            ),
          // As when somebody returns to the page.
          news = async () => {
            const asked = page.waitForResponse((response) =>
              response.url().includes("/api/appointments?"),
            );
            await page.evaluate(() => dispatchEvent(new Event("focus")));
            await asked;
            await renderedFrames(page);
          };
        // It starts with the calendar, and so does an address it may not open.
        for (const [index, address] of [
          "",
          "#page=users",
          `#page=calendar&date=${date}&mode=all`,
        ].entries()) {
          await page.goto(origin + `?qa-star=${index}${address}`);
          await page
            .locator("#calendar-summary")
            .waitFor({ state: "attached" });
          assert.equal(
            await page.locator("#app").getAttribute("data-page"),
            "calendar",
          );
        }
        await card("a1").first().waitFor();
        assert.deepEqual((await openPages(page)).sort(), [
          "calendar",
          "clients",
          "dashboard",
          "reports",
          "sales",
          "services",
          "starred",
          "team",
        ]);
        assert.deepEqual(await cards(), ["a1", "history:h1"]);
        assert.deepEqual(await ids("calendar-block"), ["pause"]);
        assert.match(await card("a1").first().innerText(), /QA Client/);
        const seen = (await page.locator("body").textContent()).replace(
          /\s+/g,
          " ",
        );
        assert.doesNotMatch(seen, /Fictional (stranger|closure)/);
        assert.match(seen, /Only what has a star/);
        assert.equal(
          await page.locator("#calendar-body .star-mark").count(),
          0,
        );
        assert.equal(
          await page
            .locator(device === phone ? "#mobile-add" : "#appointment-add")
            .isVisible(),
          true,
        );
        await noPageOverflow(page, "Starred calendar");
        await capture(page, `${device.name}-starred-calendar`);

        // Everything that belongs to one of them, also an imported one, and the
        // same buttons as at the desk.
        for (const [id, name, edit] of [
          ["a1", "Fictional QA Client", "edit"],
          ["history:h1", "Fictional imported", "edit-imported"],
        ]) {
          await card(id).first().click();
          await drawer.locator(".starred-contact").first().waitFor();
          const text = await drawer.innerText();
          for (const expected of [
            name,
            "+381600000001",
            "RSD",
            "Fictional marked note",
          ])
            assert.ok(text.includes(expected), `${id}: ${expected}`);
          await drawer.locator("#appointment-summary-" + edit).waitFor();
          assert.equal(await drawer.locator("#drawer-star").isVisible(), false);
          await close();
        }

        // Packages and vouchers have no hour, so they stand above the day.
        assert.match(
          (await line.innerText()).replace(/\s+/g, " "),
          /Sold this day Package Fictional owner RSD 40,000 Voucher R-00077 RSD 5,000$/,
        );
        for (const [id, expected] of [
          ["p1", /Fictional owner[\s\S]*QA Massage/],
          ["v1", /R-00077[\s\S]*Fictional buyer/],
        ]) {
          await sold(id).click();
          await article.waitFor();
          assert.match(await drawer.innerText(), expected);
          await close();
          await focusOn(id);
        }

        // What was cancelled is listed apart, as for everyone.
        await page
          .locator(
            device === phone
              ? "#calendar-stars-released"
              : "#calendar-released",
          )
          .click();
        await page.locator('[data-released-booking="a2"]').click();
        await drawer.locator("#appointment-summary-restore").waitFor();
        await page.locator("#appointment-details-back").click();
        await page.locator('[data-released-booking="a2"]').waitFor();
        await close();

        await selectMode(page, "rooms");
        assert.deepEqual(await cards(), ["a1", "history:h1"]);
        await selectMode(page, "all");

        // A star comes and goes by itself, also under the open details.
        await sold("p1").click();
        await article.waitFor();
        f.starred.packages = [];
        await news();
        await drawer.getByText(/no longer has a star/).waitFor();
        await sold("p1").waitFor({ state: "detached" });
        await close();
        f.appointments.push(marked("a4", "tC", "r2", 0, 840));
        f.appointments[0].starred = false;
        await news();
        await card("a4").first().waitFor();
        assert.deepEqual(await cards(), ["a4", "history:h1"]);

        // A day without a star says so, and another opens on its first one.
        await page.locator("#calendar-next").click();
        await page
          .locator("#calendar-summary")
          .filter({ hasText: "0 appointments" })
          .waitFor({ state: "attached" });
        assert.deepEqual(await cards(), []);
        if (device === phone)
          assert.equal(
            await line.innerText(),
            "Nothing has a star on this day",
          );
        else assert.equal(await line.isVisible(), false);
        await page.locator("#calendar-date").fill("2026-10-05");
        await card("a3").first().waitFor();
        await renderedFrames(page);
        assert.equal(
          await card("a3")
            .first()
            .evaluate((el) => {
              const own = el.getBoundingClientRect(),
                view = document
                  .querySelector("#calendar-scroll")
                  .getBoundingClientRect();
              return (
                own.left >= view.left &&
                own.right <= view.right + 1 &&
                own.top >= view.top &&
                own.bottom <= view.bottom + 1
              );
            }),
          true,
          "The only card of the day is in sight",
        );

        // From the lists to its place in the calendar.
        await navigate(page, "starred");
        await page.locator('[data-starred-id="h1"]').click();
        await page.locator("#appointment-summary-show").click();
        await page
          .locator('[data-appointment="history:h1"].is-highlighted')
          .first()
          .waitFor();
        assert.equal(await page.locator("#calendar-date").inputValue(), date);
        await navigate(page, "starred");
        await page.locator('[data-starred-id="a2"]').click();
        await drawer.locator("#appointment-summary-restore").waitFor();
        assert.equal(
          await page.locator("#appointment-summary-show").count(),
          0,
          "A cancelled one has no place in the calendar",
        );
      },
    );
  for (const device of [desktop, phone])
    await scenario(
      "an account with Starred only books beside and over what it does not see",
      device,
      async ({ page, f }) => {
        starredSession(f);
        f.clients.push({
          id: "c9",
          name: "Fictional stranger",
          phone: "+381600000009",
          email: "",
          instagram: "",
          note: "",
        });
        f.appointments = [
          { ...booking("a1", "tB", "r1", 0, 780), starred: true },
          {
            ...booking("other", "tA", "r1", 0),
            clientId: "c9",
            clientName: "Fictional stranger",
          },
        ];
        f.blocks = [
          calendarBlock("closed", {
            title: "Fictional closure",
            start: 600,
            duration: 60,
          }),
        ];
        const cards = () =>
            page
              .locator("[data-appointment]")
              .evaluateAll((all) =>
                [...new Set(all.map((el) => el.dataset.appointment))].sort(),
              ),
          said = (text) =>
            page.locator("#toast").filter({ hasText: text }).waitFor(),
          answers = (state, text) =>
            page
              .locator(`#booking-availability[data-state="${state}"]`)
              .filter({ hasText: text })
              .waitFor(),
          free = (text) => answers("available", text),
          unseen =
            "at this time, by something without a star. You can still save";
        await page.goto(`${origin}#page=calendar&date=${date}`);
        await page.locator('[data-appointment="a1"]').first().waitFor();
        assert.deepEqual(await cards(), ["a1"]);
        await openAdd(page, "appointment");
        await stateIs(page, "available");
        // At ten the first therapist and both tables of the first room are taken.
        await control(page, "start").fill("10:00");
        await free("QA Therapist B · QA Single · Table 1 is available");
        await control(page, "therapistId").selectOption("tA");
        await answers("warning", `QA Therapist A is already taken ${unseen}`);
        await noPageOverflow(page, "Taken by something without a star");
        await control(page, "therapistId").selectOption("tC");
        await free("QA Therapist C · QA Single · Table 1 is available");

        // A client it has not seen yet comes in by the full phone number.
        await page.locator("#booking-client-search").fill("stranger");
        await page
          .locator("#booking-client-hint")
          .filter({ hasText: "No clients found. Only clients who have" })
          .waitFor();
        assert.equal(await page.locator("[data-client-option]").count(), 0);
        await capture(page, `${device.name}-starred-client-hint`);
        await page.locator("#new-client-check").check();
        await control(page, "newName").fill("Fictional stranger");
        await control(page, "newPhone").fill("+381600000009");
        await page.locator("#booking-client-matches [data-use-client]").click();
        await said("Selected existing client");
        assert.equal(await control(page, "clientId").inputValue(), "c9");
        await noPageOverflow(page, "Starred booking form");
        await page.locator("#form-save").click();
        await said("Appointment saved.");
        const [{ body }] = f.writes;
        assert.deepEqual(
          [body.clientId, body.therapistId, body.roomId, body.start],
          ["c9", "tC", "r2", 600],
        );
        assert.equal("newClient" in body || "starred" in body, false);
        await page.locator('[data-appointment="new-1"]').first().waitFor();
        assert.deepEqual(await cards(), ["a1", "new-1"]);

        // What it does not see stops nothing. Without another free table the form
        // offers one of those, and says so.
        await openAdd(page, "appointment");
        await answers(
          "warning",
          `QA Couple · Table 1 is already taken ${unseen}`,
        );
        assert.deepEqual(
          [
            await control(page, "start").inputValue(),
            await control(page, "therapistId").inputValue(),
          ],
          ["10:00", "tB"],
        );
        await control(page, "therapistId").selectOption("tA");
        await answers(
          "warning",
          `QA Therapist A and QA Couple · Table 1 are already taken ${unseen}`,
        );
        await capture(page, `${device.name}-starred-over-unseen`);
        await page.locator("#form-save").click();
        await said("Appointment saved.");
        const over = f.writes[1].body;
        assert.deepEqual(
          [over.therapistId, over.roomId, over.bed, over.start],
          ["tA", "r1", 0, 600],
        );
        await page.locator('[data-appointment="new-2"]').first().waitFor();
        assert.deepEqual(await cards(), ["a1", "new-1", "new-2"]);
        assert.equal(
          await page.locator(".calendar-event.is-clash").count(),
          0,
          "Nothing here tells that something else is there",
        );
        // What it sees still does.
        await openAdd(page, "appointment");
        await answers(
          "warning",
          `QA Couple · Table 2 is already taken ${unseen}`,
        );
        await control(page, "therapistId").selectOption("tA");
        await answers("warning", "This therapist is unavailable");
        await page.locator("#form-cancel").click();
        await page.locator("#drawer").waitFor({ state: "hidden" });

        // The form of a saved booking has no fields for a new client, so its hint
        // says where they are.
        await page.locator('[data-appointment="a1"]').first().click();
        await page.locator("#appointment-summary-edit").click();
        assert.equal(await control(page, "clientId").inputValue(), "c1");
        await page
          .locator("#booking-client-chosen .client-picker-remove")
          .click();
        await page.locator("#booking-client-search").fill("nobody");
        await page
          .locator("#booking-client-hint")
          .filter({ hasText: "first choose “+ New client” in Clients" })
          .waitFor();
        await page.locator("#form-cancel").click();
        await page.locator("#drawer").waitFor({ state: "hidden" });

        // From now on the client is in the list as well.
        await navigate(page, "clients");
        await page.locator('[data-profile="c9"]').waitFor();
      },
    );
  for (const device of [desktop, phone])
    await scenario(
      "two bookings at one time are marked, explained and taken apart in the main calendar",
      device,
      async ({ page, f, open }) => {
        const other = "2026-10-02";
        f.role = "reception";
        f.permissions = { ...receptionPermissions };
        f.appointments = [
          booking("first", "tA", "r1", 0),
          {
            ...booking("second", "tA", "r1", 1, 630),
            serviceName: "QA Longer Massage",
            starred: true,
          },
          booking("beside", "tB", "r2", 0, 615),
          { ...booking("closed", "tB", "r1", 1, 780), starred: true },
          booking("alone", "tC", "r1", 0, 780),
          booking("later", "tA", "r1", 0, 600, 60, other),
        ];
        f.blocks = [
          calendarBlock("break", {
            title: "QA break",
            start: 810,
            duration: 60,
            resourceType: "therapist",
            resourceId: "tB",
            bed: null,
          }),
        ];
        const card = (id) =>
            page.locator(`#calendar-body [data-appointment="${id}"]`).first(),
          marked = () =>
            page
              .locator("#calendar-body .calendar-event.is-clash")
              .evaluateAll((all) =>
                [...new Set(all.map((el) => el.dataset.appointment))].sort(),
              ),
          drawer = page.locator("#drawer"),
          note = drawer.locator(".appointment-clashes"),
          close = async () => {
            await page.locator("#drawer-close").click();
            await drawer.waitFor({ state: "hidden" });
          },
          // On a phone the key is among the view options.
          keyNames = async (shown) => {
            const phoneKey = device === phone;
            if (phoneKey) await page.locator("#calendar-view-options").click();
            const key = page.locator(
              `${phoneKey ? "#drawer " : ""}.calendar-clash-key`,
            );
            await key.waitFor({ state: shown ? "visible" : "hidden" });
            if (phoneKey) await close();
          };
        await open();
        await selectMode(page, "therapists");
        await card("first").waitFor();
        assert.deepEqual(await marked(), ["closed", "first", "second"]);
        for (const [id, name] of [
          ["first", true],
          ["closed", true],
          ["beside", false],
          ["alone", false],
        ])
          assert.equal(
            (await card(id).getAttribute("aria-label")).includes(
              "Double booked",
            ),
            name,
            id,
          );
        // Side by side, so that both can be pressed.
        const [left, right] = await Promise.all(
          ["first", "second"].map((id) => card(id).boundingBox()),
        );
        assert.ok(
          left.x + left.width <= right.x + 1 ||
            right.x + right.width <= left.x + 1,
          JSON.stringify([left, right]),
        );
        await capture(page, `${device.name}-double-booked`);
        await keyNames(true);

        await card("first").click();
        await note.waitFor();
        assert.match(
          await note.innerText(),
          /^Double booked\s+10:30–11:30 QA Longer Massage · same therapist$/,
        );
        await noPageOverflow(page, "Double booked");
        await capture(page, `${device.name}-double-booked-details`);
        await close();
        await card("closed").click();
        await note.waitFor();
        assert.match(
          await note.innerText(),
          /13:30–14:30 Blocked time: QA break · same therapist$/,
        );
        await close();
        await card("alone").click();
        await page.locator("#appointment-summary-edit").waitFor();
        assert.equal(await note.count(), 0);
        await close();

        // Someone else takes the second one.
        await card("second").click();
        await page.locator("#appointment-summary-edit").click();
        await control(page, "therapistId").selectOption("tC");
        await page.locator("#form-save").click();
        await page
          .locator("#toast")
          .filter({ hasText: "Appointment saved." })
          .waitFor();
        await drawer.waitFor({ state: "hidden" });
        await page
          .locator('#calendar-body [data-appointment="first"].is-clash')
          .waitFor({ state: "detached" });
        assert.deepEqual(await marked(), ["closed"]);
        assert.equal(f.writes.length, 1);

        // A day without any does not name the mark.
        await page.locator("#calendar-date").fill(other);
        await card("later").waitFor();
        assert.deepEqual(await marked(), []);
        await keyNames(false);
      },
    );
  for (const device of [desktop, phone])
    await scenario(
      "an account with Starred only just looks when the owner turns every switch off",
      device,
      async ({ page, f }) => {
        starredSession(f, ...Object.keys(starredPermissions));
        f.appointments = [
          { ...booking("a1", "tA", "r1", 0), starred: true },
          booking("other", "tB", "r1", 1),
        ];
        f.starredDetails.set("a1", {
          client: { name: "Fictional QA Client", phone: "+381600000001" },
        });
        const drawer = page.locator("#drawer"),
          card = page.locator('[data-appointment="a1"]').first();
        for (const [index, name] of [
          "clients",
          "sales",
          "reports",
          "dashboard",
          "team",
        ].entries()) {
          await page.goto(origin + `?qa-star=${index}#page=${name}`);
          await page.locator("#calendar-grid").waitFor();
          assert.equal(
            await page.locator("#app").getAttribute("data-page"),
            "calendar",
            name,
          );
        }
        assert.deepEqual((await openPages(page)).sort(), [
          "calendar",
          "services",
          "starred",
        ]);
        await page.locator("#calendar-date").fill(date);
        await card.waitFor();
        for (const id of [
          "appointment-add",
          "calendar-block-add",
          "mobile-add",
        ])
          assert.equal(await page.locator("#" + id).isVisible(), false, id);

        // Neither a free place nor a dragged card opens a form.
        const place = await page
          .locator('[data-kind="room"][data-resource="r1"]')
          .first()
          .boundingBox();
        await page.mouse.click(
          place.x + place.width / 2,
          place.y + (await pixelAt(page, 720)),
        );
        if (device === desktop) {
          const box = await card.boundingBox();
          await page.mouse.move(box.x + box.width / 2, box.y + 10);
          await page.mouse.down();
          await page.mouse.move(box.x + box.width / 2, box.y + 130, {
            steps: 6,
          });
          await page.mouse.up();
          await renderedFrames(page);
          assert.equal(
            (await card.boundingBox()).y,
            box.y,
            "The card stays where it is",
          );
        }
        assert.equal(
          await page.locator(".calendar-reschedule-preview").count(),
          0,
        );
        assert.equal(await page.locator("#appointment-form").count(), 0);
        if (await drawer.isVisible()) {
          await page.locator("#drawer-close").click();
          await drawer.waitFor({ state: "hidden" });
        }

        // The details have nothing to press but what closes them.
        await card.click();
        await drawer.locator(".starred-contact").first().waitFor();
        assert.deepEqual(
          await drawer
            .locator("button, input, select, textarea, a[href]")
            .evaluateAll((all) =>
              all.filter((el) => el.offsetParent).map((el) => el.id),
            ),
          ["drawer-close"],
        );
        assert.deepEqual([f.writes, f.blockWrites], [[], []]);
      },
    );
  for (const device of [desktop, phone])
    await scenario(
      "every list and total of an account with Starred only says what it covers",
      device,
      async ({ page, f }) => {
        starredSession(f);
        f.reportRows = [];
        await mockEmptyGiftVoucherRegister(page);
        const scope = page.locator("#page-scope");
        await page.goto(origin);
        await page.locator("#calendar-grid").waitFor();
        for (const [name, covered] of Object.entries({
          dashboard: true,
          clients: true,
          team: false,
          services: false,
          sales: true,
          reports: true,
          starred: false,
          calendar: false,
        })) {
          await navigate(page, name);
          await page.locator(`#app[data-page="${name}"]`).waitFor();
          assert.equal(await scope.isVisible(), covered, name);
          if (!covered) continue;
          assert.equal(await scope.innerText(), "Only what has a star");
          await noPageOverflow(page, name);
        }
        await capture(page, `${device.name}-starred-pages`);

        // The totals of everyone else are those of the whole salon.
        f.starredOnly = null;
        f.role = "owner";
        await page.reload();
        await page.locator("#calendar-grid").waitFor();
        await navigate(page, "sales");
        await page.locator('#app[data-page="sales"]').waitFor();
        assert.equal(await scope.isVisible(), false);
      },
    );
  await scenario(
    "the owner opens an account with Starred only and sees with View as member what it sees",
    desktop,
    async ({ page, f, open }) => {
      f.appointments = [
        { ...booking("b1", "tA", "r1", 0), starred: true },
        booking("b2", "tB", "r2", 0),
      ];
      const panel = page.locator("#access-starred"),
        choice = (key) => panel.locator(`input[name="starred-${key}"]`),
        chosen = () =>
          panel
            .locator("input")
            .evaluateAll((all) =>
              Object.fromEntries(
                all.map(({ name, checked }) => [
                  name.replace("starred-", ""),
                  checked,
                ]),
              ),
            );
      await open();
      await navigate(page, "users");
      await page.locator("#user-add").click();
      await page.locator("#access-role").selectOption("starred");
      await panel.waitFor();
      assert.equal(await page.locator("#access-reception").isVisible(), false);
      assert.match(
        await page.locator("#access-role-description").textContent(),
        /everything about what has a star, on every day, and nothing else/,
      );
      // Everything is on until the owner takes something away.
      assert.deepEqual(await chosen(), starredPermissions);
      await choice("bookings").uncheck();
      assert.equal(await choice("prices").isDisabled(), true);
      await choice("bookings").check();
      await choice("teamHours").uncheck();
      await choice("reports").uncheck();
      await page.locator("#access-name").fill("Fictional marketing");
      await page.locator("#access-login").fill("marketing@example.test");
      await page.locator("#access-password").fill("FictionalQAMember123");
      await page.locator("#access-save").click();
      await page
        .locator("#access-result")
        .filter({ hasText: "Access saved." })
        .waitFor();
      const [{ body }] = f.accountWrites,
        wanted = { ...starredPermissions, teamHours: false, reports: false };
      assert.equal(body.role, "starred");
      assert.equal(body.permissionId, null);
      assert.deepEqual(body.permissions, wanted);
      assert.deepEqual(await chosen(), wanted);
      await page.locator("#access-preview").click();
      await page.locator("#account-preview-banner").waitFor();
      await page.locator("#calendar-date").fill(date);
      await page.locator('[data-appointment="b1"]').first().waitFor();
      assert.equal(await page.locator("[data-appointment]").count(), 2);
      assert.equal(
        await page.locator("#preview-account-role").textContent(),
        "Starred only",
      );
      assert.deepEqual(await openPages(page), [
        "calendar",
        "starred",
        "clients",
        "services",
        "sales",
      ]);
      await navigate(page, "starred");
      await page.locator('[data-starred-id="b1"]').waitFor();
      await page.locator("#preview-return").click();
      await page.locator('#app[data-page="team"]').waitFor();
      assert.ok((await openPages(page)).includes("calendar"));
      assert.equal((await openPages(page)).includes("starred"), false);
    },
  );
  for (const device of [desktop, phone]) {
    await scenario(
      "package register finds clients and opens each package's own visits",
      device,
      async ({ page, open }) => {
        function soldPackage(id, code, name, buyerClientId, buyerName, dates) {
          return {
            id,
            code,
            name,
            buyerClientId,
            buyerName,
            total: 10,
            remaining: 10 - dates.length,
            serviceIds: ["s60"],
            services: [{ id: "s60", duration: 60 }],
            shared: [],
            sale: { amountCents: 3900000, paymentMethod: "cash", date },
            uses: dates.map((date, index) => ({
              id: id + "-visit-" + index,
              clientId: buyerClientId,
              clientName: buyerName,
              date,
              source: "manual",
              status: "recorded",
              consumesUse: true,
            })),
            version: 1,
          };
        }
        const nora = "Fictional Nora Jurić";
        const first = soldPackage(
          "p-nora-1",
          "PKG-QA-41001",
          "Probni paket A",
          "c-nora",
          nora,
          ["2026-09-17", "2026-09-24"],
        );
        const second = soldPackage(
          "p-nora-2",
          "PKG-QA-41002",
          "Energetska obnova",
          "c-nora",
          nora,
          ["2026-10-07"],
        );
        const other = soldPackage(
          "p-petra",
          "PKG-04AB7C91DE38F2645590ACBD",
          "Relaxing Thai massage",
          "c-petra",
          "Fictional Petra Petrović",
          [],
        );
        const packages = [first, second, other];
        const detailRequests = [];
        await mockEmptyGiftVoucherRegister(page);
        await page.route(/\/api\/packages(?:\/[^/?]+)?$/, (route) => {
          const request = route.request();
          assert.equal(request.method(), "GET");
          const id = new URL(request.url()).pathname.split("/")[3];
          if (!id)
            return route.fulfill({
              json: {
                packages: packages.map(({ uses, ...summary }) => summary),
              },
            });
          detailRequests.push(id);
          return route.fulfill({
            json: { package: packages.find((item) => item.id === id) },
          });
        });

        await open();
        await navigate(page, "sales");
        await page.locator("#sales-massage-packages").click();
        const register = page.locator("#package-register");
        const filter = page.locator("#package-filter");
        const drawer = page.locator("#drawer");
        const button = (item) =>
          register.locator(`[data-package-id="${item.id}"]`);
        const visibleIds = () =>
          register
            .locator("[data-package-id]")
            .evaluateAll((buttons) =>
              buttons.map((el) => el.dataset.packageId),
            );
        await button(other).waitFor();
        assert.deepEqual(
          await visibleIds(),
          packages.map(({ id }) => id),
        );
        for (const item of packages) {
          await register.getByText(item.name, { exact: true }).waitFor();
          assert.match(await button(item).innerText(), new RegExp(item.code));
        }
        assert.equal(
          await register.getByText(nora, { exact: true }).count(),
          2,
        );
        assert.deepEqual(detailRequests, []);
        await noPageOverflow(page, "Package register");
        await capture(page, `${device.name}-massage-package-register`);

        const buyerSearch = "  JuRiC  ";
        await filter.fill(buyerSearch);
        assert.deepEqual(await visibleIds(), [first.id, second.id]);
        assert.deepEqual(detailRequests, []);
        await capture(page, `${device.name}-massage-package-buyer-search`);
        async function checkDetail(item, search) {
          if (device.mobile) await button(item).tap();
          else await button(item).click();
          const checklist = drawer.locator("#package-checklist-rows");
          await checklist.locator("[data-package-use-slot]").last().waitFor();
          const dates = await checklist
            .locator("time[datetime]")
            .evaluateAll((times) =>
              times.map((time) => time.getAttribute("datetime")),
            );
          assert.deepEqual(
            dates,
            item.uses.map(({ date }) => date),
          );
          const detailText = await drawer.innerText();
          assert.ok(detailText.includes(item.buyerName));
          assert.ok(detailText.includes(item.name));
          assert.ok(detailText.includes(item.code));
          assert.match(
            await drawer.locator("#package-balance").innerText(),
            new RegExp(`${item.remaining} of 10`),
          );
          if (item === first)
            await capture(page, `${device.name}-massage-package-detail`);
          await page.locator("#package-cancel").click();
          await drawer.waitFor({ state: "hidden" });
          assert.equal(await filter.inputValue(), search);
          assert.equal(
            await button(item).evaluate((el) => el === document.activeElement),
            true,
          );
        }
        await checkDetail(first, buyerSearch);
        await checkDetail(second, buyerSearch);
        assert.deepEqual(detailRequests, [first.id, second.id]);
        await filter.fill("  PROBNI PAKET A ");
        assert.deepEqual(await visibleIds(), [first.id]);
        const codeSearch = other.code.toLowerCase();
        await filter.fill(codeSearch);
        assert.deepEqual(await visibleIds(), [other.id]);
        await checkDetail(other, codeSearch);
        await filter.fill("  PETROVIC  ");
        assert.deepEqual(await visibleIds(), [other.id]);
        await filter.fill("no matching fictional package");
        await register.getByText("No matching packages").waitFor();
        await filter.clear();
        assert.deepEqual(
          await visibleIds(),
          packages.map(({ id }) => id),
        );
        assert.deepEqual(detailRequests, [first.id, second.id, other.id]);
      },
    );
  }
  for (const device of [desktop, phone]) {
    await scenario(
      "package rename preserves its ID and prepares a private purchase confirmation",
      device,
      async ({ page, f, open }) => {
        const buyer = f.clients[0];
        buyer.email = "package.buyer@example.test";
        const lastVisitDate = "2026-10-23";
        const sharedBuyer = "Private QA Shared Recipient";
        const originalName = "Fictional original massage package";
        const newName = "Terapija za leđa & vrat";
        let saved = {
          id: "p-confirmation",
          code: "PKG-QA-CONF-64001",
          name: originalName,
          buyerClientId: buyer.id,
          buyerName: buyer.name,
          total: 10,
          remaining: 9,
          serviceIds: ["s60"],
          services: [{ id: "s60", duration: 60 }],
          sale: { amountCents: 3900000, paymentMethod: "cash", date },
          shared: [{ clientId: "c2", name: sharedBuyer, limit: 2, used: 1 }],
          uses: [
            {
              id: "restricted-visit",
              clientId: "c2",
              clientName: sharedBuyer,
              date: lastVisitDate,
              source: "manual",
              status: "recorded",
              consumesUse: true,
            },
          ],
          version: 7,
        };
        const updates = [],
          unexpectedRequests = [];
        await page.addInitScript(() => {
          Object.defineProperty(navigator, "clipboard", {
            configurable: true,
            value: {
              writeText: async (value) => {
                window.qaPackageConfirmationClipboard = value;
              },
            },
          });
        });
        await page.route("**/*", (route) => {
          const request = route.request(),
            url = new URL(request.url());
          if (
            url.origin !== origin ||
            (url.pathname.startsWith("/api/") && request.method() !== "GET")
          ) {
            unexpectedRequests.push(`${request.method()} ${url.pathname}`);
            return route.abort();
          }
          return route.fallback();
        });
        await mockEmptyGiftVoucherRegister(page);
        await page.route(/\/api\/packages(?:\/[^/?]+)?$/, (route) => {
          const request = route.request();
          const id = new URL(request.url()).pathname.split("/")[3];
          if (!id) {
            const { uses, ...summary } = saved;
            assert.equal(request.method(), "GET");
            return route.fulfill({ json: { packages: [summary] } });
          }
          assert.equal(id, saved.id);
          if (request.method() === "PUT") {
            assert.equal(request.headers()["x-csrf-token"], "fixture-csrf");
            const body = request.postDataJSON();
            assert.deepEqual(body, { version: 7, name: newName });
            updates.push(body);
            saved = { ...saved, name: body.name, version: saved.version + 1 };
          } else assert.equal(request.method(), "GET");
          return route.fulfill({ json: { package: saved } });
        });
        const buyerReads = () =>
          f.requests.filter(({ path }) => path === "/api/clients/" + buyer.id);
        await open();
        await navigate(page, "sales");
        await page.locator("#sales-massage-packages").click();
        const row = page.locator('[data-package-id="p-confirmation"]');
        await row.click();
        const drawer = page.locator("#drawer");
        const name = drawer.locator("#package-manage-name");
        await name.waitFor();
        assert.equal(await name.inputValue(), originalName);
        await name.fill(newName);
        await page.locator("#package-save").click();
        await drawer.waitFor({ state: "hidden" });
        await row.getByText(newName, { exact: true }).waitFor();
        assert.match(await row.innerText(), /PKG-QA-CONF-64001[\s\S]*9 of 10/);
        assert.equal(updates.length, 1);
        await row.click();
        await drawer.getByText(newName, { exact: true }).waitFor();
        await drawer.locator(`time[datetime="${lastVisitDate}"]`).waitFor();
        assert.equal(await name.inputValue(), newName);
        assert.equal(buyerReads().length, 0);

        const panel = drawer.locator("[data-package-confirmation]");
        const disclosure = panel.locator("summary", {
          hasText: "Purchase confirmation",
        });
        const message = panel.locator("#package-confirmation-message");
        assert.equal(await message.isVisible(), false);
        await disclosure.click();
        await page.waitForFunction(
          (value) =>
            document.querySelector("#package-confirmation-email")?.value ===
            value,
          buyer.email,
        );
        assert.equal(buyerReads().length, 1);
        assert.equal(await message.evaluate((node) => node.readOnly), true);
        const prepared = await message.inputValue();
        assert.ok(prepared.includes(newName));
        assert.ok(prepared.includes(saved.code));
        assert.match(prepared, /\b10 masaža\b/u);
        assert.match(prepared, /Datum kupovine · 1\. oktobar 2026\./);
        assert.match(prepared, /Plaćeno 39\.000\s+RSD/);
        assert.doesNotMatch(
          prepared,
          /Private QA Shared Recipient|23\. oktobar 2026|2026-10-23|9 of 10|restricted-visit/,
        );
        await message.scrollIntoViewIfNeeded();
        await capture(page, `${device.name}-massage-package-confirmation`);

        const recipient = panel.locator("#package-confirmation-email");
        const draftLink = panel.locator("#package-confirmation-mail");
        async function checkDraft(destination) {
          const draft = new URL(await draftLink.getAttribute("href"));
          assert.equal(draft.protocol, "mailto:");
          assert.equal(decodeURIComponent(draft.pathname), destination);
          assert.equal(
            draft.searchParams.get("subject"),
            `Potvrda kupovine paketa · ${newName}`,
          );
          assert.equal(
            draft.searchParams.get("body")?.replace(/\r\n/g, "\n"),
            prepared,
          );
        }
        await checkDraft(buyer.email);
        await recipient.fill("not-an-email");
        assert.equal(await draftLink.getAttribute("href"), null);
        const alternate = "package.receipts+review@example.test";
        await recipient.fill(alternate);
        await checkDraft(alternate);
        await panel.locator("#package-confirmation-copy").click();
        await page.waitForFunction(
          (value) => window.qaPackageConfirmationClipboard === value,
          prepared,
        );
        assert.equal(updates.length, 1);
        assert.deepEqual(unexpectedRequests, []);
      },
    );
  }
  for (const device of [desktop, phone]) {
    await scenario(
      "package sales keep the calendar use and record a dated manual use in the same checklist",
      device,
      async ({ page, f, open }) => {
        const buyer = f.clients[0];
        const guest = { id: "c2", name: "Fictional Shared Client" };
        f.clients.push(guest);
        const session = {
          id: "qa-booking",
          clientId: buyer.id,
          clientName: buyer.name,
          date,
          source: "appointment",
          status: "booked",
          consumesUse: true,
        };
        const packages = [
          {
            id: "p1",
            code: "PKG-QA-FIRST",
            name: "Fictional starter package",
            buyerClientId: buyer.id,
            buyerName: buyer.name,
            total: 10,
            remaining: 9,
            serviceIds: ["s60"],
            services: [{ id: "s60", duration: 60 }],
            shared: [
              { clientId: guest.id, name: guest.name, limit: 2, used: 0 },
            ],
            sale: { amountCents: 3900000, paymentMethod: "cash", date },
            uses: [session],
            version: 1,
          },
        ];
        const writes = [];
        await mockEmptyGiftVoucherRegister(page);
        await page.route(/\/api\/packages(?:\/.*)?$/, async (route) => {
          const request = route.request();
          const [id, resource, useId] = new URL(request.url()).pathname
            .split("/")
            .slice(3);
          const item = packages.find((value) => value.id === id);
          if (request.method() === "GET")
            return route.fulfill({
              json: id ? { package: item } : { packages },
            });
          assert.equal(request.headers()["x-csrf-token"], "fixture-csrf");
          if (!id) {
            const body = request.postDataJSON();
            writes.push(body);
            if (packages.length === 2) {
              assert.deepEqual(body, writes[0]);
              return route.fulfill({ json: { package: packages[1] } });
            }
            const issued = {
              ...packages[0],
              id: "p2",
              code: "PKG-QA-SOLD",
              name: body.name,
              remaining: 10,
              uses: [],
              shared: [],
              sale: {
                amountCents: body.amountCents,
                paymentMethod: body.paymentMethod,
                date,
              },
            };
            packages.push(issued);
            return route.fulfill({
              status: 503,
              json: { error: "Sale response interrupted" },
            });
          }
          assert.equal(resource, "uses");
          if (request.method() === "POST") {
            const body = request.postDataJSON();
            writes.push(body);
            item.uses.push({
              ...body,
              id: "manual-1",
              clientName: guest.name,
              source: "manual",
              status: "recorded",
              consumesUse: true,
            });
          } else {
            assert.equal(request.method(), "DELETE");
            assert.equal(useId, "manual-1");
            item.uses = item.uses.filter((use) => use.id !== useId);
          }
          item.remaining = item.total - item.uses.length;
          item.shared[0].used = item.uses.length - 1;
          return route.fulfill({ json: { package: item } });
        });
        // The recorded visit is on the last fixture day, not in the future.
        await page.clock.setFixedTime(new Date("2026-10-02T12:00:00Z"));
        await open();
        await navigate(page, "sales");
        await page.locator("#sales-massage-packages").click();
        await page.locator("#package-issue").click();
        const issue = page.locator("#package-form");
        const packageNameInput = issue.locator('[name="name"]');
        assert.equal(await packageNameInput.inputValue(), "");
        assert.equal(await packageNameInput.getAttribute("placeholder"), null);
        await capture(page, `${device.name}-issue-package-blank-name`);
        await chooseClient(page, "c1", { field: "package-buyer" });
        await issue.locator('[name="serviceId"][value="s60"]').check();
        await issue.locator('[name="amount"]').fill("42000.50");
        await issue.locator('[name="paymentMethod"]').selectOption("card");
        await page.locator("#package-save").click();
        assert.equal(
          await packageNameInput.evaluate(
            (input) => input.validity.valueMissing,
          ),
          true,
        );
        assert.equal(writes.length, 0);
        await packageNameInput.fill("   ");
        await page.locator("#package-save").click();
        await page
          .locator("#package-form-error")
          .filter({ hasText: "Enter a package name." })
          .waitFor();
        assert.equal(writes.length, 0);
        const packageName = "Fictional Thai Massage Plan";
        await packageNameInput.fill(packageName);
        await page.locator("#package-save").click();
        await page
          .locator("#package-form-error")
          .filter({ hasText: "Sale response interrupted" })
          .waitFor();
        await page.locator("#package-cancel").click();
        // Only this page knows that the sale may have been saved. A release must
        // not take it away, neither here nor on a page that opens itself again.
        const opened = f.opened;
        release(f, "99.0.0");
        for (const [place, ...hours] of [
          ["sales", 13, 14],
          ["calendar", 15, 16],
        ]) {
          await navigate(page, place);
          for (const hour of hours) {
            await page.clock.setFixedTime(new Date(`2026-10-02T${hour}:00Z`));
            await look(page);
          }
          assert.equal(f.opened, opened, place);
        }
        release(f, pageVersion);
        await page.clock.setFixedTime(new Date("2026-10-02T12:00:00Z"));
        await navigate(page, "sales");
        await page.locator("#sales-gift-vouchers").click();
        await page.locator("#new-sale").waitFor();
        await page.locator("#sales-massage-packages").click();
        await page.locator("#package-issue").click();
        assert.equal(await packageNameInput.inputValue(), packageName);
        await page
          .locator("#package-save")
          .filter({ hasText: "Retry issuance" })
          .click();
        await page.locator("#drawer").waitFor({ state: "hidden" });
        await page.locator('[data-package-id="p2"]').waitFor();
        await page
          .locator("#package-register")
          .getByText(packageName, { exact: true })
          .waitFor();
        assert.equal(writes[0].name, packageName);
        assert.equal(writes[0].amountCents, 4200050);
        assert.equal(writes[0].paymentMethod, "card");
        assert.deepEqual(writes[0], writes[1]);
        assert.match(
          await page.locator("#package-sales-total").innerText(),
          /81,000\.50/,
        );

        await page.locator('[data-package-id="p1"]').click();
        const rows = page.locator("[data-package-use-slot]");
        await rows.last().waitFor();
        assert.equal(await rows.count(), 10);
        assert.match(await rows.first().innerText(), /Fictional QA Client/);
        assert.match(await rows.first().innerText(), /Booked/i);
        assert.equal(
          await rows.first().getByRole("checkbox").isDisabled(),
          true,
        );
        await page.locator("#package-record-use").click();
        const form = page.locator("#package-use-form");
        await form.locator('[name="clientId"]').selectOption(guest.id);
        await form.locator('[name="date"]').fill(nextDate);
        await page.locator("#package-use-submit").click();
        const reverse = page.locator("[data-package-reverse-use]");
        await reverse.waitFor();
        assert.equal(writes[2].date, nextDate);
        assert.equal(writes[2].clientId, guest.id);
        assert.ok(writes[2].requestId);
        assert.equal(await rows.count(), 10);
        assert.match(
          await page.locator("#package-checklist").innerText(),
          /Fictional Shared Client/,
        );
        assert.match(
          await page.locator("#package-balance").innerText(),
          /8 of 10/,
        );
        assert.match(
          await rows.filter({ hasText: guest.name }).innerText(),
          /2 Oct 2026/,
        );
        await capture(page, `${device.name}-massage-package-checklist`);
        await reverse.click();
        await reverse.waitFor({ state: "detached" });
        assert.match(await rows.first().innerText(), /Fictional QA Client/);
        assert.equal(await rows.count(), 10);
        assert.match(
          await page.locator("#package-balance").innerText(),
          /9 of 10/,
        );
      },
    );
  }
  await scenario(
    "booking packages follow the selected client and exact treatment duration and ignore stale lookups",
    phone,
    async ({ page, f, open }) => {
      f.role = "reception";
      f.clients.push({ id: "c2", name: "Second fictional client" });
      const optionName = "Fictional Mobility Plan";
      const requests = [],
        firstLookup = deferred();
      const firstClientRequest = (address) => {
        const url = new URL(address);
        return (
          url.pathname === "/api/packages/eligible" &&
          url.searchParams.get("clientId") === "c1"
        );
      };
      await page.route(/\/api\/packages\/eligible\?/, async (route) => {
        const criteria = Object.fromEntries(
          new URL(route.request().url()).searchParams,
        );
        requests.push(criteria);
        if (criteria.clientId === "c1") await firstLookup.promise;
        if (criteria.clientId === "c2" && requests.length <= 4) {
          await route.fulfill({
            status: 503,
            json: { error: "Fictional package outage" },
          });
          return;
        }
        const id = `${criteria.clientId}-${criteria.serviceId}${criteria.duration === "75" ? "-75" : ""}`;
        await route.fulfill({
          json: {
            packages: [
              {
                id,
                code: id.toUpperCase(),
                name: optionName,
                remaining: 3,
                total: 10,
              },
            ],
          },
        });
      });
      await open();
      await add(page);
      const method = page.locator("#booking-payment-method"),
        picker = page.locator("#booking-package"),
        status = page.locator("#booking-package-status");
      assert.equal(await method.inputValue(), "");
      assert.equal(requests.length, 0);
      await method.selectOption("package");
      await status.filter({ hasText: "Select an existing client" }).waitFor();
      assert.equal(requests.length, 0);

      try {
        await Promise.all([
          page.waitForRequest((request) => firstClientRequest(request.url())),
          chooseClient(page, "c1"),
        ]);
        await status.filter({ hasText: "Loading eligible packages" }).waitFor();
        await chooseClient(page, "c2");
        await page
          .locator("#booking-package-error")
          .filter({ hasText: "Packages could not be loaded" })
          .waitFor();
        assert.equal(await picker.isDisabled(), true);
        await page.locator("#booking-package-retry").click();
        await picker
          .locator('option[value="c2-s60"]')
          .waitFor({ state: "attached" });
        assert.equal(
          await picker.locator('option[value="c2-s60"]').textContent(),
          `${optionName} · C2-S60 · 3 of 10 remaining`,
        );
        assert.equal(
          await page.locator("#booking-package-error").isVisible(),
          false,
        );
        await noPageOverflow(page, "Package payment fields");
        const stale = page.waitForResponse((response) =>
          firstClientRequest(response.url()),
        );
        firstLookup.release();
        await stale;
        await renderedFrames(page);
        assert.equal(await picker.locator('option[value="c1-s60"]').count(), 0);
        assert.equal(await picker.inputValue(), "");
      } finally {
        firstLookup.release();
      }
      await picker.selectOption("c2-s60");
      const duration = page.locator('#appointment-form [name="duration"]');
      await duration.fill("76");
      await status.filter({ hasText: "5-minute steps" }).waitFor();
      assert.equal(await picker.isDisabled(), true);
      assert.equal(requests.length, 5, "Three tries, then one by hand");
      await duration.fill("75");
      await picker
        .locator('option[value="c2-s60-75"]')
        .waitFor({ state: "attached" });
      assert.deepEqual(requests.at(-1), {
        clientId: "c2",
        serviceId: "s60",
        duration: "75",
      });
      await page.locator("#booking-service").selectOption("s90");
      await picker
        .locator('option[value="c2-s90"]')
        .waitFor({ state: "attached" });
      assert.deepEqual(requests.at(-1), {
        clientId: "c2",
        serviceId: "s90",
        duration: "90",
      });
      assert.equal(await method.inputValue(), "package");
      assert.equal(await picker.inputValue(), "");
      await page.locator("#form-save").click();
      await page
        .locator("#form-error")
        .filter({ hasText: "Choose an eligible package" })
        .waitFor();
      assert.equal(f.writes.length, 0);
      await picker.selectOption("c2-s90");
      const attempts = [];
      await page.route(/\/api\/appointments$/, async (route) => {
        if (route.request().method() !== "POST" || attempts.length === 2) {
          await route.fallback();
          return;
        }
        attempts.push(route.request().postDataJSON().payment);
        await route.fulfill({
          status: 503,
          json: { error: "Fictional uncertain save" },
        });
      });
      for (let retry = 0; retry < 2; retry++) {
        const missed = page.waitForResponse(
          (response) =>
            response.request().method() === "POST" &&
            response.url().endsWith("/api/appointments") &&
            response.status() === 503,
        );
        await page.locator("#form-save").click();
        await missed;
      }
      assert.match(attempts[0].requestId, /^[a-f0-9-]{36}$/i);
      assert.deepEqual(attempts[1], attempts[0]);
      await page
        .locator('#appointment-form [name="note"]')
        .fill("Changed booking note");
      await page.locator("#form-save").click();
      await page.locator("#drawer").waitFor({ state: "hidden" });
      assert.equal(f.writes.length, 1);
      const {
        method: paymentMethod,
        packageId,
        requestId,
      } = f.writes[0].body.payment;
      assert.equal(paymentMethod, "package");
      assert.equal(packageId, "c2-s90");
      assert.match(requestId, /^[a-f0-9-]{36}$/i);
      assert.notEqual(requestId, attempts[0].requestId);
      assert.equal(f.writes[0].body.duration, 90);
    },
  );
  await scenario(
    "choosing Cash for a walk-in saves once without requesting package eligibility",
    desktop,
    async ({ page, f, open }) => {
      await open();
      await add(page);
      await page.locator("#booking-payment-method").selectOption("cash");
      const hold = deferred();
      f.writeWait = hold;
      try {
        const started = page.waitForRequest(
          (request) =>
            request.method() === "POST" &&
            request.url().endsWith("/api/appointments"),
        );
        await page.locator("#form-save").click();
        await started;
        assert.equal(await page.locator("#form-save").isDisabled(), true);
        await page.locator("#appointment-form").dispatchEvent("submit");
        hold.release();
        await page.locator("#drawer").waitFor({ state: "hidden" });
        assert.equal(f.writes.length, 1);
        assert.equal(f.writes[0].body.clientId, null);
        assert.deepEqual(f.writes[0].body.payment, { method: "cash" });
        assert.equal(
          f.requests.filter(({ path }) => path === "/api/packages/eligible")
            .length,
          0,
        );
      } finally {
        hold.release();
      }
    },
  );
  await scenario(
    "a depleted saved package remains selected without resubmitting it on edit or drag",
    desktop,
    async ({ page, f, open }) => {
      const current = {
        method: "package",
        packageId: "depleted",
        code: "QA-DEPLETED",
        name: "Fictional Used Package",
        applied: true,
      };
      f.appointments = [
        { ...booking("package-booking", "tA", "r1", 0), payment: current },
      ];
      await page.route(/\/api\/packages\/eligible\?/, (route) =>
        route.fulfill({ json: { packages: [] } }),
      );
      await open();
      await selectMode(page, "rooms");
      const appointment = page.locator('[data-appointment="package-booking"]');
      await appointment.click();
      await page.locator("#appointment-summary-edit").click();
      await page
        .locator("#booking-package-status")
        .filter({ hasText: "No other eligible packages" })
        .waitFor();
      assert.equal(
        await page.locator("#booking-payment-method").inputValue(),
        "package",
      );
      assert.equal(
        await page.locator("#booking-package").inputValue(),
        "depleted",
      );
      assert.match(
        await page
          .locator('#booking-package option[value="depleted"]')
          .textContent(),
        /QA-DEPLETED/,
      );
      await page.locator('#appointment-form [name="start"]').fill("10:05");
      await page.locator("#form-save").click();
      await appointment
        .locator(".event-time")
        .filter({ hasText: "10:05–11:05" })
        .waitFor();
      assert.equal(f.writes.length, 1);
      assert.equal("payment" in f.writes[0].body, false);

      const point = await bodyPoint(appointment);
      const moved = page.waitForResponse(
        (response) =>
          response.request().method() === "PUT" &&
          response.url().endsWith("/api/appointments/package-booking"),
      );
      await page.mouse.move(point.x, point.y);
      await page.mouse.down();
      await page.mouse.move(point.x, point.y + (await pixels(page, 5)), {
        steps: 3,
      });
      await page.mouse.up();
      assert.equal((await moved).status(), 200);
      await page
        .locator("#calendar-reschedule-bar")
        .waitFor({ state: "hidden" });
      await appointment
        .locator(".event-time")
        .filter({ hasText: "10:10–11:10" })
        .waitFor();
      assert.equal(f.writes.length, 2);
      assert.equal("payment" in f.writes[1].body, false);
      assert.deepEqual(f.appointments[0].payment, current);
    },
  );
  for (const device of [desktop, phone]) {
    await scenario(
      "report access issues a one-time key and rotates or revokes it without exposing old secrets",
      device,
      async ({ page, f }) => {
        await page.addInitScript(() => {
          Object.defineProperty(navigator, "clipboard", {
            configurable: true,
            value: {
              writeText: async (value) => {
                window.qaCopiedReportToken = value;
              },
            },
          });
        });
        await openReportAccess(page);
        const secret = await issueReportCredential(page);
        assert.equal(f.reportCredentialWrites.length, 1);
        assert.deepEqual(f.reportCredentialWrites[0].body, {
          name: "QA spreadsheet",
          expiresInDays: 90,
        });
        assert.equal(
          secret,
          f.reportCredentialSecrets.get(f.reportCredentials[0].id),
        );
        await page.locator("#report-token-copy").click();
        await page.waitForFunction(
          (value) => window.qaCopiedReportToken === value,
          secret,
        );
        assert.equal(
          await page.locator("#report-access-submit").isDisabled(),
          true,
        );
        await noPageOverflow(page, "Report access one-time secret");
        await navigate(page, "team");
        await page.locator("#team-add").waitFor();
        await secretAbsent(page, secret);
        await page.goBack();
        await page.locator("#report-access-create").waitFor();
        await secretAbsent(page, secret);
        await page.reload();
        await page.locator("#report-access-create").waitFor();
        await secretAbsent(page, secret);
        const oldId = f.reportCredentials[0].id;
        await page.locator(`[data-token-rotate="${oldId}"]`).click();
        assert.match(
          await page.locator("#report-access-confirmation").innerText(),
          /QA spreadsheet/,
        );
        await page.locator("#report-access-confirm").click();
        await page.locator("#report-token-secret").waitFor();
        const replacement = await page
          .locator("#report-token-secret")
          .inputValue();
        assert.notEqual(replacement, secret);
        assert.equal(f.reportCredentials[0].active, false);
        assert.equal(f.reportCredentialWrites.length, 2);
        await page.locator("#report-token-dismiss").click();
        await secretAbsent(page, replacement);
        const newId = f.reportCredentials.at(-1).id;
        await page.locator(`[data-token-revoke="${newId}"]`).click();
        assert.match(
          await page.locator("#report-access-confirmation").innerText(),
          /QA spreadsheet/,
        );
        await page.locator("#report-access-cancel").click();
        assert.equal(f.reportCredentialWrites.length, 2);
        await page.locator(`[data-token-revoke="${newId}"]`).click();
        await page.locator("#report-access-confirm").click();
        await page.waitForFunction(
          () => document.querySelector("#report-access-confirmation")?.hidden,
        );
        assert.equal(f.reportCredentials.at(-1).active, false);
        assert.equal(f.reportCredentialWrites.length, 3);
        await noPageOverflow(page, "Report access controls");
        await capture(page, `report-access-${device.name}`);
        const script = await page.request.get(origin + "/rei-reports-sync.gs");
        assert.equal(script.status(), 200);
        const source = await script.text();
        assert.match(source, /REI_API_TOKEN/);
        assert.match(source, /REI_SPREADSHEET_ID/);
        assert.equal(source.includes(secret), false);
        assert.equal(source.includes(replacement), false);
      },
    );
  }
  await scenario(
    "report access retries loading but never duplicates a pending issuance or restores a late secret",
    phone,
    async ({ page, f }) => {
      f.reportCredentialResponses.push(...outage());
      await page.goto(origin + "#page=report-access");
      await page
        .getByText("Fictional report access outage", { exact: false })
        .waitFor();
      await page.locator("#report-access-reload").click();
      await page.locator("#report-access-create").waitFor();
      f.reportCredentialWriteResponses.push({ fail: true });
      await page.locator("#report-access-name").fill("QA retry key");
      await page.locator("#report-access-submit").click();
      await page
        .getByText("Fictional credential save outage", { exact: false })
        .waitFor();
      assert.equal(f.reportCredentialWrites.length, 0);
      assert.equal(
        await page.locator("#report-access-submit").isDisabled(),
        true,
      );
      await page.locator("#report-access-reload").click();
      const hold = deferred();
      f.delayed.set("report-issuance", hold);
      f.reportCredentialWriteResponses.push({ wait: hold });
      const requested = page.waitForRequest(
        (r) =>
          r.method() === "POST" &&
          new URL(r.url()).pathname === "/api/report-access/tokens",
      );
      await page.locator("#report-access-submit").click();
      await requested;
      await page.locator("#report-access-submit").dispatchEvent("click");
      assert.equal(
        f.requests.filter(
          (r) => r.path === "/api/report-access/tokens" && r.method === "POST",
        ).length,
        2,
      );
      await navigate(page, "team");
      await page.locator("#team-add").waitFor();
      const completed = page.waitForResponse(
        (r) =>
          r.request().method() === "POST" &&
          new URL(r.url()).pathname === "/api/report-access/tokens",
      );
      hold.release();
      await completed;
      await renderedFrames(page);
      assert.equal(f.reportCredentialWrites.length, 1);
      const secret = f.reportCredentialSecrets.get(f.reportCredentials[0].id);
      await secretAbsent(page, secret);
      assert.equal(
        await page.locator("#app").getAttribute("data-page"),
        "team",
      );
      await openReportAccess(page);
      await page
        .locator(`[data-token-revoke="${f.reportCredentials[0].id}"]`)
        .waitFor();
      await secretAbsent(page, secret);
      assert.equal(
        await page
          .locator(`[data-token-revoke="${f.reportCredentials[0].id}"]`)
          .count(),
        1,
      );
    },
  );
  await scenario(
    "report access secret is cleared on sign out and a member preview cannot restore the owner page",
    desktop,
    async ({ page, f }) => {
      accessAccount(f);
      await openReportAccess(page);
      const secret = await issueReportCredential(page);
      await page.locator("#sign-out").click();
      await page.locator("#login-screen").waitFor();
      await secretAbsent(page, secret);
      await page
        .locator('#login-form [name="email"]')
        .fill("owner@example.test");
      await page
        .locator('#login-form [name="password"]')
        .fill("FictionalQAOwner123");
      await page.locator('#login-form button[type="submit"]').click();
      await page.locator("#app").waitFor();
      await openTeamAccess(page);
      await page.locator("#access-preview").click();
      await page.locator("#account-preview-banner").waitFor();
      const before = f.requests.length;
      await page.evaluate(() => {
        location.hash = "page=report-access";
      });
      await page.locator("#calendar-grid").waitFor();
      await renderedFrames(page);
      await secretAbsent(page, secret);
      assert.equal(
        f.requests
          .slice(before)
          .filter((r) => r.path.startsWith("/api/report-access")).length,
        0,
      );
      assert.equal(
        await page.locator("#app").getAttribute("data-page"),
        "calendar",
      );
    },
  );
  for (const role of ["reception", "therapist"]) {
    await scenario(
      `report access ${role} cannot open credentials through a remembered link`,
      phone,
      async ({ page, f }) => {
        f.role = role;
        await page.goto(origin + "#page=report-access");
        await page.locator("#calendar-grid").waitFor();
        assert.equal(await page.locator("#report-access-open").count(), 0);
        assert.equal(await page.locator("#report-access-create").count(), 0);
        assert.equal(
          f.requests.filter((r) => r.path.startsWith("/api/report-access"))
            .length,
          0,
        );
        assert.equal(f.reportCredentialWrites.length, 0);
      },
    );
  }
  for (const device of [desktop, phone]) {
    await scenario(
      "team access creates username login and updates role or disables without altering profile",
      device,
      async ({ page, f }) => {
        f.catalogue.therapists[0].email = "contact-only@example.test";
        const profileBefore = structuredClone(f.catalogue.therapists[0]);
        const ownerPasswordBefore = f.accountPasswords.get("qa-owner");
        await openTeamAccess(page);
        assert.equal(await page.locator("#access-role").inputValue(), "none");
        await page.locator("#access-role").selectOption("therapist");
        await page.locator('#access-form [name="name"]').fill("QA Therapist A");
        await page.locator("#access-login").fill("qa.therapist");
        await page.locator("#access-password").fill("FictionalQAMember123");
        await page.locator("#access-save").click();
        await savedAccess(page);
        assert.equal(f.accountWrites.length, 1);
        assert.equal(f.accountWrites[0].body.login, "qa.therapist");
        assert.equal(f.accountWrites[0].body.therapistId, "tA");
        assert.equal(f.accounts.at(-1).role, "therapist");
        assert.deepEqual(f.catalogue.therapists[0], profileBefore);
        assert.equal(f.accountPasswords.get("qa-owner"), ownerPasswordBefore);
        await page.locator("#access-role").selectOption("reception");
        await page.locator("#access-save").click();
        await savedAccess(page);
        assert.equal(f.accounts.at(-1).role, "reception");
        assert.equal(f.accounts.at(-1).therapistId, "tA");
        assert.equal("password" in f.accountWrites.at(-1).body, false);
        await page.locator("#access-role").selectOption("none");
        await page.locator("#access-save").click();
        await savedAccess(page);
        assert.equal(f.accounts.at(-1).active, false);
        assert.equal(f.accountWrites.length, 3);
        assert.equal(
          f.requests.filter(
            (r) =>
              /^\/api\/therapists(?:\/[^/]+)?$/.test(r.path) &&
              r.method !== "GET",
          ).length,
          0,
        );
        assert.deepEqual(f.catalogue.therapists[0], profileBefore);
        await noPageOverflow(page, "Team access editor");
        await page.locator("#drawer-close").click();
        await navigate(page, "users");
        const memberId = f.accounts.at(-1).id;
        await page.locator(`[data-user-edit="${memberId}"]`).click();
        await page.locator("#access-role").waitFor();
        assert.equal(await page.locator("#access-role").inputValue(), "none");
        assert.equal(
          await page.locator("#access-login").inputValue(),
          "qa.therapist",
        );
        assert.equal(await page.locator("#access-profile").inputValue(), "tA");
        await page.locator("#access-close").click();
        await page.locator('[data-user-edit="qa-owner"]').click();
        await page.locator("#access-role").waitFor();
        assert.equal(await page.locator("#access-role").inputValue(), "owner");
        assert.equal(
          await page
            .locator('#access-role option[value="none"]')
            .evaluate((option) => option.disabled),
          true,
        );
        assert.equal(
          await page.locator("#access-login").getAttribute("readonly"),
          "",
        );
        assert.equal(await page.locator("#access-password").isDisabled(), true);
        assert.equal(
          await page.locator("#access-form .password-eye").count(),
          0,
        );
        assert.equal(await page.locator("#access-preview").count(), 0);
        assert.equal(f.accountWrites.length, 3);
        assert.equal(f.accountPasswords.get("qa-owner"), ownerPasswordBefore);
      },
    );
    await scenario(
      "team access preview clears owner data and survives refresh until explicit return",
      device,
      async ({ page, f }) => {
        const account = accessAccount(f);
        f.appointments = [
          {
            ...booking("preview-booking", "tA", "r1", 0),
            note: "PRIVATE_QA_NOTE",
            requestedTherapistId: "tA",
          },
        ];
        await openTeamAccess(page);
        const heldCatalogue = deferred();
        f.delayed.set("held-preview-catalogue", heldCatalogue);
        f.previewCatalogueResponses.push({ wait: heldCatalogue });
        const catalogueRequested = page.waitForRequest(
          (r) => new URL(r.url()).pathname === "/api/catalogue",
        );
        await page.locator("#access-preview").click();
        await catalogueRequested;
        // Old Team details must disappear before the target's catalogue returns.
        assert.equal(await page.locator("#team-form").count(), 0);
        assert.doesNotMatch(
          await page.locator("#page-content").innerText(),
          /contact-only@example.test|PRIVATE_QA_NOTE|Regular bonus|Requested bonus/,
        );
        const catalogueReturned = page.waitForResponse(
          (r) => new URL(r.url()).pathname === "/api/catalogue",
        );
        heldCatalogue.release();
        await catalogueReturned;
        await page.locator("#account-preview-banner").waitFor();
        await previewCalendarDate(page);
        await anonymousPreview(page);
        assert.equal(f.preview.targetId, account.id);
        const afterPreview = f.requests.length;
        await page.reload();
        await page.locator("#account-preview-banner").waitFor();
        await page
          .locator('[data-appointment="preview-booking"]')
          .first()
          .waitFor();
        await anonymousPreview(page);
        await page.evaluate(() => {
          location.hash = "page=users";
        });
        await renderedFrames(page);
        assert.equal(
          await page.locator("#app").getAttribute("data-page"),
          "calendar",
        );
        assert.equal(
          f.requests
            .slice(afterPreview)
            .filter(
              (r) =>
                r.path === "/api/users" || r.path.startsWith("/api/reports/"),
            ).length,
          0,
        );
        await page.locator("#preview-return").click();
        await page.locator("#team-add").waitFor();
        assert.equal(
          await page.locator("#account-preview-banner").isVisible(),
          false,
        );
        assert.equal(f.preview, null);
        await navigate(page, "calendar");
        await previewCalendarDate(page);
        await page
          .locator('[data-appointment="preview-booking"]')
          .first()
          .waitFor();
        assert.match(
          await page.locator("#page-content").innerText(),
          /Fictional QA Client/,
        );
        assert.equal(f.accountWrites.length, 0);
        assert.equal(f.writes.length, 0);
      },
    );
    await scenario(
      "team access username signs in without requiring an email address",
      device,
      async ({ page, f }) => {
        const account = accessAccount(f);
        f.validateLogins = true;
        f.authenticated = false;
        await page.goto(origin);
        await page.locator("#login-screen").waitFor();
        const identity = page.locator('#login-form [name="email"]');
        assert.equal(await identity.getAttribute("type"), "text");
        await identity.fill("QA.THERAPIST");
        await page
          .locator('#login-form [name="password"]')
          .fill("FictionalQAMember123");
        await page.locator('#login-form button[type="submit"]').click();
        await page.locator("#calendar-grid").waitFor();
        assert.equal(f.signedUserId, account.id);
        assert.deepEqual(f.loginAttempts, ["qa.therapist"]);
        assert.equal(
          await page.locator("#signed-role").innerText(),
          "Therapist",
        );
        assert.equal(
          await page.locator("#account-preview-banner").isVisible(),
          false,
        );
        assert.equal(f.accountWrites.length, 0);
      },
    );
  }
  await scenario(
    "team access ignores old drawer responses and selects exact linked account",
    phone,
    async ({ page, f }) => {
      accessAccount(f, { id: "qa-a", login: "qa.alpha" });
      accessAccount(f, {
        id: "qa-b-first",
        name: "QA Therapist B",
        login: "qa.beta",
        therapistId: "tB",
      });
      accessAccount(f, {
        id: "qa-b-second",
        name: "QA Other B",
        login: "qa.beta.second",
        therapistId: "tB",
        role: "reception",
      });
      const held = deferred();
      f.delayed.set("held-team-access", held);
      f.accessResponses.push({ wait: held });
      await page.goto(origin + "#page=team");
      const requestedA = page.waitForRequest(
        (r) => new URL(r.url()).pathname === "/api/therapists/tA/access",
      );
      await page.locator('[data-team="tA"]').click();
      await requestedA;
      await page.locator("#drawer-close").click();
      await page.locator('[data-team="tB"]').click();
      await page.locator("#access-account").waitFor();
      await page.locator("#access-account").selectOption("qa-b-second");
      assert.equal(
        await page.locator("#access-login").inputValue(),
        "qa.beta.second",
      );
      const completedA = page.waitForResponse(
        (r) => new URL(r.url()).pathname === "/api/therapists/tA/access",
      );
      held.release();
      await completedA;
      await renderedFrames(page);
      assert.equal(
        await page.locator("#access-login").inputValue(),
        "qa.beta.second",
      );
      await page.locator("#access-role").selectOption("none");
      await page.locator("#access-save").click();
      await savedAccess(page);
      assert.equal(
        f.accounts.find((a) => a.id === "qa-b-second").active,
        false,
      );
      assert.equal(f.accounts.find((a) => a.id === "qa-b-first").active, true);
      assert.equal(f.accounts.find((a) => a.id === "qa-a").active, true);
      assert.equal(f.accountWrites.length, 1);
      assert.equal(f.accountWrites[0].path, "/api/users/qa-b-second");
    },
  );
  await scenario(
    "team access stale save requires reload and access loading can retry",
    desktop,
    async ({ page, f }) => {
      const account = accessAccount(f);
      f.accessResponses.push(...outage());
      await page.goto(origin + "#page=team");
      await page.locator('[data-team="tA"]').click();
      await page.locator("#access-reload").waitFor();
      assert.match(
        await page.locator("#team-access").innerText(),
        /Fictional access outage/,
      );
      await page.locator("#access-reload").click();
      await page.locator("#access-role").waitFor();
      await page.locator("#access-role").selectOption("reception");
      f.accountWriteFailure = 409;
      account.version++;
      await page.locator("#access-save").click();
      await page.locator("#access-reload").waitFor();
      assert.match(
        await page.locator("#team-access").innerText(),
        /account changed/,
      );
      assert.equal(f.accountWrites.length, 0);
      await page.locator("#access-reload").click();
      await page.locator("#access-role").waitFor();
      assert.equal(
        await page.locator("#access-role").inputValue(),
        "therapist",
      );
      assert.equal(
        f.accounts.find((a) => a.id === account.id).role,
        "therapist",
      );
    },
  );
  await scenario(
    "team access preview failures leave a usable owner return and unavailable preview fails closed",
    phone,
    async ({ page, f }) => {
      const account = accessAccount(f);
      await openTeamAccess(page);
      f.previewFailure = true;
      await page.locator("#access-preview").click();
      await page
        .getByText("Fictional preview start outage", { exact: false })
        .waitFor();
      assert.equal(f.preview, null);
      assert.equal(
        await page.locator("#app").getAttribute("data-page"),
        "team",
      );
      f.previewFailure = false;
      await page.locator("#access-preview").click();
      await page.locator("#calendar-grid").waitFor();
      f.previewExitFailure = true;
      await page.locator("#preview-return").click();
      await page
        .getByText("Fictional preview exit outage", { exact: false })
        .waitFor();
      assert.equal(await page.locator("#preview-return").isEnabled(), true);
      assert.ok(f.preview);
      account.active = false;
      account.version++;
      await page.reload();
      await page.locator("#account-preview-banner").waitFor();
      assert.equal(await page.locator("#calendar-grid").count(), 0);
      assert.equal(await page.locator("#preview-return").isEnabled(), true);
      f.previewExitFailure = false;
      await page.locator("#preview-return").click();
      await page.locator("#team-add").waitFor();
      assert.equal(f.preview, null);
      assert.deepEqual(f.writes, []);
    },
  );
  await scenario(
    "client booking profile keeps lifetime counts across pages, retry and abandoned responses",
    phone,
    async ({ page, f }) => {
      f.clients.push({
        id: "c2",
        name: "Another Fictional Client",
        phone: "+381600000002",
      });
      f.appointments = Array.from({ length: 55 }, (_, index) => ({
        ...booking(
          `profile-${String(index).padStart(2, "0")}`,
          "tA",
          "r1",
          0,
          600 + index * 5,
        ),
        status:
          index < 51
            ? "done"
            : index < 53
              ? "cancelled"
              : index === 53
                ? "no_show"
                : "booked",
      }));
      f.appointments.push({
        ...booking("other-client-booking", "tB", "r2", 0),
        clientId: "c2",
        status: "done",
      });
      await page.goto(origin + "#page=clients");
      await page.locator('[data-profile="c1"]').click();
      await page.locator("#client-bookings-next").waitFor();
      const profile = page.locator("#client-native-bookings");
      const assertLifetime = async () => {
        assert.match(await profile.innerText(), /51 completed visits/);
        assert.match(
          await profile.innerText(),
          /55 bookings · 2 cancelled · 1 no-show\b/,
        );
        assert.doesNotMatch(await profile.innerText(), /RSD|5900|4700/);
      };
      await assertLifetime();
      assert.equal(await profile.locator("[data-client-booking]").count(), 50);
      assert.equal(
        await page.locator("#client-bookings-prev").isDisabled(),
        true,
      );
      await page.locator("#client-bookings-next").click();
      await page.locator("#client-bookings-next:disabled").waitFor();
      await page.waitForFunction(() =>
        document
          .querySelector("#client-native-bookings")
          ?.textContent.includes("Page 2 of 2"),
      );
      assert.equal(await profile.locator("[data-client-booking]").count(), 5);
      await assertLifetime();
      await page.locator("#client-bookings-prev").click();
      await page.waitForFunction(() =>
        document
          .querySelector("#client-native-bookings")
          ?.textContent.includes("Page 1 of 2"),
      );
      f.clientProfileResponses.push(...outage());
      await page.locator("#client-bookings-next").click();
      await page.locator("#client-bookings-retry").waitFor();
      assert.match(
        await page.locator("#client-bookings-error").innerText(),
        /booking-history outage/,
      );
      assert.equal(await profile.locator("[data-client-booking]").count(), 50);
      await assertLifetime();
      await page.locator("#client-bookings-retry").click();
      await page.waitForFunction(() =>
        document
          .querySelector("#client-native-bookings")
          ?.textContent.includes("Page 2 of 2"),
      );
      assert.equal(await profile.locator("[data-client-booking]").count(), 5);
      await page.locator("#client-bookings-prev").click();
      await page.waitForFunction(() =>
        document
          .querySelector("#client-native-bookings")
          ?.textContent.includes("Page 1 of 2"),
      );

      const held = deferred();
      f.delayed.set("abandoned-client-bookings", held);
      f.clientProfileResponses.push({ wait: held });
      const pendingRequest = page.waitForRequest((request) => {
        const url = new URL(request.url());
        return (
          url.pathname === "/api/clients/c1" &&
          url.searchParams.get("appointments_page") === "1"
        );
      });
      await page.locator("#client-bookings-next").click();
      const request = await pendingRequest;
      await page.locator("#client-native-bookings[aria-busy=true]").waitFor();
      await page.locator("#drawer-close").click();
      await page.locator('[data-profile="c2"]').click();
      await page
        .locator('[data-client-booking="other-client-booking"]')
        .waitFor();
      const pendingResponse = page.waitForResponse(
        (response) => response.request() === request,
      );
      held.release();
      await pendingResponse;
      await renderedFrames(page);
      assert.equal(
        await page.locator("#drawer-title").innerText(),
        "Another Fictional Client",
      );
      assert.equal(await profile.locator("[data-client-booking]").count(), 1);
      assert.match(await profile.innerText(), /1 completed visit/);
      assert.equal(await page.locator("#client-bookings-next").count(), 0);
      assert.deepEqual(f.writes, []);
    },
  );
  for (const device of [desktop, phone])
    await scenario(
      "a routine refresh without news leaves the calendar and its open menu alone",
      device,
      async ({ page, f, open }) => {
        f.appointments = [booking("visit", "tA", "r1", 0, 600, 60)];
        await open();
        const card = page.locator('[data-appointment="visit"]').first(),
          menu = page.locator("#calendar-slot-menu"),
          drawnAgain = () =>
            card.evaluate((el) => {
              const again = !el.dataset.seen;
              el.dataset.seen = "yes";
              return again;
            }),
          routine = async () => {
            const answered = page.waitForResponse((r) =>
              r.url().includes("/api/appointments?from="),
            );
            await page.evaluate(() => dispatchEvent(new Event("focus")));
            await answered;
            await renderedFrames(page);
          };
        const column = await page
            .locator('[data-resource="r1"]')
            .first()
            .boundingBox(),
          below = await card.boundingBox(),
          point = {
            x: column.x + column.width / 2,
            y: below.y + below.height + 40,
          };
        if (device.mobile) await page.touchscreen.tap(point.x, point.y);
        else await page.mouse.click(point.x, point.y);
        await menu.waitFor();
        await drawnAgain();
        await routine();
        assert.equal(await menu.isVisible(), true, "The open menu stays");
        assert.equal(await drawnAgain(), false, "Nothing is drawn again");

        // News from another device is drawn, and so is the start of a new day.
        f.appointments.push(booking("news", "tB", "r2", 0, 660));
        await routine();
        await page.locator('[data-appointment="news"]').first().waitFor();
        assert.equal(await drawnAgain(), true);
        await routine();
        assert.equal(await drawnAgain(), false);
        await page.clock.setFixedTime(new Date("2026-10-02T08:00:00Z"));
        await routine();
        assert.equal(await drawnAgain(), true, "The day is now a past day");
      },
    );
  for (const device of [desktop, phone])
    await scenario(
      "a saved client keeps the calendar, the booking behind it and the search",
      device,
      async ({ page, f, open }) => {
        const client = f.clients[0],
          original = client.name;
        f.appointments = [booking("visit", "tA", "r1", 0)];
        await page.route("**/api/clients/c1", (route) => {
          if (route.request().method() !== "PUT") return route.fallback();
          Object.assign(client, route.request().postDataJSON());
          f.appointments[0].clientName = client.name;
          return route.fulfill({ json: { id: client.id } });
        });
        const title = page.locator("#drawer-title"),
          card = page.locator('[data-appointment="visit"]').first(),
          rename = async (name) => {
            await page.locator("#profile-edit").click();
            await page.locator('#client-form [name="name"]').fill(name);
            await page.locator("#form-save").click();
            await title.filter({ hasText: name }).waitFor();
            await page
              .locator("#toast")
              .filter({ hasText: "Client saved." })
              .waitFor();
          };
        await open();
        await card.click();
        await page.locator("#appointment-summary-client").click();
        await rename("QA Renamed Client");
        assert.equal(
          await page.locator("#app").getAttribute("data-page"),
          "calendar",
          "Saving a client never leaves the calendar",
        );

        // Cancel leads back to the profile, and the profile to its booking.
        await page.locator("#profile-edit").click();
        await page.locator("#form-cancel").click();
        await page.locator("#profile-back").click();
        await page.locator("#appointment-summary-client").waitFor();
        assert.match(
          await page.locator("#drawer").innerText(),
          /QA Renamed Client/,
        );
        await page.locator("#drawer-close").click();
        await card.filter({ hasText: "QA Renamed Client" }).waitFor();

        // On the client list the search and the place in it stay.
        await navigate(page, "clients");
        const search = page.locator("#client-search"),
          row = page.locator('[data-profile="c1"]');
        await search.fill("Renamed");
        await row.click();
        await rename(original);
        assert.equal(await search.inputValue(), "Renamed");
        await page
          .locator("#client-results")
          .filter({ hasText: original })
          .waitFor();
        await page.locator("#drawer-close").click();
        assert.equal(
          await row.evaluate((el) => el === document.activeElement),
          true,
          "Keyboard focus returns to the same client",
        );
      },
    );
  for (const device of [desktop, phone])
    await scenario(
      "one tap changes a status, Undo takes it back and a cancelled booking can be restored",
      device,
      async ({ page, f, open }) => {
        f.appointments = [booking("visit", "tA", "r1", 0)];
        await page.clock.setFixedTime(new Date(date + "T10:30:00Z"));
        await open();
        const card = page.locator('[data-appointment="visit"]').first();
        const undo = page.locator("#toast .toast-action");
        const notice = (text) =>
          page.locator("#toast").filter({ hasText: text }).waitFor();
        const statuses = () => f.writes.map(({ body }) => body.status);
        const mark = async (status) => {
          await page.locator(`[data-booking-status="${status}"]`).click();
        };

        await card.click();
        await mark("cancelled");
        await notice("Appointment cancelled.");
        assert.equal(await page.locator("#drawer").isVisible(), false);
        assert.equal(
          await page.locator('[data-appointment="visit"]').count(),
          0,
        );
        await undo.click();
        await notice("Booking restored.");
        await card.waitFor();
        assert.deepEqual(statuses(), ["cancelled", "booked"]);

        // From a client's profile the message waits for the reloaded profile.
        await navigate(page, "clients");
        await page.locator('[data-profile="c1"]').click();
        await page.locator('[data-client-booking="visit"]').click();
        await mark("no_show");
        const profile = page.locator("#client-native-bookings");
        await profile.filter({ hasText: "1 no-show" }).waitFor();
        await undo.waitFor();
        await renderedFrames(page);
        await capture(page, `${device.name}-status-undo`);
        await undo.click();
        await notice("Booking restored.");
        await profile.filter({ hasText: "0 no-shows" }).waitFor();
        assert.deepEqual(statuses().slice(2), ["no_show", "booked"]);
        await page.locator("#drawer-close").click();

        // Without Undo the booking comes back from the list of the day.
        f.appointments[0].status = "cancelled";
        await navigate(page, "calendar");
        await page.locator("#calendar-scroll").waitFor();
        if (device.mobile) {
          await page.locator("#calendar-view-options").click();
          await page.locator("#mobile-calendar-released").click();
        } else await page.locator("#calendar-released").click();
        await page.locator('[data-released-booking="visit"]').click();
        await page.locator("#appointment-summary-restore").click();
        const form = page.locator("#booking-status-form");
        await form.locator('[name="status"]').selectOption("confirmed");
        await noPageOverflow(page);
        await capture(page, `${device.name}-restore-booking`);
        await page
          .locator("#drawer-footer")
          .getByRole("button", { name: "Restore booking" })
          .click();
        await notice("Booking restored.");
        await card.waitFor();
        assert.equal(statuses().at(-1), "confirmed");
        assert.equal(f.writes.length, 5);
      },
    );
  for (const device of [desktop, phone])
    await scenario(
      "an ended session keeps the open form, its text and its place",
      device,
      async ({ page, f, open }) => {
        f.appointments = [booking("visit", "tA", "r1", 0, 960)];
        await open();
        const scroll = page.locator("#calendar-scroll"),
          card = page.locator('[data-appointment="visit"]').first();
        await card.click();
        await page.locator("#appointment-summary-edit").click();
        const note = control(page, "note");
        await note.fill("Fictional note typed before the session ended");
        const place = await scroll.evaluate((element) => element.scrollTop);
        assert.ok(place > 0);
        // Requests that were under way report the ended session as well.
        f.authenticated = false;
        await page.evaluate(() => {
          window.dispatchEvent(new Event("focus"));
        });
        await page.locator("#login-screen").waitFor();
        await page
          .locator("#login-error")
          .filter({ hasText: "to return to your form" })
          .waitFor();
        await page.waitForTimeout(400);
        assert.equal(await page.locator("#appointment-hover").count(), 1);
        assert.equal(
          await page.locator("#appointment-hover").isVisible(),
          false,
          "No booking details over the sign-in form",
        );
        assert.equal(await page.locator("#appointment-form").count(), 0);
        await page
          .locator('#login-form [name="email"]')
          .fill("owner@example.test");
        await page
          .locator('#login-form [name="password"]')
          .fill("FictionalQAOwner123");
        await page.locator('#login-form button[type="submit"]').click();
        await note.waitFor();
        assert.equal(
          await note.inputValue(),
          "Fictional note typed before the session ended",
        );
        assert.equal(
          await scroll.evaluate((element) => element.scrollTop),
          place,
        );
        await page.locator("#form-save").click();
        await page
          .locator("#toast")
          .filter({ hasText: "Appointment saved." })
          .waitFor();
        assert.equal(f.writes.length, 1);
        assert.equal(
          f.writes[0].body.note,
          "Fictional note typed before the session ended",
        );
      },
    );
  for (const device of [desktop, phone])
    await scenario(
      "a form kept by reception does not come back once the account is Starred only",
      device,
      async ({ page, f, open }) => {
        f.role = "reception";
        f.appointments = [
          { ...booking("marked", "tA", "r1", 0, 960), starred: true },
          booking("visit", "tB", "r2", 0, 960),
        ];
        await open();
        const cards = page.locator("[data-appointment]");
        await page.locator('[data-appointment="visit"]').first().click();
        await page.locator("#appointment-summary-edit").click();
        await control(page, "note").fill("Fictional note");
        // The owner gives the account another kind, which ends its session.
        f.authenticated = false;
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await page
          .locator("#login-error")
          .filter({ hasText: "to return to your form" })
          .waitFor();
        starredSession(f);
        await page
          .locator('#login-form [name="email"]')
          .fill("reception@example.test");
        await page
          .locator('#login-form [name="password"]')
          .fill("FictionalQAReception123");
        await page.locator('#login-form button[type="submit"]').click();
        await page.locator('[data-appointment="marked"]').first().waitFor();
        assert.equal(await page.locator("#drawer").isVisible(), false);
        assert.deepEqual(
          await cards.evaluateAll((all) => [
            ...new Set(all.map((el) => el.dataset.appointment)),
          ]),
          ["marked"],
        );
        assert.deepEqual(f.writes, []);
      },
    );
  await scenario(
    "date, time and month fields keep to their place on an iPhone",
    phone,
    async ({ page, open }) => {
      await open();
      await add(page);
      // Only Safari on a phone gives such a field a width of its own. Nothing of
      // that shows here, but the rule that prevents it does.
      assert.deepEqual(
        await page.evaluate(() => {
          const month = document.createElement("input");
          month.type = "month";
          document.querySelector("#appointment-form").append(month);
          return ["date", "time", "month"].map((type) =>
            [...document.querySelectorAll(`input[type="${type}"]`)].every(
              (field) => getComputedStyle(field).appearance === "none",
            ),
          );
        }),
        [true, true, true],
      );
    },
  );
  for (const device of [desktop, phone])
    await scenario(
      "a button that the app itself moves to has a frame only after a key",
      device,
      async ({ page, f, open }) => {
        f.appointments.push(booking("framed", "tA", "r1", 0, 1200));
        await open();
        // After a touch Chrome draws no frame here, but Safari does. A real key,
        // followed by a touch that only the page hears of, brings Chrome to the same.
        const touch = (button) =>
            button.evaluate((element) => {
              const box = element.getBoundingClientRect(),
                place = {
                  bubbles: true,
                  clientX: box.x + box.width / 2,
                  clientY: Math.max(box.y, 0) + 300,
                };
              element.dispatchEvent(new PointerEvent("pointerdown", place));
              element.dispatchEvent(new MouseEvent("click", place));
            }),
          // Where the focus is, whether the browser would frame it, whether it does.
          focus = () =>
            page.evaluate(() => {
              const at = document.activeElement,
                { outlineStyle, outlineWidth } = getComputedStyle(at);
              return [
                at.id,
                at.matches(":focus-visible"),
                outlineStyle !== "none" && outlineWidth !== "0px",
              ];
            }),
          drawer = page.locator("#drawer"),
          opener = device.mobile ? "mobile-add" : "appointment-add",
          button = page.locator("#" + opener);
        await button.focus();
        await page.keyboard.press("ArrowLeft");
        assert.deepEqual(await focus(), [opener, true, true]);
        await touch(button);
        await drawer.waitFor();
        assert.deepEqual(await focus(), ["drawer-close", true, false]);
        await touch(page.locator("#drawer-close"));
        await drawer.waitFor({ state: "hidden" });
        assert.deepEqual(await focus(), [opener, true, false]);

        await page.keyboard.press("Enter");
        await drawer.waitFor();
        assert.deepEqual(await focus(), ["drawer-close", true, true]);
        await page.keyboard.press("Escape");
        await drawer.waitFor({ state: "hidden" });
        assert.deepEqual(await focus(), [opener, true, true]);

        // Nor does the first choice beside an empty time look chosen already.
        const menu = page.locator("#calendar-slot-menu"),
          colours = () =>
            page.evaluate(() =>
              ["calendar-slot-add", "calendar-slot-add-block"].map(
                (id) =>
                  getComputedStyle(document.getElementById(id)).backgroundColor,
              ),
            );
        await touch(page.locator(".calendar-column").first());
        await menu.waitFor();
        assert.deepEqual(await focus(), ["calendar-slot-add", true, false]);
        const [first, second] = await colours();
        assert.equal(first, second);
        await page.keyboard.press("Tab");
        assert.deepEqual(await focus(), [
          "calendar-slot-add-block",
          true,
          true,
        ]);
        assert.notDeepEqual(await colours(), [first, second]);
        await page.keyboard.press("Escape");
        await menu.waitFor({ state: "hidden" });

        // A booking whose details were closed looks like the others.
        const card = page.locator("#calendar-body [data-appointment]").first(),
          cardLook = () =>
            card.evaluate((element) => {
              for (const change of element.getAnimations()) change.finish();
              const { outlineStyle, boxShadow } = getComputedStyle(element);
              return [outlineStyle, boxShadow];
            }),
          plain = await cardLook();
        assert.equal(plain[0], "none");
        await card.focus();
        await page.keyboard.press("Shift+Tab");
        await page.keyboard.press("Tab");
        const chosen = await cardLook();
        assert.equal(chosen[0], "solid");
        assert.notEqual(chosen[1], plain[1]);
        await page.evaluate(() =>
          document.body.dispatchEvent(
            new PointerEvent("pointerdown", { bubbles: true }),
          ),
        );
        assert.deepEqual(await cardLook(), plain);

        // A field for text keeps its frame: it shows where the letters go.
        await touch(button);
        if (device.mobile) await touch(page.locator("#mobile-add-appointment"));
        const search = page.locator("#booking-client-search");
        await search.waitFor();
        await search.focus();
        assert.deepEqual(await focus(), ["booking-client-search", true, true]);
      },
    );
  for (const device of [desktop, phone])
    await scenario(
      "a page from before a release opens itself again once nobody uses it, where it was",
      device,
      async ({ page, f, open }) => {
        const mode = device.mobile ? "therapists" : "rooms",
          at = clockOf(page);
        await open();
        await selectMode(page, mode);
        await mark(page);
        const before = f.opened,
          address = page.url();
        await at(0);
        await look(page);
        await at(4000);
        await look(page);
        assert.equal(f.opened, before, "The same version stays");

        release(f, "99.0.0");
        await look(page);
        await at(4059);
        await look(page);
        assert.equal(f.opened, before, "A release needs a minute to arrive");
        await at(4070);
        await page.keyboard.press("Shift");
        await at(4089);
        await look(page);
        assert.equal(f.opened, before, "Somebody is just using the page");
        await at(4090);
        await look(page);
        await openedAgain(page);
        assert.equal(f.opened, before + 1);
        assert.equal(page.url(), address);
        assert.equal(await shownMode(page), mode);
        assert.equal(await page.locator("#calendar-date").inputValue(), date);

        await mark(page);
        await at(9000);
        await look(page);
        assert.equal(f.opened, before + 1, "The new page stays");
      },
    );
  for (const device of [desktop, phone])
    await scenario(
      "a page from before a release keeps whatever a refresh would lose",
      device,
      async ({ page, f, open }) => {
        let now = 0;
        const at = clockOf(page),
          { mobile } = device,
          note = control(page, "note"),
          close = async () => {
            await page.locator("#drawer-close").click();
            await page.locator("#drawer").waitFor({ state: "hidden" });
          };
        f.appointments = [booking("visit", "tA", "r1", 0, 600)];
        await mockEmptyGiftVoucherRegister(page);
        await open();
        await mark(page);
        const before = f.opened;
        await at(0);
        release(f, "99.0.0");
        await look(page);
        const stays = async (what) => {
          // Hours later, and nobody has touched the page in between.
          await at((now += 7200));
          await look(page);
          assert.equal(f.opened, before, what);
        };

        await add(page);
        await note.fill("Fictional note of an open form");
        await stays("An open form");
        assert.equal(await note.inputValue(), "Fictional note of an open form");
        await close();

        if (mobile) {
          await longPress(page, page.locator('[data-appointment="visit"]'));
          await stays("A move in the calendar");
          await page
            .locator("#calendar-reschedule-bar")
            .getByRole("button", { name: "Cancel" })
            .click();
        }

        const hold = deferred();
        f.delayed.set(nextDate, hold);
        await page.locator("#calendar-next").click();
        await stays("A day that is still on its way");
        hold.release();
        f.delayed.delete(nextDate);

        await page.evaluate(() => {
          document.querySelector("#toast").hidden = false;
        });
        await stays("A message that may offer Undo");
        await page.evaluate(() => {
          document.querySelector("#toast").hidden = true;
        });

        await navigate(page, "clients");
        const search = page.locator("#client-search");
        await search.fill("Fictional");
        await stays("A search");
        assert.equal(await search.inputValue(), "Fictional");

        await navigate(page, "sales");
        await page.locator("#new-sale").click();
        await page.locator("#complete-sale").waitFor();
        await stays("A sale");

        await page.evaluate(() => (location.hash = "#page=client-transfer"));
        await page.locator("#transfer-csv").waitFor();
        await stays("An import");

        // With nothing left to lose the release opens, hours later or not.
        await navigate(page, "calendar");
        await page.locator("#calendar-headers > [data-kind]").first().waitFor();
        await at((now += 20));
        await look(page);
        await openedAgain(page);
        assert.equal(f.opened, before + 1);
        assert.deepEqual(f.writes, []);
      },
    );
  await scenario(
    "a page from before a release that comes back into view opens again at once, if nobody touches it first",
    phone,
    async ({ page, f, open }) => {
      const at = clockOf(page),
        // A phone stops a page that is not on the screen.
        inView = (visible, touched = false) =>
          page.evaluate(
            ([visible, touched]) => {
              Object.defineProperty(document, "hidden", {
                configurable: true,
                get: () => !visible,
              });
              document.dispatchEvent(new Event("visibilitychange"));
              if (touched) window.dispatchEvent(new Event("pointerdown"));
            },
            [visible, touched],
          );
      await open();
      await mark(page);
      const before = f.opened;
      await at(0);
      await page.keyboard.press("Shift");
      await inView(false);
      release(f, "99.0.0");
      await at(3600);
      await inView(true);
      await openedAgain(page);
      assert.equal(f.opened, before + 1);

      await mark(page);
      await inView(false);
      release(f, "99.0.1");
      await at(7200);
      const answer = sessionAnswer(page);
      await inView(true, true);
      await answer;
      await page.waitForTimeout(150);
      assert.equal(f.opened, before + 1, "Somebody has begun to use it");
      await at(7260);
      await look(page);
      await openedAgain(page);
      assert.equal(f.opened, before + 2);
    },
  );
  for (const device of [desktop, phone])
    await scenario(
      "an earlier page that the browser brings back opens once more, and not over and over",
      device,
      async ({ page, f }) => {
        const at = clockOf(page),
          calendar = `${origin}/#page=calendar&date=${date}`,
          drawn = () =>
            page.locator("#calendar-headers > [data-kind]").first().waitFor();
        await at(0);
        release(f, "99.0.0");
        await page.goto(calendar, { waitUntil: "commit" });
        await drawn();
        assert.equal(
          f.opened,
          1,
          "The files of the release need no second look",
        );

        // The browser hands out the files from before the next release.
        f.serverVersion = "99.0.1";
        await page.goto(`${origin}/?earlier#page=calendar&date=${date}`, {
          waitUntil: "commit",
        });
        await drawn();
        assert.equal(f.opened, 3);
        await mark(page);
        await at(599);
        await look(page);
        assert.equal(f.opened, 3);
        f.filesVersion = "99.0.1";
        await at(600);
        await look(page);
        await openedAgain(page);
        assert.equal(f.opened, 4);
        await mark(page);
        await at(5000);
        await look(page);
        assert.equal(f.opened, 4);
      },
    );
  await scenario(
    "signing in opens the release, but a form that waits for the sign-in comes first",
    phone,
    async ({ page, f, open }) => {
      const at = clockOf(page),
        note = control(page, "note");
      f.authenticated = false;
      await page.goto(`${origin}/#page=calendar&date=${date}`);
      await page.locator("#login-form").waitFor();
      await mark(page);
      await at(0);
      release(f, "99.0.0");
      await signIn(page);
      await openedAgain(page);
      assert.equal(f.opened, 2);
      assert.equal(f.loginAttempts.length, 1);
      assert.equal(await page.locator("#calendar-date").inputValue(), date);

      await mark(page);
      await add(page);
      await note.fill("Fictional note before the session ended");
      f.authenticated = false;
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await page
        .locator("#login-error")
        .filter({ hasText: "to return to your form" })
        .waitFor();
      release(f, "99.0.1");
      await at(3600);
      await signIn(page);
      await note.waitFor();
      assert.equal(
        await note.inputValue(),
        "Fictional note before the session ended",
      );
      await page.waitForTimeout(150);
      assert.equal(f.opened, 2);
    },
  );
  await scenario(
    "booking details follow what was saved from the profile, by someone else or without a reload",
    desktop,
    async ({ page, f, open }) => {
      f.appointments = [
        booking("visit", "tA", "r1", 0),
        booking("yesterday", "tB", "r2", 0, 600, 60, "2026-09-30"),
      ];
      await page.clock.setFixedTime(new Date(date + "T10:30:00Z"));
      await open();
      const card = page.locator('[data-appointment="visit"]').first(),
        toast = page.locator("#toast"),
        undo = toast.locator(".toast-action"),
        status = page.locator(".appointment-status"),
        mark = (name) =>
          page.locator(`[data-booking-status="${name}"]`).click();

      // Actions stay in place while tags and the staff alert arrive.
      const alert = deferred();
      f.delayed.set("tags:visit", alert);
      await card.click();
      const edit = page.locator("#appointment-summary-edit"),
        before = await edit.boundingBox();
      alert.release();
      await page.locator("#summary-tags .hint").waitFor({ state: "detached" });
      assert.deepEqual(await edit.boundingBox(), before);

      // Back from the client's profile, where the booking was completed.
      await page.locator("#appointment-summary-client").click();
      await page.locator('[data-client-booking="visit"]').click();
      await mark("done");
      await toast.filter({ hasText: "Appointment completed." }).waitFor();
      await page.locator("#profile-back").click();
      await status.filter({ hasText: "Completed" }).waitFor();
      await mark("no_show");
      await toast.filter({ hasText: "marked as no-show" }).waitFor();
      assert.deepEqual(
        f.writes.map(({ body }) => [body.status, body.version]),
        [
          ["done", 1],
          ["no_show", 2],
        ],
      );
      await undo.click();
      await toast.filter({ hasText: "Booking restored." }).waitFor();

      // Someone else saved the booking first.
      await card.click();
      Object.assign(f.appointments[0], { status: "booked", version: 9 });
      f.failNextWrite = true;
      await mark("cancelled");
      await page
        .locator("#form-error")
        .filter({ hasText: "changed a moment ago" })
        .waitFor();
      await status.filter({ hasText: "Booked" }).waitFor();
      await mark("cancelled");
      await toast.filter({ hasText: "Appointment cancelled." }).waitFor();
      assert.equal(f.writes.at(-1).body.version, 9);
      await undo.click();
      await toast.filter({ hasText: "Booking restored." }).waitFor();

      // The keyboard stays on the booking.
      const press = async (locator) => {
        await locator.focus();
        await page.keyboard.press("Enter");
      };
      await press(card);
      await press(page.locator('[data-booking-status="done"]'));
      await toast.filter({ hasText: "Appointment completed." }).waitFor();
      assert.equal(
        await page.evaluate(() => document.activeElement.dataset.appointment),
        "visit",
      );

      // The change is saved although the calendar cannot load again.
      await press(card);
      await page.locator('[data-booking-status="confirmed"]').waitFor();
      f.failDates.add(date);
      await press(page.locator('[data-booking-status="confirmed"]'));
      await toast
        .filter({
          hasText: "Appointment confirmed. Refresh the calendar to see it.",
        })
        .waitFor();
      f.failDates.delete(date);
      await undo.click();
      await toast.filter({ hasText: "Change undone." }).waitFor();
      assert.equal(f.appointments[0].status, "done");

      // An earlier day works the same way: one tap, and Undo takes it back.
      const yesterday = page.locator('[data-appointment="yesterday"]').first(),
        saved = () => f.appointments.find(({ id }) => id === "yesterday");
      await page.locator("#calendar-prev").click();
      await yesterday.click();
      await mark("no_show");
      await toast.filter({ hasText: "marked as no-show" }).waitFor();
      await undo.click();
      await toast.filter({ hasText: "Booking restored." }).waitFor();
      await yesterday.click();
      await edit.click();
      await control(page, "status").selectOption("cancelled");
      await page.locator("#form-save").click();
      await toast.filter({ hasText: "Appointment cancelled." }).waitFor();
      assert.equal(saved().status, "cancelled");
      await undo.click();
      await toast.filter({ hasText: "Booking restored." }).waitFor();
      assert.equal(saved().status, "booked");
    },
  );
  await scenario(
    "Recent sales aligns every day along the date axis",
    desktop,
    async ({ page, f }) => {
      const missing = 12;
      const days = Array.from({ length: 30 }, (_, index) => ({
        date: new Date(Date.UTC(2026, 10, 24 + index))
          .toISOString()
          .slice(0, 10),
        voucher: {
          count: 1,
          originalCents: 200000 + index * 1000,
          netCents: index === missing ? 0 : 200000 + index * 1000,
          knownNetRows: Number(index !== missing),
          unknownNetRows: Number(index === missing),
        },
        appointmentsCents: index === missing ? null : 400000 + index * 2000,
        appointmentCount: 1,
      }));
      f.voucherReport = {
        from: days[0].date,
        to: days.at(-1).date,
        totals: {
          count: days.length,
          originalCents: days.reduce(
            (sum, day) => sum + day.voucher.originalCents,
            0,
          ),
          netCents: days.reduce((sum, day) => sum + day.voucher.netCents, 0),
          refundCents: 0,
          voidCents: 0,
          knownNetRows: days.length - 1,
          unknownNetRows: 1,
        },
        days,
      };
      await page.goto(origin + "#page=dashboard");
      const labels = page.locator(".recent-sales-x-labels time");
      await labels.last().waitFor();
      const aligned = await labels.evaluateAll((dates) => {
        const points = [...document.querySelectorAll(".recent-sales-day")];
        const center = (element) => {
          const box = element.getBoundingClientRect();
          return box.x + box.width / 2;
        };
        return {
          dates: dates.map((date) => date.dateTime),
          centers: dates.map((date, index) =>
            Math.abs(center(date) - center(points[index])),
          ),
          count: points.length,
        };
      });
      assert.equal(aligned.count, days.length);
      assert.deepEqual(
        aligned.dates,
        days.map((day) => day.date),
      );
      assert.ok(aligned.centers.every((difference) => difference < 1));
      const painted = await page.locator(".recent-sales-line").evaluate(
        (canvas, { missing, total }) => {
          const ctx = canvas.getContext("2d");
          const styles = getComputedStyle(canvas);
          const colors = ["--sales-voucher", "--sales-treatment"].map(
            (property) => {
              ctx.fillStyle = styles.getPropertyValue(property).trim();
              const hex = ctx.fillStyle.slice(1);
              return [0, 2, 4].map((index) =>
                parseInt(hex.slice(index, index + 2), 16),
              );
            },
          );
          return [missing - 1, missing, missing + 1].map((index) => {
            const x = Math.floor(((index + 0.5) * canvas.width) / total);
            const pixels = ctx.getImageData(x, 0, 1, canvas.height).data;
            return colors.map((rgb) =>
              pixels.some(
                (_, index) =>
                  index % 4 === 0 &&
                  pixels[index + 3] > 0 &&
                  rgb.every(
                    (channel, offset) => pixels[index + offset] === channel,
                  ),
              ),
            );
          });
        },
        { missing, total: days.length },
      );
      assert.deepEqual(
        painted,
        [
          [true, true],
          [true, false],
          [true, true],
        ],
        "The paid voucher line is present; the unavailable treatment line has a gap",
      );
      await page.locator(`.recent-sales-day[data-day="${missing}"]`).hover();
      const tooltip = page.locator(".recent-sales-tooltip");
      await tooltip.waitFor();
      assert.equal(
        await tooltip.locator("time").getAttribute("datetime"),
        days[missing].date,
      );
      assert.match(await tooltip.innerText(), /Unavailable/);
      assert.deepEqual(f.writes, []);
    },
  );
  for (const device of [desktop, phone]) {
    await scenario(
      "Recent sales plots paid amounts for mixed and fully known net days",
      device,
      async ({ page, f }) => {
        const days = [
          {
            date: "2026-12-06",
            count: 1,
            originalCents: 1240000,
            netCents: 1000000,
            knownNetRows: 1,
            unknownNetRows: 0,
          },
          {
            date: "2026-12-07",
            count: 23,
            originalCents: 6890000,
            netCents: 400000,
            knownNetRows: 1,
            unknownNetRows: 22,
          },
        ].map(({ date, ...voucher }) => ({
          date,
          voucher,
          appointmentsCents: null,
          appointmentCount: 0,
        }));
        f.voucherReport = {
          from: days[0].date,
          to: days[1].date,
          totals: {
            count: 24,
            originalCents: 8130000,
            netCents: 1400000,
            refundCents: 290000,
            voidCents: 0,
            knownNetRows: 2,
            unknownNetRows: 22,
          },
          days,
        };
        await page.goto(origin + "#page=dashboard");
        const grossLabel = "Voucher sales before adjustments";
        const summary = page.locator(".recent-sales-net");
        await summary.waitFor();
        assert.equal(await summary.locator("span").innerText(), grossLabel);
        assert.match(
          await summary.locator("strong").innerText(),
          /^RSD\s+81,300$/,
        );
        assert.match(
          await summary.innerText(),
          /Known net voucher sales\s*·\s*RSD\s+14,000/,
        );
        assert.match(
          await summary.innerText(),
          /22 vouchers have unavailable adjustments/,
        );
        assert.equal(
          await page.locator(".recent-sales-voucher-key").innerText(),
          grossLabel,
        );
        assert.match(
          await page.locator(".recent-sales-ticks span").first().innerText(),
          /RSD\s+80,000/,
        );

        const mixed = page.locator('.recent-sales-day[data-day="1"]');
        await mixed.click();
        const detail = page.locator(
          ".recent-sales-readout .recent-sales-voucher-detail",
        );
        assert.equal(await detail.locator("span").innerText(), grossLabel);
        assert.match(
          await detail.locator("strong").innerText(),
          /^RSD\s+68,900$/,
        );
        assert.match(
          await detail.locator("small").innerText(),
          /Known net voucher sales\s*·\s*RSD\s+4,000/,
        );
        assert.match(
          await mixed.getAttribute("aria-label"),
          /RSD\s+68,900.*RSD\s+4,000/,
        );
        assert.equal(await mixed.getAttribute("data-missing"), null);
        const plotted = await page
          .locator(".recent-sales-line")
          .evaluate((canvas) => {
            const ctx = canvas.getContext("2d");
            const inset = parseFloat(
              getComputedStyle(canvas).getPropertyValue("--sales-inset"),
            );
            const ratio = canvas.height / canvas.clientHeight;
            const y = Math.floor(
              (inset +
                (canvas.clientHeight - 2 * inset) * (1 - 68900 / 80000)) *
                ratio,
            );
            const x = Math.floor(canvas.width * 0.75);
            return ctx
              .getImageData(x, Math.max(0, y - 3), 1, 7)
              .data.some((value, i) => i % 4 === 3 && value > 0);
          });
        assert.equal(
          plotted,
          true,
          "The Dec 7 point is drawn at the paid amount, above the known net subtotal",
        );

        await page.locator('.recent-sales-day[data-day="0"]').click();
        assert.equal(await detail.locator("span").innerText(), grossLabel);
        assert.match(
          await detail.locator("strong").innerText(),
          /^RSD\s+12,400$/,
        );
        assert.match(
          await detail.locator("small").innerText(),
          /^Net voucher sales\s*·\s*RSD\s+10,000$/,
        );

        f.voucherReport = {
          from: days[0].date,
          to: days[0].date,
          totals: { ...days[0].voucher, refundCents: 240000, voidCents: 0 },
          days: [days[0]],
        };
        await page.reload();
        await summary.waitFor();
        assert.equal(await summary.locator("span").innerText(), grossLabel);
        assert.match(
          await summary.locator("strong").innerText(),
          /^RSD\s+12,400$/,
        );
        assert.match(
          await summary.innerText(),
          /Net voucher sales\s*·\s*RSD\s+10,000/,
        );
        assert.deepEqual(f.writes, []);
      },
    );
  }
  for (const device of [desktop, phone]) {
    await scenario(
      "daily sales tables keep a day whose sales were all voided and leave out empty days",
      device,
      async ({ page, f }) => {
        const none = {
            count: 0,
            originalCents: 0,
            refundCents: 0,
            voidCents: 0,
            netCents: 0,
            knownNetRows: 0,
            unknownNetRows: 0,
          },
          voided = {
            ...none,
            originalCents: 470000,
            voidCents: 470000,
            knownNetRows: 1,
          };
        f.voucherReport = {
          from: "2026-12-06",
          to: "2026-12-07",
          totals: voided,
          bySource: { native: voided, history: none },
          packages: voided,
          days: [
            { date: "2026-12-06", voucher: voided, package: voided },
            { date: "2026-12-07", voucher: none, package: none },
          ],
        };
        await page.goto(origin + "#page=voucher-reports");
        await page.locator("#package-report-metrics").waitFor();
        for (const name of ["Daily voucher sales", "Daily package sales"]) {
          const rows = page.locator(
            `.voucher-sales-table[aria-label="${name}"] tbody tr`,
          );
          assert.deepEqual(
            await rows
              .locator("time")
              .evaluateAll((days) => days.map((day) => day.dateTime)),
            ["2026-12-06"],
            name,
          );
          assert.match(await rows.innerText(), /4,700/, name);
        }
        assert.deepEqual(f.writes, []);
      },
    );
    await scenario(
      "report handoff keeps Dashboard period, source and totals through details and CSV",
      device,
      async ({ page, f, open }) => {
        reportHandoffFixture(f);
        await open();
        for (const [preset, source, minutes, included] of [
          ["last7", "history", 45, 1],
          ["last7", "all", 195, 3],
          ["last_month", "native", 60, 1],
        ]) {
          await narrowSavedReport(page);
          await navigate(page, "dashboard");
          await waitForReport(page, true);
          await reportControl(page, "preset").selectOption(preset);
          await waitForReport(page, true);
          await reportControl(page, "source").selectOption(source);
          await waitForReport(page, true);
          const dashboardReport = structuredClone(f.reportResults.at(-1));
          assert.equal(dashboardReport.totals.totalMinutes, minutes);
          assert.equal(dashboardReport.totals.includedTreatments, included);
          if (source === "all") {
            assert.equal(dashboardReport.totals.totalBonusCents, 85000);
            assert.equal(dashboardReport.totals.revenueCents, 1060000);
          }
          if (preset === "last_month") {
            assert.equal(dashboardReport.options.previousFrom, "2026-08-01");
            assert.equal(dashboardReport.options.previousTo, "2026-08-31");
          }
          const period = await page.locator("#report-period").innerText();
          await page.locator("#open-reports").click();
          await assertUnrestrictedDetails(page, f, dashboardReport);
          assert.equal(
            await page.locator("#report-period").innerText(),
            period,
          );
        }
        assert.deepEqual(f.writes, []);
      },
    );
    await scenario(
      "report handoff clears stale narrow filters when showing imported dates",
      device,
      async ({ page, f, open }) => {
        reportHandoffFixture(f);
        f.reportRows = f.reportRows.filter(
          (row) => row.report_source === "history",
        );
        for (const row of f.reportRows) row.date = "2026-04-10";
        f.reportHistory = {
          totalRows: 2,
          minDate: "2026-04-10",
          maxDate: "2026-04-10",
        };
        await open();
        await narrowSavedReport(page);
        await navigate(page, "dashboard");
        await waitForReport(page, true);
        await reportControl(page, "source").selectOption("history");
        await waitForReport(page, true);
        await page.locator("#report-show-history-dates").click();
        await waitForReport(page);
        const details = f.reportResults.at(-1);
        assert.equal(details.options.preset, "custom");
        assert.equal(details.options.source, "history");
        assert.equal(details.options.from, "2026-04-10");
        assert.equal(details.options.to, "2026-04-10");
        assert.equal(details.totals.includedTreatments, 1);
        assert.equal(details.totals.totalMinutes, 45);
        await assertUnrestrictedDetails(page, f, structuredClone(details));
      },
    );
    await scenario(
      "report handoff disables stale drilldown while loading and after an error",
      device,
      async ({ page, f, open }) => {
        reportHandoffFixture(f);
        await open();
        await navigate(page, "dashboard");
        await waitForReport(page, true);
        f.reportWait = deferred();
        await reportControl(page, "preset").selectOption("last7");
        await page.locator("#open-reports:disabled").waitFor();
        const detailedRequests = () =>
          f.requests.filter(
            (request) =>
              request.path === "/api/reports/appointments" &&
              new URLSearchParams(request.query).has("therapist"),
          ).length;
        const count = detailedRequests();
        await page
          .locator("#open-reports")
          .evaluate((button) => button.click());
        assert.equal(
          await page.locator("#app").getAttribute("data-page"),
          "dashboard",
        );
        assert.equal(detailedRequests(), count);
        f.reportFailure = true;
        f.reportWait.release();
        await page
          .locator("#report-error")
          .filter({ hasText: "Fictional report outage" })
          .waitFor();
        assert.equal(await page.locator("#open-reports").isDisabled(), true);
        await page
          .locator("#open-reports")
          .evaluate((button) => button.click());
        assert.equal(
          await page.locator("#app").getAttribute("data-page"),
          "dashboard",
        );
        f.reportWait = null;
        f.reportFailure = false;
        await page.locator('#report-filter [type="submit"]').click();
        await waitForReport(page, true);
        const report = structuredClone(f.reportResults.at(-1));
        await page.locator("#open-reports").click();
        await assertUnrestrictedDetails(page, f, report);
      },
    );
    await scenario(
      "refresh retains calendar date and resource mode and the current management page",
      device,
      async ({ page, f, open }) => {
        await open();
        const chosenDate = "2026-10-20";
        await page.locator("#calendar-date").fill(chosenDate);
        await page.locator("#calendar-date").dispatchEvent("change");
        await selectMode(page, "rooms");
        await page.waitForURL((url) => {
          const params = new URLSearchParams(url.hash.slice(1));
          return (
            params.get("page") === "calendar" &&
            params.get("date") === chosenDate &&
            params.get("show") === "rooms"
          );
        });
        await page.reload();
        await page
          .locator('#app[data-page="calendar"] #calendar-grid')
          .waitFor();
        assert.equal(
          await page.locator("#calendar-date").inputValue(),
          chosenDate,
        );
        await page
          .locator('#calendar-body [data-kind="room"]')
          .first()
          .waitFor();
        assert.equal(
          await page.locator('#calendar-body [data-kind="therapist"]').count(),
          0,
          "Reload keeps Rooms instead of switching to all resources or therapists",
        );
        assert.ok(
          f.requests.some(
            (r) =>
              r.path === "/api/appointments" &&
              new URLSearchParams(r.query).get("from") === chosenDate,
          ),
          "The restored date is requested from the API",
        );
        for (const [destination, selector] of [
          ["clients", "#client-results [data-profile]"],
          ["team", "#team-add"],
          ["services", "#service-add"],
        ]) {
          await navigate(page, destination);
          await page.locator(selector).first().waitFor();
          await page.waitForURL(
            (url) =>
              new URLSearchParams(url.hash.slice(1)).get("page") ===
              destination,
          );
          await page.reload();
          await page.locator(`#app[data-page="${destination}"]`).waitFor();
          await page.locator(selector).first().waitFor();
          assert.equal(await page.locator("#app-error").isVisible(), false);
        }
        await page.goBack();
        await page.locator('#app[data-page="team"] #team-add').waitFor();
        await page.goForward();
        await page.locator('#app[data-page="services"] #service-add').waitFor();
        assert.deepEqual(f.serviceWrites, []);
        assert.deepEqual(f.writes, []);
      },
    );
    await scenario(
      "a refresh stays in the open tab with its period and choices, and keeps no names",
      device,
      async ({ page, f }) => {
        reportHandoffFixture(f);
        const none = {
          count: 0,
          originalCents: 0,
          netCents: 0,
          refundCents: 0,
          voidCents: 0,
        };
        f.voucherReport = {
          from: date,
          to: date,
          totals: none,
          bySource: { native: none, history: none },
          days: [],
        };
        await page.clock.setFixedTime(new Date("2026-10-14T10:00:00Z"));
        await mockEmptyGiftVoucherRegister(page);
        await page.route("**/api/sales/settings", (route) =>
          route.fulfill({
            json: { design: { title: "QA Gift", theme: "ivory", terms: "" } },
          }),
        );
        await page.route(/\/api\/packages(?:\?|$)/, (route) =>
          route.fulfill({ json: { packages: [] } }),
        );
        const address = () => new URL(page.url()).hash,
          tab = (id) => page.locator(`#page-tabs #${id}`),
          open = (id) => page.locator(`#page-tabs #${id}[aria-current="page"]`),
          lastQuery = (path) =>
            Object.fromEntries(
              new URLSearchParams(
                f.requests.filter((r) => r.path === path).at(-1).query,
              ),
            );

        // Sales: the two tabs, Back and Forward.
        await page.goto(origin + "#page=sales");
        await open("sales-gift-vouchers").waitFor();
        await page.locator("#voucher-filters").waitFor();
        await tab("sales-massage-packages").click();
        await page.locator("#package-issue").waitFor();
        assert.equal(address(), "#page=sales&tab=packages");
        await page.reload();
        await page.locator("#package-issue").waitFor();
        await open("sales-massage-packages").waitFor();
        assert.equal(
          await page.title(),
          "Massage packages · Sales · Rei Booking",
        );
        await noPageOverflow(page, "Sales tabs");
        await page.goBack();
        await page.locator("#voucher-filters").waitFor();
        await open("sales-gift-vouchers").waitFor();
        await page.goForward();
        await page.locator("#package-issue").waitFor();

        // The dates and the kind of list stay; whoever was searched for does not.
        await tab("sales-gift-vouchers").click();
        const filters = page.locator("#voucher-filters"),
          more = page.locator("#voucher-more-toggle");
        await filters.waitFor();
        if (await more.isVisible()) await more.click();
        await filters.locator('[name="q"]').fill("Fictional buyer");
        await filters.locator('[name="from"]').fill("2026-10-05");
        await filters.locator('[name="view"]').selectOption("all");
        await filters.locator('[type="submit"]').click();
        await page.waitForURL((url) => url.hash.includes("from=2026-10-05"));
        assert.equal(address(), "#page=sales&from=2026-10-05&view=all");
        await page.reload();
        await filters.waitFor();
        assert.equal(await filters.locator('[name="q"]').inputValue(), "");
        assert.equal(
          await filters.locator('[name="from"]').inputValue(),
          "2026-10-05",
        );
        assert.equal(
          await filters.locator('[name="view"]').inputValue(),
          "all",
        );

        // New sale stays open. Gifts in the cart are not lost without a word.
        await page.locator("#new-sale").click();
        await page.locator('[data-service="s60"]').waitFor();
        assert.equal(address(), "#page=sales&tab=new-sale");
        await page.reload();
        await page.route("**/api/sales/preview", (route) =>
          route.fulfill({ json: { html: "<p>Fictional gift</p>" } }),
        );
        const cart = page.locator(".cart-items article"),
          addGift = async () => {
            await page.locator('[data-service="s60"]').click();
            await page.locator("#voucher-validity").selectOption("none");
            await page
              .getByRole("button", { name: "Preview gift", exact: true })
              .click();
            await page.locator("#save-cart-item").click();
            await cart.waitFor();
          },
          // The address of a link shows for a moment before it is taken back.
          staysAfter = async (question, leave) => {
            const asked = page.waitForEvent("dialog").then(async (dialog) => {
              await dialog.dismiss();
              return dialog.message();
            });
            await leave();
            assert.equal(await asked, question);
            assert.equal(
              await page.evaluate(() => location.hash),
              "#page=sales&tab=new-sale",
            );
            assert.equal(await cart.count(), 1);
            if (await page.locator("#drawer").isVisible())
              await page.locator("#drawer-close").click();
          },
          refreshAsks = () =>
            page.evaluate(() => {
              const leaving = new Event("beforeunload", { cancelable: true });
              window.dispatchEvent(leaving);
              return leaving.defaultPrevented;
            });
        await addGift();
        const unsaved = "Leave this unsaved cart?";
        await staysAfter(unsaved, () => tab("sales-massage-packages").click());
        await staysAfter(unsaved, () => tab("sales-gift-vouchers").click());
        await staysAfter(unsaved, () => navigate(page, "clients"));
        if (await mobileNavigation(page))
          await staysAfter(unsaved, async () => {
            await page.locator("#mobile-add").click();
            await page.locator("#mobile-add-appointment").click();
          });
        assert.equal(await refreshAsks(), true, "A refresh empties the cart");

        // While a sale is being saved, its confirmation is not lost either.
        let saved;
        const saving = new Promise((resolve) => (saved = resolve));
        await page.route("**/api/sales/checkout", async (route) => {
          await saving;
          await route.fulfill({
            status: 201,
            json: {
              sale: {
                reference: "Fictional sale",
                createdAt: "2026-10-14T10:00:00Z",
                paymentMethod: "cash",
                totalCents: 470000,
                netCents: 470000,
                voidedCents: 0,
                refundedCents: 0,
                vouchers: [],
              },
            },
          });
        });
        await page.locator("#payment-confirmed").check();
        await page.locator("#complete-sale").click();
        await page.locator("#complete-sale:disabled").waitFor();
        await staysAfter("This sale is still being saved. Leave anyway?", () =>
          tab("sales-massage-packages").click(),
        );
        assert.equal(await refreshAsks(), true, "The sale is on its way");
        saved();
        await page.getByText("Sale Fictional sale", { exact: true }).waitFor();
        assert.equal(await refreshAsks(), false, "The sale is saved");

        await page.locator("#back-to-sales").click();
        await page.locator("#new-sale").click();
        await addGift();
        page.once("dialog", (dialog) => dialog.accept());
        await tab("sales-massage-packages").click();
        await page.locator("#package-issue").waitFor();
        assert.equal(await refreshAsks(), false, "Nothing is left to lose");

        // Reports: the period, what is chosen and what the table shows.
        await navigate(page, "reports");
        await waitForReport(page);
        await open("report-overview").waitFor();
        assert.equal(address(), "#page=reports");
        const moreReports = page.locator("#report-more-toggle");
        if (await moreReports.isVisible()) await moreReports.click();
        await reportControl(page, "preset").selectOption("last_month");
        await reportControl(page, "therapist").selectOption("tA");
        await reportControl(page, "group").selectOption("month");
        await page.locator('[name="view"]').selectOption("details");
        await page.locator("#report-bonuses").uncheck();
        await waitForReport(page);
        const chosen =
          "#page=reports&preset=last_month&therapist=tA&group=month&view=details&bonuses=no";
        assert.deepEqual(
          [...new URLSearchParams(address().slice(1))].sort(),
          [...new URLSearchParams(chosen.slice(1))].sort(),
        );
        // The dates of a named period are counted by the server.
        const reported = () => {
            const { from, to, ...rest } = lastQuery(
              "/api/reports/appointments",
            );
            return rest;
          },
          before = reported();
        await page.reload();
        await waitForReport(page);
        assert.deepEqual(reported(), before);
        assert.equal(
          await page.locator('[name="view"]').inputValue(),
          "details",
        );
        assert.equal(await page.locator("#report-bonuses").isChecked(), false);

        // The voucher report takes over the period and keeps its own.
        await tab("report-vouchers").click();
        const voucherFilter = page.locator("#voucher-report-filter");
        await voucherFilter.waitFor();
        assert.equal(address(), "#page=voucher-reports&preset=last_month");
        await voucherFilter.locator('[name="preset"]').selectOption("custom");
        await voucherFilter.locator('[name="from"]').fill("2026-10-01");
        await voucherFilter.locator('[name="to"]').fill("2026-10-07");
        await voucherFilter.locator('[type="submit"]').click();
        await page.waitForURL((url) => url.hash.includes("to=2026-10-07"));
        await page.reload();
        await voucherFilter.waitFor();
        await page.locator("#voucher-report-export:enabled").waitFor();
        assert.equal(lastQuery("/api/reports/vouchers").from, "2026-10-01");
        assert.equal(lastQuery("/api/reports/vouchers").to, "2026-10-07");
        for (const [id, selector] of [
          ["report-monthly", "#monthly-archive"],
          ["report-access-open", "#report-access-create"],
          ["report-imports", "#client-import"],
        ]) {
          await tab(id).click();
          await page.locator(selector).waitFor();
          await page.reload();
          await page.locator(selector).waitFor();
          await open(id).waitFor();
          await noPageOverflow(page, id);
        }

        // Without a choice of its own the overview keeps the one made before.
        await tab("report-overview").click();
        await waitForReport(page);
        await reportControl(page, "preset").selectOption("last7");
        await waitForReport(page);
        await tab("report-imports").click();
        await page.locator("#client-import").waitFor();
        await tab("report-overview").click();
        await waitForReport(page);
        assert.equal(await reportControl(page, "preset").inputValue(), "last7");
        assert.equal(address(), "#page=reports&preset=last7");

        // Anything else in an address is left out.
        await page.goto(
          origin +
            "?qa-odd#page=reports&preset=custom&from=2026-10-01&group=price&status=%3Cb%3E&client=Fictional",
        );
        await waitForReport(page);
        assert.equal(address(), "#page=reports");

        // A search for a client is nobody else's business.
        await navigate(page, "clients");
        await page.locator("#client-search").fill("Fictional QA");
        await page.locator("#client-results [data-profile]").first().waitFor();
        assert.equal(address(), "#page=clients");
        assert.equal(await page.title(), "Clients · Rei Booking");

        // A refresh returns to the same place in a long list. Another page
        // starts at its top.
        f.clients = Array.from({ length: 60 }, (_, index) => ({
          ...f.clients[0],
          id: `long-${index}`,
          name: `Fictional QA ${index}`,
        }));
        const top = () => page.evaluate(() => Math.round(window.scrollY));
        await page.reload();
        await page.locator('[data-profile="long-59"]').waitFor();
        assert.equal(await top(), 0);
        await page.evaluate(() => window.scrollTo(0, 900));
        await page.reload();
        await page.locator('[data-profile="long-59"]').waitFor();
        await page.waitForFunction(() => Math.round(window.scrollY) === 900);
        await navigate(page, "reports");
        await waitForReport(page);
        assert.equal(await top(), 0);
        await page.goBack();
        await page.locator('[data-profile="long-59"]').waitFor();
        await page.waitForFunction(() => Math.round(window.scrollY) === 900);
        await page.goForward();
        await waitForReport(page);
        assert.equal(await top(), 0);
        await navigate(page, "clients");
        await page.locator('[data-profile="long-59"]').waitFor();
        assert.equal(await top(), 0);

        // A tab the account may not open gives way to the one it may.
        f.role = "reception";
        f.permissions = { ...receptionPermissions, packages: false };
        await page.goto(origin + "?qa-desk#page=sales&tab=packages");
        await page.locator("#voucher-filters").waitFor();
        assert.equal(await page.locator("#page-tabs a").count(), 0);
        assert.equal(address(), "#page=sales");
        assert.equal(await page.locator("#app-error").isVisible(), false);
      },
    );
    await scenario(
      "refresh preserves an owner saved-report deep link and the monthly archive page",
      device,
      async ({ page, f }) => {
        const reportId = "a".repeat(64),
          hash = "#report=" + reportId;
        await page.goto(origin + hash);
        await page.locator("#back-archive").waitFor();
        await page.locator("#saved-report .report-metric").first().waitFor();
        assert.match(
          await page.locator("#page-content").innerText(),
          /Fictional saved report/,
        );
        assert.equal(new URL(page.url()).hash, hash);
        await page.reload();
        await page.locator("#back-archive").waitFor();
        assert.equal(
          await page.locator("#app").getAttribute("data-page"),
          "monthly",
        );
        assert.equal(new URL(page.url()).hash, hash);
        assert.equal(
          f.requests.filter(
            (r) => r.path === "/api/reports/archive/" + reportId,
          ).length,
          2,
        );
        await page.locator("#back-archive").click();
        await page.locator("#monthly-archive").waitFor();
        assert.equal(
          new URLSearchParams(new URL(page.url()).hash.slice(1)).get("page"),
          "monthly",
        );
        await page.reload();
        await page
          .locator('#app[data-page="monthly"] #monthly-archive')
          .waitFor();
        assert.equal(await page.locator("#back-archive").count(), 0);

        // Opened from the list, a saved report is one step: Back returns there.
        await page.route("**/api/reports/archive", (route) =>
          route.fulfill({
            json: {
              snapshots: [
                {
                  id: reportId,
                  name: "Fictional saved report",
                  period: "2026-09",
                  version: 1,
                  generated_at: "2026-10-01T08:00:00Z",
                },
              ],
              nextOffset: null,
            },
          }),
        );
        await page.reload();
        await page.locator("#monthly-archive [data-snapshot]").click();
        await page.locator("#back-archive").waitFor();
        assert.equal(new URL(page.url()).hash, hash);
        await page.goBack();
        await page.locator("#monthly-archive [data-snapshot]").waitFor();
        assert.equal(await page.locator("#back-archive").count(), 0);
        await noPageOverflow(page, "Saved monthly reports");
        assert.deepEqual(f.writes, []);
      },
    );
    await scenario(
      "unknown and unauthorized remembered pages fall back without protected requests",
      device,
      async ({ page, f }) => {
        const expected = device.mobile ? "calendar" : "dashboard";
        await page.goto(origin + "#page=unknown-page");
        await page.locator(`#app[data-page="${expected}"]`).waitFor();
        await page
          .locator(
            expected === "calendar"
              ? "#calendar-grid"
              : "#report-metrics .report-metric",
          )
          .first()
          .waitFor();
        assert.equal(
          new URLSearchParams(new URL(page.url()).hash.slice(1)).get("page"),
          expected,
        );
        f.requests.length = 0;
        await page.goto(
          origin + "?qa-invalid-date#page=calendar&date=2026-02-31&mode=tables",
        );
        await page
          .locator('#app[data-page="calendar"] #calendar-grid')
          .waitFor();
        const restoredDate = await page.locator("#calendar-date").inputValue();
        assert.match(restoredDate, /^\d{4}-\d{2}-\d{2}$/);
        assert.equal(
          new Date(restoredDate + "T12:00:00Z").toISOString().slice(0, 10),
          restoredDate,
        );
        assert.notEqual(restoredDate, "2026-02-31");
        assert.equal(
          new URL(page.url()).hash,
          `#page=calendar&date=${restoredDate}`,
          "An unknown mode is nobody's choice",
        );
        assert.equal(await shownMode(page), device.mobile ? "rooms" : "all");
        assert.equal(
          f.requests.some((r) => r.query.includes("2026-02-31")),
          false,
          "Malformed dates never reach the booking API",
        );
        for (const [index, role, hash] of [
          [0, "reception", "#page=reports"],
          [1, "therapist", "#page=clients"],
          [2, "reception", "#report=" + "b".repeat(64)],
          [3, "reception", "#page=report-imports"],
          [4, "therapist", "#page=voucher-import"],
          [5, "reception", "#page=history-preview"],
          [6, "therapist", "#page=client-transfer"],
          [7, "reception", "#page=dashboard"],
          [8, "reception", "#page=voucher-reports"],
          [9, "reception", "#page=monthly"],
        ]) {
          f.role = role;
          f.requests.length = 0;
          await page.goto(origin + "?qa-route=" + index + hash);
          await page
            .locator('#app[data-page="calendar"] #calendar-grid')
            .waitFor();
          assert.equal(
            new URLSearchParams(new URL(page.url()).hash.slice(1)).get("page"),
            "calendar",
          );
          assert.equal(
            f.requests.some((r) =>
              /\/api\/(clients|history|reports|users|sales)/.test(r.path),
            ),
            false,
            "Forbidden remembered routes never fetch their protected page data",
          );
        }
      },
    );
    await scenario(
      "Reception reads the treatments with their prices and has no Reports page",
      device,
      async ({ page, f, open }) => {
        f.role = "reception";
        f.catalogue.services.push({
          id: "s-old",
          name: "QA Withdrawn Massage",
          duration: 45,
          priceCents: 300000,
          color: "#836da4",
          active: false,
        });
        await open();
        await navigate(page, "services");
        const content = page.locator("#page-content");
        await content.locator(".list-table tbody tr").first().waitFor();
        const text = await content.innerText();
        assert.match(text, /QA Massage/);
        assert.match(text, /60 min[\s·]*RSD\s*4,700/);
        assert.match(text, /90 min[\s·]*RSD\s*5,900/);
        assert.doesNotMatch(text, /Withdrawn|Active|Inactive/);
        assert.equal(
          await content.locator("button,input,select,[data-service]").count(),
          0,
        );
        await noPageOverflow(page, "Reception's treatments");
        await capture(page, `${device.name}-reception-treatments`);
        f.catalogue.services = [];
        await page.reload();
        await content.getByText("No treatments yet", { exact: true }).waitFor();

        assert.deepEqual(await openPages(page), [
          "calendar",
          "clients",
          "services",
          "sales",
        ]);
        assert.equal(
          f.requests.some(({ path }) => path.startsWith("/api/reports")),
          false,
        );
        assert.equal(f.serviceWrites.length, 0);
      },
    );
    await scenario(
      "Owner reaches all CSV imports from Reports and retains direct routes",
      device,
      async ({ page, f }) => {
        await page.goto(origin);
        await page.locator("#app").waitFor();
        await navigate(page, "clients");
        await page.locator("#client-export").waitFor();
        const importLinks =
          "#client-import,#history-preview-open,#voucher-import-open";
        assert.equal(await page.locator(importLinks).count(), 0);
        await navigate(page, "reports");
        await page.locator("#report-imports").click();
        const hub = page.locator('#app[data-page="report-imports"]');
        await hub.waitFor();
        assert.equal(await hub.locator(importLinks).count(), 3);
        for (const [entry, route, input, back] of [
          ["client-import", "client-transfer", "transfer-csv", "transfer-back"],
          [
            "history-preview-open",
            "history-preview",
            "history-csv",
            "history-back",
          ],
          [
            "voucher-import-open",
            "voucher-import",
            "voucher-import-file",
            "voucher-import-back",
          ],
        ]) {
          await hub.locator("#" + entry).click();
          const form = page.locator(`#app[data-page="${route}"] #${input}`);
          await form.waitFor();
          assert.equal(new URL(page.url()).hash, "#page=" + route);
          assert.equal(
            await page.locator('nav [data-page="reports"].active').count(),
            1,
          );
          await page.reload();
          await form.waitFor();
          assert.match(
            await page.locator("#" + back).innerText(),
            /Back to Imports/,
          );
          await page.locator("#" + back).click();
          await hub.waitFor();
        }
        await page.locator("#report-overview").click();
        await page
          .locator('#app[data-page="reports"] #report-filter')
          .waitFor();
        await page.locator("#report-vouchers").click();
        await page.locator("#voucher-report-filter").waitFor();
        assert.equal(await page.locator("#voucher-import-file").count(), 0);
        await page.locator("#report-imports").click();
        await hub.waitFor();
        assert.deepEqual(f.writes, []);
      },
    );
    await scenario(
      "required password replacement cannot be bypassed by a remembered route or hash change",
      device,
      async ({ page, f }) => {
        f.mustChangePassword = true;
        await page.goto(origin + "#page=calendar&date=2026-10-20&mode=rooms");
        await page
          .locator('#app[data-page="password"] #required-password-open')
          .waitFor();
        await page.locator("#password-form").waitFor();
        await page.evaluate(() => {
          location.hash = "#page=services";
        });
        await page.reload();
        await page
          .locator('#app[data-page="password"] #required-password-open')
          .waitFor();
        await page.locator("#password-form").waitFor();
        assert.equal(
          f.requests.some((r) => r.path !== "/api/session"),
          false,
          "The gate blocks catalogue and page data before password replacement",
        );
        assert.equal(
          await page.locator("#service-add, #calendar-grid").count(),
          0,
        );
      },
    );
    await scenario(
      "the eye shows a password until it is pressed again or the form is sent",
      device,
      async ({ page, f }) => {
        const hidden = "password: Show password",
          shown = "text: Hide password",
          login = page.locator("#login-form"),
          // The eye does not become a part of the name of its field.
          password = page.getByLabel("Password", { exact: true }),
          eye = login.locator(".password-eye");
        f.authenticated = false;
        f.validateLogins = true;
        await page.goto(origin);
        await login.waitFor();
        assert.deepEqual(await passwordFields(page, "#login-form"), [hidden]);
        await login.locator('[name="email"]').fill("owner@example.test");
        await password.fill("FictionalQAOwner12");
        await eye.click();
        assert.deepEqual(await passwordFields(page, "#login-form"), [shown]);
        assert.equal(
          await password.evaluate((input) => input === document.activeElement),
          true,
          "Typing goes on at once",
        );
        await eye.click();
        assert.deepEqual(await passwordFields(page, "#login-form"), [hidden]);
        await eye.click();
        await password.press("Enter");
        await page.locator("#login-error").waitFor();
        assert.deepEqual(await passwordFields(page, "#login-form"), [hidden]);
        assert.equal(await password.inputValue(), "FictionalQAOwner12");
        await password.fill("FictionalQAOwner123");
        const answer = deferred(),
          signIn = login.locator('[type="submit"]');
        await page.route("**/api/login", async (route) => {
          await answer.promise;
          await route.continue();
        });
        try {
          await signIn.click();
          assert.equal(await signIn.isDisabled(), true);
          await eye.click();
          assert.deepEqual(await passwordFields(page, "#login-form"), [shown]);
        } finally {
          answer.release();
        }
        await page.locator("#app").waitFor();
        // Nothing is left for the next person who signs in here.
        assert.deepEqual(
          await login
            .locator('[name="password"]')
            .evaluate((input) => [input.type, input.value]),
          ["password", ""],
        );

        // The owner sees the temporary password that somebody will get.
        await openTeamAccess(page);
        await page.locator("#access-role").selectOption("therapist");
        await page.locator("#access-login").fill("qa.therapist");
        await page.locator("#access-password").fill("FictionalQAMember123");
        await page.locator("#access-form .password-eye").click();
        assert.deepEqual(await passwordFields(page, "#access-form"), [shown]);
        await page.locator("#access-save").click();
        await savedAccess(page);
        assert.deepEqual(await passwordFields(page, "#access-form"), [hidden]);
        assert.equal(f.accountWrites[0].body.password, "FictionalQAMember123");

        // Each of the three has its own.
        f.mustChangePassword = true;
        await page.reload();
        const change = page.locator("#password-form");
        await change.waitFor();
        for (const [name, text] of [
          ["currentPassword", "FictionalQAOwner123"],
          ["newPassword", "FictionalQANext1234"],
          ["repeat", "FictionalQANext1243"],
        ])
          await change.locator(`[name="${name}"]`).fill(text);
        await change.locator(".password-eye").nth(1).click();
        await change.locator(".password-eye").nth(2).click();
        assert.deepEqual(await passwordFields(page, "#password-form"), [
          hidden,
          shown,
          shown,
        ]);
        await page.locator("#form-save").click();
        await page
          .locator("#form-error")
          .filter({ hasText: "The new passwords do not match." })
          .waitFor();
        assert.deepEqual(await passwordFields(page, "#password-form"), [
          hidden,
          hidden,
          hidden,
        ]);
        await noPageOverflow(page, "Change password");
      },
    );
  }
  for (const device of [desktop, phone])
    await scenario(
      "treatment colour swatches preview locally and preserve manual edits on save",
      device,
      async ({ page, f, open }) => {
        f.catalogue.services[0].version = 1;
        await open();
        await navigate(page, "services");
        await page.locator('[data-service="s60"]').click();
        const swatch = TREATMENT_COLOURS.find((c) => c.key === "aroma"),
          button = () =>
            page.locator(`[data-treatment-colour="${swatch.color}"]`),
          colour = () => page.locator('#service-form [name="color"]');
        await button().click();
        assert.equal(await colour().inputValue(), swatch.color);
        assert.equal(await button().getAttribute("aria-pressed"), "true");
        assert.deepEqual(
          f.serviceWrites,
          [],
          "Choosing a swatch only previews until Save",
        );
        await page.locator("#form-cancel").click();
        assert.equal(
          f.catalogue.services[0].color,
          "#2e87a0",
          "Cancel preserves the stored colour",
        );
        await page.locator('[data-service="s60"]').click();
        assert.equal(await colour().inputValue(), "#2e87a0");
        await button().click();
        await page.locator("#form-save").click();
        await page.locator("#drawer").waitFor({ state: "hidden" });
        assert.equal(f.serviceWrites.length, 1);
        assert.equal(f.serviceWrites[0].body.color, swatch.color);
        assert.equal(f.serviceWrites[0].body.version, 1);
        await page.locator('[data-service="s60"]').click();
        assert.equal(await colour().inputValue(), swatch.color);
        assert.equal(await button().getAttribute("aria-pressed"), "true");
        await colour().fill("#1254a7");
        await colour().dispatchEvent("input");
        assert.equal(
          await page
            .locator('[data-treatment-colour][aria-pressed="true"]')
            .count(),
          0,
          "Custom colour is not mislabelled as a preset",
        );
        assert.equal(
          await page
            .locator("#treatment-colour-preview")
            .evaluate((el) => el.style.getPropertyValue("--service")),
          "#1254a7",
        );
        await noPageOverflow(
          page,
          "Treatment palette and manual colour picker",
        );
        await capture(page, device.name + "-treatment-colour-picker");
        await page.locator("#form-save").click();
        await page.locator("#drawer").waitFor({ state: "hidden" });
        assert.equal(f.serviceWrites.length, 2);
        assert.equal(f.serviceWrites[1].body.color, "#1254a7");
        assert.equal(f.serviceWrites[1].body.version, 2);
        await page.locator('[data-service="s60"]').click();
        assert.equal(
          await colour().inputValue(),
          "#1254a7",
          "Reopening preserves the custom colour",
        );
      },
    );
  for (const device of [desktop, phone])
    for (const list of ["treatment", "team member"])
      await scenario(
        `a saved ${list} closes once its list shows the change and keeps the place`,
        device,
        async ({ page, f, open }) => {
          const team = list === "team member",
            name = "QA Saved Name",
            opener = team ? '[data-team="tB"]' : '[data-service="s60"]';
          f.catalogue.services[0].version = 1;
          await page.route("**/api/therapists/tB", (route) => {
            f.catalogue.therapists.find((t) => t.id === "tB").name = route
              .request()
              .postDataJSON().name;
            return route.fulfill({ json: { ok: true } });
          });
          let answer = "now",
            hold;
          await page.route("**/api/catalogue", async (route) => {
            if (answer === "late") await hold.promise;
            if (answer === "never")
              return route.fulfill({
                status: 503,
                json: { error: "Fictional list outage" },
              });
            return route.continue();
          });
          await open();
          await navigate(page, team ? "team" : "services");
          await page.locator(opener).click();
          await page
            .locator(`#${team ? "team" : "service"}-form [name="name"]`)
            .first()
            .fill(name);
          answer = "late";
          hold = deferred();
          f.delayed.set("saved-list", hold);
          const listAsked = page.waitForRequest("**/api/catalogue");
          await page.locator("#form-save").click();
          await listAsked;
          await renderedFrames(page);
          assert.equal(
            await page.locator("#form-save").getAttribute("aria-busy"),
            "true",
            "The form stays until the old values are gone",
          );
          assert.equal(
            (await page.locator("#page-content").innerText()).includes(name),
            false,
          );
          hold.release();
          await page.locator("#drawer").waitFor({ state: "hidden" });
          assert.match(
            await page.locator("#page-content").innerText(),
            /QA Saved Name/,
          );
          assert.equal(
            await page
              .locator(opener)
              .evaluate((el) => el === document.activeElement),
            true,
            "Keyboard focus returns to the same record",
          );
          assert.match(await page.locator("#toast").innerText(), /saved\./);

          // The change is saved even when the list cannot be read again.
          answer = "never";
          await page.locator(opener).click();
          await page.locator("#form-save").click();
          await page.locator("#drawer").waitFor({ state: "hidden" });
          assert.match(await page.locator("#toast").innerText(), /saved\./);
          assert.match(
            await page.locator("#app-error").innerText(),
            /Fictional list outage/,
          );
        },
      );
  for (const device of [desktop, phone, tablet]) {
    await scenario(
      "room quick action automatically chooses a free table, rechecks treatment and saves intact",
      device,
      async ({ page, f, open }) => {
        f.appointments = [
          booking("busy-a", "tA", "r1", 0),
          booking("later-b", "tB", "r2", 0, 660),
        ];
        await open();
        await roomSlot(page, device);
        assert.equal((await selected(page)).start, "09:45");
        await control(page, "start").fill("10:00");
        await control(page, "start").press("Tab");
        await stateIs(page, "available");
        let values = await selected(page);
        assert.equal(values.roomId, "r1");
        assert.equal(values.bed, "1");
        assert.equal(values.therapistId, "tB");
        assert.equal(values.start, "10:00");
        assert.equal(values.date, date);
        assert.equal(values.clientId, "", "A new booking starts as Walk-in");
        await control(page, "serviceId").selectOption("s90");
        await stateIs(page, "available");
        await page.waitForFunction(
          () => document.querySelector('[name="therapistId"]').value === "tC",
        );
        values = await selected(page);
        assert.equal(values.duration, "90");
        assert.equal(
          values.bed,
          "1",
          "Changing treatment must keep a table free for the whole duration",
        );
        assert.equal(values.grossCents, "5900.00");
        await bookingLayout(page);
        await liveSummary(page, {
          time: /10:00.*11:30/,
          duration: /90/,
          treatment: /QA Longer Massage/,
          resources: [/QA Therapist C/, /QA Couple/, /Table 2/],
        });
        await page.locator("#drawer-content").evaluate((el) => {
          el.scrollTop = 0;
        });
        await capture(page, `${device.name}-booking-sections-live-summary`);
        await chooseClient(page, "c1");
        await control(page, "requestedTherapistId").selectOption("tC");
        await control(page, "note").fill("Fictional QA appointment note");
        await page.locator("#form-save").click();
        await page.locator("#drawer").waitFor({ state: "hidden" });
        assert.equal(f.writes.length, 1);
        assert.deepEqual(f.writes[0].body, {
          date,
          start: 600,
          duration: 90,
          serviceId: "s90",
          therapistId: "tC",
          roomId: "r1",
          bed: 1,
          status: "booked",
          clientId: "c1",
          requestedTherapistId: "tC",
          note: "Fictional QA appointment note",
          grossCents: 590000,
          netCents: 590000,
        });
        assert.equal(await page.locator("#app-error").isVisible(), false);
      },
    );
  }
  await scenario(
    "explicit resources warn without reassignment and failed save recovers",
    desktop,
    async ({ page, f, open }) => {
      f.appointments = [booking("occupied", "tA", "r1", 0)];
      await open();
      await add(page);
      await stateIs(page, "available");
      await control(page, "therapistId").selectOption("tA");
      await stateIs(page, "warning");
      let values = await selected(page);
      assert.equal(
        values.therapistId,
        "tA",
        "Explicit unavailable therapist must remain selected",
      );
      await control(page, "note").fill("Keep me after a server collision");
      await control(page, "requestedTherapistId").selectOption("tA");
      f.failNextWrite = true;
      await page.locator("#form-save").click();
      await page
        .locator("#form-error")
        .filter({ hasText: "already booked" })
        .waitFor();
      await stateIs(page, "warning");
      assert.equal(await control(page, "therapistId").isEnabled(), true);
      assert.equal(await page.locator("#form-save").isEnabled(), true);
      values = await selected(page);
      assert.equal(values.therapistId, "tA");
      assert.equal(values.note, "Keep me after a server collision");
      assert.equal(values.requestedTherapistId, "tA");
      assert.equal(
        f.appointments.length,
        1,
        "Rejected save cannot create a fixture booking",
      );
      await control(page, "start").fill("11:00");
      await control(page, "start").press("Tab");
      await stateIs(page, "available");
      values = await selected(page);
      assert.equal(values.therapistId, "tA");
      await page.locator("#form-save").click();
      await page.locator("#drawer").waitFor({ state: "hidden" });
      assert.equal(f.writes.at(-1).body.start, 660);
      assert.equal(
        f.writes.at(-1).body.clientId,
        null,
        "Walk-in remains without a client",
      );
    },
  );
  await scenario(
    "manual room and table choices remain explicit",
    desktop,
    async ({ page, f, open }) => {
      f.appointments = [booking("future-table", "tA", "r1", 1, 720)];
      await open();
      await add(page);
      await stateIs(page, "available");
      await control(page, "bed").selectOption("1");
      await stateIs(page, "available");
      await control(page, "start").fill("12:00");
      await control(page, "start").press("Tab");
      await stateIs(page, "warning");
      assert.equal((await selected(page)).bed, "1");
      await control(page, "roomId").selectOption("r2");
      await stateIs(page, "available");
      let values = await selected(page);
      assert.equal(values.roomId, "r2");
      assert.equal(
        values.bed,
        "0",
        "A one-table room must select its valid table",
      );
      await control(page, "roomId").selectOption("r1");
      await stateIs(page, "available");
      values = await selected(page);
      assert.equal(values.bed, "0");
      await control(page, "therapistId").focus();
      await page.keyboard.press("Home");
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Tab");
      await stateIs(page, "available");
      assert.equal(
        (await selected(page)).therapistId,
        "tB",
        "Keyboard selection must reach the real form listener",
      );
    },
  );
  await scenario(
    "fully booked and fetch failure stay advisory, never claim availability",
    desktop,
    async ({ page, f, open }) => {
      f.appointments = [
        booking("a", "tA", "r1", 0),
        booking("b", "tB", "r1", 1),
        booking("c", "tC", "r2", 0),
      ];
      await open();
      await add(page);
      await stateIs(page, "warning");
      assert.match(
        await page.locator("#booking-availability").textContent(),
        /No therapist is available/,
      );
      assert.equal((await selected(page)).start, "10:00");
      f.failDates.add(nextDate);
      await control(page, "date").fill(nextDate);
      await control(page, "date").press("Tab");
      await stateIs(page, "warning");
      assert.match(
        await page.locator("#booking-availability").textContent(),
        /could not be checked/,
      );
      assert.equal(
        await page.locator("#form-save").isEnabled(),
        true,
        "The atomic API remains available for manually chosen resources",
      );
      assert.equal(f.writes.length, 0);
    },
  );
  await scenario(
    "late availability cannot replace a newer date or closed drawer",
    desktop,
    async ({ page, f, open }) => {
      f.appointments = [
        booking("next-day-a", "tA", "r1", 0, 600, 60, nextDate),
      ];
      await open();
      const held = deferred();
      f.delayed.set(date, held);
      await add(page);
      await stateIs(page, "loading");
      await control(page, "date").fill(nextDate);
      await control(page, "date").press("Tab");
      await stateIs(page, "available");
      let values = await selected(page);
      assert.equal(values.therapistId, "tB");
      assert.equal(values.bed, "1");
      const oldResponse = page.waitForResponse(
        (r) =>
          new URL(r.url()).pathname === "/api/appointments" &&
          new URL(r.url()).searchParams.get("from") === date,
      );
      held.release();
      await oldResponse;
      await page.evaluate(
        () =>
          new Promise((r) =>
            requestAnimationFrame(() => requestAnimationFrame(r)),
          ),
      );
      values = await selected(page);
      assert.equal(values.date, nextDate);
      assert.equal(values.therapistId, "tB");
      f.delayed.delete(date);
      const closed = deferred();
      f.delayed.set("2026-10-03", closed);
      await control(page, "date").fill("2026-10-03");
      await control(page, "date").press("Tab");
      await stateIs(page, "loading");
      await page.locator("#form-cancel").click();
      const closedResponse = page.waitForResponse(
        (r) => new URL(r.url()).searchParams.get("from") === "2026-10-03",
      );
      closed.release();
      await closedResponse;
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
      assert.equal(await page.locator("#drawer").isVisible(), false);
      assert.equal(await page.locator("#appointment-form").count(), 0);
      assert.equal(f.writes.length, 0);
    },
  );
  for (const device of [desktop, phone, tablet])
    await scenario(
      "full-day labels stay visible and populated workday slots select quarter hours",
      device,
      async ({ page, f, open }) => {
        f.appointments = [booking("first-hour", "tA", "r2", 0, 600, 90)];
        await open();
        await selectMode(page, "rooms");
        const column = page.locator('[data-resource="r1"]');
        assert.ok(
          Math.abs(
            (await page
              .locator("#calendar-scroll")
              .evaluate((el) => el.scrollTop)) - (await pixelAt(page, 590)),
          ) <= 2,
          "A new full-day calendar initially opens just above its first hour",
        );
        await withinViewport(
          page,
          page.locator(".time-axis span").filter({ hasText: /^10:00$/ }),
          "Complete label of the first working hour",
        );
        await column.evaluate((el) => {
          el.closest(".calendar-scroll").scrollTop = 0;
          el.closest(".calendar-scroll").scrollLeft = 0;
        });
        await page.locator("#calendar-scroll").scrollIntoViewIfNeeded();
        await renderedFrames(page);
        const firstLabel = page.locator(".time-axis span").first();
        assert.equal(await firstLabel.textContent(), "00:00");
        const label = await withinViewport(
          page,
          firstLabel,
          "Complete first 00:00 label",
        );
        const header = await page.locator("#calendar-headers").boundingBox();
        assert.ok(
          label.y >= header.y + header.height - 1,
          "The first label must sit completely below the sticky resource header",
        );
        assert.equal(
          await firstLabel.evaluate((el) => {
            const box = el.getBoundingClientRect();
            return (
              document.elementFromPoint(
                box.left + box.width / 2,
                box.top + 2,
              ) === el
            );
          }),
          true,
          "The top of 00:00 is not covered by the sticky header",
        );
        await page.locator("#calendar-scroll").evaluate((el) => {
          el.scrollTop = el.scrollHeight;
        });
        await renderedFrames(page);
        const lastLabel = page.locator(".time-axis span").last();
        assert.equal(await lastLabel.textContent(), "24:00");
        await withinViewport(page, lastLabel, "Complete last 24:00 label");
        await page.locator("#calendar-scroll").evaluate(
          (el, top) => {
            el.scrollTop = top;
          },
          await pixelAt(page, 540),
        );
        await renderedFrames(page);
        await withinViewport(
          page,
          page.locator(".time-axis span").filter({ hasText: /^10:00$/ }),
          "Complete 10:00 workday label",
        );
        const appointment = page.locator('[data-appointment="first-hour"]');
        assert.match(
          await appointment.locator(".event-time").textContent(),
          /10:00–11:30/,
        );
        assert.ok(
          Math.abs(
            (await appointment.boundingBox()).y -
              (await column.boundingBox()).y -
              (await pixelAt(page, 600)),
          ) <= 1,
          "Label repair must not shift the 10:00 appointment off its time origin",
        );
        await capture(page, `${device.name}-populated-first-hour`);
        for (const [minute, quarter] of [
          [601, 600],
          [614, 600],
          [615, 615],
          [629, 615],
          [630, 630],
          [640, 630],
          [644, 630],
          [645, 645],
        ]) {
          const box = await column.boundingBox();
          const point = {
            x: box.x + box.width * 0.75,
            // Click MouseEvents round CSS coordinates; choose the first integer
            // pixel inside this minute, keeping the last-minute boundary probes intact.
            y: Math.ceil(box.y + (await pixelAt(page, minute))),
          };
          const expected = `10:${String(quarter - 600).padStart(2, "0")}`;
          if (!device.mobile) {
            await page.mouse.move(point.x, point.y);
            const hint = column.locator(".calendar-slot-hint");
            await hint.waitFor();
            assert.equal(
              await hint.getAttribute("data-start"),
              String(quarter),
            );
            assert.equal(
              await hint.getAttribute("data-band-start"),
              String(quarter),
            );
            assert.equal(
              await hint.locator(".calendar-slot-time").textContent(),
              expected,
            );
            const rect = await hint.boundingBox();
            assert.ok(
              Math.abs(rect.height - 15 * (await pixelsPerMinute(page))) <= 3,
              "The selected quarter spans 15 minutes",
            );
            assert.ok(
              Math.abs(rect.x - box.x) <= 3 &&
                Math.abs(rect.width - box.width) <= 3,
              "Hover spans the unified room without permanent table halves",
            );
            if (minute === 640)
              await capture(page, "desktop-1040-selects1030-hover");
            await page.mouse.click(point.x, point.y);
          } else await page.touchscreen.tap(point.x, point.y);
          await menuAt(page, point);
          assert.equal(
            await page.locator("#calendar-slot-menu-time").textContent(),
            expected,
          );
          assert.match(
            await page.locator("#calendar-slot-menu-resource").textContent(),
            /^QA Couple$/,
          );
          if (minute === 640) {
            await page.locator("#calendar-slot-add").click();
            await page.locator("#appointment-form").waitFor();
            await stateIs(page, "available");
            const values = await selected(page);
            assert.equal(
              values.start,
              "10:30",
              "Pointer at 10:40 prefills a 10:30 booking",
            );
            assert.equal(values.bed, "0");
            assert.equal(values.roomId, "r1");
            await page.locator("#form-cancel").click();
          } else await page.locator("#calendar-slot-close").click();
        }
        assert.equal(f.writes.length, 0);
        if (device.mobile) return;
        await column.focus();
        await page.keyboard.press("Home");
        for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowDown");
        await page.keyboard.press("ArrowRight");
        await page.keyboard.press("Enter");
        await page.locator("#calendar-slot-menu").waitFor();
        assert.match(
          await page.locator("#calendar-slot-menu-time").textContent(),
          /00:45/,
        );
        assert.match(
          await page.locator("#calendar-slot-menu-resource").textContent(),
          /^QA Couple$/,
        );
        await page.keyboard.press("Escape");
        await page.locator("#calendar-slot-menu").waitFor({ state: "hidden" });
        assert.equal(
          await column.evaluate((el) => document.activeElement === el),
          true,
        );
        await page.keyboard.press("Enter");
        await page.locator("#calendar-slot-menu").waitFor();
        await page.locator("#calendar-scroll").evaluate((el) => {
          el.scrollTop += 20;
        });
        await page.locator("#calendar-slot-menu").waitFor({ state: "hidden" });
      },
    );
  for (const device of [desktop, phone])
    await scenario(
      "quick actions remain anchored inside a scrolled viewport edge",
      device,
      async ({ page, open }) => {
        await open();
        await selectMode(page, "rooms");
        const scroller = page.locator("#calendar-scroll");
        await scroller.evaluate(
          (el, top) => {
            el.scrollTop = top;
            el.scrollLeft = el.scrollWidth - el.clientWidth;
          },
          await pixelAt(page, 810),
        );
        await scroller.scrollIntoViewIfNeeded();
        const area = await scroller.boundingBox(),
          column = page.locator('[data-resource="r2"]'),
          box = await column.boundingBox();
        const viewport = await page.evaluate(() => ({
          width: innerWidth,
          height: innerHeight,
        }));
        const point = {
          x: Math.min(
            box.x + box.width - 8,
            area.x + area.width - 12,
            viewport.width - 12,
          ),
          y: Math.min(area.y + area.height - 15, viewport.height - 15),
        };
        const floating = page.locator("#calendar-today-floating");
        if (await floating.isVisible()) {
          const overlay = await floating.boundingBox();
          if (
            point.x >= overlay.x &&
            point.x <= overlay.x + overlay.width &&
            point.y >= overlay.y &&
            point.y <= overlay.y + overlay.height
          )
            point.x = overlay.x - 10;
        }
        assert.equal(
          await page.evaluate(
            ({ x, y }) =>
              document.elementFromPoint(x, y)?.closest("[data-resource]")
                ?.dataset.resource,
            point,
          ),
          "r2",
          "Edge tap must hit the empty resource, not floating Today",
        );
        const displayScale = await pixelsPerMinute(page);
        const expectedStart =
          Math.floor(((point.y - box.y) / displayScale + displayStart) / 15) *
          15;
        if (device.mobile) await page.touchscreen.tap(point.x, point.y);
        else await page.mouse.click(point.x, point.y);
        await menuAt(page, point);
        const expectedClock = `${String(Math.floor(expectedStart / 60)).padStart(2, "0")}:${String(expectedStart % 60).padStart(2, "0")}`;
        assert.match(
          await page.locator("#calendar-slot-menu-time").textContent(),
          new RegExp(expectedClock),
        );
        await capture(page, `${device.name}-scrolled-edge-popup`);
        await page.locator("#calendar-slot-add").click();
        await page.locator("#appointment-form").waitFor();
        await formAtTop(page);
        assert.equal((await selected(page)).start, expectedClock);
        assert.equal((await selected(page)).roomId, "r2");
        assert.equal((await selected(page)).bed, "0");
      },
    );
  await scenario(
    "reopening a booking resets old bottom scroll and keeps duration editable",
    phone,
    async ({ page, open }) => {
      await open();
      await add(page);
      await control(page, "note").fill("Scroll the old form to its bottom");
      const oldScroll = await page
        .locator("#drawer-content")
        .evaluate((el) => el.scrollTop);
      assert.ok(
        oldScroll > 100,
        "The regression fixture really scrolled the old drawer",
      );
      await page.locator("#form-cancel").click();
      await add(page);
      await formAtTop(page);
      await control(page, "duration").fill("90");
      await control(page, "duration").press("Tab");
      await stateIs(page, "available");
      assert.equal((await selected(page)).duration, "90");
      await page.locator("#form-save").click();
      await page.locator("#drawer").waitFor({ state: "hidden" });
    },
  );
  await scenario(
    "a booking form waits for no client, and a failed client search can be repeated",
    desktop,
    async ({ page, f, open }) => {
      await open();
      await add(page);
      await formAtTop(page);
      assert.equal(
        f.requests.some(({ path }) => path === "/api/clients"),
        false,
        "Clients are read only when somebody looks for one",
      );
      f.clientResponses.push(...outage());
      const search = page.locator("#booking-client-search"),
        hint = page.locator("#booking-client-hint");
      await search.fill("qa");
      await hint.filter({ hasText: "client-list outage" }).waitFor();
      assert.equal(await page.locator("[data-client-option]").count(), 0);
      await search.fill("qa client");
      await page.locator('[data-client-option="c1"]').waitFor();
      assert.doesNotMatch(await hint.textContent(), /outage/);

      // Nobody found: nothing lies over the fields for a new client.
      f.clientResponses.push({ clients: [] });
      await search.fill("somebody new");
      await hint.filter({ hasText: "No clients found." }).waitFor();
      assert.equal(
        await page.locator(".client-picker-list").isVisible(),
        false,
      );
      await page.locator("#new-client-check").check();
      assert.doesNotMatch(await hint.textContent(), /No clients/);
      await control(page, "newName").fill("Somebody New");
      await page.locator("#new-client-check").uncheck();
      await search.fill("");
      assert.equal(await hint.textContent(), "Walk-in · no client selected");
      await control(page, "serviceId").selectOption("s90");
      await stateIs(page, "available");
      assert.equal((await selected(page)).duration, "90");
    },
  );
  await scenario(
    "late details of a client stay with their own booking",
    desktop,
    async ({ page, f, open }) => {
      f.clients.push({
        id: "c2",
        name: "Second QA Client",
        phone: "+381600000002",
        email: "",
        instagram: "",
      });
      f.appointments = [
        booking("first", "tA", "r1", 0),
        {
          ...booking("second", "tB", "r2", 0),
          clientId: "c2",
          clientName: "Second QA Client",
        },
      ];
      const edit = async (id) => {
          await page.locator(`[data-appointment="${id}"]`).first().click();
          await page.locator("#appointment-summary-edit").click();
          await page.locator("#appointment-form").waitFor();
        },
        card = page.locator("#booking-client-chosen");
      const late = deferred();
      f.delayed.set("client:c1", late);
      await open();
      // The booking itself knows the name, so nobody waits for the rest.
      await edit("first");
      assert.match(await card.textContent(), /Fictional QA Client/);
      assert.doesNotMatch(await card.textContent(), /\+381|No contact/);
      assert.equal(await control(page, "clientId").inputValue(), "c1");
      assert.equal(await page.locator("#form-save").isEnabled(), true);
      await page.locator("#form-cancel").click();
      await edit("second");
      await card.filter({ hasText: "+381600000002" }).waitFor();
      const answered = page.waitForResponse(
        (r) => new URL(r.url()).searchParams.get("id") === "c1",
      );
      late.release();
      await answered;
      await renderedFrames(page);
      assert.match(await card.textContent(), /Second QA Client/);
      assert.equal(await control(page, "clientId").inputValue(), "c2");
      await page.locator("#form-cancel").click();
      await page.locator("#drawer").waitFor({ state: "hidden" });

      // Nor do they bring back a client who was removed from the form meanwhile.
      const slow = deferred();
      f.delayed.set("client:c1", slow);
      await edit("first");
      await chooseClient(page, "c2");
      const details = page.waitForResponse(
        (r) => new URL(r.url()).searchParams.get("id") === "c1",
      );
      slow.release();
      await details;
      await renderedFrames(page);
      assert.match(await card.textContent(), /Second QA Client/);
      assert.equal(await control(page, "clientId").inputValue(), "c2");
      await page.locator("#form-cancel").click();
      await page.locator("#drawer").waitFor({ state: "hidden" });

      const broken = deferred();
      broken.fail = true;
      broken.release();
      f.delayed.set("client:c1", broken);
      await edit("first");
      await card
        .filter({ hasText: "Contact details could not be loaded." })
        .waitFor();
      await control(page, "note").fill("Saved without the contacts");
      await page.locator("#form-save").click();
      await page.locator("#drawer").waitFor({ state: "hidden" });
      assert.equal(f.writes.at(-1).body.clientId, "c1");
    },
  );
  await scenario(
    "stale client search cannot replace a reopened booking's client list",
    desktop,
    async ({ page, f, open }) => {
      await open();
      await add(page);
      await stateIs(page, "available");
      const held = deferred();
      f.delayed.set("old-search", held);
      f.clientResponses.push({
        wait: held,
        clients: [{ id: "obsolete", name: "Obsolete search response" }],
      });
      const started = page.waitForRequest(
        (r) =>
          new URL(r.url()).pathname === "/api/clients" &&
          new URL(r.url()).searchParams.get("q") === "old search",
      );
      await page.locator("#booking-client-search").fill("old search");
      await started;
      await page.locator("#form-cancel").click();
      await add(page);
      await stateIs(page, "available");
      await chooseClient(page, "c1");
      const response = page.waitForResponse(
        (r) => new URL(r.url()).searchParams.get("q") === "old search",
      );
      held.release();
      await response;
      await page.evaluate(
        () =>
          new Promise((r) =>
            requestAnimationFrame(() => requestAnimationFrame(r)),
          ),
      );
      assert.equal((await selected(page)).clientId, "c1");
      assert.equal(
        await page.locator('[data-client-option="obsolete"]').count(),
        0,
      );
      assert.equal(
        await page.locator(".client-picker-list").isVisible(),
        false,
      );

      // In one form, too, the answer to an older text changes nothing: neither
      // the list of the newer one, nor a client chosen meanwhile.
      const search = page.locator("#booking-client-search"),
        late = async (text) => {
          const answer = deferred();
          f.delayed.set("late-" + text, answer);
          f.clientResponses.push({
            wait: answer,
            clients: [{ id: "obsolete", name: "Obsolete search response" }],
          });
          const asked = page.waitForRequest(
            (r) => new URL(r.url()).searchParams.get("q") === text,
          );
          await search.fill(text);
          const request = await asked;
          return async () => {
            const arrived = page.waitForResponse(
              (r) => r.request() === request,
            );
            answer.release();
            await arrived;
            await renderedFrames(page);
          };
        },
        option = page.locator('[data-client-option="c1"]');
      await page
        .locator("#booking-client-chosen .client-picker-remove")
        .click();
      let arrives = await late("slow text");
      await search.fill("client");
      await option.waitFor();
      await arrives();
      assert.equal(await page.locator("[data-client-option]").count(), 1);
      assert.equal(await option.count(), 1);
      arrives = await late("another slow text");
      await option.click();
      await arrives();
      assert.equal((await selected(page)).clientId, "c1");
      assert.equal(
        await page.locator(".client-picker-list").isVisible(),
        false,
      );
    },
  );
  for (const device of [desktop, tablet, phone])
    await scenario(
      "clients of one name are told apart by photo and contact in a list under the field",
      device,
      async ({ page, f, open }) => {
        const jelena = (number, extra = {}) => ({
          id: "j" + number,
          name: "Jelena",
          phone: `+38160000010${number}`,
          email: "",
          instagram: "",
          ...extra,
        });
        f.clients = [
          ...Array.from({ length: 8 }, (_, number) => jelena(number)),
          jelena(8, {
            name: "Jelena Fictional-With-A-Very-Long-Surname",
            instagram: "jelena.fictional",
            email: "a.very.long.fictional.address@example.test",
          }),
          jelena(9, { phone: "", instagram: "only.instagram" }),
          jelena(10, { phone: "", email: "only.mail@example.test" }),
          jelena(11, { phone: "" }),
        ];
        await open();
        await add(page);
        const search = page.locator("#booking-client-search"),
          list = page.locator(".client-picker-list"),
          options = list.locator("[data-client-option]"),
          card = page.locator("#booking-client-chosen"),
          hint = page.locator("#booking-client-hint"),
          chosen = () => control(page, "clientId").inputValue(),
          below = async () =>
            (await page.locator("#new-client-check").boundingBox()).y,
          walkIn = "Walk-in · no client selected",
          unfinished = "Choose a client from the list, or save as a walk-in.";
        assert.equal(await hint.textContent(), walkIn);
        assert.equal(await list.isVisible(), false);
        const place = await below(),
          stays = async (message) =>
            assert.ok(Math.abs((await below()) - place) <= 2, message);
        await search.fill("jelena");
        await options.first().waitFor();
        assert.equal(await options.count(), 12);
        const text = async (number) =>
          (await options.nth(number).locator(".client-picker-text").innerText())
            .split("\n")
            .map((line) => line.trim());
        assert.deepEqual(await text(0), ["Jelena", "+381600000100"]);
        assert.deepEqual(await text(1), ["Jelena", "+381600000101"]);
        assert.deepEqual(await text(8), [
          "Jelena Fictional-With-A-Very-Long-Surname",
          "+381600000108 · @jelena.fictional · a.very.long.fictional.address@example.test",
        ]);
        assert.deepEqual(await text(9), ["Jelena", "@only.instagram"]);
        assert.deepEqual(await text(10), ["Jelena", "only.mail@example.test"]);
        assert.deepEqual(await text(11), ["Jelena", "No contact details"]);
        await stays("The list moves nothing");
        await withinViewport(page, list, "Client list");
        await noPageOverflow(page, "Client list");
        assert.ok(
          (await options.first().boundingBox()).height >= 44,
          "A client is easy to press",
        );
        assert.equal(await search.getAttribute("aria-expanded"), "true");
        await capture(page, `${device.name}-client-list`);

        // Enter alone must neither save the form nor guess between clients.
        await search.press("Enter");
        await renderedFrames(page);
        assert.equal(await chosen(), "");
        assert.equal(await page.locator("#appointment-form").count(), 1);
        assert.equal(await list.isVisible(), true);

        // A press beside the list only closes it. What was typed chose nobody.
        await page
          .locator("#booking-treatment-heading")
          .evaluate((heading) =>
            heading.dispatchEvent(
              new PointerEvent("pointerdown", { bubbles: true }),
            ),
          );
        assert.equal(await list.isVisible(), false);
        assert.equal(await hint.textContent(), unfinished);
        await stays("The hint moves nothing either");
        assert.equal(await chosen(), "");
        if (device.mobile) await search.tap();
        else await search.click();
        await options.nth(1).waitFor();
        if (device.mobile) await options.nth(1).tap();
        else await options.nth(1).click();
        assert.equal(await chosen(), "j1");
        assert.equal(await list.isVisible(), false);
        assert.equal(await search.isVisible(), false);
        assert.match(await card.innerText(), /Jelena\s+\+381600000101/);
        await stays("The card takes the same room");
        await capture(page, `${device.name}-client-chosen`);

        // A new client sets the chosen one aside, for as long as it is wanted.
        await page.locator("#new-client-check").check();
        assert.equal(await control(page, "clientId").isDisabled(), true);
        assert.equal(
          await card.locator(".client-picker-remove").isDisabled(),
          true,
        );
        await page.locator("#new-client-check").uncheck();
        assert.equal(await chosen(), "j1");

        await card.locator(".client-picker-remove").click();
        assert.equal(await chosen(), "");
        assert.equal(await hint.textContent(), walkIn);
        assert.equal(
          await search.evaluate((field) => field === document.activeElement),
          true,
        );

        // On a phone the keyboard takes the lower half of the screen.
        await page.setViewportSize({
          width: device.viewport.width,
          height: 520,
        });
        await search.fill("jelena");
        await options.first().waitFor();
        await withinViewport(page, list, "Client list in a low window");
        const room = await list.evaluate((element) => {
          const box = element.getBoundingClientRect(),
            form = element.closest(".drawer-content").getBoundingClientRect();
          return { height: box.height, inside: box.bottom <= form.bottom };
        });
        assert.ok(
          room.height >= 150 && room.inside,
          "A few clients stay in sight: " + JSON.stringify(room),
        );
        await capture(page, `${device.name}-client-list-low`);
        await page.setViewportSize(device.viewport);
        await options.nth(3).click();
        await page.locator("#form-save").click();
        await page.locator("#drawer").waitFor({ state: "hidden" });
        assert.equal(f.writes.at(-1).body.clientId, "j3");
        assert.equal(f.writes.length, 1);
      },
    );
  for (const device of [desktop, phone])
    await scenario(
      "the buyer of a voucher and everybody with a share in a package come from the same list",
      device,
      async ({ page, f, open }) => {
        f.clients = Array.from({ length: 12 }, (_, number) => ({
          id: "j" + number,
          name: "Jelena",
          phone: "+3816000001" + String(number).padStart(2, "0"),
          email: "",
          instagram: "",
        }));
        const sold = [],
          // How many clients can be read and pressed, and how far the list ends
          // from what lies under it.
          seen = (id) =>
            page.evaluate((id) => {
              const list = document
                  .getElementById(id + "-results")
                  .closest(".client-picker-scroll"),
                box = list.getBoundingClientRect(),
                form = list.closest(".drawer-content"),
                bar = document.getElementById("mobile-navigation"),
                end = form
                  ? form.getBoundingClientRect().bottom
                  : bar.offsetHeight
                    ? bar.getBoundingClientRect().top
                    : innerHeight;
              return {
                clients: [
                  ...list.querySelectorAll("[data-client-option]"),
                ].filter((option) => {
                  const { left, top, width, height } =
                    option.getBoundingClientRect();
                  return option.contains(
                    document.elementFromPoint(
                      left + width / 2,
                      top + height / 2,
                    ),
                  );
                }).length,
                space: Math.round(end - box.bottom),
              };
            }, id),
          wellPlaced = async (id) => {
            const { clients, space } = await seen(id);
            assert.ok(clients >= 5, `${id}: ${clients} clients in sight`);
            assert.ok(space >= 6, `${id}: ${space} pixels below the list`);
          };
        await page.route("**/api/sales/checkout", (route) => {
          sold.push(route.request().postDataJSON());
          return route.fulfill({
            status: 201,
            json: {
              sale: {
                reference: "Fictional sale",
                createdAt: "2026-10-14T10:00:00Z",
                paymentMethod: "cash",
                totalCents: 940000,
                netCents: 940000,
                voidedCents: 0,
                refundedCents: 0,
                vouchers: [],
              },
            },
          });
        });
        await mockEmptyGiftVoucherRegister(page);
        await page.route("**/api/sales/settings", (route) =>
          route.fulfill({
            json: { design: { title: "QA Gift", theme: "ivory", terms: "" } },
          }),
        );
        await page.route("**/api/sales/preview", (route) =>
          route.fulfill({ json: { html: "<p>Fictional gift</p>" } }),
        );
        await page.route("**/api/packages", (route) =>
          route.fulfill({ json: { packages: [] } }),
        );
        const addGift = async () => {
          await page.locator('[data-service="s60"]').click();
          await page.locator("#voucher-validity").selectOption("none");
          await page
            .getByRole("button", { name: "Preview gift", exact: true })
            .click();
          await page.locator("#save-cart-item").click();
          await page.locator("#drawer").waitFor({ state: "hidden" });
        };
        await open();
        await navigate(page, "sales");
        await page.locator("#new-sale").click();
        await addGift();
        await page.locator("#buyer-mode").selectOption("existing");
        await page.locator("#buyer-search").fill("jelena");
        await page.locator('[data-client-option="j0"]').waitFor();
        await wellPlaced("buyer");
        await capture(page, `${device.name}-sale-client-list`);
        await page.locator('[data-client-option="j4"]').click();
        const card = page.locator("#buyer-chosen");
        assert.match(await card.innerText(), /Jelena\s+\+381600000104/);
        // Another gift draws the cart again, and the buyer stays in it.
        await addGift();
        assert.match(await card.innerText(), /\+381600000104/);
        await page.locator("#payment-confirmed").check();
        await page.locator("#complete-sale").click();
        await page.getByText("Sale Fictional sale", { exact: true }).waitFor();
        assert.deepEqual(
          sold.map(({ buyerId, items }) => [buyerId, items.length]),
          [["j4", 2]],
        );

        await page.locator("#back-to-sales").click();
        await page.locator("#sales-massage-packages").click();
        await page.locator("#package-issue").click();
        await chooseClient(page, "j1", { field: "package-buyer", q: "jelena" });
        const share = page.locator("#package-share-search"),
          offered = page.locator("#package-share-results [data-client-option]");
        // The last field of a long form: the form moves up for the list.
        await share.fill("jelena");
        await offered.first().waitFor();
        await wellPlaced("package-share");
        await withinViewport(page, share, "Field above the list");
        await capture(page, `${device.name}-package-share-list`);
        const ids = () =>
          offered.evaluateAll((all) =>
            all.map(({ dataset }) => dataset.clientOption),
          );
        assert.equal((await ids()).includes("j1"), false, "The package's own");
        await page
          .locator('#package-share-results [data-client-option="j2"]')
          .click();
        assert.match(
          await page.locator("#package-shared-list").innerText(),
          /Jelena\s+\+381600000102/,
        );
        assert.equal(await share.inputValue(), "");
        assert.equal(
          await share.evaluate((field) => field === document.activeElement),
          true,
          "Ready for the next one",
        );
        await share.fill("jelena");
        await offered.first().waitFor();
        const left = await ids();
        assert.deepEqual(
          ["j1", "j2"].filter((id) => left.includes(id)),
          [],
          "Nobody is added twice",
        );
        assert.equal(left.length, 10);
      },
    );
  await scenario(
    "a client is found and chosen with the keyboard alone",
    desktop,
    async ({ page, f, open }) => {
      f.clients = ["Ana", "Mila", "Vera"].map((name, index) => ({
        id: "k" + index,
        name: "Fictional " + name,
        phone: "+38160000020" + index,
        email: "",
        instagram: "",
      }));
      await open();
      await add(page);
      const search = page.locator("#booking-client-search"),
        list = page.locator(".client-picker-list"),
        chosen = () => control(page, "clientId").inputValue(),
        active = () =>
          page.evaluate(() => {
            const id = document
              .querySelector("#booking-client-search")
              .getAttribute("aria-activedescendant");
            return id ? document.getElementById(id).dataset.clientOption : null;
          });
      await search.fill("fictional");
      await list.waitFor();
      assert.equal(await active(), null);
      await search.press("ArrowDown");
      assert.equal(await active(), "k0");
      await search.press("ArrowDown");
      await search.press("ArrowDown");
      await search.press("ArrowDown");
      assert.equal(await active(), "k0", "After the last one comes the first");
      await search.press("ArrowUp");
      assert.equal(await active(), "k2");
      assert.equal(
        await page.locator('[role="option"][aria-selected="true"]').count(),
        1,
      );

      // Escape closes the list, and not the form with what is already written.
      await search.press("Escape");
      assert.equal(await list.isVisible(), false);
      assert.equal(await page.locator("#appointment-form").count(), 1);
      assert.equal(await search.inputValue(), "fictional");
      assert.equal(await chosen(), "");
      await search.press("ArrowDown");
      await list.waitFor();
      await search.press("ArrowDown");
      await search.press("ArrowDown");
      await search.press("Enter");
      assert.equal(await chosen(), "k1");
      assert.equal(f.writes.length, 0, "Enter chose a client, nothing more");
      assert.equal(await page.locator("#appointment-form").count(), 1);

      // The only client found needs no arrow. An older answer does not count.
      await page
        .locator("#booking-client-chosen .client-picker-remove")
        .click();
      const held = deferred();
      f.delayed.set("only-one", held);
      f.clientResponses.push({ wait: held, clients: [f.clients[2]] });
      await search.fill("vera");
      await search.press("Enter");
      assert.equal(await chosen(), "");
      held.release();
      await page.locator('[data-client-option="k2"]').waitFor();
      // Nor does it count when its client was already marked with an arrow.
      await search.press("ArrowDown");
      assert.equal(await active(), "k2");
      const newer = deferred();
      f.delayed.set("newer-text", newer);
      f.clientResponses.push({ wait: newer, clients: [f.clients[2]] });
      await search.fill("fictional vera");
      assert.equal(await active(), null);
      await search.press("Enter");
      await renderedFrames(page);
      assert.equal(await chosen(), "", "The list is still that of “vera”");
      const answered = page.waitForResponse(
        (r) => new URL(r.url()).searchParams.get("q") === "fictional vera",
      );
      newer.release();
      await answered;
      await renderedFrames(page);
      await search.press("Enter");
      assert.equal(await chosen(), "k2");
      assert.equal(f.writes.length, 0);
      await page.locator("#form-save").click();
      await page.locator("#drawer").waitFor({ state: "hidden" });
      assert.equal(f.writes.at(-1).body.clientId, "k2");
    },
  );
  for (const device of [desktop, phone])
    await scenario(
      "a name typed letter by letter is looked for once the typing stops",
      device,
      async ({ page, open }) => {
        const asked = [],
          // Letters come faster than the pause, then something else may happen.
          type = (field, text, then = "") =>
            page.evaluate(
              async ([field, text, then]) => {
                const input = document.querySelector(field);
                for (let end = 1; end <= text.length; end++) {
                  if (end > 1)
                    await new Promise((next) => setTimeout(next, 100));
                  input.value = text.slice(0, end);
                  input.dispatchEvent(new Event("input", { bubbles: true }));
                }
                if (then.startsWith("#page=")) location.hash = then;
                else if (then) document.querySelector(then).click();
              },
              [field, text, then],
            ),
          pause = () => page.waitForTimeout(400);
        page.on("request", (request) => {
          const { pathname, searchParams } = new URL(request.url());
          if (pathname === "/api/clients") asked.push(searchParams.get("q"));
        });
        const option = page.locator('[data-client-option="c1"]');
        await open();
        await add(page);
        await type("#booking-client-search", "fic");
        await option.waitFor();
        await type("#booking-client-search", "client");
        await pause();
        assert.deepEqual(asked, ["fic", "client"]);
        // A list that was closed comes back without a pause.
        await page.locator("#booking-client-search").press("Escape");
        await option.waitFor({ state: "hidden" });
        await page.locator("#booking-client-search").press("ArrowDown");
        await option.waitFor();
        assert.deepEqual(asked.splice(0), ["fic", "client", "client"]);
        await type("#booking-client-search", "late", "#form-cancel");
        await page.locator("#drawer").waitFor({ state: "hidden" });
        await pause();
        assert.deepEqual(asked, [], "Nobody waits for it in a closed form");

        await navigate(page, "clients");
        await page.locator('[data-profile="c1"]').waitFor();
        await type("#client-search", "fictional");
        await pause();
        assert.deepEqual(asked.splice(0), ["", "fictional"]);
        await type("#client-search", "late", "#page=team");
        await page.locator('[data-team="tA"]').waitFor();
        await pause();
        assert.deepEqual(asked, [], "Nor on a page that was left");
        assert.equal(await page.locator("#app-error").isVisible(), false);
      },
    );
  await scenario(
    "a long list of clients says that it is cut",
    phone,
    async ({ page, f, open }) => {
      const many = (length) =>
          Array.from({ length }, (_, index) => ({
            id: "m" + index,
            name: "Fictional Jelena",
            phone: "+3816000" + (1000 + index),
            email: "",
            instagram: "",
          })),
        note = "Only the first 100 are listed.";
      await open();
      await add(page);
      const search = page.locator("#booking-client-search"),
        list = page.locator(".client-picker-list");
      f.clientResponses.push({ clients: many(99) }, { clients: many(100) });
      await search.fill("jele");
      await page.locator('[data-client-option="m98"]').waitFor();
      assert.equal((await list.textContent()).includes(note), false);
      await search.fill("jelena");
      await page.locator('[data-client-option="m99"]').waitFor();
      await list
        .filter({
          hasText: `${note} Add a surname or a part of the phone number.`,
        })
        .waitFor();
    },
  );
  await scenario(
    "existing appointment click and drag do not open empty-slot actions",
    desktop,
    async ({ page, f, open }) => {
      f.appointments = [booking("existing", "tA", "r1", 0)];
      await open();
      await selectMode(page, "rooms");
      const event = page.locator('[data-appointment="existing"]');
      await event.click();
      await page.locator("#appointment-summary-edit").waitFor();
      await page.locator("#appointment-summary-edit").click();
      await page.locator("#appointment-form").waitFor();
      assert.equal(
        await page.locator("#drawer-title").textContent(),
        "Appointment details",
      );
      assert.equal(
        await page.locator("#calendar-slot-menu").isVisible(),
        false,
      );
      assert.equal(await page.locator("#booking-availability").count(), 0);
      await control(page, "serviceId").selectOption("s90");
      assert.equal((await selected(page)).duration, "90");
      await page.locator("#form-save").click();
      await page.locator("#drawer").waitFor({ state: "hidden" });
      assert.equal(f.writes.at(-1).body.duration, 90);
      await page
        .locator('[data-appointment="existing"][aria-label*="90 minutes"]')
        .waitFor();
      const grip = await bodyPoint(event);
      await page.mouse.move(grip.x, grip.y);
      await page.mouse.down();
      await page.mouse.move(grip.x, grip.y + (await pixels(page, 10)), {
        steps: 5,
      });
      const moved = page.waitForResponse(
        (r) =>
          r.request().method() === "PUT" &&
          r.url().endsWith("/api/appointments/existing"),
      );
      await page.mouse.up();
      await moved;
      await page
        .locator("#calendar-reschedule-bar")
        .waitFor({ state: "hidden" });
      assert.equal(f.writes.at(-1).method, "PUT");
      assert.equal(f.writes.at(-1).body.start, 610);
      assert.equal(
        await page.locator("#calendar-slot-menu").isVisible(),
        false,
      );
      assert.equal(await page.locator("#drawer").isVisible(), false);
    },
  );
  await scenario(
    "drag preview batches pointer bursts and saves the exact release point",
    desktop,
    async ({ page, f, open }) => {
      f.appointments = [booking("batched-drag", "tA", "r1", 0)];
      await open();
      await selectMode(page, "rooms");
      const saved = page.waitForResponse(
        (response) =>
          response.request().method() === "PUT" &&
          response.url().endsWith("/api/appointments/batched-drag"),
      );
      const trace = await page
        .locator('[data-appointment="batched-drag"]')
        .evaluate(
          async (card, minute) => {
            const root = card.closest("#calendar-scroll"),
              box = card.getBoundingClientRect(),
              x = box.left + box.width / 2,
              y = box.top + 24;
            // Dispatch within one browser task to put every sample before the next frame.
            const pointer = (type, minutes) =>
              (type === "pointerdown" ? card : document).dispatchEvent(
                new PointerEvent(type, {
                  bubbles: true,
                  cancelable: true,
                  pointerId: 101,
                  pointerType: "mouse",
                  isPrimary: true,
                  button: 0,
                  buttons: type === "pointerup" ? 0 : 1,
                  clientX: x,
                  clientY: y + minutes * minute,
                }),
              );
            const nextFrame = () =>
              new Promise((done) =>
                requestAnimationFrame(() => requestAnimationFrame(done)),
              );
            const preview = () =>
              root.querySelector(".calendar-reschedule-preview");
            pointer("pointerdown", 0);
            pointer("pointermove", 5);
            await nextFrame();

            let paints = 0;
            const observer = new MutationObserver((mutations) => {
              for (const mutation of mutations)
                for (const node of mutation.addedNodes)
                  if (node.classList?.contains("calendar-reschedule-preview"))
                    paints++;
            });
            observer.observe(root, { childList: true, subtree: true });
            for (const minutes of [10, 15, 20]) pointer("pointermove", minutes);
            await nextFrame();
            const burstPaints = paints,
              afterBurst = document.querySelector(
                "#calendar-reschedule-time",
              ).textContent,
              currentPreview = preview();

            for (const minutes of [19, 21, 20]) pointer("pointermove", minutes);
            await nextFrame();
            const sameSlotPreserved = currentPreview === preview();
            const sameSlotPaints = paints - burstPaints;
            observer.disconnect();

            pointer("pointermove", 25);
            pointer("pointerup", 30);
            return {
              burstPaints,
              sameSlotPaints,
              sameSlotPreserved,
              afterBurst,
            };
          },
          await pixelsPerMinute(page),
        );
      assert.equal((await saved).status(), 200);
      assert.deepEqual(trace, {
        burstPaints: 1,
        sameSlotPaints: 0,
        sameSlotPreserved: true,
        afterBurst: "10:20–11:20 · 60 min",
      });
      assert.equal(f.writes.length, 1);
      assert.equal(
        f.writes[0].body.start,
        630,
        "Pointerup takes precedence over queued movement",
      );
    },
  );
  await scenario(
    "a drag frame preserves both room and therapist changes before release",
    desktop,
    async ({ page, f, open }) => {
      f.appointments = [booking("combined-drag", "tA", "r1", 0)];
      await open();
      await selectMode(page, "all");
      const saved = page.waitForResponse(
        (response) =>
          response.request().method() === "PUT" &&
          response.url().endsWith("/api/appointments/combined-drag"),
      );
      await page
        .locator('[data-resource="tA"] [data-appointment="combined-drag"]')
        .evaluate(
          (card, minute) => {
            const box = card.getBoundingClientRect(),
              centre = (element) => {
                const rect = element.getBoundingClientRect();
                return rect.left + rect.width / 2;
              },
              roomX = centre(document.querySelector('[data-resource="r2"]')),
              therapistX = centre(
                document.querySelector('[data-resource="tC"]'),
              );
            const send = (type, x, minutes) =>
              (type === "pointerdown" ? card : document).dispatchEvent(
                new PointerEvent(type, {
                  bubbles: true,
                  cancelable: true,
                  pointerId: 103,
                  pointerType: "mouse",
                  isPrimary: true,
                  button: 0,
                  buttons: type === "pointerup" ? 0 : 1,
                  clientX: x,
                  clientY: box.top + 24 + minutes * minute,
                }),
              );
            send("pointerdown", centre(card), 0);
            send("pointermove", roomX, 5);
            send("pointermove", therapistX, 10);
            send("pointerup", therapistX, 15);
          },
          await pixelsPerMinute(page),
        );
      assert.equal((await saved).status(), 200);
      assert.equal(f.writes.length, 1);
      const [{ body }] = f.writes;
      assert.equal(body.roomId, "r2");
      assert.equal(body.therapistId, "tC");
      assert.equal(body.start, 615);
    },
  );
  await scenario(
    "pointer cancellation clears an active block move before queued frames",
    desktop,
    async ({ page, f, open }) => {
      f.blocks = [calendarBlock("cancelled-block-drag", { start: 660 })];
      await open();
      await selectMode(page, "rooms");
      const selected = page.locator(
        '[data-calendar-block="cancelled-block-drag"]',
      );
      const started = await selected.evaluate((card) => {
        const box = card.getBoundingClientRect(),
          options = {
            bubbles: true,
            cancelable: true,
            pointerId: 102,
            pointerType: "mouse",
            isPrimary: true,
            button: 0,
            buttons: 1,
            clientX: box.left + box.width / 2,
            clientY: box.top + 24,
          };
        card.dispatchEvent(new PointerEvent("pointerdown", options));
        document.dispatchEvent(
          new PointerEvent("pointermove", {
            ...options,
            clientY: options.clientY + 25,
          }),
        );
        const draftStarted = !!document.querySelector(
          ".calendar-reschedule-preview",
        );
        document.dispatchEvent(
          new PointerEvent("pointercancel", { ...options, buttons: 0 }),
        );
        return draftStarted;
      });
      assert.equal(started, true);
      await renderedFrames(page);
      assert.equal(
        await page
          .locator("#calendar-reschedule-bar, .calendar-reschedule-preview")
          .count(),
        0,
      );
      assert.equal(await selected.isVisible(), true);
      assert.match(
        await selected.locator(".block-time").textContent(),
        /11:00–11:45/,
      );
      assert.equal(f.blockWrites.length, 0);
    },
  );
  await scenario(
    "therapist calendar remains read-only without slot actions",
    desktop,
    async ({ page, f, open }) => {
      f.role = "therapist";
      f.appointments = [booking("read-only", "tA", "r1", 0)];
      await open();
      await selectMode(page, "rooms");
      const column = page.locator('[data-resource="r1"]'),
        box = await column.boundingBox();
      await page.mouse.move(
        box.x + box.width * 0.75,
        box.y + (await pixelAt(page, 595)),
      );
      await page.mouse.click(
        box.x + box.width * 0.75,
        box.y + (await pixelAt(page, 595)),
      );
      assert.equal(
        await page.locator("#calendar-slot-menu").isVisible(),
        false,
      );
      assert.equal(
        await page.locator(".calendar-slot-hint:visible").count(),
        0,
      );
      assert.equal(await page.locator("#appointment-add").count(), 0);
      assert.equal(await page.locator(".drag-grip").count(), 0);
      assert.equal(
        await page.locator("#calendar-show-client-names").count(),
        0,
      );
      await page.locator('[data-appointment="read-only"]').click();
      await page.locator("#drawer").waitFor();
      assert.equal(await page.locator("#appointment-form").count(), 0);
      assert.doesNotMatch(
        await page.locator("#drawer").textContent(),
        /Fictional QA Client/,
      );
      assert.equal(f.writes.length, 0);
    },
  );
  const compactCalendarPhone = {
    ...phone,
    viewport: { ...phone.viewport, width: 375 },
  };
  for (const device of [desktop, tablet, compactCalendarPhone]) {
    await scenario(
      "readable calendar colours and complete emoji across bookings and notes",
      device,
      async ({ page, f, open }) => {
        const therapistEmoji = "👩🏽‍🔧";
        f.catalogue.therapists[0].name = `${therapistEmoji} Anja`;
        f.catalogue.therapists[1].name = "🐈 Bojana";
        f.catalogue.therapists[2].name = "🐦 Cara";
        const appointments = [
          {
            ...booking("colour-combination", "tA", "r1", 0, 600),
            clientName: "🌟 Dana",
            serviceName: "Rei Combination 60 min",
            color: "#3aa6bf",
            hasTags: true,
            requestedTherapistId: "tA",
            note: "🎵 Play the guest’s playlist",
          },
          {
            ...booking("colour-rose", "tB", "r1", 1, 600),
            clientName: "✨ Eva",
            serviceName: "Aroma Oil 60 min",
            color: "#d982ab",
          },
          {
            ...booking("colour-back", "tC", "r2", 0, 615),
            clientName: "🪷 Mira",
            serviceName: "Back & Shoulders 60 min",
            color: TREATMENT_COLOURS.find(({ key }) => key === "back").color,
          },
          {
            ...booking("colour-amber", "tA", "r1", 0, 690, 90),
            clientName: "⭐ Isa",
            serviceName: "Traditional Thai 90 min",
            // An existing Thai treatment can still carry the legacy preset.
            color: "#e7a346",
          },
          {
            ...booking("colour-facial", "tB", "r1", 1, 855, 45),
            clientName: "🌿 Ana",
            serviceName: "Head & Facial 45 min",
            color: TREATMENT_COLOURS.find(({ key }) => key === "facial").color,
          },
          {
            ...booking("colour-afternoon", "tC", "r2", 0, 900, 75),
            clientName: "🌸 Luka",
            serviceName: "Aroma Oil 75 min",
            color: "#d982ab",
          },
        ];
        const imported = {
          ...booking("history:colour-foot", "tC", "r2", 0, 705),
          imported: true,
          sourceStatus: "Confirmed",
          clientName: "🏳️‍🌈 Nika",
          serviceName: "Foot Massage 60 min",
          color: "#76b896",
        };
        const noShow = {
          ...booking("history:colour-no-show", "tB", "r1", 1, 750),
          imported: true,
          status: "no_show",
          sourceStatus: "No Show",
          clientName: "⭐ Vila",
          serviceName: "Rei Combination 60 min",
          color: "#3aa6bf",
        };
        f.appointments = appointments;
        f.calendarHistory = [imported, noShow];
        f.catalogue.services = [...appointments, imported].map((a) => ({
          id: a.id,
          name: a.serviceName,
          color: a.color,
          duration: a.duration,
          active: true,
        }));
        f.blocks = [
          calendarBlock("colour-block", {
            resourceType: "therapist",
            resourceId: "tB",
            bed: null,
            start: 675,
            title: "⏸️ Break",
            note: "🍲 Lunch break",
          }),
          calendarBlock("colour-note", {
            resourceType: "therapist",
            resourceId: "tA",
            bed: null,
            start: 795,
            title: "📌 Set up hot towels",
            note: "🧺 Check the supplies",
            blocksAvailability: false,
          }),
        ];

        await open();
        await blockMoveView(page, device === desktop ? "all" : "therapists");
        const header = page
          .locator('#calendar-headers [data-kind="therapist"]')
          .first();
        assert.match(await header.innerText(), /👩🏽‍🔧 Anja/u);
        assert.ok(
          (await header.locator(".avatar").textContent()).startsWith(
            therapistEmoji,
          ),
        );

        const therapistCard = (a) =>
          page.locator(
            `[data-resource="${a.therapistId}"] [data-appointment="${a.id}"]`,
          );
        const native = therapistCard(appointments[0]);
        const assertTimeFits = async () => {
          const fits = await native.locator(".event-end").evaluate((end) => {
            const range = document.createRange();
            range.selectNodeContents(end);
            const text = range.getBoundingClientRect();
            return (
              end.checkVisibility() &&
              text.right <=
                end.closest(".event-time").getBoundingClientRect().right + 1
            );
          });
          assert.ok(
            fits,
            "End time fits on a full-width card with a tag and heart",
          );
        };
        await assertTimeFits();
        assert.equal(
          await native.locator("[data-appointment-tags]").isVisible(),
          true,
        );
        const nameFits = await native
          .locator(".event-client")
          .evaluate((name) => {
            const range = document.createRange();
            range.selectNodeContents(name);
            const style = getComputedStyle(name);
            const width =
              name.getBoundingClientRect().width -
              parseFloat(style.paddingLeft) -
              parseFloat(style.paddingRight);
            return (
              name.checkVisibility() &&
              range.getBoundingClientRect().width <= width
            );
          });
        assert.ok(
          nameFits,
          "The full name fits beside time or below the treatment",
        );
        await capture(page, `${device.name}-calendar-colours-emoji`);

        const contrast = () =>
          page.locator(".calendar-card").evaluate((root) => {
            const ctx = document.createElement("canvas").getContext("2d");
            const luminance = (color, underneath) => {
              ctx.clearRect(0, 0, 1, 1);
              if (underneath) {
                ctx.fillStyle = underneath;
                ctx.fillRect(0, 0, 1, 1);
              }
              ctx.fillStyle = color;
              ctx.fillRect(0, 0, 1, 1);
              return [...ctx.getImageData(0, 0, 1, 1).data]
                .slice(0, 3)
                .reduce((sum, v, index) => {
                  const value = v / 255;
                  const linear =
                    value <= 0.04045
                      ? value / 12.92
                      : ((value + 0.055) / 1.055) ** 2.4;
                  return sum + linear * [0.2126, 0.7152, 0.0722][index];
                }, 0);
            };
            const ratio = (a, b) =>
              (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
            const measure = (element, surface = element) => {
              const { color, fontWeight } = getComputedStyle(element);
              const { backgroundColor } = getComputedStyle(surface);
              const background = luminance(backgroundColor);
              return {
                backgroundColor,
                background,
                fontWeight,
                ratio: ratio(background, luminance(color)),
              };
            };
            const headers = root.querySelector(".calendar-headers");
            const timeAxis = root.querySelector(".time-axis");
            const grid = getComputedStyle(root);
            const gridBackground = luminance(grid.backgroundColor);
            const gridContrast = (variable) => {
              const color = grid.getPropertyValue(variable).trim();
              return color
                ? ratio(gridBackground, luminance(color, grid.backgroundColor))
                : 0;
            };
            return {
              grid: luminance(
                getComputedStyle(root.querySelector(".calendar-column"))
                  .backgroundColor,
              ),
              header: measure(headers.firstElementChild),
              resourceDetail: measure(headers.querySelector("small"), headers),
              hour: measure(timeAxis.querySelector(".time-hour"), timeAxis),
              halfHour: measure(
                timeAxis.querySelector(".time-half-hour"),
                timeAxis,
              ),
              noShow: measure(
                root.querySelector(".is-no-show .event-history-status"),
              ),
              headerAgainstGrid: ratio(
                luminance(getComputedStyle(headers).backgroundColor),
                gridBackground,
              ),
              quarterLine: gridContrast("--calendar-grid-line"),
              unavailable: gridContrast("--calendar-inactive-stripe-alt"),
              events: [
                ...root.querySelectorAll(".calendar-event:not(.is-released)"),
              ].map((card) => measure(card)),
            };
          });
        const cardWeights = () =>
          native.evaluate((card) =>
            [".event-time", ".event-service", ".event-client"].map((selector) =>
              Number(getComputedStyle(card.querySelector(selector)).fontWeight),
            ),
          );
        const weights = await cardWeights();
        assert.ok(
          weights[0] === 400 && weights[1] >= 600 && weights[2] <= 500,
          JSON.stringify(weights),
        );
        const light = await contrast();
        const cardWidth = (await native.boundingBox()).width;
        const mobileView = device === compactCalendarPhone;
        if (mobileView) await page.locator("#calendar-view-options").click();
        const appearance = page.getByRole("checkbox", {
          name: "Dark calendar",
          exact: true,
        });
        assert.equal(await appearance.isChecked(), false);
        await appearance.check();
        if (mobileView) await page.locator("#drawer-close").click();
        await renderedFrames(page);
        const dark = await contrast();
        assert.ok(dark.grid < light.grid / 3);
        for (const [look, measured] of Object.entries({ light, dark }))
          for (const label of [
            "header",
            "resourceDetail",
            "hour",
            "halfHour",
            "noShow",
          ])
            assert.ok(
              measured[label].ratio >= 4.5,
              `${look} ${label} contrast ${measured[label].ratio.toFixed(2)}:1`,
            );
        assert.ok(light.events.every(({ ratio }) => ratio >= 4.5));
        assert.ok(
          light.headerAgainstGrid >= 3,
          "The header band frames the day in the light calendar",
        );
        for (const time of [dark.hour, dark.halfHour])
          assert.equal(
            time.fontWeight,
            "400",
            "Hour labels use regular weight",
          );
        assert.ok(dark.events.every(({ ratio }) => ratio >= 4.5));
        assert.ok(
          dark.headerAgainstGrid >= 1.1,
          "Header is distinct from the open grid",
        );
        assert.ok(
          dark.quarterLine >= 1.5,
          "Quarter-hour rules are visible on the open grid",
        );
        assert.ok(
          dark.unavailable >= 1.25,
          "Unavailable stripes are distinct from open time",
        );
        assert.ok(
          new Set(dark.events.map(({ backgroundColor }) => backgroundColor))
            .size >= 4,
        );
        assert.equal(
          (await native.boundingBox()).width,
          cardWidth,
          "Switching appearance preserves card width",
        );
        await assertTimeFits();
        assert.deepEqual(await cardWeights(), weights);
        if (mobileView) {
          const fullTreatment = await native
            .locator(".event-service")
            .evaluate((title) => title.scrollHeight <= title.clientHeight + 3);
          assert.ok(
            fullTreatment,
            "The full treatment fits on the compact phone card",
          );
        }
        await capture(page, `${device.name}-calendar-dark`);

        if (device === desktop) {
          await native.hover();
          const tooltip = page.getByRole("tooltip");
          await tooltip
            .getByText(appointments[0].clientName, { exact: true })
            .waitFor();
          assert.equal(
            await tooltip.locator(".appointment-client-symbol").textContent(),
            "🌟",
          );
          await page.keyboard.press("Escape");
        }
        await therapistCard(imported).click();
        const summary = page.locator("#drawer .appointment-summary");
        await summary.getByText(imported.clientName, { exact: true }).waitFor();
        assert.equal(
          await summary.locator(".appointment-client-symbol").textContent(),
          "🏳️‍🌈",
        );
        if (mobileView) {
          await page.locator("#drawer-close").click();
          await page.locator("#calendar-view-options").click();
          await page
            .getByRole("checkbox", { name: "Show client names", exact: true })
            .uncheck();
          assert.equal(await appearance.isChecked(), true);
          await capture(page, "phone-calendar-dark-options");
          await page.locator("#drawer-close").click();
          await renderedFrames(page);
          assert.equal(
            await native.locator(".event-client").isVisible(),
            false,
          );
          await capture(page, "phone-calendar-dark-no-client-names");
        }
        if (device === desktop) {
          await page.locator("#drawer-close").click();
          f.appointments = [];
          f.calendarHistory = [];
          f.blocks = [];
          await refreshCalendar(page);
          await page
            .locator(".calendar-event")
            .first()
            .waitFor({ state: "detached" });
          await page.locator("#calendar-scroll").evaluate(
            (el, top) => {
              el.scrollTop = top;
            },
            await pixelAt(page, 510),
          );
          await renderedFrames(page);
          await capture(page, "desktop-calendar-dark-empty");
        }
        assert.equal(f.writes.length + f.blockWrites.length, 0);
      },
    );
  }
  for (const device of [desktop, tablet, compactCalendarPhone]) {
    await scenario(
      "calendar cards give treatment priority when names and time compete for space",
      device,
      async ({ page, f, open }) => {
        f.catalogue.rooms.push({ id: "r3", name: "QA Quiet", capacity: 1 });
        const longName =
            "Fictional Guest Milena Aleksandra Jovanović-Petrović Kovačević Vukadinović Đorđević",
          longTreatment =
            "QA Long Treatment — Signature Thai and Aroma Oil Massage";
        f.appointments = [
          { ...booking("inline", "tA", "r1", 0, 600, 30), clientName: "Lia" },
          booking("quarter", "tB", "r2", 0, 600, 15),
          booking("five", "tC", "r3", 0, 610, 5),
          {
            ...booking("overlap-a", "tA", "r1", 0, 660, 30),
            serviceName: longTreatment,
          },
          booking("overlap-b", "tB", "r1", 1, 660, 30),
          { ...booking("below", "tC", "r3", 0, 660, 60), clientName: longName },
        ];
        await open();
        await selectMode(page, "rooms");
        const scrollTop = await pixelAt(page, 570);
        await page.locator("#calendar-scroll").evaluate((el, top) => {
          el.scrollTop = top;
        }, scrollTop);
        await renderedFrames(page);

        const rows = {};
        for (const { id, serviceName } of f.appointments) {
          const card = page.locator(`[data-appointment="${id}"]`);
          rows[id] = await card.evaluate((el) => {
            const bounds = el.getBoundingClientRect();
            const measure = (selector) => {
              const node = el.querySelector(selector);
              if (!node?.checkVisibility({ visibilityProperty: true }))
                return null;
              const range = document.createRange();
              range.selectNodeContents(node);
              const box = node.getBoundingClientRect();
              return {
                top: box.top,
                bottom: box.bottom,
                width: box.width,
                fits:
                  range.getClientRects().length > 0 &&
                  box.top >= bounds.top - 1 &&
                  box.bottom <= bounds.bottom + 1,
              };
            };
            return {
              width: bounds.width,
              name: measure(".event-client"),
              time: measure(".event-start"),
              treatment: measure(".event-service"),
            };
          });
          assert.ok(
            (await card.getAttribute("aria-label")).includes(serviceName),
          );
          const { treatment, name } = rows[id];
          if (id !== "five" || treatment)
            assert.ok(
              treatment?.fits && treatment.width >= 20,
              `Treatment clips on ${id} ${JSON.stringify(rows[id])}`,
            );
          if (name)
            assert.ok(
              name.fits,
              `Client clips on ${id} ${JSON.stringify(rows[id])}`,
            );
        }
        const { inline, below } = rows;
        assert.ok(
          inline.name &&
            inline.time &&
            Math.abs(inline.name.top - inline.time.top) <= 3,
          JSON.stringify(inline),
        );
        assert.ok(
          below.name && below.name.top >= below.treatment.bottom - 1,
          JSON.stringify(below),
        );
        assert.match(
          await page
            .locator('[data-appointment="five"]')
            .getAttribute("aria-label"),
          /10:10.*10:15/,
        );
        assert.ok(rows["overlap-a"].width < inline.width * 0.6);
        assert.ok(rows["overlap-b"].width < inline.width * 0.6);
        if (device === compactCalendarPhone)
          assert.equal(rows.quarter.name, null);
        await capture(page, `${device.name}-calendar-treatment-priority`);
      },
    );
  }
  for (const device of [desktop, compactCalendarPhone]) {
    await scenario(
      "calendar client-name preference persists independently of Dark calendar",
      device,
      async ({ page, f, open }) => {
        if (device.mobile) f.role = "reception";
        const native = {
          ...booking("native-name", "tA", "r1", 0),
          clientName: "👩🏽‍🔧 Fictional Native Calendar Guest",
        };
        const imported = {
          ...booking("history:imported-name", "tB", "r1", 0, 660, 90),
          imported: true,
          sourceStatus: "Confirmed",
          clientName: "🏳️‍🌈 Fictional Imported Calendar Guest",
          serviceName: "Fictional Imported Treatment",
        };
        f.appointments = [native];
        f.calendarHistory = [imported];

        await open();
        const clientStyles = () =>
          page.locator("#client-search").evaluate((field) => {
            const style = getComputedStyle(field);
            return [
              style.backgroundColor,
              style.color,
              getComputedStyle(document.body).backgroundColor,
            ];
          });
        await navigate(page, "clients");
        const lightClientStyles = await clientStyles();
        await navigate(page, "calendar");
        await selectMode(page, "therapists");
        const card = (a) => page.locator(`[data-appointment="${a.id}"]`);
        await card(native).waitFor();
        const location = page.url();
        assert.match(location, /date=2026-10-01&show=therapists$/);
        const grid = page.locator("#calendar-scroll");
        const workday = await pixelAt(page, 570);
        await grid.evaluate((el, top) => {
          el.scrollTop = top;
        }, workday);
        const position = () => grid.evaluate((el) => el.scrollTop);
        const beforeScroll = await position();
        const reads = () =>
          f.requests.filter(({ path }) => path === "/api/appointments").length;
        const beforeReads = reads();
        const assertNames = async (shown) => {
          for (const appointment of [native, imported]) {
            for (const text of [
              await card(appointment).innerText(),
              await card(appointment).getAttribute("aria-label"),
            ]) {
              assert.equal(text.includes(appointment.clientName), shown, text);
              assert.ok(text.includes(appointment.serviceName), text);
            }
          }
        };
        const toggle = async () => {
          if (device.mobile)
            await page.locator("#calendar-view-options").click();
          return page.getByRole("checkbox", {
            name: "Show client names",
            exact: true,
          });
        };
        const closeDrawer = () => page.locator("#drawer-close").click();
        const appearance = page.getByRole("checkbox", {
          name: "Dark calendar",
          exact: true,
        });

        const on = await toggle();
        assert.equal(await on.isChecked(), true);
        await appearance.check();
        assert.equal(await on.isChecked(), true);
        await assertNames(true);
        await on.uncheck();
        if (device.mobile) await closeDrawer();
        await renderedFrames(page);
        await assertNames(false);
        assert.equal(reads(), beforeReads);
        assert.equal(page.url(), location);
        assert.equal(await position(), beforeScroll);
        await capture(page, `${device.name}-calendar-client-names-hidden`);

        if (!device.mobile) {
          for (const appointment of [native, imported]) {
            await page.mouse.move(1, 1);
            await card(appointment).scrollIntoViewIfNeeded();
            await renderedFrames(page);
            await card(appointment).hover();
            const hover = page.locator("#appointment-hover");
            await hover
              .getByText(appointment.serviceName, { exact: true })
              .waitFor();
            assert.ok(
              !(await hover.innerText()).includes(appointment.clientName),
            );
            await page.keyboard.press("Escape");
            await hover.waitFor({ state: "hidden" });
          }
        }
        for (const appointment of [native, imported]) {
          await card(appointment).click();
          await page
            .locator("#drawer")
            .getByText(appointment.clientName, { exact: true })
            .waitFor();
          await page
            .locator("#drawer")
            .getByText(appointment.serviceName, { exact: true })
            .waitFor();
          await closeDrawer();
        }

        await page.reload();
        await card(native).waitFor();
        assert.equal(page.url(), location);
        await assertNames(false);
        const restoredReads = reads();
        const off = await toggle();
        assert.equal(await off.isChecked(), false);
        assert.equal(await appearance.isChecked(), true);
        await off.check();
        assert.equal(await appearance.isChecked(), true);
        if (device.mobile) await closeDrawer();
        await renderedFrames(page);
        await assertNames(true);
        assert.equal(reads(), restoredReads);
        await navigate(page, "clients");
        assert.deepEqual(
          await clientStyles(),
          lightClientStyles,
          "Dark calendar leaves Clients in the original theme",
        );
        assert.equal(f.writes.length, 0);
      },
    );
  }
  for (const device of [desktop, tablet, phone]) {
    await scenario(
      "dense five-table schedule and readable appointment summary",
      device,
      async ({ page, f, open }) => {
        const target = denseSchedule(f);
        target.hasTags = true;
        f.clientCalendarContext = {
          staffAlert: "Fictional staff alert for the calendar.",
          noShowCount: 2,
        };
        await open();
        await denseView(page);
        assert.equal(await page.locator(".calendar-column").count(), 3);
        assert.equal(await page.locator(".calendar-column.couple").count(), 0);
        assert.equal(
          await page.locator("[data-appointment]").count(),
          f.appointments.length,
        );
        const quarterHeight = await page
          .locator("#calendar-grid")
          .evaluate((el) =>
            getComputedStyle(el)
              .getPropertyValue("--calendar-quarter-height")
              .trim(),
          );
        assert.equal(
          quarterHeight,
          `${15 * (await pixelsPerMinute(page))}px`,
          "Four 15-minute grid divisions fit one rendered hour",
        );
        const event = page.locator('[data-appointment="dense-target"]');
        assert.match(
          await event.getAttribute("aria-label"),
          /19:00–20:30.*Has tags/,
        );
        assert.equal(
          await event.locator(".appointment-tag-indicator").count(),
          1,
        );
        const original = await event.boundingBox();
        assert.ok(
          Math.abs(
            original.height - (90 * (await pixelsPerMinute(page)) - 3),
          ) <= 1,
          "90-minute card retains its duration scale",
        );
        await capture(page, `${device.name}-dense-five-table-calendar`);
        if (!device.mobile) {
          await event.hover();
          const card = page.locator("#appointment-hover");
          await card.waitFor();
          await card.getByText("2 no-shows", { exact: true }).waitFor();
          await card
            .getByText(f.clientCalendarContext.staffAlert, { exact: true })
            .waitFor();
          const cardBox = await withinViewport(
            page,
            card,
            "Appointment hover card",
          );
          const after = await event.boundingBox();
          assert.deepEqual(
            after,
            original,
            "Subtle hover does not expand the appointment geometry",
          );
          assert.ok(
            Math.max(
              cardBox.x - original.x - original.width,
              original.x - cardBox.x - cardBox.width,
              0,
            ) <= 20,
            "Hover information stays beside the appointment",
          );
          assert.match(
            await card.textContent(),
            /Fictional Long-Name Calendar Guest/,
          );
          assert.match(await card.textContent(), /90 minutes/);
          assert.match(await card.textContent(), /QA Therapist A requested/);
          assert.equal(
            await card.getByRole("img", { name: "Has tags" }).count(),
            1,
          );
          assert.equal(
            await card.locator(".appointment-treatment-price").count(),
            1,
          );
          await page.mouse.move(cardBox.x + 25, cardBox.y + 25);
          await page.waitForTimeout(220); // Cross the real 180 ms leave delay.
          assert.equal(
            await card.isVisible(),
            true,
            "Pointer can move into the information card",
          );
          await capture(page, "desktop-dense-appointment-hover");
          await event.focus();
          await page.keyboard.press("Escape");
          await card.waitFor({ state: "hidden" });
          await page.locator("#calendar-refresh").focus();
          await event.focus();
          await card.waitFor();
          await page.keyboard.press("Escape");
          await card.waitFor({ state: "hidden" });
        }
        if (device.mobile) await event.tap();
        else await event.click();
        await page.locator("#appointment-summary-edit").waitFor();
        await withinViewport(
          page,
          page.locator("#drawer"),
          "Appointment summary dialog",
        );
        const summary = page.locator("#drawer .appointment-summary");
        await summary.getByText("2 no-shows", { exact: true }).waitFor();
        await summary
          .getByText(f.clientCalendarContext.staffAlert, { exact: true })
          .waitFor();
        assert.match(
          await summary.textContent(),
          /QA Signature Thai and Aroma Massage/,
        );
        assert.match(
          await summary.textContent(),
          /PRIVATE QA appointment note/,
        );
        assert.match(await summary.textContent(), /QA Garden Room · Table 1/);
        const labels = await summary.locator("h3").evaluateAll((nodes) =>
          nodes.map((el) => ({
            text: el.textContent,
            width: el.clientWidth,
            contentWidth: el.scrollWidth,
            whiteSpace: getComputedStyle(el).whiteSpace,
            overflow: getComputedStyle(el).textOverflow,
          })),
        );
        assert.ok(
          labels.every(
            (l) =>
              l.contentWidth <= l.width + 1 &&
              l.whiteSpace !== "nowrap" &&
              l.overflow !== "ellipsis",
          ),
          "Full client and treatment names wrap without ellipsis: " +
            JSON.stringify(labels),
        );
        assert.equal(
          await page.locator("#appointment-form").count(),
          0,
          "Summary is separate from the editor",
        );
        await capture(page, `${device.name}-dense-appointment-details`);
        await page.locator("#appointment-summary-edit").click();
        await page.locator("#appointment-form").waitFor();
        const values = await selected(page);
        assert.equal(values.duration, "90");
        assert.equal(values.note, target.note);
        assert.equal(values.requestedTherapistId, "tA");
        assert.equal(f.writes.length, 0);
      },
    );
  }
  await scenario(
    "Calendar tag preview loads scoped names on hover and keyboard without reopening after dismissal",
    desktop,
    async ({ page, f, open }) => {
      f.appointments = [
        {
          ...booking("tag-quick", "tA", "r1", 0, 675, 90),
          hasTags: true,
          requestedTherapistId: "tA",
        },
        { ...booking("tag-late", "tB", "r1", 1, 675), hasTags: true },
        {
          ...booking("tag-free", "tC", "r2", 0, 675),
          serviceName: "Fictional untagged treatment",
        },
      ];
      const late = deferred();
      f.delayed.set("tags:tag-late", late);
      const clientLabel = "Fictional client preference";
      const visitLabel = "Fictional visit <img src=x> tag";
      const lateLabel = "Fictional delayed tag";
      f.appointmentTags.set("tag-quick", {
        clientTags: [clientLabel],
        appointmentTags: [visitLabel],
      });
      f.appointmentTags.set("tag-late", {
        clientTags: [],
        appointmentTags: [lateLabel],
      });
      const tagRequests = () =>
        f.requests
          .filter(({ path }) => path === "/api/tags")
          .map(({ query }) => Object.fromEntries(new URLSearchParams(query)));
      await open();
      await selectMode(page, "therapists");
      const event = page.locator('[data-appointment="tag-quick"]');
      const badge = event.locator("[data-appointment-tags]");
      const hover = page.locator("#appointment-hover");
      const tags = hover.locator(".appointment-preview-tags");
      const drawer = page.locator("#drawer");
      await badge.waitFor();
      assert.deepEqual(tagRequests(), []);
      await badge.hover();
      await tags
        .locator(".tag-list-client")
        .getByText(clientLabel, { exact: true })
        .waitFor();
      assert.equal(
        await tags.locator(".tag-list-appointment").innerText(),
        visitLabel,
      );
      assert.equal(await tags.locator("img").count(), 0);
      assert.equal(await drawer.isVisible(), false);
      assert.deepEqual(tagRequests(), [
        { appointmentId: "tag-quick", clientId: "c1" },
      ]);

      await page.locator("#calendar-date").hover();
      await hover.waitFor({ state: "hidden" });
      await page.locator('[data-kind="therapist"][data-resource="tA"]').focus();
      await page.keyboard.press("Tab");
      assert.equal(
        await event.evaluate((element) => element === document.activeElement),
        true,
      );
      await tags.getByText(clientLabel, { exact: true }).waitFor();
      assert.equal(
        await event.getAttribute("aria-describedby"),
        "appointment-hover",
      );
      assert.equal(
        tagRequests().length,
        1,
        "Keyboard reopening reuses the loaded names",
      );
      await page.keyboard.press("Escape");
      await hover.waitFor({ state: "hidden" });
      assert.equal(
        await event.evaluate((element) => element === document.activeElement),
        true,
      );

      const requested = page.waitForRequest((request) => {
        const url = new URL(request.url());
        return (
          url.pathname === "/api/tags" &&
          url.searchParams.get("appointmentId") === "tag-late"
        );
      });
      await page
        .locator('[data-appointment="tag-late"] [data-appointment-tags]')
        .hover();
      const pending = await requested;
      await page.locator("#calendar-date").hover();
      await hover.waitFor({ state: "hidden" });
      await page.locator('[data-appointment="tag-free"]').hover();
      await hover
        .getByText("Fictional untagged treatment", { exact: true })
        .waitFor();
      const finished = page.waitForResponse(
        (response) => response.request() === pending,
      );
      late.release();
      await finished;
      await renderedFrames(page);
      assert.equal(
        await hover.locator(".appointment-preview-tags:visible").count(),
        0,
      );
      assert.equal(
        await hover.getByText(lateLabel, { exact: true }).count(),
        0,
      );
      assert.deepEqual(
        tagRequests().map(({ appointmentId }) => appointmentId),
        ["tag-quick", "tag-late"],
      );
      assert.equal(await drawer.isVisible(), false);
      assert.deepEqual(f.writes, []);
    },
  );
  await scenario(
    "Calendar tag preview badge pins on phone and keeps normal appointment taps",
    phone,
    async ({ page, f, open }) => {
      f.role = "reception";
      f.appointments = [
        {
          ...booking("tag-touch", "tA", "r1", 0, 675, 90),
          hasTags: true,
          requestedTherapistId: "tA",
        },
      ];
      const clientLabel = "Fictional phone client tag";
      const visitLabel = "Fictional phone appointment tag";
      f.appointmentTags.set("tag-touch", {
        clientTags: [clientLabel],
        appointmentTags: [visitLabel],
      });
      const tagReads = () =>
        f.requests.filter(({ path }) => path === "/api/tags");
      await open();
      await selectMode(page, "therapists");
      const event = page.locator('[data-appointment="tag-touch"]');
      const badge = event.locator("[data-appointment-tags]");
      const hover = page.locator("#appointment-hover");
      const tags = hover.locator(".appointment-preview-tags");
      const drawer = page.locator("#drawer");
      await badge.waitFor();
      assert.equal(tagReads().length, 0);
      await badge.tap();
      await tags
        .locator(".tag-list-client")
        .getByText(clientLabel, { exact: true })
        .waitFor();
      assert.equal(
        await tags.locator(".tag-list-appointment").innerText(),
        visitLabel,
      );
      assert.equal(
        await hover.evaluate((node) => node.classList.contains("is-tags-only")),
        true,
      );
      assert.equal(await drawer.isVisible(), false);
      assert.equal(
        await page.locator("#calendar-reschedule-bar").isVisible(),
        false,
      );
      await withinViewport(page, hover, "Pinned tag preview");
      await badge.tap();
      await hover.waitFor({ state: "hidden" });
      await badge.tap();
      await hover.waitFor({ state: "visible" });
      await page.locator("#calendar-headers .resource-name").first().tap();
      await hover.waitFor({ state: "hidden" });
      assert.equal(tagReads().length, 1);
      await badge.tap();
      await hover.waitFor({ state: "visible" });
      const point = await bodyPoint(event);
      await page.touchscreen.tap(point.x, point.y);
      await drawer.locator(".appointment-summary").waitFor();
      await hover.waitFor({ state: "hidden" });
      assert.equal(
        await page.locator("#calendar-reschedule-bar").isVisible(),
        false,
      );
      assert.deepEqual(f.writes, []);
    },
  );
  for (const role of ["reception", "therapist"]) {
    await scenario(
      `${role} hover and summary expose only permitted appointment fields`,
      desktop,
      async ({ page, f, open }) => {
        denseSchedule(f).hasTags = true;
        f.clientCalendarContext = {
          staffAlert: "Private staff alert for QA",
          noShowCount: 2,
        };
        f.role = role;
        await open();
        await denseView(page);
        const event = page.locator('[data-appointment="dense-target"]');
        await event.hover();
        const hover = page.locator("#appointment-hover");
        await hover.waitFor();
        const markers = role === "therapist" ? 0 : 1;
        assert.equal(
          await event.locator(".appointment-tag-indicator").count(),
          markers,
        );
        assert.equal(
          await hover.getByRole("img", { name: "Has tags" }).count(),
          markers,
        );
        assert.equal(
          await hover.locator(".appointment-treatment-price").count(),
          markers,
        );
        assert.doesNotMatch(await hover.textContent(), /PRIVATE QA/);
        if (role === "therapist")
          assert.doesNotMatch(await hover.textContent(), /Fictional Long-Name/);
        else assert.match(await hover.textContent(), /Fictional Long-Name/);
        await event.click();
        const summary = page.locator("#drawer .appointment-summary");
        await summary.waitFor();
        assert.equal(
          await summary.locator(".appointment-treatment-price").count(),
          markers,
        );
        assert.match(await summary.textContent(), /90 minutes/);
        assert.match(await summary.textContent(), /QA Therapist A requested/);
        if (role === "therapist") {
          assert.doesNotMatch(
            await summary.textContent(),
            /no-shows|Private staff alert/i,
          );
          assert.ok(
            !f.requests.some(({ path }) => path.endsWith("/calendar-context")),
          );
          assert.ok(!f.requests.some(({ path }) => path === "/api/tags"));
          assert.doesNotMatch(
            await summary.textContent(),
            /Fictional Long-Name|PRIVATE QA/,
          );
          assert.equal(
            await page
              .locator(
                "#appointment-summary-edit, #appointment-summary-reschedule, #appointment-summary-client",
              )
              .count(),
            0,
          );
        } else {
          assert.match(await summary.textContent(), /PRIVATE QA/);
          assert.match(await summary.textContent(), /5,900.*6,800/s);
          assert.equal(
            await page.locator("#appointment-summary-edit").count(),
            1,
          );
        }
        assert.equal(f.writes.length, 0);
      },
    );
  }
  await scenario(
    "whole-card mouse drag shows exact five-minute feedback and preserves 90 minutes",
    desktop,
    async ({ page, f, open }) => {
      const target = denseSchedule(f);
      target.hasTags = true;
      await open();
      await denseView(page);
      const point = await bodyPoint(
        page.locator('[data-appointment="dense-target"]'),
      );
      await page.mouse.move(point.x, point.y);
      await page.mouse.down();
      await page.mouse.move(point.x, point.y - (await pixels(page, 5)), {
        steps: 3,
      });
      await page
        .locator("#calendar-reschedule-time")
        .filter({ hasText: "18:55–20:25 · 90 min" })
        .waitFor();
      assert.equal(
        f.writes.length,
        0,
        "Live feedback precedes saving the drop",
      );
      assert.match(
        await page
          .locator(".calendar-reschedule-preview .event-time")
          .textContent(),
        /18:55–20:25/,
      );
      await capture(page, "desktop-live-five-minute-move");
      const moved = page.waitForResponse(
        (r) =>
          r.request().method() === "PUT" &&
          r.url().endsWith("/api/appointments/dense-target"),
      );
      await page.mouse.up();
      assert.equal((await moved).status(), 200);
      await page
        .locator("#calendar-reschedule-bar")
        .waitFor({ state: "hidden" });
      assert.equal(f.writes.length, 1);
      const body = f.writes[0].body;
      assert.equal(body.start, 1135);
      assert.equal(body.duration, 90);
      for (const key of [
        "clientId",
        "requestedTherapistId",
        "grossCents",
        "netCents",
        "note",
        "roomId",
        "bed",
        "therapistId",
      ])
        assert.equal(
          body[key],
          target[key],
          `${key} survives a time-only move`,
        );
      assert.equal(await page.locator("#drawer").isVisible(), false);
      assert.equal(
        await page.locator("#calendar-slot-menu").isVisible(),
        false,
      );
    },
  );
  await scenario(
    "touch swipe scrolls; long press selects a cancellable draft with fixed feedback",
    phone,
    async ({ page, f, open }) => {
      denseSchedule(f).hasTags = true;
      await open();
      await denseView(page);
      const event = page.locator('[data-appointment="dense-target"]');
      const scrollBefore = await page
        .locator("#calendar-scroll")
        .evaluate((el) => {
          // The denser full-day phone grid can clamp 18:00 at the bottom.
          // Start with real upward pan travel instead of swiping at its limit.
          el.scrollTop = Math.min(
            el.scrollTop,
            el.scrollHeight - el.clientHeight - 150,
          );
          return {
            top: el.scrollTop,
            maximum: el.scrollHeight - el.clientHeight,
          };
        });
      assert.ok(
        scrollBefore.maximum - scrollBefore.top >= 140,
        "Swipe fixture has at least 140px of upward scrolling travel: " +
          JSON.stringify(scrollBefore),
      );
      await renderedFrames(page);
      await withinViewport(
        page,
        event,
        "Booking used for ordinary touch swipe",
      );
      await swipe(page, await bodyPoint(event), 0, -100);
      assert.equal(await page.locator("#calendar-reschedule-bar").count(), 0);
      assert.equal(f.writes.length, 0);
      await scrolledPast(
        page,
        { top: scrollBefore.top + 25 },
        "Ordinary touch swipe scrolls the calendar by more than 25px",
      );
      await denseView(page);
      await longPress(page, event);
      assert.equal(
        await page
          .locator(".calendar-reschedule-preview")
          .first()
          .evaluate((el) => getComputedStyle(el).touchAction),
        "none",
        "Selected draft retains its controlled drag gesture",
      );
      await withinViewport(
        page,
        page.locator("#calendar-reschedule-bar"),
        "Reschedule footer",
      );
      assert.equal(
        await page.locator("#calendar-scroll.is-rescheduling").count(),
        1,
      );
      assert.ok(
        (await page
          .locator('[data-appointment="dense-tB-1140"]')
          .evaluate((el) => Number(getComputedStyle(el).opacity))) < 1,
        "Other bookings dim while a draft is selected",
      );
      assert.equal(
        await page.locator("#drawer").isVisible(),
        false,
        "Long press must not open summary",
      );
      await shiftTouchDraft(page);
      await compactMoveBar(page);
      await capture(page, "phone-selected-draft-footer");
      await page.locator("#calendar-reschedule-cancel").click();
      await page
        .locator("#calendar-reschedule-bar")
        .waitFor({ state: "hidden" });
      assert.equal(
        await page
          .locator(".calendar-reschedule-preview, .is-reschedule-source")
          .count(),
        0,
      );
      assert.match(
        await event.locator(".event-time").textContent(),
        /19:00–20:30/,
      );
      assert.equal(
        f.writes.length,
        0,
        "Cancel never sends an appointment mutation",
      );
    },
  );
  await scenario(
    "touch draft save sends one PUT despite repeated activation",
    { ...tablet, viewport: { width: 768, height: 1024 } },
    async ({ page, f, open }) => {
      denseSchedule(f);
      await open();
      await denseView(page);
      await longPress(page, page.locator('[data-appointment="dense-target"]'));
      await shiftTouchDraft(page);
      await withinViewport(
        page,
        page.locator("#calendar-reschedule-bar"),
        "Tablet reschedule footer",
      );
      await withinViewport(
        page,
        page.locator("#calendar-reschedule-save"),
        "Tablet Save action",
      );
      await compactMoveBar(page);
      await capture(page, "tablet-768-selected-draft-footer");
      const hold = deferred();
      f.writeWait = hold;
      const started = page.waitForRequest((r) => r.method() === "PUT");
      await page.locator("#calendar-reschedule-save").click();
      await started;
      assert.equal(
        await page.locator("#calendar-reschedule-save").isDisabled(),
        true,
      );
      await page.locator("#calendar-reschedule-save").dispatchEvent("click");
      const saved = page.waitForResponse((r) => r.request().method() === "PUT");
      hold.release();
      assert.equal((await saved).status(), 200);
      await page
        .locator("#calendar-reschedule-bar")
        .waitFor({ state: "hidden" });
      assert.equal(
        f.writes.length,
        1,
        "Repeated activation cannot duplicate a pending save",
      );
      assert.equal(
        f.appointments.find((a) => a.id === "dense-target").start,
        1135,
      );
      assert.equal(f.writes[0].body.duration, 90);
    },
  );
  await scenario(
    "409 leaves a recoverable touch draft and retry preserves its move",
    phone,
    async ({ page, f, open }) => {
      denseSchedule(f);
      await open();
      await denseView(page);
      await longPress(page, page.locator('[data-appointment="dense-target"]'));
      await shiftKeyboardDraft(page, "ArrowUp");
      f.failNextWrite = true;
      await page.locator("#calendar-reschedule-save").click();
      await page
        .locator("#calendar-reschedule-error")
        .filter({ hasText: "already booked" })
        .waitFor();
      assert.equal(
        await page.locator("#calendar-reschedule-save").isEnabled(),
        true,
      );
      assert.equal(
        await page.locator(".calendar-reschedule-preview").count(),
        1,
      );
      assert.match(
        await page.locator("#calendar-reschedule-time").textContent(),
        /18:55–20:25/,
      );
      assert.equal(
        f.appointments.find((a) => a.id === "dense-target").start,
        1140,
      );
      const saved = page.waitForResponse(
        (r) => r.request().method() === "PUT" && r.status() === 200,
      );
      await page.locator("#calendar-reschedule-save").click();
      await saved;
      await page
        .locator("#calendar-reschedule-bar")
        .waitFor({ state: "hidden" });
      assert.equal(
        f.writes.length,
        2,
        "One rejected attempt and one successful retry",
      );
      assert.equal(
        f.appointments.find((a) => a.id === "dense-target").start,
        1135,
      );
    },
  );
  await scenario(
    "calendar date changes replace the old grid immediately on Previous day",
    desktop,
    async ({ page, f, open }) => {
      const emptyDate = "2026-11-22",
        selectedDate = "2026-11-21";
      f.appointments = [
        booking("selected-day", "tB", "r1", 1, 660, 60, selectedDate),
      ];
      await open();
      await page.locator("#calendar-date").fill(emptyDate);
      await page.locator("#calendar-date").dispatchEvent("change");
      const summary = page.locator("#calendar-summary"),
        grid = page.locator("#calendar-grid"),
        selected = page.locator('[data-appointment="selected-day"]');
      await summary
        .filter({ hasText: "22 Nov 2026 · 0 appointments" })
        .waitFor();
      assert.equal(await grid.isVisible(), true);

      const hold = deferred();
      f.delayed.set(selectedDate, hold);
      const started = page.waitForRequest(
        (r) => new URL(r.url()).searchParams.get("from") === selectedDate,
      );
      await page.locator("#calendar-prev").click();
      const request = await started;
      assert.equal(
        await page.locator("#calendar-date").inputValue(),
        selectedDate,
      );
      assert.equal(
        await grid.isVisible(),
        false,
        "The old grid stays visible after changing the date",
      );
      assert.equal(await summary.isVisible(), false);
      await page
        .locator("#calendar-load-message")
        .filter({ hasText: "Loading calendar" })
        .waitFor();

      const finished = page.waitForResponse((r) => r.request() === request);
      hold.release();
      assert.equal((await finished).status(), 200);
      await selected.first().waitFor();
      await summary.filter({ hasText: "21 Nov 2026" }).waitFor();
    },
  );
  await scenario(
    "calendar date changes keep prior-day records out of loading and failed views",
    desktop,
    async ({ page, f, open }) => {
      f.appointments = [
        booking("prior-day", "tA", "r1", 0),
        booking("selected-day", "tB", "r1", 1, 660, 60, nextDate),
      ];
      f.blocks = [calendarBlock("prior-day-block")];
      await open();
      const prior = page.locator('[data-appointment="prior-day"]'),
        priorBlock = page.locator('[data-calendar-block="prior-day-block"]'),
        selected = page.locator('[data-appointment="selected-day"]');
      assert.ok((await prior.count()) > 0);
      assert.ok((await priorBlock.count()) > 0);
      const scroll = page.locator("#calendar-scroll");
      const place = await scroll.evaluate((element) => {
        element.scrollTop = 600;
        return element.scrollTop;
      });

      const hold = deferred();
      f.delayed.set(nextDate, hold);
      f.failDates.add(nextDate);
      const started = page.waitForRequest(
        (r) => new URL(r.url()).searchParams.get("from") === nextDate,
      );
      await page.locator("#calendar-next").click();
      const request = await started;
      await page.locator('[data-mode="rooms"]').click();
      assert.equal(await page.locator("#calendar-date").inputValue(), nextDate);
      assert.equal(
        await prior.count(),
        0,
        "Prior-day booking was redrawn for the selected day",
      );
      assert.equal(
        await priorBlock.count(),
        0,
        "Prior-day block was redrawn for the selected day",
      );
      assert.equal(await selected.count(), 0);
      assert.match(
        await page.locator("#calendar-load-state").textContent(),
        /Loading/,
      );

      const finished = page.waitForResponse((r) => r.request() === request);
      hold.release();
      assert.equal((await finished).status(), 503);
      await page.locator("#calendar-load-retry").waitFor();
      assert.equal(await prior.count(), 0);
      assert.equal(await priorBlock.count(), 0);
      assert.equal(await page.locator("#calendar-slot-menu").count(), 0);
      f.failDates.delete(nextDate);

      await page.locator("#calendar-load-retry").press("Enter");
      await selected.waitFor();
      assert.equal(await prior.count(), 0);
      assert.equal(await priorBlock.count(), 0);
      assert.equal(
        await page.locator("#calendar-load-state").isVisible(),
        false,
      );
      assert.equal(
        await page
          .locator("#calendar-date")
          .evaluate((input) => input === document.activeElement),
        true,
      );
      assert.equal(
        await scroll.evaluate((element) => element.scrollTop),
        place,
      );
      assert.equal(f.writes.length, 0);
      assert.equal(f.blockWrites.length, 0);
    },
  );
  await scenario(
    "calendar date changes discard failures from superseded requests",
    desktop,
    async ({ page, f, open }) => {
      f.appointments = [booking("prior-day", "tA", "r1", 0)];
      await open();
      const hold = deferred();
      f.delayed.set(nextDate, hold);
      f.failDates.add(nextDate);
      const started = page.waitForRequest(
        (r) => new URL(r.url()).searchParams.get("from") === nextDate,
      );
      await page.locator("#calendar-next").click();
      const request = await started;
      await page.locator("#calendar-load-message").waitFor();

      await page.locator("#calendar-prev").click();
      const prior = page.locator('[data-appointment="prior-day"]').first();
      await prior.waitFor();
      const finished = page.waitForResponse((r) => r.request() === request);
      hold.release();
      const response = await finished;
      assert.equal(response.status(), 503);
      await response.finished();
      await renderedFrames(page);

      assert.equal(await page.locator("#calendar-date").inputValue(), date);
      assert.equal(
        await page.locator("#calendar-load-state").isVisible(),
        false,
      );
      assert.equal(await page.locator("#app-error").isVisible(), false);
      await prior.click();
      await page.locator("#appointment-summary-reschedule").waitFor();
      assert.equal(f.writes.length, 0);
    },
  );
  await scenario(
    "calendar date changes finish after resizing with mobile options open",
    phone,
    async ({ page, f, open }) => {
      f.appointments = [
        booking("prior-day", "tA", "r1", 0),
        booking("selected-day", "tB", "r1", 1, 660, 60, nextDate),
      ];
      await open();
      const hold = deferred();
      f.delayed.set(nextDate, hold);
      const started = page.waitForRequest(
        (r) => new URL(r.url()).searchParams.get("from") === nextDate,
      );
      await page.locator("#calendar-next").tap();
      const request = await started;
      await page.locator("#calendar-load-message").waitFor();
      await page.locator("#calendar-view-options").tap();
      await page.setViewportSize({ width: 820, height: 1024 });
      assert.equal(
        await page.locator('[data-appointment="prior-day"]').count(),
        0,
      );

      const finished = page.waitForResponse((r) => r.request() === request);
      hold.release();
      assert.equal((await finished).status(), 200);
      await renderedFrames(page);
      assert.equal(await page.locator("#drawer").isVisible(), true);

      await page.locator("#drawer-close").click();
      await page.locator('[data-appointment="selected-day"]').first().waitFor();
      assert.equal(
        await page.locator("#calendar-load-state").isVisible(),
        false,
      );
      assert.equal(
        Number((await pixelsPerMinute(page)).toFixed(3)),
        await expectedDensity(page),
      );
    },
  );
  await scenario(
    "pending calendar refresh cannot discard selected draft; date change cancels without write",
    phone,
    async ({ page, f, open }) => {
      denseSchedule(f);
      await open();
      await denseView(page);
      const hold = deferred();
      f.delayed.set(date, hold);
      const started = page.waitForRequest(
        (r) => new URL(r.url()).pathname === "/api/appointments",
      );
      await refreshCalendar(page);
      const request = await started;
      await longPress(page, page.locator('[data-appointment="dense-target"]'));
      await shiftKeyboardDraft(page, "ArrowUp");
      const finished = page.waitForResponse((r) => r.request() === request);
      hold.release();
      await finished;
      await renderedFrames(page);
      assert.equal(
        await page.locator("#calendar-reschedule-bar").isVisible(),
        true,
      );
      assert.match(
        await page.locator("#calendar-reschedule-time").textContent(),
        /18:55–20:25/,
      );
      f.delayed.delete(date);
      await page.locator("#calendar-date").fill(nextDate);
      await page.locator("#calendar-date").dispatchEvent("change");
      await page
        .locator("#calendar-reschedule-bar")
        .waitFor({ state: "hidden" });
      assert.equal(
        await page.locator(".calendar-reschedule-preview").count(),
        0,
      );
      assert.equal(f.writes.length, 0);
    },
  );
  await scenario(
    "late saved response after navigation cannot revive draft or replace the new page",
    desktop,
    async ({ page, f, open }) => {
      denseSchedule(f);
      await open();
      await denseView(page);
      await page.locator('[data-appointment="dense-target"]').click();
      await page.locator("#appointment-summary-reschedule").click();
      await shiftKeyboardDraft(page, "ArrowUp");
      const hold = deferred();
      f.writeWait = hold;
      const started = page.waitForRequest((r) => r.method() === "PUT");
      await page.locator("#calendar-reschedule-save").click();
      const request = await started;
      await navigate(page, "clients");
      await page.locator("#client-search").waitFor();
      const finished = page.waitForResponse((r) => r.request() === request);
      hold.release();
      await finished;
      await renderedFrames(page);
      assert.equal(await page.locator("#client-search").isVisible(), true);
      assert.equal(
        await page
          .locator("#calendar-reschedule-bar, .calendar-reschedule-preview")
          .count(),
        0,
      );
      assert.equal(await page.locator("#drawer").isVisible(), false);
      assert.equal(
        f.writes.length,
        1,
        "Already-authorized save finishes once, without new phantom writes",
      );
    },
  );
  await scenario(
    "the owner types the day of a treatment paid with a voucher",
    desktop,
    async ({ page, open }) => {
      const days = [];
      await mockEmptyGiftVoucherRegister(page);
      await page.route("**/api/sales/redemption-appointments?*", (route) => {
        days.push(new URL(route.request().url()).searchParams.get("date"));
        return route.fulfill({ json: { appointments: [] } });
      });
      await open();
      await navigate(page, "sales");
      await page.locator("#redeem-voucher").click();
      const use = page.locator("#voucher-use"),
        day = use.getByLabel("Treatment date");
      await use.getByText("No completed appointments on this date.").waitFor();
      assert.equal(await day.inputValue(), "2026-09-30");
      // A date typed by hand changes several times before it is complete.
      await day.focus();
      await day.fill("2026-09-20");
      await use.getByText("No completed appointments on this date.").waitFor();
      assert.equal(
        await day.evaluate((input) => document.activeElement === input),
        true,
        "The date field keeps the cursor",
      );
      assert.equal(days[0], "2026-09-30");
      assert.equal(days.at(-1), "2026-09-20");
    },
  );
  for (const device of [desktop, phone])
    await scenario(
      "reception works from today on, and the calendar follows midnight",
      device,
      async ({ page, f }) => {
        const [yesterday, today] = ["2026-09-29", "2026-09-30"];
        f.role = "reception";
        f.firstOpenDay = today;
        f.appointments = [
          { ...booking("missed", "tA", "r1", 0, 600, 60, "2026-08-04") },
          booking("yesterday", "tA", "r1", 0, 600, 60, yesterday),
          booking("today", "tA", "r1", 0, 720, 60, today),
          booking("tomorrow", "tB", "r2", 0, 840, 60),
        ];
        f.appointments[0].status = "no_show";
        f.appointments[1].status = "done";
        const day = page.locator("#calendar-date"),
          back = page.locator("#calendar-prev"),
          card = (id) => page.locator(`[data-appointment="${id}"]`).first(),
          toast = page.locator("#toast"),
          refusal = "Earlier days are not open to your account.";

        // An old link opens today.
        await page.goto(origin + `#page=calendar&date=${yesterday}&mode=all`);
        await card("today").waitFor();
        assert.equal(await day.inputValue(), today);
        assert.match(page.url(), new RegExp(`date=${today}`));
        assert.equal(await back.isDisabled(), true);
        await page.locator("#calendar-next").click();
        await card("tomorrow").waitFor();
        await back.click();
        await card("today").waitFor();
        assert.equal(await back.isDisabled(), true);

        // Typed by hand, an earlier day changes nothing and says why.
        await day.fill(yesterday);
        await day.blur();
        await toast.filter({ hasText: refusal }).waitFor();
        assert.equal(await day.inputValue(), today);
        assert.equal(await card("today").isVisible(), true);

        // Neither does a new booking.
        await openAdd(page, "appointment");
        await stateIs(page, "available");
        await control(page, "date").fill(yesterday);
        await stateIs(page, "warning");
        await page
          .locator("#booking-availability")
          .filter({ hasText: refusal })
          .waitFor();
        await page.locator("#form-save").click();
        await control(page, "date").fill(today);
        await stateIs(page, "available");
        assert.deepEqual(f.writes, []);
        page.once("dialog", (dialog) => dialog.accept());
        await page.locator("#drawer-close").click();
        await page.locator("#drawer").waitFor({ state: "hidden" });

        // The client's card counts every visit and lists those still open.
        await navigate(page, "clients");
        await page.locator('[data-profile="c1"]').click();
        const visits = page.locator("#client-native-bookings");
        await visits.locator("[data-client-booking]").first().waitFor();
        assert.deepEqual(
          await visits
            .locator("[data-client-booking]")
            .evaluateAll((rows) =>
              rows.map((row) => row.dataset.clientBooking),
            ),
          ["tomorrow", "today"],
        );
        const text = await visits.innerText();
        assert.match(text, /1 completed visit\b/);
        assert.match(text, /4 bookings · 0 cancelled · 1 no-show\b/);
        assert.match(text, /The list starts today\./);
        await capture(page, `${device.name}-reception-client`);
        await page.locator("#drawer-close").click();
        await navigate(page, "calendar");
        await card("today").waitFor();

        // At midnight in Belgrade the finished day closes by itself. A form left
        // open keeps what was typed, and its old date is refused.
        await openAdd(page, "appointment");
        await stateIs(page, "available");
        await control(page, "note").fill("Fictional call back");
        f.firstOpenDay = date;
        await page.clock.setFixedTime(new Date("2026-09-30T22:00:20Z"));
        await page.evaluate(() => dispatchEvent(new Event("focus")));
        await card("tomorrow").waitFor();
        assert.equal(await day.inputValue(), date);
        assert.equal(await back.isDisabled(), true);
        assert.equal(await page.locator("#app-error").isVisible(), false);
        await page.locator("#form-save").click();
        await page
          .locator("#drawer [role=alert]")
          .filter({ hasText: "Your account has no access to earlier days." })
          .waitFor();
        assert.equal(
          await control(page, "note").inputValue(),
          "Fictional call back",
        );
        await control(page, "date").fill(date);
        await stateIs(page, "available");
        await page.locator("#form-save").click();
        await toast.filter({ hasText: "Appointment saved." }).waitFor();
        assert.deepEqual(
          f.writes.map(({ body }) => body.date),
          [today, date],
        );
        const asked = f.requests
          .filter(
            ({ path, method }) =>
              path === "/api/appointments" && method === "GET",
          )
          .map(({ query }) => new URLSearchParams(query).get("from"));
        assert.ok(asked.length >= 5);
        assert.ok(
          asked.every((from) => from >= today),
          "No earlier day is asked for: " + asked.join(", "),
        );
      },
    );
  await scenario(
    "the owner adds, moves and clears an earlier day without being asked why",
    desktop,
    async ({ page, f, open }) => {
      const earlier = "2026-09-30";
      f.appointments = [booking("yesterday", "tA", "r1", 0, 600, 60, earlier)];
      f.blocks = [
        calendarBlock("earlier-note", { date: earlier, start: 900, bed: 0 }),
      ];
      await page.clock.setFixedTime(new Date(date + "T10:30:00Z"));
      await open();
      await page.locator("#calendar-prev").click();
      await selectMode(page, "rooms");
      const card = page.locator('[data-appointment="yesterday"]'),
        bar = page.locator("#calendar-reschedule-bar"),
        fields = "textarea,input,select";

      // The move bar still waits for Save while another window is open.
      await card.click();
      await page.locator("#appointment-summary-reschedule").click();
      await shiftKeyboardDraft(page, "ArrowDown");
      assert.equal(await bar.locator(fields).count(), 0);
      await page.evaluate(() => window.dispatchEvent(new Event("blur")));
      await page.locator("#calendar-reschedule-save").click();
      await bar.waitFor({ state: "detached" });
      assert.equal(f.writes[0].body.start, 605);

      // A drag is saved where it is dropped.
      await page.mouse.move(0, 0);
      const grip = await bodyPoint(card);
      await page.mouse.move(grip.x, grip.y);
      await page.mouse.down();
      await page.mouse.move(grip.x, grip.y + (await pixels(page, 30)), {
        steps: 5,
      });
      const moved = page.waitForResponse(
        (response) => response.request().method() === "PUT",
      );
      await page.mouse.up();
      await moved;
      await bar.waitFor({ state: "detached" });
      assert.equal(f.writes[1].body.start, 635);

      // A visit nobody entered on time.
      await openAdd(page, "appointment");
      await control(page, "start").fill("13:00");
      await control(page, "status").selectOption("done");
      await page.locator("#form-save").click();
      await page
        .locator("#toast")
        .filter({ hasText: "Appointment saved." })
        .waitFor();
      assert.equal(f.writes[2].method, "POST");
      assert.equal(f.writes[2].body.date, earlier);
      assert.equal(f.writes[2].body.status, "done");

      // Blocked time goes after the same question as on any other day.
      await page.locator('[data-calendar-block="earlier-note"]').click();
      page.once("dialog", (dialog) => dialog.accept());
      await page.locator("#calendar-block-remove").click();
      await page
        .locator("#toast")
        .filter({ hasText: "Calendar entry removed." })
        .waitFor();
      assert.deepEqual(f.blockWrites[0].body, { version: 1 });
      assert.equal(f.blocks.length, 0);
      for (const { body } of f.writes)
        assert.equal("correctionReason" in body, false);
    },
  );
  await scenario(
    "blur during a pending move blocks a second save and refreshes its eventual result",
    desktop,
    async ({ page, f, open }) => {
      denseSchedule(f);
      await open();
      await denseView(page);
      const event = page.locator('[data-appointment="dense-target"]');
      await event.click();
      await page.locator("#appointment-summary-reschedule").click();
      await shiftKeyboardDraft(page, "ArrowUp");
      const hold = deferred();
      f.writeWait = hold;
      const started = page.waitForRequest((r) => r.method() === "PUT");
      await page.locator("#calendar-reschedule-save").click();
      const request = await started;
      // Exercise the lifecycle callback without opening an unrelated real browser tab.
      await page.evaluate(() => window.dispatchEvent(new Event("blur")));
      await page
        .locator("#calendar-reschedule-bar")
        .waitFor({ state: "hidden" });
      const point = await bodyPoint(event);
      await page.mouse.move(point.x, point.y);
      await page.mouse.down();
      await page.mouse.move(point.x, point.y - (await pixels(page, 10)), {
        steps: 3,
      });
      await page.mouse.up();
      assert.equal(f.writes.length, 1);
      assert.equal(await page.locator("#calendar-reschedule-bar").count(), 0);
      const finished = page.waitForResponse((r) => r.request() === request);
      hold.release();
      await finished;
      await event
        .locator(".event-time")
        .filter({ hasText: "18:55–20:25" })
        .waitFor();
      assert.equal(f.writes.length, 1);
    },
  );
  for (const device of [desktop, phone])
    await scenario(
      "a saved move stays visible during a delayed or failed calendar refresh",
      device,
      async ({ page, f, open }) => {
        denseSchedule(f);
        await open();
        await denseView(page);
        const event = page.locator('[data-appointment="dense-target"]'),
          movedTime = "18:55–20:25",
          visibleTime = event.locator(".event-time:visible");
        if (device === phone) {
          await longPress(page, event);
          await shiftTouchDraft(page);
        } else {
          const point = await bodyPoint(event);
          await page.mouse.move(point.x, point.y);
          await page.mouse.down();
          await page.mouse.move(point.x, point.y - (await pixels(page, 5)), {
            steps: 3,
          });
        }
        await page
          .locator("#calendar-reschedule-time")
          .filter({ hasText: movedTime })
          .waitFor();
        const hold = deferred();
        f.delayed.set(date, hold);
        try {
          const requested = page.waitForRequest((request) => {
            const url = new URL(request.url());
            return (
              request.method() === "GET" &&
              url.pathname === "/api/appointments" &&
              url.searchParams.get("from") === date
            );
          });
          if (device === phone)
            await page.locator("#calendar-reschedule-save").click();
          else await page.mouse.up();
          const refresh = await requested;
          await renderedFrames(page);
          assert.equal(f.writes.length, 1);
          assert.deepEqual(await visibleTime.allTextContents(), [movedTime]);

          f.failDates.add(date);
          const failed = page.waitForResponse(
            (response) => response.request() === refresh,
          );
          hold.release();
          assert.equal((await failed).status(), 503);
          await renderedFrames(page);
          assert.deepEqual(await visibleTime.allTextContents(), [movedTime]);
          assert.equal(f.writes.length, 1);
        } finally {
          f.failDates.delete(date);
          f.delayed.delete(date);
          hold.release();
        }
      },
    );
  await scenario(
    "a pending move is reflected after switching resource views on the same day",
    desktop,
    async ({ page, f, open }) => {
      denseSchedule(f);
      await open();
      await denseView(page);
      const event = page.locator('[data-appointment="dense-target"]');
      await event.click();
      await page.locator("#appointment-summary-reschedule").click();
      await shiftKeyboardDraft(page, "ArrowUp");
      const holdWrite = deferred(),
        holdRefresh = deferred();
      f.writeWait = holdWrite;
      try {
        const started = page.waitForRequest((r) => r.method() === "PUT");
        await page.locator("#calendar-reschedule-save").click();
        await started;
        await selectMode(page, "therapists");
        await event
          .locator(".event-time")
          .filter({ hasText: "19:00–20:30" })
          .waitFor();

        f.delayed.set(date, holdRefresh);
        const refreshed = page.waitForRequest(
          (r) =>
            r.method() === "GET" &&
            new URL(r.url()).pathname === "/api/appointments",
        );
        holdWrite.release();
        await refreshed;
        await event
          .locator(".event-time")
          .filter({ hasText: "18:55–20:25" })
          .waitFor();
        assert.equal(
          await page.locator('[data-mode="therapists"].active').count(),
          1,
        );
        assert.equal(f.writes.length, 1);
      } finally {
        f.delayed.delete(date);
        holdWrite.release();
        holdRefresh.release();
      }
    },
  );
  await scenario(
    "All resources mirrors unified-room moves and preserves a declined then accepted therapist request",
    desktop,
    async ({ page, f, open }) => {
      f.appointments = [
        {
          ...booking("linked", "tA", "r1", 0, 1140, 90),
          requestedTherapistId: "tA",
        },
      ];
      await open();
      await selectMode(page, "all");
      await page.locator("#calendar-scroll").evaluate(
        (el, top) => {
          el.scrollTop = top;
          el.scrollLeft = 0;
        },
        await pixelAt(page, 1080),
      );
      const roomColumn = page.locator('[data-kind="room"][data-resource="r1"]');
      await roomColumn.locator('[data-appointment="linked"]').click();
      await page.locator("#appointment-summary-reschedule").click();
      assert.equal(
        await page
          .locator('.calendar-reschedule-preview[data-appointment="linked"]')
          .count(),
        2,
        "Therapist and room share one selected draft",
      );
      const source = await bodyPoint(
        roomColumn.locator(".calendar-reschedule-preview"),
      );
      const roomBox = await roomColumn.boundingBox();
      await page.mouse.move(source.x, source.y);
      await page.mouse.down();
      await page.mouse.move(
        roomBox.x + roomBox.width * 0.75,
        source.y - (await pixels(page, 5)),
        { steps: 8 },
      );
      await page.mouse.up();
      const mirrored = await page
        .locator(".calendar-reschedule-preview .event-time")
        .allTextContents();
      assert.deepEqual(mirrored, ["18:55–20:25", "18:55–20:25"]);
      const previewBox = await roomColumn
        .locator(".calendar-reschedule-preview")
        .boundingBox();
      assert.ok(
        Math.abs(previewBox.x - roomBox.x - 3) <= 1 &&
          Math.abs(previewBox.width - (roomBox.width - 6)) <= 1,
        "Lone room copy stays full width despite the horizontal drag position",
      );
      assert.match(
        await page.locator("#calendar-reschedule-resource").textContent(),
        /Table 1/,
      );
      assert.equal(
        f.writes.length,
        0,
        "Explicit draft waits for Save even when moved using a mouse",
      );
      const firstSave = page.waitForResponse(
        (r) => r.request().method() === "PUT",
      );
      await page.locator("#calendar-reschedule-save").click();
      await firstSave;
      await page
        .locator("#calendar-reschedule-bar")
        .waitFor({ state: "hidden" });
      assert.equal(f.writes[0].body.bed, 0);
      assert.equal(f.writes[0].body.start, 1135);
      assert.equal(f.writes[0].body.therapistId, "tA");
      await page
        .locator(
          '[data-kind="therapist"][data-resource="tA"] [data-appointment="linked"]',
        )
        .click();
      await page.locator("#appointment-summary-reschedule").click();
      const therapistColumn = page.locator(
        '[data-kind="therapist"][data-resource="tB"]',
      );
      const oldPoint = await bodyPoint(
        page.locator(
          '[data-kind="therapist"][data-resource="tA"] .calendar-reschedule-preview',
        ),
      );
      const nextBox = await therapistColumn.boundingBox();
      await page.mouse.move(oldPoint.x, oldPoint.y);
      await page.mouse.down();
      await page.mouse.move(nextBox.x + nextBox.width / 2, oldPoint.y, {
        steps: 8,
      });
      await page.mouse.up();
      assert.equal(
        await therapistColumn.locator(".calendar-reschedule-preview").count(),
        1,
      );
      let confirmation;
      page.once("dialog", async (dialog) => {
        confirmation = dialog.message();
        await dialog.dismiss();
      });
      await page.locator("#calendar-reschedule-save").click();
      await page.waitForFunction(
        () => !document.querySelector("#calendar-reschedule-save").disabled,
      );
      assert.match(confirmation, /another therapist/i);
      assert.equal(
        f.writes.length,
        1,
        "Declining therapist reassignment adds no mutation",
      );
      assert.equal(
        await page.locator("#calendar-reschedule-bar").isVisible(),
        true,
      );
      page.once("dialog", (dialog) => dialog.accept());
      const secondSave = page.waitForResponse(
        (r) => r.request().method() === "PUT",
      );
      await page.locator("#calendar-reschedule-save").click();
      await secondSave;
      await page
        .locator("#calendar-reschedule-bar")
        .waitFor({ state: "hidden" });
      assert.equal(f.writes.length, 2);
      assert.equal(f.writes[1].body.therapistId, "tB");
      assert.equal(f.writes[1].body.requestedTherapistId, "tA");
      assert.equal(f.writes[1].body.bed, 0);
      assert.equal(f.writes[1].body.duration, 90);
    },
  );
  await scenario(
    "Today action returns both past and future to the Belgrade date",
    phone,
    async ({ page, open }) => {
      await open();
      const today = await page.evaluate(() => {
        const parts = Object.fromEntries(
          new Intl.DateTimeFormat("en-GB", {
            timeZone: "Europe/Belgrade",
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
          })
            .formatToParts(new Date())
            .map((p) => [p.type, p.value]),
        );
        return `${parts.year}-${parts.month}-${parts.day}`;
      });
      for (const away of ["2025-01-03", "2027-12-24"]) {
        await page.locator("#calendar-date").fill(away);
        await page.locator("#calendar-date").dispatchEvent("change");
        const button = page.locator("#calendar-today-floating");
        await button.waitFor();
        await withinViewport(page, button, "Floating Today button");
        await button.click();
        assert.equal(await page.locator("#calendar-date").inputValue(), today);
        await button.waitFor({ state: "hidden" });
      }
    },
  );
  for (const resourceType of ["therapist", "room"])
    await scenario(
      `mouse moves ${resourceType} entries up, down and across columns with one PUT per drop`,
      desktop,
      async ({ page, f, open }) => {
        const first = resourceType === "room" ? "r1" : "tA",
          second = resourceType === "room" ? "r2" : "tB",
          original = calendarBlock("mouse-block", {
            start: 660,
            duration: 90,
            resourceType,
            resourceId: first,
            bed: null,
            title: "QA preparation <text>",
            note: "Preserve the complete note\nAfter a move.",
          });
        f.blocks = [structuredClone(original)];
        await open();
        await blockMoveView(
          page,
          resourceType === "room" ? "rooms" : "therapists",
          660,
        );
        for (const [index, target] of [
          { start: 655, resourceId: first },
          { start: 665, resourceId: first },
          { start: 665, resourceId: second },
          { start: 660, resourceId: first },
        ].entries()) {
          const [response, refreshed] = await Promise.all([
            page.waitForResponse(
              (r) =>
                r.request().method() === "PUT" &&
                r.url().endsWith("/api/calendar-blocks/mouse-block"),
            ),
            waitForCalendarRead(page),
            moveBlockPointer(
              page,
              original.id,
              resourceType,
              target.resourceId,
              target.start,
            ),
          ]);
          assert.equal(response.status(), 200);
          await page
            .locator("#calendar-reschedule-bar")
            .waitFor({ state: "hidden" });
          await refreshed.finished();
          await renderedFrames(page);
          await page
            .locator(
              `[data-resource="${target.resourceId}"] [data-calendar-block="${original.id}"]`,
            )
            .waitFor();
          assert.equal(f.blockWrites.length, index + 1);
          assert.equal(f.blockWrites[index].body.version, index + 1);
          assertBlockSnapshot(f.blocks[0], original, {
            ...target,
            resourceType,
            bed: null,
            version: index + 2,
          });
          assert.equal(f.writes.length, 0);
          assert.equal(await page.locator("#drawer").isVisible(), false);
          assert.equal(
            await page.locator("#calendar-slot-menu").isVisible(),
            false,
          );
        }
        await capture(page, `desktop-moved-${resourceType}-block`);
        await open();
        await blockMoveView(
          page,
          resourceType === "room" ? "rooms" : "therapists",
          660,
        );
        await page.locator(`[data-calendar-block="${original.id}"]`).click();
        assert.match(
          await page.locator(".calendar-block-details").textContent(),
          /11:00–12:30/,
        );
        assert.match(
          await page.locator(".calendar-block-details").textContent(),
          /Preserve the complete note/,
        );
        assert.equal(
          f.blockWrites.length,
          4,
          "A plain details click adds no write",
        );
      },
    );
  await scenario(
    "scope-changing block drops require Save and restore original table when dragged back",
    desktop,
    async ({ page, f, open }) => {
      const original = calendarBlock("scope-block", {
        start: 660,
        duration: 60,
      });
      f.blocks = [structuredClone(original)];
      await open();
      await blockMoveView(page, "all", 660);
      await moveBlockPointer(page, original.id, "room", "r2", 660);
      await page.locator("#calendar-reschedule-bar").waitFor();
      assert.equal(f.blockWrites.length, 0);
      assert.match(
        await page.locator("#calendar-reschedule-resource").textContent(),
        /QA Single.*Table 1/i,
      );
      await moveBlockPointer(page, original.id, "room", "r1", 660);
      assert.equal(f.blockWrites.length, 0);
      assert.match(
        await page.locator("#calendar-reschedule-resource").textContent(),
        /QA Couple.*Table 2/i,
      );
      await compactMoveBar(page);
      await moveBlockPointer(page, original.id, "room", "r2", 660);
      const save = async (target) => {
        const [response, refreshed] = await Promise.all([
          page.waitForResponse(
            (r) =>
              r.request().method() === "PUT" &&
              r.url().endsWith("/api/calendar-blocks/scope-block"),
          ),
          waitForCalendarRead(page),
          page.locator("#calendar-reschedule-save").click(),
        ]);
        assert.equal(response.status(), 200);
        await page
          .locator("#calendar-reschedule-bar")
          .waitFor({ state: "hidden" });
        assertBlockSnapshot(f.blocks[0], original, target);
        await refreshed.finished();
        await renderedFrames(page);
        await page
          .locator(
            `[data-resource="${target.resourceId}"] [data-calendar-block="scope-block"]`,
          )
          .waitFor();
      };
      await save({ resourceType: "room", resourceId: "r2", bed: 0 });
      await moveBlockPointer(page, original.id, "therapist", "tB", 660);
      await page.locator("#calendar-reschedule-bar").waitFor();
      assert.equal(
        f.blockWrites.length,
        1,
        "Cross-kind mouse drop remains a draft",
      );
      assert.match(
        await page.locator("#calendar-reschedule-resource").textContent(),
        /QA Therapist B/,
      );
      await save({ resourceType: "therapist", resourceId: "tB", bed: null });
      await moveBlockPointer(page, original.id, "room", "r1", 660);
      await page.locator("#calendar-reschedule-bar").waitFor();
      assert.equal(f.blockWrites.length, 2);
      assert.match(
        await page.locator("#calendar-reschedule-resource").textContent(),
        /All tables/i,
      );
      await save({ resourceType: "room", resourceId: "r1", bed: null });
      assert.equal(f.writes.length, 0);
    },
  );
  for (const device of [phone, tablet])
    await scenario(
      "touch block tap and scroll stay safe; long press supports Cancel, Save once and persistent resource movement",
      device,
      async ({ page, f, open }) => {
        if (device.name === "tablet") f.role = "reception";
        const original = calendarBlock("touch-block", {
          start: 660,
          duration: 90,
          bed: null,
          blocksAvailability: false,
          title: "QA call reminder",
        });
        f.blocks = [structuredClone(original)];
        f.appointments = [booking("adjacent", "tA", "r1", 0, 600, 60)];
        await open();
        await blockMoveView(page, "rooms", 660);
        const card = page.locator('[data-calendar-block="touch-block"]');
        const before = await page
          .locator("#calendar-scroll")
          .evaluate((el) => el.scrollTop);
        await swipe(page, await bodyPoint(card), 0, -90);
        await scrolledPast(
          page,
          { top: before + 20 },
          "A swipe that starts on a block scrolls the calendar",
        );
        assert.equal(await page.locator("#calendar-reschedule-bar").count(), 0);
        assert.equal(f.blockWrites.length, 0);
        await blockMoveView(page, "rooms", 660);
        await card.tap();
        await page.locator(".calendar-block-details").waitFor();
        await page.locator("#drawer-close").click();
        assert.equal(f.blockWrites.length, 0);
        const neighbor = page.locator('[data-appointment="adjacent"]'),
          neighborBefore = await neighbor.boundingBox();
        await longPress(page, card);
        assert.equal(f.blockWrites.length, 0, "First long press only selects");
        await moveBlockPointer(page, original.id, "room", "r1", 655, true);
        await page
          .locator("#calendar-reschedule-time")
          .filter({ hasText: "10:55–12:25" })
          .waitFor();
        assert.equal(f.blockWrites.length, 0);
        assert.ok(
          (await neighbor.boundingBox()).width < neighborBefore.width * 0.7,
          "The draft reflows the neighboring appointment instead of covering it",
        );
        await capture(page, `${device.name}-selected-block-draft`);
        await page.locator("#calendar-reschedule-cancel").click();
        await page
          .locator("#calendar-reschedule-bar")
          .waitFor({ state: "hidden" });
        assert.equal(f.blockWrites.length, 0);
        assert.ok(
          Math.abs(
            (await neighbor.boundingBox()).width - neighborBefore.width,
          ) < 1,
          "Cancel restores adjacent appointment width",
        );
        assert.equal(
          await page
            .locator(".is-reschedule-source,.calendar-reschedule-preview")
            .count(),
          0,
        );
        await longPress(page, card);
        await moveBlockPointer(page, original.id, "room", "r2", 665, true);
        assert.equal(f.blockWrites.length, 0);
        const wait = deferred();
        f.blockWriteWait = wait;
        const response = page.waitForResponse(
          (r) =>
            r.request().method() === "PUT" &&
            r.url().endsWith("/api/calendar-blocks/touch-block"),
        );
        await page.locator("#calendar-reschedule-save").click();
        assert.equal(
          await page.locator("#calendar-reschedule-save").isDisabled(),
          true,
        );
        await page.locator("#calendar-reschedule-save").dispatchEvent("click");
        wait.release();
        assert.equal((await response).status(), 200);
        f.blockWriteWait = null;
        await page
          .locator("#calendar-reschedule-bar")
          .waitFor({ state: "hidden" });
        assert.equal(f.blockWrites.length, 1);
        assert.equal(f.blockWrites[0].body.version, 1);
        assertBlockSnapshot(f.blocks[0], original, {
          start: 665,
          resourceType: "room",
          resourceId: "r2",
          bed: null,
        });
        assert.equal(f.writes.length, 0);
        await open();
        await blockMoveView(page, "rooms", 665);
        await page
          .locator('[data-resource="r2"] [data-calendar-block="touch-block"]')
          .tap();
        assert.match(
          await page.locator(".calendar-block-details").textContent(),
          /11:05–12:35/,
        );
        assert.match(
          await page.locator(".calendar-block-details").textContent(),
          /QA call reminder/,
        );
      },
    );
  await scenario(
    "occupied and stale block moves keep a recoverable draft and do not change the saved entry",
    desktop,
    async ({ page, f, open }) => {
      const original = calendarBlock("conflict-block", {
        start: 660,
        duration: 60,
        bed: null,
      });
      f.blocks = [structuredClone(original)];
      f.appointments = [booking("occupied", "tB", "r2", 0, 600, 90)];
      await open();
      await blockMoveView(page, "rooms", 660);
      const rejected = page.waitForResponse(
        (r) =>
          r.request().method() === "PUT" &&
          r.url().endsWith("/api/calendar-blocks/conflict-block"),
      );
      await moveBlockPointer(page, original.id, "room", "r2", 600);
      assert.equal((await rejected).status(), 409);
      await page.locator("#calendar-reschedule-error").waitFor();
      assert.equal(
        await page.locator("#calendar-reschedule-save").isEnabled(),
        true,
      );
      assert.deepEqual(f.blocks[0], original);
      await page.locator("#calendar-reschedule-cancel").click();
      await page
        .locator("#calendar-reschedule-bar")
        .waitFor({ state: "hidden" });
      await page.locator('[data-calendar-block="conflict-block"]').click();
      await page.locator("#calendar-block-reschedule").click();
      await shiftKeyboardDraft(page, "ArrowDown");
      f.blocks[0].version = 2;
      const stale = page.waitForResponse(
        (r) =>
          r.request().method() === "PUT" &&
          r.url().endsWith("/api/calendar-blocks/conflict-block"),
      );
      await page.locator("#calendar-reschedule-save").click();
      assert.equal((await stale).status(), 409);
      await page.locator("#calendar-reschedule-error").waitFor();
      assert.match(
        await page.locator("#calendar-reschedule-error").textContent(),
        /version changed/,
      );
      assert.equal(f.blocks[0].start, original.start);
      await page.locator("#calendar-reschedule-cancel").click();
      assert.equal(f.writes.length, 0);
    },
  );
  await scenario(
    "full-day block moves clamp at midnight boundaries and retain duration through keyboard controls",
    desktop,
    async ({ page, f, open }) => {
      f.blocks = [
        calendarBlock("whole-day", {
          start: 0,
          duration: 1440,
          bed: null,
          blocksAvailability: false,
        }),
      ];
      await open();
      await blockMoveView(page, "rooms", 660);
      await page.locator('[data-calendar-block="whole-day"]').click();
      await page.locator("#calendar-block-reschedule").click();
      await shiftKeyboardDraft(page, "ArrowUp");
      assert.match(
        await page.locator("#calendar-reschedule-time").textContent(),
        /00:00–24:00/,
      );
      await shiftKeyboardDraft(page, "ArrowDown");
      assert.match(
        await page.locator("#calendar-reschedule-time").textContent(),
        /00:00–24:00/,
      );
      await page.locator("#calendar-reschedule-cancel").click();
      assert.equal(f.blockWrites.length, 0);
      f.blocks = [
        calendarBlock("midnight", {
          start: 0,
          duration: 30,
          bed: null,
          blocksAvailability: false,
        }),
      ];
      await open();
      await blockMoveView(page, "rooms", 0);
      await page.locator('[data-calendar-block="midnight"]').click();
      await page.locator("#calendar-block-reschedule").click();
      await page
        .locator('.calendar-reschedule-preview[data-calendar-block="midnight"]')
        .focus();
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("ArrowDown");
      assert.match(
        await page.locator("#calendar-reschedule-time").textContent(),
        /00:10–00:40/,
        "Repeated arrow keys retain focus on the rebuilt preview",
      );
      await page.keyboard.press("ArrowUp");
      await page.keyboard.press("ArrowUp");
      await shiftKeyboardDraft(page, "ArrowUp");
      assert.match(
        await page.locator("#calendar-reschedule-time").textContent(),
        /00:00–00:30/,
      );
      await shiftKeyboardDraft(page, "ArrowDown");
      assert.match(
        await page.locator("#calendar-reschedule-time").textContent(),
        /00:05–00:35/,
      );
      const response = page.waitForResponse(
        (r) =>
          r.request().method() === "PUT" &&
          r.url().endsWith("/api/calendar-blocks/midnight"),
      );
      await page.locator("#calendar-reschedule-save").click();
      assert.equal((await response).status(), 200);
      await page
        .locator("#calendar-reschedule-bar")
        .waitFor({ state: "hidden" });
      assert.equal(f.blocks[0].duration, 30);
      assert.equal(f.blocks[0].start, 5);
    },
  );
  for (const device of [desktop, phone, tablet])
    await scenario(
      "coloured full-day entries support selected-table create, edit, remove and reload",
      device,
      async ({ page, f, open }) => {
        if (device.name === "tablet") f.role = "reception";
        f.appointments = [booking("workday", "tA", "r1", 0)];
        f.blocks = [
          calendarBlock("late-note", {
            start: 1380,
            duration: 60,
            bed: 0,
            title: "QA late call",
            blocksAvailability: false,
          }),
        ];
        await open();
        await roomPoint(page, device, 495);
        assert.equal(
          await page.locator("#calendar-slot-menu-time").textContent(),
          "08:15",
        );
        await page.locator("#calendar-slot-add-block").click();
        await page.locator("#calendar-block-form").waitFor();
        await withinViewport(
          page,
          page.locator("#drawer"),
          "Blocked-time editor",
        );
        assert.equal(await blockControl(page, "start").inputValue(), "08:15");
        assert.equal(
          await blockControl(page, "resourceType").inputValue(),
          "room",
        );
        assert.equal(await blockControl(page, "resourceId").inputValue(), "r1");
        assert.equal(
          await blockControl(page, "bed").inputValue(),
          "",
          "Room action defaults to the whole room",
        );
        await blockControl(page, "bed").selectOption("1");
        assert.equal(
          await blockControl(page, "blocksAvailability").isChecked(),
          true,
        );
        await blockControl(page, "title").fill("QA preparation <img src=x>");
        await blockControl(page, "note").fill(
          "Call reminder <script>window.qaInjected=true</script>",
        );
        await blockControl(page, "duration").fill("45");
        await page.locator("#form-save").click();
        await page.locator("#drawer").waitFor({ state: "hidden" });
        assert.equal(f.blockWrites.length, 1);
        assert.deepEqual(f.blockWrites[0].body, {
          date,
          start: 495,
          duration: 45,
          resourceType: "room",
          resourceId: "r1",
          bed: 1,
          title: "QA preparation <img src=x>",
          note: "Call reminder <script>window.qaInjected=true</script>",
          blocksAvailability: true,
        });
        const entry = page.locator('[data-calendar-block="block-1"]');
        await entry.waitFor();
        assert.equal(await entry.locator("img,script").count(), 0);
        assert.equal(await page.evaluate(() => window.qaInjected), undefined);
        assert.match(await entry.getAttribute("class"), /is-blocking/);
        const blockFill = await entry.evaluate(
          (el) => getComputedStyle(el).backgroundColor,
        );
        assert.equal(
          blockFill,
          await page
            .locator(".calendar-block-swatch")
            .evaluate((el) => getComputedStyle(el).backgroundColor),
          "The blocked-time card matches its calendar key",
        );
        const box = await entry.boundingBox(),
          column = await page.locator('[data-resource="r1"]').boundingBox();
        assert.ok(Math.abs(box.y - column.y - (await pixelAt(page, 495))) <= 1);
        assert.ok(
          Math.abs(box.x - column.x - 3) <= 1 &&
            Math.abs(box.width - (column.width - 6)) <= 1,
          "A lone table-specific block uses the whole room width",
        );
        await capture(page, `${device.name}-early-calendar-block`);
        await entry.click();
        assert.equal(
          await page.locator("#calendar-slot-menu").isVisible(),
          false,
          "A block click opens its details, not empty-slot quick actions",
        );
        assert.match(
          await page.locator("#drawer").textContent(),
          /QA preparation <img src=x>/,
        );
        assert.equal(
          await page.locator("#drawer img,#drawer script").count(),
          0,
        );
        await page.locator("#calendar-block-edit").click();
        await blockControl(page, "blocksAvailability").uncheck();
        await blockControl(page, "title").fill("QA edited reminder");
        await page.locator("#form-save").click();
        await page.locator("#drawer").waitFor({ state: "hidden" });
        assert.equal(f.blockWrites[1].method, "PUT");
        assert.equal(f.blockWrites[1].body.version, 1);
        assert.equal(f.blockWrites[1].body.blocksAvailability, false);
        await open();
        await selectMode(page, "rooms");
        await page.locator("#calendar-scroll").evaluate(
          (el, top) => {
            el.scrollTop = top;
          },
          await pixelAt(page, 450),
        );
        await entry.waitFor();
        assert.match(await entry.textContent(), /QA edited reminder/);
        assert.match(await entry.getAttribute("class"), /is-note-only/);
        const noteFill = await entry.evaluate(
          (el) => getComputedStyle(el).backgroundColor,
        );
        assert.notEqual(noteFill, blockFill);
        assert.equal(
          noteFill,
          await page
            .locator(".calendar-note-swatch")
            .evaluate((el) => getComputedStyle(el).backgroundColor),
        );
        await entry.click();
        page.once("dialog", (dialog) => dialog.accept());
        await page.locator("#calendar-block-remove").click();
        await page.locator("#drawer").waitFor({ state: "hidden" });
        await entry.waitFor({ state: "detached" });
        assert.equal(f.blockWrites[2].method, "DELETE");
        assert.equal(f.blockWrites[2].body.version, 2);
        // Phone toolbars make the calendar taller than the remaining page
        // viewport. Bring its outer page container into view before inspecting
        // the last inner-scroll interval, as in the full-day axis scenario.
        await page.locator("#calendar-scroll").scrollIntoViewIfNeeded();
        await page.locator("#calendar-scroll").evaluate((el) => {
          el.scrollTop = el.scrollHeight;
        });
        await renderedFrames(page);
        const late = page.locator('[data-calendar-block="late-note"]');
        await withinViewport(
          page,
          late,
          "23:00–24:00 note outside appointment working hours",
        );
        assert.match(await late.textContent(), /23:00–24:00/);
        await capture(page, `${device.name}-late-calendar-note`);
        assert.equal(
          f.writes.length,
          0,
          "Calendar-entry CRUD never creates or modifies appointments",
        );
      },
    );
  await scenario(
    "overlapping note and appointment remain visible without hiding either lane",
    desktop,
    async ({ page, f, open }) => {
      f.appointments = [booking("with-note", "tA", "r1", 0)];
      f.blocks = [
        calendarBlock("overlap", {
          start: 600,
          duration: 60,
          bed: 0,
          blocksAvailability: false,
          title: "QA call reminder",
        }),
      ];
      await open();
      await selectMode(page, "rooms");
      const appointment = page.locator('[data-appointment="with-note"]'),
        note = page.locator('[data-calendar-block="overlap"]');
      const a = await withinViewport(
          page,
          appointment,
          "Appointment beside note",
        ),
        b = await withinViewport(page, note, "Note beside appointment");
      assert.ok(Math.abs(a.y - b.y) <= 1);
      assert.ok(
        a.x + a.width <= b.x + 1 || b.x + b.width <= a.x + 1,
        "Visual overlap is split into usable lanes",
      );
      await appointment.click();
      await page.locator("#appointment-summary-edit").waitFor();
      await page.locator("#drawer-close").click();
      await note.click();
      await page.locator("#calendar-block-edit").waitFor();
      await capture(page, "desktop-overlapping-note-details");
    },
  );
  await scenario(
    "booking suggestions ignore notes but honor whole-room and therapist blocking entries",
    desktop,
    async ({ page, f, open }) => {
      f.blocks = [
        calendarBlock("room-note", {
          start: 600,
          duration: 60,
          bed: null,
          blocksAvailability: false,
        }),
      ];
      await open();
      await add(page);
      await stateIs(page, "available");
      assert.equal((await selected(page)).roomId, "r1");
      await page.locator("#form-cancel").click();
      f.blocks[0].blocksAvailability = true;
      f.blocks.push(
        calendarBlock("staff-block", {
          start: 600,
          duration: 60,
          resourceType: "therapist",
          resourceId: "tA",
          bed: null,
        }),
      );
      await add(page);
      await stateIs(page, "available");
      const values = await selected(page);
      assert.equal(values.roomId, "r2");
      assert.equal(values.therapistId, "tB");
      await control(page, "roomId").selectOption("r1");
      await stateIs(page, "warning");
      assert.equal(
        (await selected(page)).roomId,
        "r1",
        "Explicit blocked choice stays visible with a warning",
      );
      assert.equal(f.writes.length, 0);
    },
  );
  for (const device of [desktop, phone])
    await scenario(
      "therapist block projection is read-only and hides over-broad free text",
      device,
      async ({ page, f, open }) => {
        f.role = "therapist";
        f.blocks = [
          calendarBlock("private-block", {
            start: 600,
            title: "Private QA client identity",
            note: "Private QA phone 060123456",
          }),
        ];
        await open();
        await selectMode(page, "rooms");
        const block = page.locator('[data-calendar-block="private-block"]');
        await block.waitFor();
        assert.doesNotMatch(
          await block.evaluate((el) => el.outerHTML),
          /Private QA|060123456/,
        );
        assert.match(await block.textContent(), /Blocked time/);
        assert.equal(await page.locator("#calendar-block-add").count(), 0);
        if (device.mobile) await block.tap();
        else await block.click();
        await page.locator(".calendar-block-details").waitFor();
        assert.doesNotMatch(
          await page.locator("#drawer").evaluate((el) => el.outerHTML),
          /Private QA|060123456/,
        );
        assert.equal(
          await page
            .locator(
              "#calendar-block-edit,#calendar-block-remove,#calendar-block-reschedule,#calendar-block-form",
            )
            .count(),
          0,
        );
        assert.equal(f.blockWrites.length, 0);
        await capture(page, `${device.name}-therapist-block-details`);
        await page.locator("#drawer-close").click();
        const point = await bodyPoint(block);
        if (device.mobile) {
          const gesture = await touchStart(page, point);
          await new Promise((done) => setTimeout(done, 520));
          await gesture.move({ x: point.x, y: point.y + 20 });
          await gesture.end();
        } else {
          await page.mouse.move(point.x, point.y);
          await page.mouse.down();
          await page.mouse.move(point.x, point.y + 20, { steps: 4 });
          await page.mouse.up();
        }
        assert.equal(
          await page
            .locator("#calendar-reschedule-bar,.calendar-reschedule-preview")
            .count(),
          0,
        );
        assert.equal(
          f.blockWrites.length,
          0,
          "Read-only gestures never send a mutation",
        );
      },
    );
  for (const device of [phone, tablet])
    await scenario(
      "compact calendar keeps controls usable and keyboard bands below resource headers",
      device,
      async ({ page, open }) => {
        await open();
        const header = await page.locator("#calendar-headers").boundingBox();
        if (device.name === "phone")
          assert.ok(
            header.y + header.height <= 407,
            "Visible phone grid gains at least 80px over its previous 487px top: " +
              JSON.stringify(header),
          );
        const overflow = await page.evaluate(() => ({
          actual: document.documentElement.scrollWidth,
          viewport: innerWidth,
        }));
        assert.ok(
          overflow.actual <= overflow.viewport + 1,
          "Calendar width stays inside the outer page; resources scroll within their own grid",
        );
        const compact = await mobileNavigation(page);
        const controls = compact
          ? [
              "#calendar-prev",
              "#calendar-date",
              "#calendar-next",
              "#calendar-view-options",
              "#mobile-add",
              "#mobile-more",
              '#mobile-navigation [data-mobile-page="calendar"]',
              '#mobile-navigation [data-mobile-page="clients"]',
            ]
          : [
              "#calendar-today",
              "#calendar-prev",
              "#calendar-date",
              "#calendar-next",
              "#calendar-refresh",
              "#calendar-block-add",
              "#appointment-add",
              '[data-mode="all"]',
              '[data-mode="therapists"]',
              '[data-mode="rooms"]',
            ];
        for (const selector of controls)
          await withinViewport(
            page,
            page.locator(selector),
            "Available calendar control " + selector,
          );
        if (compact) {
          assert.ok(
            header.y + header.height <= 150,
            "Schedule starts by150px in compact view",
          );
          await page.locator("#calendar-view-options").click();
          for (const selector of [
            '[data-mobile-mode="all"]',
            '[data-mobile-mode="therapists"]',
            '[data-mobile-mode="rooms"]',
            "#mobile-calendar-refresh",
          ])
            await withinViewport(
              page,
              page.locator(selector),
              "View option " + selector,
            );
          await page.keyboard.press("Escape");
          await page.locator("#drawer").waitFor({ state: "hidden" });
        }
        await capture(page, `${device.name}-compact-calendar-toolbar`);
        await selectMode(page, "rooms");
        const column = page.locator('[data-resource="r1"]');
        await column.evaluate((el) => el.focus({ preventScroll: true }));
        const initial = await page.evaluate(() => {
          const box = document
            .querySelector('[data-resource="r1"]')
            .getBoundingClientRect();
          const header = document
            .querySelector("#calendar-headers")
            .getBoundingClientRect();
          return (
            Math.floor(
              (Math.max(header.bottom, 0) + 10 - box.top) /
                (box.height / 1440) /
                15,
            ) * 15
          );
        });
        await page.keyboard.press("ArrowDown");
        await renderedFrames(page);
        const hint = column.locator(".calendar-slot-hint");
        assert.equal(
          await hint.getAttribute("data-start"),
          String(initial + 15),
        );
        assert.equal(await hint.getAttribute("data-bed"), null);
        for (const key of ["ArrowDown", "End", "Home", "PageDown"]) {
          await page.keyboard.press(key);
          await renderedFrames(page);
          const band = await withinViewport(
            page,
            hint,
            "Keyboard-selected quarter-hour band",
          );
          const currentHeader = await page
            .locator("#calendar-headers")
            .boundingBox();
          assert.ok(
            band.y >= currentHeader.y + currentHeader.height - 1,
            "Selected band remains below the actual compact header",
          );
          assert.ok(
            Math.abs(band.height - 15 * (await pixelsPerMinute(page))) <= 1,
          );
          assert.equal(Number(await hint.getAttribute("data-start")) % 15, 0);
        }
        assert.equal(await hint.getAttribute("data-start"), "30");
        assert.equal(await hint.getAttribute("data-bed"), null);
        await page.keyboard.press("Enter");
        await page.locator("#calendar-slot-menu").waitFor();
        assert.equal(
          await page.locator("#calendar-slot-menu-time").textContent(),
          "00:30",
        );
        assert.match(
          await page.locator("#calendar-slot-menu-resource").textContent(),
          /^QA Couple$/,
        );
        await withinViewport(
          page,
          page.locator("#calendar-slot-menu"),
          "Keyboard quick actions after compact-header scrolling",
        );
      },
    );
  await scenario(
    "live booking summary follows explicit resources and never fabricates an invalid end time",
    desktop,
    async ({ page, f, open }) => {
      await open();
      await add(page);
      await stateIs(page, "available");
      await control(page, "serviceId").selectOption("s90");
      await control(page, "therapistId").selectOption("tC");
      await control(page, "roomId").selectOption("r1");
      await control(page, "bed").selectOption("1");
      await stateIs(page, "available");
      await liveSummary(page, {
        time: /10:00.*11:30/,
        duration: /90/,
        treatment: /QA Longer Massage/,
        resources: [/QA Therapist C/, /QA Couple/, /Table 2/],
      });
      await control(page, "duration").fill("");
      assert.doesNotMatch(
        await page.locator("#booking-summary").textContent(),
        /11:30|NaN|undefined/,
      );
      await page.locator("#form-save").click();
      assert.equal(
        f.writes.length,
        0,
        "Native validation prevents saving an empty duration",
      );
      await control(page, "duration").fill("7");
      assert.doesNotMatch(
        await page.locator("#booking-summary").textContent(),
        /10:07|NaN|undefined/,
      );
      await page.locator("#form-save").click();
      assert.equal(f.writes.length, 0, "Off-step duration cannot be submitted");
      await control(page, "duration").fill("90");
      await control(page, "start").fill("23:30");
      await control(page, "start").press("Tab");
      assert.match(
        await page.locator("#booking-summary").textContent(),
        /end time exceeds this day/,
      );
      assert.doesNotMatch(
        await page.locator("#booking-summary").textContent(),
        /25:00|NaN/,
      );
      await control(page, "date").fill(nextDate);
      await control(page, "date").press("Tab");
      assert.match(
        await page.locator(".booking-summary-date").textContent(),
        /2 Oct 2026/,
      );
      await control(page, "start").fill("11:15");
      await control(page, "start").press("Tab");
      await stateIs(page, "available");
      await liveSummary(page, {
        time: /11:15.*12:45/,
        duration: /90/,
        treatment: /QA Longer Massage/,
        resources: [/QA Therapist C/, /QA Couple/, /Table 2/],
      });
      await page.locator("#form-save").click();
      await page.locator("#drawer").waitFor({ state: "hidden" });
      assert.equal(f.writes.length, 1);
      assert.equal(f.writes[0].body.date, nextDate);
      assert.equal(f.writes[0].body.start, 675);
      assert.equal(f.writes[0].body.duration, 90);
    },
  );
  for (const role of ["owner", "reception"])
    await scenario(
      `${role} booking sections preserve inline clients and the walk-in toggle`,
      phone,
      async ({ page, f, open }) => {
        f.role = role;
        await open();
        await add(page);
        await stateIs(page, "available");
        await bookingLayout(page);
        await liveSummary(page, {
          time: /10:00.*11:00/,
          duration: /60/,
          treatment: /QA Massage/,
          resources: [/QA Therapist A/, /QA Couple/, /Table 1/],
        });
        assert.equal(await page.locator('[name="grossCents"]').count(), 1);
        assert.equal(await page.locator('[name="netCents"]').count(), 1);
        await page.locator("#new-client-check").check();
        await control(page, "newName").fill("Inline QA Guest");
        await control(page, "newPhone").fill("+381600000099");
        await control(page, "newInstagram").fill("qa_example");
        await control(page, "newNote").fill("Fictional inline note");
        assert.equal(await control(page, "clientId").isDisabled(), true);
        await page.locator("#form-save").click();
        await page.locator("#drawer").waitFor({ state: "hidden" });
        assert.deepEqual(f.writes[0].body.newClient, {
          name: "Inline QA Guest",
          phone: "+381600000099",
          email: "",
          instagram: "qa_example",
          note: "Fictional inline note",
        });
        assert.equal(f.writes[0].body.clientId, null);
        assert.equal(f.writes[0].body.grossCents, 470000);
        await add(page);
        await stateIs(page, "available");
        await page.locator("#new-client-check").check();
        await control(page, "newName").fill("Discard this unsaved name");
        await page.locator("#new-client-check").uncheck();
        assert.equal(
          await page.locator("#new-client-fields").isVisible(),
          false,
        );
        assert.equal(await control(page, "clientId").isEnabled(), true);
        assert.equal(await control(page, "clientId").inputValue(), "");
        await page.locator("#form-save").click();
        await page.locator("#drawer").waitFor({ state: "hidden" });
        assert.equal(f.writes[1].body.clientId, null);
        assert.equal(Object.hasOwn(f.writes[1].body, "newClient"), false);
      },
    );
  await scenario(
    "edited booking still reaches client profile and saves a fictional photo preview",
    phone,
    async ({ page, f, open }) => {
      f.appointments = [booking("profile-flow", "tA", "r1", 0)];
      await open();
      await selectMode(page, "rooms");
      await page.locator('[data-appointment="profile-flow"]').click();
      await page.locator("#appointment-summary-edit").click();
      await page.locator("#appointment-form").waitFor();
      await bookingLayout(page);
      assert.equal(
        await page.locator("#booking-client-chosen .avatar").count(),
        1,
      );
      await page.locator("#booking-open-profile").click();
      await page.locator("#profile-back").waitFor();
      await page.locator("#profile-back").click();
      await page.locator("#appointment-form").waitFor();
      assert.equal((await selected(page)).clientId, "c1");
      await page.locator("#booking-open-profile").click();
      await page.locator("#profile-photo").click();
      const png = await page.evaluate(() => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 8;
        canvas.getContext("2d").fillRect(0, 0, 8, 8);
        return canvas.toDataURL("image/png").split(",")[1];
      });
      await page.getByLabel("Choose profile photo").setInputFiles({
        name: "fictional-qa.png",
        mimeType: "image/png",
        buffer: Buffer.from(png, "base64"),
      });
      await page
        .locator("[data-photo-status]")
        .filter({ hasText: "Preview ready" })
        .waitFor();
      await withinViewport(
        page,
        page.locator("#form-save"),
        "Photo save remains usable",
      );
      await page.locator("#form-save").click();
      await page.locator("#profile-back").waitFor();
      assert.equal(f.photoWrites.length, 1);
      assert.ok(f.photoWrites[0].data.length > 0);
      await page.locator("#profile-back").click();
      await page.locator("#appointment-form").waitFor();
      const image = page.locator("#booking-client-chosen img");
      await image.waitFor();
      await page.waitForFunction(() => {
        const image = document.querySelector("#booking-client-chosen img");
        return image.complete && image.naturalWidth > 0;
      });
      assert.equal((await selected(page)).clientId, "c1");
      assert.equal(f.writes.length, 0);
    },
  );
  for (const device of [phone, tablet])
    await scenario(
      "touch forms keep editable text readable across login and salon workflows",
      device,
      async ({ page, f, open }) => {
        f.authenticated = false;
        await page.goto(origin);
        await page.locator("#login-screen").waitFor();
        await editableFonts(page, "#login-form", "Login");
        await page
          .locator('#login-form [name="email"]')
          .fill("fictional@example.test");
        await page
          .locator('#login-form [name="password"]')
          .fill("FictionalQAOnly123");
        await page.locator('#login-form button[type="submit"]').click();
        await page
          .locator("#calendar-grid,#report-metrics .report-metric")
          .first()
          .waitFor();
        await open();
        await editableFonts(page, ".calendar-date-controls", "Calendar date");
        await noPageOverflow(page, "Touch calendar");
        await navigate(page, "clients");
        await page.locator("#client-search").waitFor();
        await editableFonts(page, "#page-content", "Client search");
        await page.locator("#client-add").click();
        await editableFonts(page, "#client-form", "Client profile");
        await page.locator("#form-cancel").click();
        await navigate(page, "services");
        await page.locator("#service-add").click();
        await editableFonts(page, "#service-form", "Treatment");
        await withinViewport(
          page,
          page.locator("#form-save"),
          "Treatment save",
        );
        await page.locator("#form-cancel").click();
        await navigate(page, "calendar");
        await openAdd(page, "block");
        await page.locator("#calendar-block-form").waitFor();
        await editableFonts(page, "#calendar-block-form", "Blocked time");
        await blockControl(page, "note").fill("Fictional mobile note");
        await noPageOverflow(page, "Blocked-time form");
        await withinViewport(
          page,
          page.locator("#form-save"),
          "Blocked-time save",
        );
        await page.locator("#form-cancel").click();
        await add(page);
        await editableFonts(
          page,
          "#appointment-form",
          "Booking and client search",
        );
        await control(page, "note").fill("Fictional touch booking note");
        await bookingLayout(page);
        await noPageOverflow(page, "Booking form");
        assert.ok(
          Math.abs((await page.evaluate(() => visualViewport.scale)) - 1) <
            0.02,
          "Field focus stays at natural scale in Chromium emulation",
        );
        await capture(page, `${device.name}-stable-booking-inputs`);
        await page.locator("#form-cancel").click();
        assert.equal(
          f.writes.length + f.blockWrites.length + f.serviceWrites.length,
          0,
          "Font and focus checks do not save test entities",
        );
      },
    );
  for (const device of [
    {
      name: "phone-narrow",
      viewport: { width: 320, height: 568 },
      mobile: true,
    },
    {
      name: "phone-landscape",
      viewport: { width: 844, height: 390 },
      mobile: true,
    },
  ])
    await scenario(
      "narrow and short touch viewports keep native time fields and save controls reachable",
      device,
      async ({ page, open }) => {
        await open();
        await noPageOverflow(page, "Narrow calendar");

        await add(page);
        await editableFonts(page, "#appointment-form", "Narrow booking fields");
        for (const name of ["date", "start", "duration"]) {
          await control(page, name).scrollIntoViewIfNeeded();
          await withinViewport(
            page,
            control(page, name),
            "Native booking field " + name,
          );
          await noPageOverflow(page, "Native booking field " + name);
        }
        await control(page, "duration").fill("90");
        await control(page, "note").fill("Narrow fictional note");
        await withinViewport(
          page,
          page.locator("#form-save"),
          "Narrow booking save",
        );
        await withinViewport(
          page,
          page.locator("#form-cancel"),
          "Narrow booking cancel",
        );
        await capture(page, `${device.name}-stable-booking-footer`);
        await page.locator("#form-cancel").click();

        await openAdd(page, "block");
        await page.locator("#calendar-block-form").waitFor();
        await editableFonts(
          page,
          "#calendar-block-form",
          "Narrow blocked-time fields",
        );
        await blockControl(page, "start").scrollIntoViewIfNeeded();
        await withinViewport(
          page,
          blockControl(page, "start"),
          "Native blocked-time field",
        );
        await noPageOverflow(page, "Narrow blocked-time form");
        await withinViewport(
          page,
          page.locator("#form-save"),
          "Narrow blocked-time save",
        );
      },
    );
  for (const device of [phone, tablet])
    await scenario(
      "empty catalogue guides owner through treatment creation and editing into a real booking selection",
      device,
      async ({ page, f, open }) => {
        f.catalogue.services = [];
        await open();
        await page.locator("#calendar-treatment-setup").waitFor();
        assert.equal(
          f.serviceWrites.length,
          0,
          "Guidance must not invent or seed treatments",
        );
        await openAdd(page, "appointment");
        await page.locator("#booking-treatment-add").waitFor();
        assert.equal(
          await page.locator("#appointment-form").count(),
          0,
          "Missing catalogue has readable guidance, not a broken booking form",
        );
        await page.locator("#booking-treatment-add").click();
        await page.locator("#service-form").waitFor();
        await page.locator("#form-cancel").click();
        await navigate(page, "calendar");
        await page.locator("#calendar-treatment-setup").waitFor();
        await page.locator('[data-resource="r1"]').waitFor();
        await page
          .locator("#calendar-headers")
          .filter({ hasText: "QA Couple" })
          .waitFor();
        await capture(page, `${device.name}-empty-treatment-guidance`);
        await page.locator("#calendar-treatment-add").click();
        await page.locator("#service-form").waitFor();
        await editableFonts(page, "#service-form", "Created treatment");
        await page
          .locator('#service-form [name="name"]')
          .fill("QA Newly Added Massage");
        await page.locator('#service-form [name="duration"]').fill("60");
        await page.locator('#service-form [name="price"]').fill("4700");
        await page.locator("#form-save").click();
        await page.locator('[data-service="qa-created-service"]').waitFor();
        assert.equal(f.serviceWrites.length, 1);
        assert.equal(f.serviceWrites[0].method, "POST");
        assert.equal(f.serviceWrites[0].body.priceCents, 470000);
        await page.locator('[data-service="qa-created-service"]').click();
        await page
          .locator('#service-form [name="name"]')
          .fill("QA Updated Massage");
        await page.locator('#service-form [name="duration"]').fill("90");
        await page.locator('#service-form [name="price"]').fill("5900");
        await page.locator("#form-save").click();
        await page.locator("#drawer").waitFor({ state: "hidden" });
        assert.equal(f.serviceWrites.length, 2);
        assert.equal(f.serviceWrites[1].method, "PUT");
        assert.equal(f.serviceWrites[1].body.version, 1);
        await navigate(page, "calendar");
        await page.locator("#calendar-grid").waitFor();
        assert.equal(
          await page.locator("#calendar-treatment-setup").count(),
          0,
        );
        await add(page);
        await stateIs(page, "available");
        assert.equal(
          await control(page, "serviceId").inputValue(),
          "qa-created-service",
        );
        await liveSummary(page, {
          time: /10:00.*11:30/,
          duration: /90/,
          treatment: /QA Updated Massage/,
          resources: [/QA Therapist A/, /QA Couple/, /Table 1/],
        });
        assert.equal(await control(page, "grossCents").inputValue(), "5900.00");
        await page.locator("#form-save").click();
        await page.locator("#drawer").waitFor({ state: "hidden" });
        assert.equal(f.writes.length, 1);
        assert.equal(f.writes[0].body.serviceId, "qa-created-service");
        assert.equal(f.writes[0].body.duration, 90);
        assert.equal(f.writes[0].body.grossCents, 590000);
      },
    );
  for (const role of ["reception", "therapist"])
    await scenario(
      `${role} empty-catalogue guidance never exposes owner treatment controls`,
      phone,
      async ({ page, f, open }) => {
        f.role = role;
        f.catalogue.services = [];
        await open();
        assert.equal(await page.locator("#calendar-treatment-add").count(), 0);
        if (role === "reception") {
          await page.locator("#calendar-treatment-setup").waitFor();
          assert.match(
            await page.locator("#calendar-treatment-setup").textContent(),
            /owner/i,
          );
          await openAdd(page, "appointment");
          await page.locator("#drawer[open]").waitFor();
          assert.match(
            await page.locator("#drawer-content").textContent(),
            /owner/i,
          );
          assert.equal(
            await page
              .locator("#booking-treatment-add,#appointment-form")
              .count(),
            0,
          );
        } else
          assert.equal(
            await page
              .locator("#calendar-treatment-setup,#appointment-add")
              .count(),
            0,
          );
        assert.equal(f.serviceWrites.length, 0);
      },
    );
  for (const [role, device] of [
    ["owner", desktop],
    ["reception", phone],
  ])
    await scenario(
      `${role} can edit an existing booking after the last active treatment is archived`,
      device,
      async ({ page, f, open }) => {
        f.role = role;
        // Reception's booking is still to come, the owner's is a day old.
        const earlier = role === "owner";
        if (earlier)
          await page.clock.setFixedTime(new Date("2026-10-02T12:00:00Z"));
        f.catalogue.services.forEach((service) => (service.active = false));
        f.catalogue.therapists[1].active = false;
        f.appointments = [booking("archived-treatment-booking", "tA", "r1", 0)];
        await open();
        await page
          .locator('[data-appointment="archived-treatment-booking"]')
          .first()
          .click();
        await page.locator("#appointment-summary-edit").click();
        const form = page.locator("#appointment-form"),
          setup = page.getByRole("heading", {
            name: "Set up bookings",
            exact: true,
          });
        await form.or(setup).waitFor();
        assert.equal(
          await form.isVisible(),
          true,
          "Archived treatment setup must not block editing the existing booking",
        );
        assert.equal(await control(page, "serviceId").inputValue(), "s60");
        // An earlier day is corrected with what the salon offered then.
        if (earlier) {
          await control(page, "serviceId").selectOption("s90");
          await control(page, "therapistId").selectOption("tB");
        }
        await control(page, "status").selectOption("confirmed");
        await control(page, "note").fill("Fictional corrected note");
        await control(page, "grossCents").fill("5000");
        await control(page, "netCents").fill("4200.50");
        await page.locator("#form-save").click();
        await page
          .locator("#toast")
          .filter({ hasText: "Appointment saved." })
          .waitFor();

        assert.equal(f.writes.length, 1);
        const [{ body, method, path }] = f.writes;
        assert.equal(method, "PUT");
        assert.equal(path, "/api/appointments/archived-treatment-booking");
        assert.equal(body.serviceId, earlier ? "s90" : "s60");
        assert.equal(body.therapistId, earlier ? "tB" : "tA");
        assert.equal(body.status, "confirmed");
        assert.equal(body.note, "Fictional corrected note");
        assert.equal(body.version, 1);
        assert.equal(body.grossCents, 500000);
        assert.equal(body.netCents, 420050);

        await openAdd(page, "appointment");
        await setup.waitFor();
        assert.equal(await form.count(), 0);
        assert.equal(f.writes.length, 1);
      },
    );
  for (const device of [phone, tablet])
    await scenario(
      "touch pinch has a working positive control and cannot enlarge calendar or booking form",
      device,
      async ({ page, f, open }) => {
        const controlPage = await page.context().newPage();
        try {
          await controlPage.goto(origin + "/qa-unconstrained-zoom");
          const scale = await pinch(controlPage, {
            x: device.viewport.width / 2,
            y: device.viewport.height / 2,
          });
          assert.ok(
            scale > 1.2,
            "Positive control must actually zoom; otherwise a stable application scale proves nothing: " +
              scale,
          );
        } finally {
          await controlPage.close();
        }
        // Enough people that the columns do not all fit beside each other.
        f.catalogue.therapists.push(
          ...["D", "E", "F"].map((letter) => ({
            ...f.catalogue.therapists[0],
            id: "t" + letter,
            name: "QA Therapist " + letter,
          })),
        );
        await open();
        await calendarScaleStable(page);
        assert.equal(
          await page.locator("#calendar-slot-menu").isVisible(),
          false,
          "Pinching empty calendar space does not open booking actions",
        );
        assert.equal(
          f.writes.length + f.blockWrites.length,
          0,
          "Pinch never creates or moves a booking",
        );
        await selectMode(page, "all");
        const scrollBox = await page.locator("#calendar-scroll").boundingBox();
        const beforeScroll = await page
          .locator("#calendar-scroll")
          .evaluate((el) => ({
            left: el.scrollLeft,
            top: el.scrollTop,
            width: el.clientWidth,
            totalWidth: el.scrollWidth,
            height: el.clientHeight,
            totalHeight: el.scrollHeight,
          }));
        assert.ok(
          beforeScroll.totalWidth - beforeScroll.width > 100,
          "Fixture exposes horizontally scrollable resources: " +
            JSON.stringify(beforeScroll),
        );
        const point = {
          x: scrollBox.x + scrollBox.width / 2,
          y: scrollBox.y + scrollBox.height / 2,
        };
        await swipe(page, point, -110, 0);
        await swipe(page, point, 0, -110);
        await scrolledPast(
          page,
          { left: beforeScroll.left + 25, top: beforeScroll.top + 25 },
          "Single-finger scrolling remains usable both ways: " +
            JSON.stringify(beforeScroll),
        );
        const meta = await page
          .locator(
            (await page.locator(".calendar-meta").isVisible())
              ? ".calendar-meta"
              : "#calendar-headers",
          )
          .boundingBox();
        await page.touchscreen.tap(meta.x + 20, meta.y + meta.height / 2);
        await page.touchscreen.tap(meta.x + 20, meta.y + meta.height / 2);
        await renderedFrames(page);
        assert.ok(
          Math.abs((await page.evaluate(() => visualViewport.scale)) - 1) <
            0.02,
          "Double tap preserves application scale",
        );
        await add(page);
        await stateIs(page, "available");
        const summary = await page.locator("#booking-summary").boundingBox();
        const scale = await pinch(page, {
          x: summary.x + summary.width / 2,
          y: summary.y + summary.height / 2,
        });
        assert.ok(
          Math.abs(scale - 1) < 0.02,
          "Pinching the booking form preserves scale: " + scale,
        );
        await withinViewport(
          page,
          page.locator("#form-save"),
          "Save after touch gestures",
        );
        await noPageOverflow(page, "Booking after touch gestures");
      },
    );
  for (const device of [
    {
      name: "phone-short",
      viewport: { width: 390, height: 650 },
      mobile: true,
    },
    phone,
    {
      name: "phone-narrow",
      viewport: { width: 320, height: 568 },
      mobile: true,
    },
    {
      name: "phone-landscape",
      viewport: { width: 844, height: 390 },
      mobile: true,
    },
  ])
    await scenario(
      "schedule-first mobile layout shows three therapists and keeps all booking actions usable",
      device,
      async ({ page, f, open }) => {
        f.catalogue.rooms.push({
          id: "r3",
          name: "QA Second Couple",
          capacity: 2,
        });
        f.appointments = ["A", "B", "C"].flatMap((letter, index) => [
          {
            ...booking(
              "morning-" + letter,
              "t" + letter,
              index < 2 ? "r1" : "r2",
              index === 1 ? 1 : 0,
              600,
              60,
            ),
            requestedTherapistId: index === 1 ? "tB" : null,
          },
          booking(
            "afternoon-" + letter,
            "t" + letter,
            index < 2 ? "r1" : "r2",
            index === 1 ? 1 : 0,
            690,
            90,
          ),
        ]);
        await open();
        assert.equal(await mobileNavigation(page), true);
        assert.equal(
          await page.locator('.calendar-column[data-kind="room"]').count(),
          3,
          "Compact default is the room view",
        );
        await page
          .locator('.corner-switch[data-calendar-switch="therapists"]')
          .click();
        assert.equal(
          await page.locator('.calendar-column[data-kind="therapist"]').count(),
          3,
          "One touch shows the therapists",
        );
        assert.equal(
          await page.locator('.calendar-column[data-kind="room"]').count(),
          0,
        );
        assert.ok(
          Math.abs((await pixelsPerMinute(page)) - 1) < 0.001,
          "Compact mobile grid is 60px per hour",
        );
        const header = await page.locator("#calendar-headers").boundingBox();
        assert.ok(
          header.y + header.height <= 150,
          "Mobile schedule begins by 150px: " + JSON.stringify(header),
        );
        const grid = await withinViewport(
          page,
          page.locator("#calendar-scroll"),
          "Mobile schedule including sticky resource header",
        );
        if (device.viewport.height > 560)
          assert.ok(
            grid.height >= device.viewport.height * 0.6,
            "At least 60% of portrait screen belongs to the schedule: " +
              grid.height,
          );
        else
          assert.ok(
            grid.height >= 200,
            "Short landscape retains a usable scrollable schedule",
          );
        const axis = await page.locator(".time-axis").boundingBox();
        assert.ok(
          Math.abs(axis.width - 44) <= 1,
          "Compact time axis is 44px wide",
        );
        for (const letter of ["A", "B", "C"]) {
          const card = page.locator(`[data-appointment="morning-${letter}"]`);
          await withinViewport(page, card, "Visible morning booking " + letter);
          assert.match(await card.textContent(), /10:00.*11:00/);
        }
        for (const selector of [
          "#calendar-prev",
          "#calendar-date",
          "#calendar-next",
          "#calendar-view-options",
          "#mobile-add",
          "#mobile-more",
        ]) {
          const rect = await withinViewport(
            page,
            page.locator(selector),
            "Touch action " + selector,
          );
          assert.ok(
            rect.height >= 44 && rect.width >= 44,
            "Touch action meets 44px target: " + selector,
          );
        }
        await editableFonts(
          page,
          ".calendar-date-controls",
          "Compact calendar date",
        );
        await noPageOverflow(page, "Schedule-first calendar");
        await capture(page, `${device.name}-schedule-first-three-therapists`);
        await selectMode(page, "rooms");
        const couple = await page.locator('[data-resource="r1"]').boundingBox();
        const single = await page.locator('[data-resource="r2"]').boundingBox();
        assert.ok(
          Math.abs(couple.width - single.width) <= 1,
          "Room columns have equal widths regardless of table capacity",
        );
        await capture(page, `${device.name}-schedule-first-room-tables`);
        await openAdd(page, "appointment");
        await page.locator("#appointment-form").waitFor();
        await control(page, "duration").fill("90");
        await control(page, "note").fill("Fictional compact-screen note");
        await bookingLayout(page);
        const save = await withinViewport(
          page,
          page.locator("#form-save"),
          "Save above the bottom navigation",
        );
        assert.equal(
          await page.evaluate(
            ({ x, y }) =>
              document.elementFromPoint(x, y)?.closest("#form-save")?.id,
            { x: save.x + save.width / 2, y: save.y + save.height / 2 },
          ),
          "form-save",
          "Mobile navigation never covers modal Save",
        );
        await noPageOverflow(page, "Compact booking drawer");
        await page.locator("#form-cancel").click();
        assert.equal(f.writes.length, 0);
        f.catalogue.services = [];
        await open();
        await page.locator("#calendar-treatment-setup").waitFor();
        await page.locator('[data-resource="r1"]').waitFor();
        const emptyHeader = await page
          .locator("#calendar-headers")
          .boundingBox();
        assert.ok(
          emptyHeader.y + emptyHeader.height <= 190,
          "Setup guidance leaves schedule beginning by 190px",
        );
        const emptyGrid = await withinViewport(
          page,
          page.locator("#calendar-scroll"),
          "Schedule with empty-treatment guidance",
        );
        if (device.viewport.height > 560)
          assert.ok(
            emptyGrid.height >= device.viewport.height * 0.6,
            "Empty setup still reserves 60% portrait height for calendar including resource header",
          );
        await withinViewport(
          page,
          page.locator("#calendar-treatment-add"),
          "Reachable first-treatment action",
        );
        await capture(page, `${device.name}-schedule-first-empty-catalogue`);
      },
    );
  for (const [menu, choice, opened, early] of [
    ["mobile-more", '[data-mobile-page="clients"]', "#client-search"],
    ["mobile-add", "#mobile-add-appointment", "#appointment-form"],
    ["mobile-add", "#mobile-add-appointment", "#appointment-form", true],
    ["mobile-add", "#mobile-add-block", "#calendar-block-form", true],
  ])
    await scenario(
      `${menu} opened while the app is loading stays open and ${early ? `${choice} waits for the data` : `${choice} works`}`,
      phone,
      async ({ page, f }) => {
        const catalogue = deferred();
        f.delayed.set("opening-catalogue", catalogue);
        await page.route("**/api/catalogue", async (route) => {
          await catalogue.promise;
          await route.continue();
        });
        await page.goto(origin);
        await page.locator("#" + menu).click();
        await page.locator("#drawer[open]").waitFor();
        if (early) {
          await page.locator("#drawer " + choice).click();
          await renderedFrames(page);
        }
        assert.equal(
          await page.locator("#drawer " + choice).isVisible(),
          true,
          "Nothing opens before its team and treatments are known",
        );
        catalogue.release();
        await page.locator("#calendar-grid").waitFor();
        if (!early) {
          await renderedFrames(page);
          assert.equal(
            await page.locator("#drawer").evaluate((drawer) => drawer.open),
            true,
            "The first page never closes the menu",
          );
          await page.locator("#drawer " + choice).click();
        }
        await page.locator(opened).waitFor();
        await renderedFrames(page);
        assert.equal(await page.locator(opened).isVisible(), true);
      },
    );
  for (const role of ["owner", "reception", "therapist"])
    await scenario(
      `${role} mobile menus expose permitted routes and return keyboard focus`,
      phone,
      async ({ page, f, open }) => {
        f.role = role;
        f.appointments = [booking("private-menu-source", "tA", "r1", 0)];
        await open();
        await page.locator("#mobile-more").click();
        assert.equal(await page.locator("#drawer-title").textContent(), "Menu");
        const routes = await page
          .locator("#drawer [data-mobile-page]")
          .evaluateAll((nodes) =>
            nodes.map((el) => el.dataset.mobilePage).sort(),
          );
        const expected =
          role === "owner"
            ? [
                "dashboard",
                "calendar",
                "clients",
                "team",
                "services",
                "sales",
                "reports",
                "users",
              ]
            : role === "reception"
              ? ["calendar", "clients", "services", "sales"]
              : ["calendar"];
        assert.deepEqual(routes, expected.sort());
        assert.doesNotMatch(
          await page.locator("#drawer").textContent(),
          /Fictional QA Client|Fixture only|4700|470,000/,
        );
        await capture(page, `${role}-mobile-more-menu-top`);
        for (const id of ["mobile-change-password", "mobile-sign-out"]) {
          await page.locator("#" + id).scrollIntoViewIfNeeded();
          await withinViewport(
            page,
            page.locator("#" + id),
            "Reachable account action " + id,
          );
        }
        await capture(page, `${role}-mobile-more-menu`);
        await page.keyboard.press("Escape");
        await page.locator("#drawer").waitFor({ state: "hidden" });
        assert.equal(
          await page.evaluate(() => document.activeElement.id),
          "mobile-more",
        );
        await page.locator("#calendar-view-options").click();
        assert.equal(
          await page.locator("#drawer-title").textContent(),
          "Calendar view",
        );
        assert.match(await page.locator("#drawer").textContent(), /QA Massage/);
        await page.keyboard.press("Escape");
        await page.locator("#drawer").waitFor({ state: "hidden" });
        assert.equal(
          await page.evaluate(() => document.activeElement.id),
          "calendar-view-options",
        );
        if (role !== "therapist") {
          await page.locator("#mobile-add").click();
          assert.equal(
            await page.locator("#drawer-title").textContent(),
            "Add to calendar",
          );
          for (const id of ["mobile-add-appointment", "mobile-add-block"])
            await withinViewport(
              page,
              page.locator("#" + id),
              "Add choice " + id,
            );
          await page.keyboard.press("Escape");
          await page.locator("#drawer").waitFor({ state: "hidden" });
          assert.equal(
            await page.evaluate(() => document.activeElement.id),
            "mobile-add",
          );
          await navigate(page, "clients");
          await page.locator("#client-search").waitFor();
          await navigate(page, "calendar");
          await page.locator("#calendar-grid").waitFor();
        } else {
          assert.equal(await page.locator("#mobile-add").isVisible(), false);
          assert.equal(
            await page
              .locator('#mobile-navigation [data-mobile-page="clients"]')
              .isVisible(),
            false,
          );
        }
        assert.equal(f.writes.length + f.blockWrites.length, 0);
      },
    );
  await scenario(
    "resizing preserves a selected unsaved mobile move and converts idle logical scroll density",
    phone,
    async ({ page, f, open }) => {
      denseSchedule(f);
      await open();
      await denseView(page);
      await longPress(page, page.locator('[data-appointment="dense-target"]'));
      await shiftTouchDraft(page);
      assert.ok(Math.abs((await pixelsPerMinute(page)) - 1) < 0.001);
      await page.setViewportSize({ width: 820, height: 1180 });
      await renderedFrames(page);
      await page.locator("#calendar-reschedule-bar").waitFor();
      assert.match(
        await page.locator("#calendar-reschedule-time").textContent(),
        /18:55–20:25.*90 min/,
      );
      assert.ok(
        Math.abs((await pixelsPerMinute(page)) - 1) < 0.001,
        "Density remains frozen until the current draft resolves",
      );
      assert.equal(f.writes.length, 0);
      await capture(page, "tablet-resize-preserved-mobile-draft");
      await page.locator("#calendar-reschedule-cancel").click();
      const tabletDensity = await expectedDensity(page);
      assert.ok(tabletDensity > 1, "This tablet has room for taller hours");
      await page.waitForFunction(
        (density) =>
          Math.abs(
            document.querySelector(".calendar-column").getBoundingClientRect()
              .height /
              1440 -
              density,
          ) < 0.001,
        tabletDensity,
      );
      assert.equal(f.writes.length, 0, "Resize and cancel do not save a move");
      assert.match(
        await page
          .locator('[data-appointment="dense-target"] .event-time')
          .first()
          .textContent(),
        /19:00–20:30/,
      );
      const logical = await page
        .locator("#calendar-scroll")
        .evaluate((el, density) => el.scrollTop / density, tabletDensity);
      await page.setViewportSize(phone.viewport);
      await page.waitForFunction(
        () =>
          Math.abs(
            document.querySelector(".calendar-column").getBoundingClientRect()
              .height /
              1440 -
              1,
          ) < 0.001,
      );
      const restored = await page
        .locator("#calendar-scroll")
        .evaluate((el) => el.scrollTop);
      assert.ok(
        Math.abs(restored - logical) <= 2,
        "Idle orientation preserves visible logical time, not raw pixels: " +
          JSON.stringify({ logical, restored }),
      );
      await withinViewport(
        page,
        page.locator("#calendar-scroll"),
        "Restored phone schedule",
      );
    },
  );
  for (const device of [
    desktop,
    tablet,
    phone,
    {
      name: "phone-narrow",
      viewport: { width: 320, height: 568 },
      mobile: true,
    },
  ])
    await scenario(
      "three equal room columns use full-width lone cards and split only real overlaps",
      device,
      async ({ page, f, open }) => {
        f.catalogue.rooms = [
          { id: "r1", name: "QA Garden", capacity: 2 },
          { id: "r2", name: "QA Orchid", capacity: 2 },
          { id: "r3", name: "QA Quiet", capacity: 1 },
        ];
        for (const letter of ["D", "E"])
          f.catalogue.therapists.push({
            ...f.catalogue.therapists[0],
            id: "t" + letter,
            name: "QA Therapist " + letter,
          });
        f.appointments = [
          booking("room-lone-table-two", "tA", "r1", 1, 600, 60),
          booking("room-adjacent", "tA", "r1", 0, 660, 30),
          booking("room-overlap-a", "tA", "r1", 0, 690, 45),
          booking("room-overlap-b", "tE", "r1", 1, 690, 45),
          booking("room-after-overlap", "tA", "r1", 1, 735, 45),
          booking("other-overlap-a", "tB", "r2", 0, 600, 60),
          booking("other-overlap-b", "tC", "r2", 1, 600, 60),
          booking("single-room", "tD", "r3", 0, 600, 60),
        ];
        f.blocks = [
          calendarBlock("whole-room-note", {
            resourceId: "r3",
            bed: null,
            start: 690,
            duration: 45,
            blocksAvailability: false,
            title: "QA follow-up reminder",
          }),
        ];
        await open();
        await selectMode(page, "rooms");
        const columns = [];
        for (const id of ["r1", "r2", "r3"]) {
          const column = page.locator(`[data-resource="${id}"]`);
          const box = await column.boundingBox();
          columns.push(box);
          const visible = await page.evaluate(
            ({ x, width }) => x >= -1 && x + width <= innerWidth + 1,
            box,
          );
          assert.equal(
            visible,
            true,
            "All three unified room columns fit the viewport: " + id,
          );
        }
        assert.ok(
          Math.max(...columns.map((x) => x.width)) -
            Math.min(...columns.map((x) => x.width)) <=
            1,
          "Two-table and one-table rooms use equal widths",
        );
        assert.equal(
          await page.locator(".calendar-column.couple").count(),
          0,
          "Room columns have no permanent table-half class",
        );
        const dividers = await page
          .locator(".calendar-column")
          .evaluateAll((nodes) =>
            nodes.map((el) => ({
              content: getComputedStyle(el, "::after").content,
              border: getComputedStyle(el, "::after").borderLeftWidth,
            })),
          );
        assert.ok(
          dividers.every(
            (style) =>
              ["none", "normal"].includes(style.content) &&
              parseFloat(style.border) === 0,
          ),
          "Room columns have no permanent pseudo-element table divider: " +
            JSON.stringify(dividers),
        );
        const full = async (id, roomId = "r1") => {
          const card = page.locator(`[data-appointment="${id}"]`);
          const box = await withinViewport(
            page,
            card,
            "Full-width room appointment " + id,
          );
          const column = await page
            .locator(`[data-resource="${roomId}"]`)
            .boundingBox();
          assert.ok(
            Math.abs(box.x - column.x - 3) <= 1 &&
              Math.abs(box.width - column.width + 6) <= 1,
            "Only simultaneous bookings narrow a card: " + id,
          );
        };
        await full("room-lone-table-two");
        await full("room-adjacent");
        await full("room-after-overlap");
        await full("single-room", "r3");
        for (const prefix of ["room", "other"]) {
          const a = await withinViewport(
            page,
            page.locator(`[data-appointment="${prefix}-overlap-a"]`),
            "First overlapping appointment",
          );
          const b = await withinViewport(
            page,
            page.locator(`[data-appointment="${prefix}-overlap-b"]`),
            "Second overlapping appointment",
          );
          assert.ok(
            Math.abs(a.y - b.y) <= 1 && Math.abs(a.width - b.width) <= 1,
          );
          assert.ok(
            a.x + a.width <= b.x + 1 || b.x + b.width <= a.x + 1,
            "Different tables occupy separate lanes only while simultaneous",
          );
          if (device.mobile) {
            for (const suffix of ["a", "b"]) {
              const clocks = await page
                .locator(`[data-appointment="${prefix}-overlap-${suffix}"]`)
                .evaluate((card) =>
                  [".event-start", ".event-end"].map((selector) => {
                    const el = card.querySelector(selector),
                      range = document.createRange();
                    range.selectNodeContents(el);
                    const text = range.getBoundingClientRect(),
                      bounds = card.getBoundingClientRect();
                    return {
                      text: el.textContent,
                      announced: card
                        .getAttribute("aria-label")
                        .includes(el.textContent),
                      visible:
                        getComputedStyle(el).display !== "none" &&
                        text.left >= bounds.left - 1 &&
                        text.right <= bounds.right + 1 &&
                        text.bottom <= bounds.bottom + 1,
                    };
                  }),
                );
              assert.ok(
                clocks[0].visible && clocks.every((clock) => clock.announced),
                "Narrow overlap fits the start and announces the full range: " +
                  JSON.stringify(clocks),
              );
            }
          }
        }
        const note = page.locator('[data-calendar-block="whole-room-note"]');
        assert.equal(
          await note.count(),
          1,
          "Whole-room notes render once instead of once per table",
        );
        const noteBox = await withinViewport(page, note, "Whole-room note");
        assert.ok(Math.abs(noteBox.width - columns[2].width + 6) <= 1);
        await noPageOverflow(page, "Three-room unified calendar");
        await capture(page, `${device.name}-unified-three-room-calendar`);
        await page.locator('[data-appointment="room-lone-table-two"]').click();
        await page.locator("#appointment-summary-edit").click();
        await page.locator("#appointment-form").waitFor();
        assert.equal(
          await control(page, "bed").inputValue(),
          "1",
          "Full-width display preserves the real Table 2 assignment",
        );
        await page.locator("#form-cancel").click();
        assert.equal(f.writes.length + f.blockWrites.length, 0);
      },
    );
  for (const device of [desktop, phone])
    await scenario(
      "either side of an empty room selects the room and later allocates its free table",
      device,
      async ({ page, f, open }) => {
        f.appointments = [booking("later-table-one", "tA", "r1", 0, 720, 60)];
        await open();
        for (const side of [0, 1]) {
          await roomPoint(page, device, 600, "r1", side);
          assert.equal(
            await page.locator("#calendar-slot-menu-resource").textContent(),
            "QA Couple",
          );
          await page.locator("#calendar-slot-add").click();
          await page.locator("#appointment-form").waitFor();
          await stateIs(page, "available");
          let values = await selected(page);
          assert.equal(values.roomId, "r1");
          assert.equal(
            values.bed,
            "0",
            "Pointer x does not lock Table 2 when Table 1 is free",
          );
          await control(page, "start").fill("12:00");
          await control(page, "start").press("Tab");
          await stateIs(page, "available");
          values = await selected(page);
          assert.equal(values.roomId, "r1");
          assert.equal(
            values.bed,
            "1",
            "Room-only selection can allocate Table 2 when Table 1 is busy",
          );
          await page.locator("#form-cancel").click();
        }
        assert.equal(f.writes.length, 0);
      },
    );
  await scenario(
    "unified room move selects free capacity independently of x and keeps cancel and conflict recovery",
    desktop,
    async ({ page, f, open }) => {
      f.appointments = [
        booking("room-move", "tA", "r2", 0, 1140, 90),
        booking("occupied-table-one", "tB", "r1", 0, 1135, 90),
      ];
      await open();
      await selectMode(page, "rooms");
      await page.locator("#calendar-scroll").evaluate(
        (el, top) => {
          el.scrollTop = top;
        },
        await pixelAt(page, 1080),
      );
      const move = async (fraction) => {
        await page.locator('[data-appointment="room-move"]').click();
        await page.locator("#appointment-summary-reschedule").click();
        const source = await bodyPoint(
          page.locator(
            '.calendar-reschedule-preview[data-appointment="room-move"]',
          ),
        );
        const destination = await page
          .locator('[data-resource="r1"]')
          .boundingBox();
        await page.mouse.move(source.x, source.y);
        await page.mouse.down();
        await page.mouse.move(
          destination.x + destination.width * fraction,
          source.y - (await pixels(page, 5)),
          { steps: 8 },
        );
        await page.mouse.up();
        assert.match(
          await page.locator("#calendar-reschedule-time").textContent(),
          /18:55–20:25.*90 min/,
        );
        assert.match(
          await page.locator("#calendar-reschedule-resource").textContent(),
          /QA Couple.*Table 2/,
        );
        const preview = await page
          .locator('[data-resource="r1"] .calendar-reschedule-preview')
          .boundingBox();
        const busy = await page
          .locator('[data-appointment="occupied-table-one"]')
          .boundingBox();
        assert.ok(
          preview.x + preview.width <= busy.x + 1 ||
            busy.x + busy.width <= preview.x + 1,
          "Provisional moved card stays beside its concurrent booking",
        );
      };
      await move(0.25);
      await page.locator("#calendar-reschedule-cancel").click();
      const restoredNeighbor = page.locator(
        '[data-appointment="occupied-table-one"]',
      );
      const restoredBox = await restoredNeighbor.boundingBox();
      const restoredRoom = await page
        .locator('[data-resource="r1"]')
        .boundingBox();
      assert.ok(
        Math.abs(restoredBox.x - restoredRoom.x - 3) <= 1 &&
          Math.abs(restoredBox.width - restoredRoom.width + 6) <= 1,
        "Cancel restores the neighbor's original full room width",
      );
      assert.equal(
        await restoredNeighbor.evaluate((el) =>
          el.classList.contains("is-overlapping"),
        ),
        false,
        "Cancel also restores the neighbor's time-label layout",
      );
      assert.equal(f.writes.length, 0);
      assert.equal(
        f.appointments.find((a) => a.id === "room-move").roomId,
        "r2",
      );
      await move(0.75);
      f.failNextWrite = true;
      await page.locator("#calendar-reschedule-save").click();
      await page
        .locator("#calendar-reschedule-error")
        .filter({ hasText: "already booked" })
        .waitFor();
      assert.equal(
        await page.locator("#calendar-reschedule-bar").isVisible(),
        true,
      );
      assert.equal(
        f.appointments.find((a) => a.id === "room-move").roomId,
        "r2",
      );
      await page.locator("#calendar-reschedule-save").click();
      await page
        .locator("#calendar-reschedule-bar")
        .waitFor({ state: "hidden" });
      assert.equal(
        f.writes.length,
        2,
        "One rejected attempt and one explicit retry",
      );
      for (const write of f.writes) {
        assert.equal(write.method, "PUT");
        assert.equal(write.body.roomId, "r1");
        assert.equal(write.body.bed, 1);
        assert.equal(write.body.start, 1135);
        assert.equal(write.body.duration, 90);
      }
    },
  );
  const shownColumns = (page) =>
    page
      .locator("#calendar-body .calendar-column")
      .evaluateAll((columns) =>
        columns.map(({ dataset }) => `${dataset.kind} ${dataset.resource}`),
      );
  for (const device of [desktop, tablet, phone])
    await scenario(
      "rooms alone are one tap away and stay chosen through a refresh, another day and a reload",
      device,
      async ({ page, f, open }) => {
        f.appointments = [
          booking("in-room", "tA", "r1", 0, 660),
          booking("next-in-room", "tB", "r2", 0, 660, 60, nextDate),
        ];
        await open();
        const compact = device === phone,
          choice = page.locator(
            compact ? "[data-calendar-switch]" : '[data-mode="rooms"]',
          ),
          rooms = ["room r1", "room r2"];
        if (compact) await selectMode(page, "therapists");
        assert.ok((await shownColumns(page)).includes("therapist tA"));
        assert.equal(await choice.isVisible(), true);
        const box = await choice.boundingBox();
        assert.ok(
          box.width >= 44 && box.height >= 44,
          "The choice is large enough for a finger: " + JSON.stringify(box),
        );
        await (device.mobile ? choice.tap() : choice.click());
        assert.deepEqual(await shownColumns(page), rooms);
        assert.match(
          await page.locator('[data-appointment="in-room"]').innerText(),
          /QA Therapist A/,
          "A room shows who works in it",
        );
        const read = waitForCalendarRead(page);
        await refreshCalendar(page);
        await read;
        await renderedFrames(page);
        assert.deepEqual(await shownColumns(page), rooms);
        await page.locator("#calendar-next").click();
        await page.locator('[data-appointment="next-in-room"]').waitFor();
        assert.deepEqual(await shownColumns(page), rooms);
        await page.reload();
        await page.locator('[data-appointment="next-in-room"]').waitFor();
        assert.deepEqual(await shownColumns(page), rooms);
        if (compact) {
          assert.equal(
            await choice.getAttribute("aria-label"),
            "Show therapists",
          );
          await choice.press("Enter");
          assert.deepEqual(await shownColumns(page), [
            "therapist tA",
            "therapist tB",
            "therapist tC",
          ]);
          assert.equal(
            await choice.getAttribute("aria-label"),
            "Show rooms only",
          );
          assert.equal(
            await choice.evaluate((el) => el === document.activeElement),
            true,
            "The keyboard stays on the choice",
          );
        } else {
          assert.equal(await choice.getAttribute("aria-pressed"), "true");
          await page.locator('[data-mode="all"]').click();
          assert.equal((await shownColumns(page)).length, 5);
        }
        assert.deepEqual(f.writes, []);
      },
    );
  for (const [width, height, scale] of [
    [1440, 800, 0.8],
    [1728, 960, 1],
    [2560, 1300, 1.4],
  ])
    await scenario(
      `the whole working day is on a ${width} by ${height} screen without scrolling`,
      { name: "desktop", viewport: { width, height } },
      async ({ page, f, open }) => {
        // Six people and three rooms, as many columns as the salon has.
        for (const letter of ["D", "E", "F"])
          f.catalogue.therapists.push({
            ...f.catalogue.therapists[0],
            id: "t" + letter,
            name: "QA Therapist " + letter,
          });
        f.catalogue.rooms.push({ id: "r3", name: "QA Third", capacity: 1 });
        f.appointments = [
          booking("first-of-day", "tA", "r1", 0, 600),
          booking("last-of-day", "tB", "r1", 0, 1260),
        ];
        await open();
        assert.equal(
          Number((await pixelsPerMinute(page)).toFixed(3)),
          scale,
          "Hours are as tall as the screen allows",
        );
        const seen = await page.locator("#calendar-scroll").evaluate((el) => {
          const top = el
              .querySelector(".calendar-headers")
              .getBoundingClientRect().bottom,
            body = el.querySelector(".calendar-body").getBoundingClientRect(),
            minute = body.height / 1440;
          return {
            from: (top - body.top) / minute,
            to: (el.getBoundingClientRect().bottom - body.top) / minute,
            hidden: el.scrollWidth - el.clientWidth,
          };
        });
        assert.ok(
          seen.from <= 600 && seen.from >= 570 && seen.to >= 1320,
          "10:00 to 22:00 are visible: " + JSON.stringify(seen),
        );
        assert.equal(seen.hidden, 0, "All nine columns fit");
        for (const id of ["first-of-day", "last-of-day"])
          await withinViewport(
            page,
            page.locator(`[data-appointment="${id}"]`).first(),
            id,
          );
      },
    );
  await scenario(
    "a day opens at its first entry, and today where the work is",
    desktop,
    async ({ page, f, open }) => {
      f.blocks = [
        calendarBlock("since-midnight", { start: 0, duration: 60 }),
        calendarBlock("early-note", { start: 510, duration: 30 }),
      ];
      await open();
      const firstMinute = async () =>
        (await page
          .locator("#calendar-scroll")
          .evaluate((el) => el.scrollTop)) / (await pixelsPerMinute(page));
      assert.ok(
        Math.abs((await firstMinute()) - 500) < 1,
        "An early entry is in view: " + (await firstMinute()),
      );
      const taller = await pixelsPerMinute(page);
      await page.setViewportSize({ width: 1440, height: 700 });
      await page.waitForFunction(
        (taller) =>
          document.querySelector(".calendar-column").getBoundingClientRect()
            .height /
            1440 <
          taller - 0.1,
        taller,
      );
      assert.equal(await pixelsPerMinute(page), await expectedDensity(page));
      // The clock of this page says 14:00 in Belgrade on 30 September.
      const read = page.waitForResponse(
        (response) =>
          new URL(response.url()).searchParams.get("from") === "2026-09-30",
      );
      await page.locator("#calendar-prev").click();
      await read;
      await page.waitForFunction(
        () => !document.querySelector("#now-line")?.hidden,
      );
      const now = await firstMinute();
      assert.ok(now > 600 && now <= 780, "Today opens near 14:00: " + now);
      const label = page.locator("#now-time");
      assert.equal(await label.textContent(), "14:00");
      await withinViewport(page, label, "Current time");
      assert.equal(
        await page
          .locator(".time-axis span")
          .filter({ hasText: /^14:00$/ })
          .isVisible(),
        false,
        "The hour under the current time does not show through",
      );
    },
  );
  await scenario(
    "refresh shows that it works, asks once and recovers from a failure",
    desktop,
    async ({ page, f, open }) => {
      f.appointments = [booking("before", "tA", "r1", 0, 660)];
      await open();
      const button = page.locator("#calendar-refresh"),
        busy = () => button.getAttribute("aria-busy"),
        reads = () =>
          f.requests.filter(({ path }) => path === "/api/appointments").length,
        rested = () =>
          page.waitForFunction(
            () =>
              !document
                .querySelector("#calendar-refresh")
                .hasAttribute("aria-busy"),
          );
      assert.equal(await busy(), null);
      const hold = deferred(),
        asked = reads();
      f.delayed.set(date, hold);
      f.appointments.push(booking("after", "tB", "r2", 0, 660));
      const sent = page.waitForRequest(
        (request) => new URL(request.url()).pathname === "/api/appointments",
      );
      await button.click();
      await sent;
      assert.equal(await busy(), "true");
      await button.click();
      await renderedFrames(page);
      assert.ok(
        (await page.locator('[data-appointment="before"]').count()) > 0,
        "The day stays readable meanwhile",
      );
      hold.release();
      f.delayed.delete(date);
      await page.locator('[data-appointment="after"]').first().waitFor();
      await rested();
      assert.equal(reads(), asked + 1, "A second press does not ask again");

      f.failDates.add(date);
      await button.click();
      await page.locator("#app-error").waitFor();
      await rested();
      f.failDates.delete(date);
      const again = waitForCalendarRead(page);
      await button.click();
      assert.equal((await again).status(), 200);
      await rested();
      assert.ok((await page.locator('[data-appointment="after"]').count()) > 0);
      assert.equal(
        await page.locator("#app-error").isVisible(),
        false,
        "What was missing is here, so nothing says that it is missing",
      );
    },
  );
  for (const device of [desktop, phone])
    await scenario(
      "an open page tells only of a lasting outage, and only as long as it lasts",
      device,
      async ({ page, f, open }) => {
        f.appointments = [booking("visit", "tA", "r1", 0, 660)];
        await open();
        const lost = await losing(page, "/api/session"),
          note = page.locator("#connection-note"),
          // One check asks up to three times.
          check = async (answers) => {
            const asked = lost.asked();
            // A phone that comes back to the page reports both at once.
            await page.evaluate(() => {
              document.dispatchEvent(new Event("visibilitychange"));
              window.dispatchEvent(new Event("focus"));
            });
            await lost.reaches(asked + answers);
            await page.waitForTimeout(150);
            assert.equal(lost.asked(), asked + answers);
            assert.equal(await page.locator("#app-error").isVisible(), false);
            assert.ok(
              await page
                .locator('[data-appointment="visit"]')
                .first()
                .isVisible(),
              "The day stays readable",
            );
          };
        lost.next(1);
        await check(2);
        assert.equal(await note.innerText(), "");
        const room = async () =>
            (await page.locator("#calendar-scroll").boundingBox()).height,
          whole = await room();

        lost.next(Infinity);
        await check(3);
        assert.equal(await note.innerText(), "", "One missed check is no news");
        await check(3);
        assert.equal(
          await note.innerText(),
          "Not connected. What you see may be out of date.",
        );
        assert.ok(await note.isVisible());
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        );
        await check(3);

        lost.next(0);
        f.appointments.push(booking("later", "tB", "r2", 0, 660));
        await check(1);
        await page.locator('[data-appointment="later"]').first().waitFor();
        assert.equal(await note.innerText(), "");
        assert.equal(await room(), whole, "The note leaves no gap behind");

        // The same on a page that reads nothing again by itself.
        await navigate(page, "team");
        await page.locator('[data-team="tA"]').waitFor();
        const elsewhere = async (answers) => {
          const asked = lost.asked();
          await page.evaluate(() => window.dispatchEvent(new Event("focus")));
          await lost.reaches(asked + answers);
          await page.waitForTimeout(150);
        };
        lost.next(6);
        await elsewhere(3);
        await elsewhere(3);
        assert.match(await note.innerText(), /^Not connected\./);
        await elsewhere(1);
        assert.equal(await note.innerText(), "");
        assert.equal(await page.locator("#app-error").isVisible(), false);
      },
    );
  for (const device of [desktop, phone])
    await scenario(
      "the app opens although answers go missing, and offers to try again when none comes",
      device,
      async ({ page, f, open }) => {
        const visit = page.locator('[data-appointment="visit"]').first(),
          shown = async () => {
            await visit.waitFor();
            assert.equal(await page.locator("#app-error").isVisible(), false);
            assert.equal(
              await page.locator("#calendar-load-state").isVisible(),
              false,
            );
            assert.equal(
              await page.locator("#login-screen").isVisible(),
              false,
            );
          };
        f.appointments = [booking("visit", "tA", "r1", 0, 660)];
        // The address of the calendar also opens it on a computer.
        await open();
        const session = await losing(page, "/api/session"),
          catalogue = await losing(page, "/api/catalogue"),
          calendar = await losing(page, "/api/appointments");
        for (const answer of [session, catalogue, calendar]) answer.next(1);
        await page.reload();
        await shown();
        for (const answer of [session, catalogue, calendar])
          assert.equal(answer.asked(), 2);

        session.next(Infinity);
        await page.reload();
        const notice = page.locator("#login-error");
        await notice.waitFor();
        assert.match(
          await notice.innerText(),
          /^Rei Booking could not be opened\.\s*Try again$/,
        );
        assert.equal(await page.locator("#app").isVisible(), false);
        const again = notice.getByRole("button", { name: "Try again" });
        assert.ok((await again.boundingBox()).height >= 44);
        session.next(0);
        await again.click();
        await shown();

        // Without the team and the treatments there is nothing to draw.
        catalogue.next(3);
        await page.reload();
        await page.locator("#app-error").waitFor();
        assert.equal(await page.locator("#calendar-grid").count(), 0);
        await navigate(page, "clients");
        await page.locator("#client-search").waitFor();
        assert.equal(await page.locator("#app-error").isVisible(), false);
        await navigate(page, "calendar");
        await page.locator("#calendar-date").fill(date);
        await shown();
        assert.ok(
          (await page.locator("#calendar-headers > [data-kind]").count()) > 1,
        );

        // Or the page opens by itself as soon as somebody looks at it again.
        catalogue.next(3);
        await page.reload();
        await page.locator("#app-error").waitFor();
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await shown();
      },
    );
  await scenario(
    "what saves is sent once, and a lost answer asks to check before another try",
    desktop,
    async ({ page, f, open }) => {
      f.catalogue.services[0].version = 1;
      const sent = [];
      let answer = (route) => route.abort();
      await page.route("**/api/services/s60", (route) => {
        sent.push(route.request().method());
        return answer(route);
      });
      await open();
      await navigate(page, "services");
      await page.locator('[data-service="s60"]').click();
      const name = page.locator('#service-form [name="name"]').first(),
        error = page.locator("#form-error");
      await name.fill("QA Saved Name");
      await page.locator("#form-save").click();
      await error.waitFor();
      assert.equal(
        await error.innerText(),
        "Rei Booking did not answer. Check whether it went through before you try again.",
      );
      await page.waitForTimeout(2200);
      assert.deepEqual(sent, ["PUT"], "Nothing is saved twice by itself");
      assert.equal(await name.inputValue(), "QA Saved Name");
      answer = (route) => route.fulfill({ json: { ok: true } });
      await page.locator("#form-save").click();
      await page.locator("#drawer").waitFor({ state: "hidden" });
      assert.deepEqual(sent, ["PUT", "PUT"]);
    },
  );
  const columnNames = (page) =>
    page
      .locator("#calendar-headers > [data-kind] .resource-name")
      .allTextContents();
  for (const device of [desktop, phone])
    await scenario(
      "the owner gives every therapist a place in the calendar",
      device,
      async ({ page, f, open }) => {
        const [first] = f.catalogue.therapists,
          saved = [];
        first.name = "QA Therapist With A Rather Long Name Of Her Own";
        f.catalogue.therapists.push({
          ...structuredClone(first),
          id: "tX",
          name: "QA Former Therapist",
          active: false,
        });
        let outage = true;
        await page.route("**/api/therapist-order", (route) => {
          const request = route.request(),
            { order } = request.postDataJSON();
          saved.push([request.method(), order]);
          if (outage)
            return route.fulfill({
              status: 503,
              json: { error: "Fictional order outage" },
            });
          const place = ({ id }) =>
            order.includes(id) ? order.indexOf(id) : order.length;
          f.catalogue.therapists.sort((a, b) => place(a) - place(b));
          return route.fulfill({ json: { ok: true } });
        });
        await open();
        await navigate(page, "team");
        const button = page.locator("#team-order"),
          rows = page.locator(".therapist-order li"),
          standing = () =>
            rows.evaluateAll((all) =>
              all.map((row) => [
                row.dataset.therapist,
                row.querySelector("select").value,
              ]),
            ),
          move = (id, place) =>
            page
              .locator(`[data-therapist="${id}"] select`)
              .selectOption(String(place));
        await button.click();
        assert.deepEqual(
          await standing(),
          [
            ["tA", "1"],
            ["tB", "2"],
            ["tC", "3"],
          ],
          "Only who works now has a place",
        );
        // The one of the first column goes to the far right.
        await page.locator('[data-therapist="tA"] select').focus();
        await move("tA", 3);
        assert.deepEqual(await standing(), [
          ["tB", "1"],
          ["tC", "2"],
          ["tA", "3"],
        ]);
        assert.equal(
          await page.evaluate(
            () => document.activeElement.closest("li")?.dataset.therapist,
          ),
          "tA",
          "The cursor goes along",
        );
        await move("tC", 1);
        await move("tB", 2);
        assert.deepEqual(await standing(), [
          ["tC", "1"],
          ["tB", "2"],
          ["tA", "3"],
        ]);
        await noPageOverflow(page, "Order of therapists");
        assert.ok(
          (await page
            .locator("#drawer")
            .evaluate((drawer) =>
              [...drawer.querySelectorAll(".therapist-order li")].every(
                (row) =>
                  row.scrollWidth <= row.clientWidth + 1 &&
                  row.getBoundingClientRect().right <=
                    drawer.getBoundingClientRect().right,
              ),
            )) === true,
          "A long name stays in its row",
        );
        await capture(page, `${device.name}-therapist-order`);

        // Closed without saving, nothing changes.
        await page.locator("#form-cancel").click();
        await page.locator("#drawer").waitFor({ state: "hidden" });
        assert.deepEqual(saved, []);
        await button.click();
        assert.equal((await standing())[0][0], "tA");
        await move("tA", 3);
        await move("tC", 1);

        // A failed save keeps what was chosen.
        await page.locator("#form-save").click();
        await page
          .locator("#form-error")
          .filter({ hasText: "Fictional order outage" })
          .waitFor();
        outage = false;
        await page.locator("#form-save").click();
        await page.locator("#drawer").waitFor({ state: "hidden" });
        assert.deepEqual(saved, [
          ["PUT", ["tC", "tB", "tA"]],
          ["PUT", ["tC", "tB", "tA"]],
        ]);
        await page
          .locator("#toast")
          .filter({ hasText: "Order in the calendar saved." })
          .waitFor();
        assert.deepEqual(
          await page
            .locator("[data-team]")
            .evaluateAll((all) => all.map((card) => card.dataset.team)),
          ["tC", "tB", "tA", "tX"],
        );
        await navigate(page, "calendar");
        await page.locator("#calendar-grid").waitFor();
        if (device.mobile) await selectMode(page, "therapists");
        assert.deepEqual(
          (await columnNames(page)).slice(device.mobile ? 0 : 2),
          ["QA Therapist C", "QA Therapist B", first.name],
        );

        // With one person there is nothing to put in order.
        for (const therapist of f.catalogue.therapists)
          therapist.active = therapist.id === "tA";
        await navigate(page, "team");
        await page.locator("#team-add").waitFor();
        await page.waitForFunction(
          () => !document.querySelector("#team-order"),
        );
      },
    );
  for (const [device, role] of [
    [desktop, "owner"],
    [tablet, "reception"],
    [phone, "owner"],
    [phone, "reception"],
    [phone, "therapist"],
  ])
    await scenario(
      `rooms come before therapists for ${role}`,
      device,
      async ({ page, f, open }) => {
        f.role = role;
        f.appointments = [booking("visit", "tB", "r2", 0)];
        const rooms = ["QA Couple", "QA Single"],
          people = ["QA Therapist A", "QA Therapist B", "QA Therapist C"],
          start = !device.mobile || device === tablet ? "all" : "rooms",
          expected = role === "therapist" ? "therapists" : start;
        await open();
        assert.equal(await shownMode(page), expected);
        assert.deepEqual(
          await columnNames(page),
          { all: [...rooms, ...people], rooms, therapists: people }[expected],
        );
        if (expected === "all") {
          // One line between the two groups, and none within them.
          const lines = (selector) =>
            page
              .locator(selector)
              .evaluateAll((all) =>
                all.map((column) =>
                  Math.round(
                    parseFloat(getComputedStyle(column).borderRightWidth),
                  ),
                ),
              );
          for (const selector of [
            ".calendar-column",
            "#calendar-headers > [data-kind]",
          ])
            assert.deepEqual(
              (await lines(selector)).map((width) => width === 2),
              [false, true, false, false, false],
              selector,
            );
          assert.deepEqual(
            (await page.locator(".segments [data-mode]").allTextContents()).map(
              (text) => text.trim(),
            ),
            ["All", "Rooms", "Therapists"],
          );
        } else {
          await page.locator("#calendar-view-options").click();
          assert.deepEqual(
            await page
              .locator("[data-mobile-mode]")
              .evaluateAll((all) =>
                all.map((button) => [
                  button.dataset.mobileMode,
                  button.getAttribute("aria-pressed"),
                ]),
              ),
            ["all", "rooms", "therapists"].map((mode) => [
              mode,
              String(mode === expected),
            ]),
          );
          await page.locator("#drawer-close").click();
          await page.locator("#drawer").waitFor({ state: "hidden" });
        }
        await capture(page, `${device.name}-${role}-rooms-first`);

        // What was chosen stays after a refresh and a look at another page.
        const other = expected === "therapists" ? "rooms" : "therapists";
        await selectMode(page, other);
        assert.equal(await shownMode(page), other);
        await page.reload();
        await page.locator("#calendar-grid").waitFor();
        assert.equal(await shownMode(page), other);
        if (role === "therapist") return;
        await navigate(page, "clients");
        await page.locator("#client-search").waitFor();
        await navigate(page, "calendar");
        await page.locator("#calendar-grid").waitFor();
        assert.equal(await shownMode(page), other);

        // The form of a booking asks for the room first as well.
        await add(page);
        assert.deepEqual(
          await page
            .locator(
              "section[aria-labelledby=booking-resources-heading] select",
            )
            .evaluateAll((all) => all.map(({ name }) => name)),
          ["roomId", "bed", "therapistId"],
        );
        assert.match(
          await page.locator(".booking-summary-resources").textContent(),
          /^QA (Couple|Single) · Table \d · QA Therapist [ABC]$/,
        );
      },
    );
  // What an earlier version wrote, what opens now, and what is left of it in the
  // address: only a choice that somebody made.
  for (const [device, role, earlier, shown, kept] of [
    [phone, "owner", "therapists", "rooms", ""],
    [phone, "reception", "therapists", "rooms", ""],
    [phone, "therapist", "therapists", "therapists", ""],
    [phone, "owner", "all", "all", "&show=all"],
    [desktop, "owner", "all", "all", ""],
    [desktop, "reception", "rooms", "rooms", "&show=rooms"],
  ])
    await scenario(
      `an address with ${earlier} from an earlier version shows ${shown} to ${role}`,
      device,
      async ({ page, f }) => {
        f.role = role;
        const calendar = `${origin}/#page=calendar&date=${date}`;
        await page.goto(`${calendar}&mode=${earlier}`);
        await page.locator("#calendar-headers > [data-kind]").first().waitFor();
        assert.equal(await shownMode(page), shown);
        assert.equal(page.url(), calendar + kept);
      },
    );
  await scenario(
    "an owner on a phone starts with the rooms, and sees a therapist's calendar as the therapist does",
    phone,
    async ({ page, f, open }) => {
      f.accounts.push({
        ...structuredClone(f.accounts[0]),
        id: "account-tB",
        name: "QA Therapist B",
        email: "qa-therapist-b@example.test",
        role: "therapist",
        therapistId: "tB",
      });
      await open();
      assert.equal(await shownMode(page), "rooms");
      await navigate(page, "team");
      await page.locator('[data-team="tB"]').click();
      await page.locator("#access-preview").click();
      await page.locator("#account-preview-banner").waitFor();
      await page.locator("#calendar-grid").waitFor();
      assert.equal(await shownMode(page), "therapists");
      await page.locator("#preview-return").click();
      await page.locator("#team-add").waitFor();
      await navigate(page, "calendar");
      await page.locator("#calendar-grid").waitFor();
      assert.equal(await shownMode(page), "rooms");
    },
  );
  await scenario(
    "a saved blocked time that the calendar does not show at present is one touch away",
    phone,
    async ({ page, open }) => {
      const show = page.locator("#toast .toast-action"),
        entry = (title) =>
          page.locator("[data-calendar-block]").filter({ hasText: title }),
        save = async (title, { type, id, day = date }) => {
          await openAdd(page, "block");
          await blockControl(page, "title").fill(title);
          await blockControl(page, "date").fill(day);
          await blockControl(page, "start").fill("15:00");
          await blockControl(page, "resourceType").selectOption(type);
          await blockControl(page, "resourceId").selectOption(id);
          await page.locator("#form-save").click();
          await page.locator("#drawer").waitFor({ state: "hidden" });
          await page
            .locator("#toast")
            .filter({ hasText: "Calendar entry saved." })
            .waitFor();
        };
      await open();
      await save("Fictional room repair", { type: "room", id: "r1" });
      assert.equal(await show.count(), 0);
      await entry("Fictional room repair").waitFor();

      await save("Fictional lunch", { type: "therapist", id: "tA" });
      assert.equal(await entry("Fictional lunch").count(), 0);
      await show.click();
      await entry("Fictional lunch").waitFor();
      assert.equal(await shownMode(page), "therapists");

      await save("Fictional cleaning", {
        type: "room",
        id: "r2",
        day: nextDate,
      });
      await show.click();
      await entry("Fictional cleaning").waitFor();
      assert.equal(await shownMode(page), "rooms");
      assert.equal(await page.locator("#calendar-date").inputValue(), nextDate);
    },
  );
  await scenario(
    "headers tell working hours, days off and tables, and fetch a photo once",
    desktop,
    async ({ page, f, open }) => {
      const [first, second, third] = f.catalogue.therapists;
      for (const therapist of [first, second])
        Object.assign(therapist, { hasPhoto: true, photoVersion: 1 });
      second.timeOff = [date];
      Object.assign(third, { active: false });
      f.appointments = [
        booking("inactive-still-listed", third.id, "r1", 0, 660),
        booking("tomorrow", first.id, "r1", 0, 660, 60, nextDate),
      ];
      await open();
      const details = () =>
        page
          .locator("#calendar-headers > [data-kind]")
          .evaluateAll((headers) =>
            headers.map((header) =>
              [
                header.querySelector(".resource-name").textContent,
                header.querySelector("small").textContent,
              ].join(": "),
            ),
          );
      assert.deepEqual(await details(), [
        "QA Couple: 2 tables",
        "QA Single: 1 table",
        "QA Therapist A: 10:00–22:00",
        "QA Therapist B: Day off",
        "QA Therapist C: Inactive",
      ]);
      const photos = () =>
        f.requests
          .filter(({ path }) => path.startsWith("/api/photos/"))
          .map(({ path }) => path.split("/").at(-1))
          .sort();
      await page.waitForFunction(() =>
        [...document.querySelectorAll("#calendar-headers img")].every(
          (image) => image.complete && image.naturalWidth > 0,
        ),
      );
      const fetched = photos();
      const read = waitForCalendarRead(page);
      await page.locator("#calendar-refresh").click();
      await read;
      await page.locator('[data-mode="rooms"]').click();
      await page.locator('[data-mode="all"]').click();
      await page.locator("#calendar-next").click();
      await page.locator('[data-appointment="tomorrow"]').first().waitFor();
      assert.deepEqual(await details(), [
        "QA Couple: 2 tables",
        "QA Single: 1 table",
        "QA Therapist A: 10:00–22:00",
        "QA Therapist B: 10:00–22:00",
      ]);
      await page.waitForFunction(() =>
        [...document.querySelectorAll("#calendar-headers img")].every(
          (image) => image.complete && image.naturalWidth > 0,
        ),
      );
      assert.equal(
        await page.evaluate(async () => {
          const { drawCalendarHeaders } =
            await import("/calendar-resources.js");
          const root = document.createElement("div"),
            namesake = (id) => ({
              resource: { id, kind: "therapist", name: "QA Namesake" },
              detail: "Imported history",
            });
          drawCalendarHeaders(root, [namesake("one"), namesake("two")], {
            date: "2026-10-01",
            mode: "all",
            esc: String,
          });
          return root.children.length;
        }),
        3,
        "Two people with the same name keep a header each",
      );
      // Another detail under the name is another header, so B is asked for twice
      // at most. A looks the same on both days.
      assert.equal(photos().filter((id) => id === first.id).length, 1);
      assert.ok(photos().length <= fetched.length + 1, photos().join());
    },
  );
  for (const device of [desktop, phone])
    await scenario(
      "cards mark confirmed and completed bookings, and the key explains the marks",
      device,
      async ({ page, f, open }) => {
        f.appointments = [
          { ...booking("is-booked", "tA", "r1", 0, 660, 90) },
          {
            ...booking("is-confirmed", "tA", "r1", 0, 780, 90),
            status: "confirmed",
          },
          { ...booking("is-done", "tA", "r1", 0, 900, 90), status: "done" },
        ];
        await open();
        await selectMode(page, "therapists");
        for (const [id, mark, name] of [
          ["is-booked", null, null],
          ["is-confirmed", ".is-confirmed", "Confirmed"],
          ["is-done", ".is-done", "Completed"],
        ]) {
          const card = page.locator(`[data-appointment="${id}"]`),
            label = await card.getAttribute("aria-label");
          assert.equal(
            await card.locator(".event-status").count(),
            mark ? 1 : 0,
            id,
          );
          if (mark) {
            assert.equal(await card.locator(mark).isVisible(), true);
            assert.ok(label.includes(name), label);
          } else assert.doesNotMatch(label, /Confirmed|Completed/);
        }
        if (device === phone)
          await page.locator("#calendar-view-options").click();
        const key = page
          .locator(device === phone ? "#drawer .legend" : ".legend")
          .first();
        await key.waitFor();
        const text = await key.innerText();
        for (const entry of [
          "Requested therapist",
          "Confirmed",
          "Completed",
          "Blocked time",
          "QA Massage",
          "QA Longer Massage",
        ])
          assert.equal(text.split(entry).length, 2, `${entry} is there once`);
        assert.doesNotMatch(text, /\d+ min/);
      },
    );
  await scenario(
    "a reload asks for the sign-in, the catalogue and the day at the same time",
    desktop,
    async ({ page, f, open }) => {
      f.appointments = [booking("first-answers", "tA", "r1", 0, 660)];
      await open();
      // From now on the browser knows the account and the day it opens with.
      await page.reload();
      await page
        .locator('[data-appointment="first-answers"]')
        .first()
        .waitFor();
      const hold = deferred();
      await page.route("**/api/session", async (route) => {
        await hold.promise;
        await route.continue();
      });
      f.requests.length = 0;
      const day = waitForCalendarRead(page),
        catalogue = page.waitForResponse((response) =>
          response.url().endsWith("/api/catalogue"),
        ),
        reloaded = page.reload();
      try {
        await Promise.all([day, catalogue]);
        assert.deepEqual(f.requests.map(({ path }) => path).sort(), [
          "/api/appointments",
          "/api/catalogue",
        ]);
        assert.equal(
          await page.locator("[data-appointment]").count(),
          0,
          "Nothing is shown before the sign-in is confirmed",
        );
      } finally {
        hold.release();
      }
      await reloaded;
      await page
        .locator('[data-appointment="first-answers"]')
        .first()
        .waitFor();
      for (const path of ["/api/catalogue", "/api/appointments"])
        assert.equal(
          f.requests.filter((request) => request.path === path).length,
          1,
          path + " is asked for once",
        );

      f.authenticated = false;
      f.requests.length = 0;
      await page.reload();
      await page.locator("#login-form").waitFor();
      f.requests.length = 0;
      await page.reload();
      await page.locator("#login-form").waitFor();
      assert.deepEqual(
        f.requests.map(({ path }) => path),
        ["/api/session"],
        "A signed-out browser asks only for the sign-in",
      );
    },
  );
  await scenario(
    "a link opened while the app is still loading leads where it says",
    phone,
    async ({ page, f }) => {
      const hold = deferred();
      await page.route("**/api/catalogue", async (route) => {
        await hold.promise;
        await route.continue();
      });
      await page.goto(origin);
      await page.locator("#app").waitFor();
      try {
        await navigate(page, "reports");
        await page.locator("#report-imports").click();
        await page.locator("#history-preview-open").click();
        await page.locator("#history-salon-open").waitFor();
      } finally {
        hold.release();
      }
      await page.waitForResponse((response) =>
        response.url().endsWith("/api/catalogue"),
      );
      await renderedFrames(page);
      assert.equal(await page.locator("#history-salon-open").isVisible(), true);
      assert.equal(new URL(page.url()).hash, "#page=history-preview");
      assert.deepEqual(f.writes, []);
    },
  );
  assert.ok(passed > 0, "No browser acceptance scenarios ran");
  assert.deepEqual(
    failures,
    [],
    `${failures.length} browser acceptance scenario(s) failed; ${passed} passed`,
  );
} finally {
  await browser.close();
  await new Promise((done) => server.close(done));
}
console.log(
  `Calendar browser acceptance: ${passed} passed. Chromium emulation only; physical touch devices are not certified.`,
);
