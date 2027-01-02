// Render the shipped calendar with fictional historical data on loopback only.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { resolve, extname, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { TREATMENT_COLOURS } from "../src/treatment-colours.mjs";
import { reportFailure } from "./browser-failure.mjs";

if (!process.env.REI_PLAYWRIGHT_MODULE)
  throw new Error(
    "Set REI_PLAYWRIGHT_MODULE to the installed Playwright index.mjs.",
  );
const { chromium } = await import(
  pathToFileURL(resolve(process.env.REI_PLAYWRIGHT_MODULE)).href
);
const publicRoot = resolve("public"),
  fixtures = new Map();
const date = "2026-10-04",
  nextDate = "2026-10-05";
const sourceTherapist = "history:therapist:" + "a".repeat(64);
const privateClient = "PRIVATE Fictional Imported Client";
const week = () =>
  Array.from({ length: 7 }, () => ({ enabled: true, start: 600, end: 1320 }));
function historical(id, therapistId = "tA", changes = {}) {
  return {
    id: "history:" + id,
    imported: true,
    source: "fictional",
    date,
    start: 600,
    duration: 60,
    status: "booked",
    sourceStatus: "New",
    serviceId: "s60",
    serviceName: "Original source massage",
    therapistId,
    therapistName: "Original source therapist",
    roomId: null,
    roomName: null,
    bed: null,
    requestState: "unknown",
    color: "#2e87a0",
    clientId: "c1",
    clientName: privateClient,
    ...changes,
  };
}
function native(changes = {}) {
  return {
    id: "native",
    therapistId: "tA",
    roomId: "r1",
    bed: 0,
    date,
    start: 690,
    duration: 60,
    status: "booked",
    serviceId: "s60",
    serviceName: "Current massage",
    color: "#2e87a0",
    clientId: "c1",
    clientName: "Fictional Native Client",
    note: "",
    requestedTherapistId: null,
    grossCents: 470000,
    netCents: 470000,
    version: 1,
    createdAt: "2026-09-01T10:00:00Z",
    ...changes,
  };
}
function fixture() {
  return {
    role: "owner",
    writes: [],
    requests: [],
    unexpected: [],
    delayed: new Map(),
    historyEdits: new Map(),
    staleHistoryEdit: false,
    memberPreview: false,
    omitHistory: false,
    appointments: [],
    blocks: [],
    history: [
      historical("linked"),
      historical("unlinked", sourceTherapist, {
        start: 660,
        status: "confirmed",
        sourceStatus: "Confirmed",
        clientId: null,
        clientName: "Fictional Source Guest",
        therapistName: "Unmapped source therapist",
      }),
      historical("old", "tOld", {
        start: 630,
        duration: 90,
        status: "unknown",
        sourceStatus: "Started",
        therapistName: "Therapist's previous name",
      }),
      historical("cancelled", "tB", {
        duration: 30,
        status: "cancelled",
        sourceStatus: "Cancelled",
      }),
      historical("no-show", "tC", {
        start: 660,
        status: "no_show",
        sourceStatus: "No Show",
      }),
    ],
    catalogue: {
      therapists: ["A", "B", "C", "Old"].map((key) => ({
        id: "t" + key,
        name:
          key === "Old"
            ? "Retired mapped therapist"
            : "Current therapist " + key,
        active: key !== "Old",
        weekly: week(),
        timeOff: [],
        version: 1,
      })),
      rooms: [{ id: "r1", name: "Fictional room", capacity: 2 }],
      services: [
        {
          id: "s60",
          name: "Current massage",
          duration: 60,
          priceCents: 470000,
          color: "#2e87a0",
          active: true,
          version: 1,
        },
      ],
    },
  };
}
function historyEdit(f, item) {
  if (!f.historyEdits.has(item.id))
    f.historyEdits.set(item.id, {
      version: "1".repeat(64),
      values: {
        date: item.date,
        start: item.start,
        duration: item.duration,
        status: item.status,
        statusLabel: item.statusLabel || item.sourceStatus,
        clientId: item.clientId,
        clientName: item.clientName,
        therapistId: item.therapistId.startsWith("history:")
          ? null
          : item.therapistId,
        therapistName: item.therapistName,
        serviceId: item.serviceId.startsWith("history:")
          ? null
          : item.serviceId,
        serviceName: item.serviceName,
        roomId: item.roomId,
        roomName: item.roomName,
        bed: item.bed,
        requestState: item.requestState,
        note: "Fictional original Rei note",
        ...(f.role === "owner" ? { grossCents: null, netCents: 470000 } : {}),
      },
    });
  return f.historyEdits.get(item.id);
}
function historyPayload(f, from, to) {
  const appointments = structuredClone(
    f.history.filter((a) => a.date >= from && a.date <= to),
  ).map((item) => ({
    readOnly: f.role === "therapist" || f.memberPreview,
    ...item,
  }));
  const therapists = [
    ...new Map(
      appointments.map((a) => {
        const mapped = f.catalogue.therapists.find(
          (t) => t.id === a.therapistId,
        );
        return [
          a.therapistId,
          {
            id: a.therapistId,
            name: mapped?.name || a.therapistName,
            kind: "therapist",
            historyOnly: true,
            active: false,
          },
        ];
      }),
    ).values(),
  ];
  return {
    appointments,
    therapists,
    metadata: {
      from,
      to,
      loadedRows: appointments.length,
      roomlessRows: appointments.filter((item) => !item.roomId).length,
      archiveRevision: 1,
      catalogueRevision: 1,
    },
  };
}
const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost"),
    f = fixtures.get(req.headers["x-history-fixture"]);
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'",
  );
  const json = (data, status = 200) => {
    res.writeHead(status, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    res.end(JSON.stringify(data));
  };
  try {
    if (url.pathname.startsWith("/api/")) {
      assert.ok(f, "Fictional session is required");
      f.requests.push({
        path: url.pathname,
        query: url.search,
        method: req.method,
      });
      if (url.pathname === "/api/session")
        return json({
          user: { id: "fixture", name: "Fictional Account", role: f.role },
          csrf: "fixture-csrf",
          mustChangePassword: false,
          ...(f.memberPreview
            ? { preview: { targetName: "Fictional Reception", role: f.role } }
            : {}),
        });
      if (url.pathname === "/api/catalogue") return json(f.catalogue);
      if (url.pathname === "/api/calendar-corrections" && req.method === "GET")
        return json({ correction: null });
      if (url.pathname === "/api/reports/appointments")
        return json({
          options: { from: date, to: date },
          comparison: null,
          totals: { revenueCents: 0, completed: 0, totalMinutes: 0 },
        });
      if (url.pathname === "/api/reports/vouchers" && req.method === "GET")
        return json({
          from: date,
          to: date,
          totals: { count: 0, netCents: 0, refundCents: 0, voidCents: 0 },
          days: [],
        });
      if (url.pathname === "/api/appointments" && req.method === "GET") {
        const from = url.searchParams.get("from"),
          to = url.searchParams.get("to") || from;
        const payload = {
          appointments: structuredClone(
            f.appointments.filter((a) => a.date >= from && a.date <= to),
          ),
          blocks: structuredClone(
            f.blocks.filter((b) => b.date >= from && b.date <= to),
          ),
          ...(!f.omitHistory ? { history: historyPayload(f, from, to) } : {}),
        };
        if (f.delayed.has(from)) await f.delayed.get(from).promise;
        return json(payload);
      }
      const edit = url.pathname.match(
        /^\/api\/history\/appointments\/([^/]+)$/,
      );
      if (edit) {
        if (f.role === "therapist" || f.memberPreview)
          return json({ error: "The imported appointment is read-only." }, 403);
        const item = f.history.find(
          (entry) => entry.id === "history:" + decodeURIComponent(edit[1]),
        );
        if (!item)
          return json({ error: "Imported appointment not found." }, 404);
        const current = historyEdit(f, item);
        if (req.method === "GET") return json(current);
        assert.equal(req.method, "PATCH");
        assert.equal(req.headers["x-csrf-token"], "fixture-csrf");
        let raw = "";
        for await (const part of req) raw += part;
        const body = JSON.parse(raw);
        f.writes.push({ path: url.pathname, method: req.method, body });
        if (f.staleHistoryEdit) {
          f.staleHistoryEdit = false;
          current.version = "2".repeat(64);
        }
        if (body.version !== current.version)
          return json(
            {
              error:
                "This imported appointment changed. Reopen it and try again.",
            },
            409,
          );
        Object.assign(current.values, body.changes);
        current.version = "3".repeat(64);
        const {
          date,
          start,
          duration,
          status,
          requestState,
          roomId,
          bed,
          clientId,
        } = current.values;
        if (Object.hasOwn(body.changes, "roomId"))
          current.values.roomName =
            f.catalogue.rooms.find((room) => room.id === roomId)?.name ?? null;
        if (Object.hasOwn(body.changes, "clientId") && clientId === null)
          current.values.clientName = "Walk-in";
        Object.assign(item, {
          date,
          start,
          duration,
          status,
          requestState,
          roomId,
          roomName: current.values.roomName,
          bed,
          clientId,
          clientName: current.values.clientName,
          statusLabel: status === "no_show" ? "No Show" : undefined,
        });
        return json({ date, version: current.version });
      }
      if (req.method !== "GET") {
        let raw = "";
        for await (const part of req) raw += part;
        const body = raw ? JSON.parse(raw) : {};
        f.writes.push({ path: url.pathname, method: req.method, body });
        assert.equal(req.headers["x-csrf-token"], "fixture-csrf");
        if (
          req.method === "PUT" &&
          url.pathname === "/api/appointments/native"
        ) {
          const previous = f.appointments.find((a) => a.id === "native");
          assert.ok(previous);
          Object.assign(previous, body, { version: previous.version + 1 });
          return json({ appointment: previous });
        }
        return json({ error: "Unexpected fixture write" }, 405);
      }
      if (url.pathname === "/api/clients")
        return json({
          clients: [
            { id: "c1", name: privateClient, phone: "", email: "", note: "" },
          ],
        });
      if (url.pathname === "/api/tags" && req.method === "GET")
        return json({ clientTags: [], appointmentTags: [] });
      if (
        req.method === "GET" &&
        /^\/api\/clients\/[^/]+\/calendar-context$/.test(url.pathname)
      )
        return json({ staffAlert: "", noShowCount: 0 });
      f.unexpected.push(`${req.method} ${url.pathname}`);
      return json({ error: "Unexpected fixture route" }, 404);
    }
    const file = resolve(
      publicRoot,
      "." +
        (url.pathname === "/"
          ? "/index.html"
          : decodeURIComponent(url.pathname).replace(/^\/v[\d.]+(?=\/)/, "")),
    );
    assert.ok(file.startsWith(publicRoot + sep));
    const body = await readFile(file);
    res.writeHead(200, {
      "Content-Type":
        {
          ".html": "text/html",
          ".js": "text/javascript",
          ".css": "text/css",
          ".png": "image/png",
        }[extname(file)] || "application/octet-stream",
    });
    res.end(body);
  } catch (error) {
    // A reload may interrupt a request; that is not a fixture error.
    if (error.code !== "ECONNRESET") f?.unexpected.push(error.message);
    if (!res.headersSent) json({ error: error.message }, 500);
    else res.end();
  }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({
  headless: true,
  ...(process.env.REI_CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.REI_CHROMIUM_EXECUTABLE }
    : {}),
});
const desktop = { name: "desktop", viewport: { width: 1440, height: 1100 } };
const phone = {
  name: "phone",
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
};
let passed = 0;
const failures = [];
const frames = (page) =>
  page.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done)),
      ),
  );
const card = (page, id) =>
  page.locator(`[data-kind="therapist"] [data-appointment="${id}"]`);
const pixelsPerMinute = (page) =>
  page
    .locator("#calendar-body .calendar-column")
    .first()
    .evaluate((column) => column.getBoundingClientRect().height / 1440);
async function setDate(page, day) {
  await page.locator("#calendar-date").fill(day);
  await page.locator("#calendar-date").dispatchEvent("change");
  const expected = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(day + "T12:00:00Z"));
  await page.waitForFunction(
    (text) =>
      document.querySelector("#calendar-summary")?.textContent.includes(text),
    expected,
  );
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
async function point(locator) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  assert.ok(box && box.width && box.height);
  return {
    x: box.x + Math.min(40, box.width / 2),
    y: box.y + Math.min(24, box.height / 2),
  };
}
async function noOverflow(page) {
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth + 1,
    ),
    true,
    "The page does not overflow horizontally",
  );
  const drawer = page.locator("#drawer[open]");
  if (await drawer.count())
    assert.equal(
      await drawer.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      true,
      "Details fit the phone width",
    );
}
async function capture(page, name) {
  if (!process.env.REI_BROWSER_ARTIFACTS) return;
  const dir = resolve(process.env.REI_BROWSER_ARTIFACTS);
  await mkdir(dir, { recursive: true });
  await page.screenshot({ path: resolve(dir, name + ".png") });
}
async function scenario(name, device, run) {
  if (
    process.env.REI_BROWSER_SCENARIO &&
    !name.includes(process.env.REI_BROWSER_SCENARIO)
  )
    return;
  const f = fixture(),
    key = device.name + "-" + name;
  fixtures.set(key, f);
  const { name: _name, ...options } = device;
  const context = await browser.newContext({
    ...options,
    timezoneId: "Europe/Belgrade",
    reducedMotion: "reduce",
    extraHTTPHeaders: { "x-history-fixture": key },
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
    if (f.role === "owner" && !device.isMobile) {
      await page.locator("#report-metrics .report-metric").first().waitFor();
      await page.locator('nav [data-page="calendar"]').click();
    }
    await page.locator("#calendar-grid").waitFor();
    await setDate(page, date);
    await selectMode(page, "therapists");
  };
  try {
    await run({ page, f, open });
    assert.deepEqual(
      errors,
      [],
      "The shipped app emitted no browser exceptions",
    );
    assert.deepEqual(f.unexpected, [], "No unexpected API calls");
    passed++;
    console.log(`PASS ${device.name}: ${name}`);
  } catch (error) {
    failures.push({ name, device: device.name, error: error.message });
    reportFailure(`${device.name}: ${name}`, error);
    await capture(page, key.replace(/[^a-z0-9]+/gi, "-") + "-failure").catch(
      () => {},
    );
  } finally {
    for (const delay of f.delayed.values()) delay.release();
    await context.close();
    fixtures.delete(key);
  }
}
try {
  const compactPalettePhone = {
    ...phone,
    viewport: { ...phone.viewport, width: 375 },
  };
  for (const device of [desktop, compactPalettePhone])
    await scenario(
      "treatment colours distinguish native and imported cards with readable text",
      device,
      async ({ page, f, open }) => {
        const names = [
            "Rei Combination",
            "NUAD Thai",
            "Aroma Oil",
            "Foot",
            "Head & Facial",
            "Back & Neck",
            "Custom treatment",
          ],
          colours = [...TREATMENT_COLOURS.slice(0, 6), { color: "#161c50" }];
        f.catalogue.therapists = f.catalogue.therapists.slice(0, 3);
        f.catalogue.services = colours.map((colour, index) => ({
          id: "palette-" + index,
          name: names[index],
          duration: 60,
          priceCents: 470000,
          color: colour.color,
          active: true,
          version: 1,
        }));
        f.history = colours.slice(0, 3).map((colour, index) =>
          historical("palette-" + index, "t" + "ABC"[index], {
            color: colour.color,
            serviceName: names[index],
            clientName: "Fictional guest " + (index + 1),
          }),
        );
        f.appointments = colours.slice(3).map((colour, index) =>
          native({
            id: "palette-" + (index + 3),
            therapistId: "t" + "ABC"[index % 3],
            start: index < 3 ? 660 : 780,
            color: colour.color,
            serviceName: names[index + 3],
            clientName: "Fictional guest " + (index + 4),
          }),
        );
        f.history.push(
          historical("palette-legacy-amber", "tB", {
            start: 780,
            color: "#e7a346",
            serviceName: names[1],
          }),
          historical("cancelled", "tA", {
            start: 720,
            status: "cancelled",
            sourceStatus: "Cancelled",
            color: colours[0].color,
          }),
          historical("no-show", "tB", {
            start: 720,
            status: "no_show",
            sourceStatus: "No Show",
            color: colours[1].color,
          }),
        );
        f.blocks = [
          {
            id: "palette-block",
            date,
            start: 720,
            duration: 60,
            resourceType: "therapist",
            resourceId: "tC",
            bed: null,
            title: "Lunch break",
            note: "",
            blocksAvailability: true,
            version: 1,
          },
        ];
        await open();
        await page.locator("#calendar-scroll").evaluate(
          (el, scale) => {
            el.scrollTop = 570 * scale;
          },
          await pixelsPerMinute(page),
        );
        await frames(page);
        await noOverflow(page);
        const measurements = await page
          .locator("#calendar-body .calendar-event")
          .evaluateAll((cards) => {
            const canvas = document.createElement("canvas");
            canvas.width = canvas.height = 1;
            const ctx = canvas.getContext("2d", { willReadFrequently: true });
            const rgb = (css) => {
              ctx.clearRect(0, 0, 1, 1);
              ctx.fillStyle = css;
              ctx.fillRect(0, 0, 1, 1);
              return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
            };
            const luminance = (colour) =>
              colour
                .map((x) => {
                  x /= 255;
                  return x <= 0.04045
                    ? x / 12.92
                    : ((x + 0.055) / 1.055) ** 2.4;
                })
                .reduce(
                  (sum, x, i) => sum + x * [0.2126, 0.7152, 0.0722][i],
                  0,
                );
            const contrast = (background, foreground) => {
              const a = luminance(background),
                b = luminance(foreground);
              return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
            };
            return cards.map((el) => {
              const style = getComputedStyle(el),
                background = rgb(style.backgroundColor),
                foreground = rgb(style.color);
              const clock = el.querySelector(".event-time"),
                range = document.createRange();
              range.selectNodeContents(clock);
              const time = range.getBoundingClientRect(),
                bounds = el.getBoundingClientRect();
              const badge = el.querySelector(
                ".is-no-show .event-history-status",
              );
              let status = null;
              if (badge) {
                const style = getComputedStyle(badge),
                  background = rgb(style.backgroundColor);
                range.selectNodeContents(badge);
                const textWidth = range.getBoundingClientRect().width;
                const badgeWidth =
                  badge.getBoundingClientRect().width -
                  parseFloat(style.paddingLeft) -
                  parseFloat(style.paddingRight);
                status = {
                  fits: badge.checkVisibility() && textWidth <= badgeWidth,
                  background,
                  contrast: contrast(background, rgb(style.color)),
                };
              }
              return {
                id: el.dataset.appointment,
                background,
                released: el.classList.contains("is-released"),
                contrast: contrast(background, foreground),
                status,
                clockFits:
                  time.left >= bounds.left && time.right <= bounds.right + 1,
                service: el.querySelector(".event-service")?.textContent,
              };
            });
          });
        const active = measurements.filter((m) => !m.released),
          cancelled = measurements.find((m) => m.id === "history:cancelled"),
          noShow = measurements.find((m) => m.id === "history:no-show");
        assert.equal(
          new Set(active.map((m) => m.background.join(","))).size,
          colours.length,
          "Each treatment family and dark custom colour has a distinct rendered background",
        );
        assert.deepEqual(
          active.find((m) => m.id === "history:palette-legacy-amber")
            .background,
          active.find((m) => m.id === "history:palette-1").background,
          "Legacy Thai amber renders as the current Thai preset",
        );
        assert.ok(
          measurements.every((m) => m.contrast >= 4.5),
          "Calendar text meets 4.5:1 contrast: " + JSON.stringify(measurements),
        );
        assert.ok(
          active.every((m) => m.clockFits && names.includes(m.service)),
          "Times fit the columns and treatment labels remain present",
        );
        assert.ok(cancelled.released && noShow.released);
        assert.ok(
          Math.max(...cancelled.background) -
            Math.min(...cancelled.background) <
            15,
          "Cancelled appointments use a neutral background",
        );
        assert.ok(
          noShow.status?.fits,
          "The whole No Show label fits in its badge",
        );
        const [red, green, blue] = noShow.status.background;
        assert.ok(
          red - Math.max(green, blue) >= 30 && noShow.status.contrast >= 4.5,
          "No Show has a red badge with readable text",
        );
        assert.match(
          await card(page, "history:cancelled").innerText(),
          /Cancelled/,
        );
        assert.match(
          await card(page, "history:no-show").innerText(),
          /No Show/,
        );
        assert.equal(
          await page.locator('[data-calendar-block="palette-block"]').count(),
          1,
        );
        if (device.isMobile) {
          const sizes = await page
            .locator("#calendar-scroll")
            .evaluate((el) => ({
              width: el.clientWidth,
              column: el
                .querySelector(".calendar-column")
                .getBoundingClientRect().width,
              axis: el.querySelector(".time-axis").getBoundingClientRect()
                .width,
            }));
          assert.ok(
            Math.abs(sizes.width - sizes.axis - sizes.column * 3) <= 3,
            "Three columns still fit on the phone",
          );
        }
        assert.deepEqual(
          f.writes,
          [],
          "Viewing colours never mutates bookings",
        );
        await capture(page, device.name + "-treatment-palette");
      },
    );
  await scenario(
    "imported dates render mapped, inactive and unmapped columns with overlap lanes",
    desktop,
    async ({ page, f, open }) => {
      f.appointments = [native({ start: 615, duration: 30 })];
      await open();
      assert.equal(await page.locator('[data-imported="true"]').count(), 5);
      assert.match(
        await page.locator("#calendar-summary").innerText(),
        /4 appointments.*5 imported/,
      );
      assert.equal(await page.locator('[data-resource="tOld"]').count(), 1);
      assert.equal(
        await page.locator(`[data-resource="${sourceTherapist}"]`).count(),
        1,
      );
      assert.equal(
        await card(page, "history:cancelled").evaluate((el) =>
          el.classList.contains("is-released"),
        ),
        true,
      );
      assert.equal(
        await card(page, "history:no-show").evaluate((el) =>
          el.classList.contains("is-released"),
        ),
        true,
      );
      const layout = await page
        .locator('[data-resource="tA"]')
        .evaluate((column) => {
          const imported = column
            .querySelector('[data-imported="true"]')
            .getBoundingClientRect();
          const native = column
            .querySelector('[data-appointment="native"]')
            .getBoundingClientRect();
          return {
            width: column.getBoundingClientRect().width,
            imported: { x: imported.x, width: imported.width },
            native: { x: native.x, width: native.width },
          };
        });
      assert.ok(
        layout.imported.width < layout.width * 0.6 &&
          layout.native.width < layout.width * 0.6,
        "Overlapping cards share visual lanes",
      );
      assert.ok(
        Math.abs(layout.imported.x - layout.native.x) > layout.width * 0.4,
      );
      assert.deepEqual(f.writes, []);
      await capture(page, "desktop-imported-calendar");
    },
  );
  await scenario(
    "inactive therapist columns need a visible entry on the selected date",
    desktop,
    async ({ page, f, open }) => {
      const inactive = [
        "empty",
        "booked",
        "done",
        "absent",
        "archive",
        "block",
      ];
      f.catalogue.therapists.push(
        ...inactive.map((id) => ({
          ...f.catalogue.therapists[0],
          id: `t-${id}`,
          name: `Fictional inactive ${id}`,
          active: false,
        })),
      );
      f.catalogue.rooms.push({
        id: "r2",
        name: "Fictional empty room",
        capacity: 1,
      });
      f.appointments = [
        native({ id: "inactive-booked", therapistId: "t-booked" }),
        native({
          id: "inactive-done",
          therapistId: "t-done",
          start: 750,
          status: "done",
        }),
        native({
          id: "inactive-no-show",
          therapistId: "t-absent",
          status: "no_show",
        }),
      ];
      f.history.push(
        historical("inactive-no-show", "t-archive", {
          status: "no_show",
          sourceStatus: "No Show",
        }),
      );
      f.blocks = [
        {
          id: "inactive-note",
          date,
          start: 720,
          duration: 30,
          resourceType: "therapist",
          resourceId: "t-block",
          bed: null,
          title: "Fictional retained reminder",
          blocksAvailability: false,
          version: 1,
        },
      ];
      await open();
      await selectMode(page, "all");
      const columns = (kind) =>
        page
          .locator(`.calendar-column[data-kind="${kind}"]`)
          .evaluateAll((elements) =>
            elements.map((el) => el.dataset.resource).sort(),
          );
      const active = ["tA", "tB", "tC"];
      assert.deepEqual(
        await columns("therapist"),
        [
          ...active,
          "tOld",
          sourceTherapist,
          "t-booked",
          "t-done",
          "t-archive",
          "t-block",
        ].sort(),
      );
      assert.deepEqual(await columns("room"), ["r1", "r2"]);
      for (const id of [
        "inactive-booked",
        "inactive-done",
        "history:inactive-no-show",
      ])
        assert.equal(await card(page, id).count(), 1);
      assert.equal(await card(page, "inactive-no-show").count(), 0);
      assert.equal(
        await page.locator('[data-calendar-block="inactive-note"]').count(),
        1,
      );

      await setDate(page, nextDate);
      assert.deepEqual(await columns("therapist"), active);
      assert.deepEqual(await columns("room"), ["r1", "r2"]);
      await selectMode(page, "rooms");
      assert.deepEqual(await columns("therapist"), []);
      assert.deepEqual(await columns("room"), ["r1", "r2"]);

      for (const therapist of f.catalogue.therapists) therapist.active = false;
      await page.reload();
      await setDate(page, nextDate);
      await selectMode(page, "therapists");
      assert.deepEqual(await columns("therapist"), []);
      assert.deepEqual(
        await page
          .locator("#calendar-headers, #calendar-body")
          .evaluateAll((grids) =>
            grids.map((grid) => getComputedStyle(grid).gridTemplateColumns),
          ),
        ["56px", "56px"],
        "The empty therapist view retains the desktop time axis",
      );
      assert.deepEqual(f.writes, []);
    },
  );
  await scenario(
    "imported details preserve source labels until explicitly cleared",
    desktop,
    async ({ page, f, open }) => {
      f.history[0].serviceName =
        "Source <img src=x onerror=alert(1)> treatment";
      f.history[1].serviceId = "history:service:" + "b".repeat(64);
      f.history[1].roomName = "Fictional original room label";
      await open();
      await card(page, "history:linked").hover();
      await page.locator("#appointment-hover").waitFor({ state: "visible" });
      assert.match(
        await page.locator("#appointment-hover").innerText(),
        /Imported/i,
      );
      assert.match(
        await page.locator("#appointment-hover").innerText(),
        /Source <img src=x onerror=alert\(1\)> treatment/,
      );
      assert.equal(
        await page.locator("#appointment-hover img").count(),
        0,
        "Source labels stay escaped",
      );
      await card(page, "history:linked").click();
      await page.locator(".is-imported-summary").waitFor();
      const details = await page.locator("#drawer-content").innerText();
      assert.match(details, /Original source therapist/);
      assert.match(details, /New/);
      assert.doesNotMatch(details, /Table 1|No specific therapist request/);
      assert.equal(
        await page
          .locator("#appointment-summary-edit, #appointment-summary-reschedule")
          .count(),
        0,
      );
      assert.equal(
        await page.locator("#appointment-summary-client").count(),
        1,
      );
      await page.locator("#drawer-close").click();
      await card(page, "history:unlinked").click();
      await page.locator(".is-imported-summary").waitFor();
      assert.equal(
        await page.locator("#appointment-summary-client").count(),
        0,
      );
      assert.match(
        await page.locator("#drawer-content").innerText(),
        /Fictional Source Guest/,
      );
      await page.locator("#appointment-summary-edit-imported").click();
      const editor = page.locator("#imported-appointment-form");
      await editor.waitFor();
      for (const name of ["therapistId", "serviceId"])
        assert.equal(await editor.locator(`[name="${name}"]`).inputValue(), "");
      for (const name of ["clientId", "roomId"])
        assert.equal(
          await editor.locator(`[name="${name}"]`).inputValue(),
          "history:source",
        );
      assert.match(
        await editor.locator('[name="therapistId"] option:checked').innerText(),
        /Keep source: Unmapped source therapist/,
      );
      await page.locator("#form-save").click();
      await editor.waitFor({ state: "hidden" });
      assert.deepEqual(f.writes, []);
      await card(page, "history:unlinked").click();
      await page.locator("#appointment-summary-edit-imported").click();
      await editor.waitFor();
      await editor.locator('[name="clientId"]').selectOption("");
      await editor.locator('[name="roomId"]').selectOption("");
      await page.locator("#form-save").click();
      await editor.waitFor({ state: "hidden" });
      assert.deepEqual(f.writes, [
        {
          path: "/api/history/appointments/unlinked",
          method: "PATCH",
          body: {
            version: "1".repeat(64),
            changes: { clientId: null, roomId: null },
          },
        },
      ]);
    },
  );
  for (const device of [desktop, phone])
    await scenario(
      "imported appointment editing keeps source evidence and does not use the native booking route",
      device,
      async ({ page, f, open }) => {
        if (device.isMobile) f.role = "reception";
        const archiveId = "8958dda2-aa1b-4d84-87f3-12e816ac2a99";
        const id = "history:" + archiveId;
        const path = "/api/history/appointments/" + archiveId;
        f.history = [historical(archiveId)];
        f.appointments = [native()];
        const originalNative = structuredClone(f.appointments[0]);
        const appointment = card(page, id);
        const drawer = page.locator("#drawer");
        const editButton = page.locator("#appointment-summary-edit-imported");
        const form = page.locator("#imported-appointment-form");
        const input = (name) => form.locator(`[name="${name}"]`);
        const save = page.locator("#form-save");
        const openCard = () =>
          device.isMobile ? appointment.tap() : appointment.click();
        const openEdit = async () => {
          if (await drawer.isVisible())
            await page.locator("#drawer-close").click();
          await openCard();
          await editButton.click();
          await input("date").waitFor();
        };
        await open();
        await openEdit();
        assert.equal(await input("date").inputValue(), date);
        assert.equal(await input("start").inputValue(), "10:00");
        assert.equal(await input("status").inputValue(), "booked");
        assert.equal(
          await input("note").inputValue(),
          "Fictional original Rei note",
        );
        assert.equal(await input("roomId").inputValue(), "");
        if (device.isMobile) {
          assert.equal(await input("grossCents").count(), 0);
          assert.equal(await input("netCents").count(), 0);
        } else {
          assert.equal(await input("grossCents").inputValue(), "");
          assert.equal(await input("netCents").inputValue(), "4700.00");
        }
        await save.click();
        await form.waitFor({ state: "hidden" });
        assert.deepEqual(
          f.writes,
          [],
          "An unchanged form never writes imported evidence",
        );

        await openEdit();
        await input("note").fill("Fictional discarded edit");
        await page.locator("#form-cancel").click();
        await form.waitFor({ state: "hidden" });
        assert.deepEqual(
          f.writes,
          [],
          "Cancel never writes a history amendment",
        );
        const enterCorrection = async () => {
          await input("date").fill(nextDate);
          await input("start").fill("10:15");
          await input("status").selectOption("no_show");
          await input("note").fill("Fictional edited Rei note");
          await input("roomId").selectOption("r1");
          if (!device.isMobile) {
            await input("grossCents").fill("5000");
            await input("netCents").fill("4400");
          }
          assert.equal(await input("bed").isEnabled(), true);
          assert.equal(await input("bed").inputValue(), "");
        };
        await openEdit();
        assert.equal(
          await input("note").inputValue(),
          "Fictional original Rei note",
        );
        await enterCorrection();
        const patchResponse = () =>
          page.waitForResponse(
            (response) =>
              response.request().method() === "PATCH" &&
              new URL(response.url()).pathname === path,
          );
        if (!device.isMobile) {
          f.staleHistoryEdit = true;
          const rejected = patchResponse();
          await save.click();
          assert.equal((await rejected).status(), 409);
          await drawer
            .getByText(
              "This imported appointment changed. Reopen it and try again.",
              { exact: true },
            )
            .waitFor();
          assert.equal(
            await input("note").inputValue(),
            "Fictional edited Rei note",
          );
          assert.equal(await input("status").inputValue(), "no_show");
          assert.equal(f.history[0].date, date);
          await openEdit();
          await enterCorrection();
        }
        const saved = patchResponse();
        await save.click();
        assert.equal((await saved).status(), 200);
        await page.waitForFunction(
          ({ expected, id }) =>
            document.querySelector("#calendar-date")?.value === expected &&
            document
              .querySelector(`[data-appointment="${id}"] .event-time`)
              ?.textContent.includes("10:15"),
          { expected: nextDate, id },
        );
        await appointment.waitFor();
        assert.match(
          await appointment.locator(".event-time").innerText(),
          /10:15\s*–\s*11:15/,
        );
        assert.match(await appointment.innerText(), /No Show/);
        assert.equal(f.history[0].id, id);
        assert.equal(f.history[0].sourceStatus, "New");
        assert.deepEqual(f.appointments[0], originalNative);
        assert.deepEqual(f.writes.at(-1), {
          path,
          method: "PATCH",
          body: {
            version: (device.isMobile ? "1" : "2").repeat(64),
            changes: {
              date: nextDate,
              start: 615,
              status: "no_show",
              note: "Fictional edited Rei note",
              roomId: "r1",
              ...(!device.isMobile
                ? { grossCents: 500000, netCents: 440000 }
                : {}),
            },
          },
        });
        assert.ok(f.writes.every((write) => write.path === path));
        await page.reload();
        await appointment.waitFor();
        await openCard();
        await page.locator(".is-imported-summary").waitFor();
        assert.match(await drawer.innerText(), /No Show/);
        assert.match(await drawer.innerText(), /Fictional room/);
        if (!device.isMobile) {
          await editButton.click();
          assert.equal(await input("grossCents").inputValue(), "5000.00");
          assert.equal(await input("netCents").inputValue(), "4400.00");
        }
        await page.locator("#drawer-close").click();
        await selectMode(page, "rooms");
        await page
          .locator(`[data-kind="room"] [data-appointment="${id}"]`)
          .waitFor();
        await selectMode(page, "therapists");
        await setDate(page, date);
        assert.equal(await appointment.count(), 0);
        await card(page, "native").waitFor();
      },
    );
  await scenario(
    "imported drag sends no writes and native five-minute move can overlap history",
    desktop,
    async ({ page, f, open }) => {
      f.history = [historical("linked")];
      f.appointments = [native()];
      await open();
      const start = await point(card(page, "history:linked"));
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      await page.mouse.move(start.x, start.y + 30, { steps: 5 });
      await page.mouse.up();
      await frames(page);
      assert.equal(
        await page.locator("#calendar-reschedule-bar").isVisible(),
        false,
      );
      assert.deepEqual(f.writes, []);
      if (await page.locator("#drawer").isVisible())
        await page.locator("#drawer-close").click();
      const live = await point(card(page, "native"));
      await page.mouse.move(live.x, live.y);
      await page.mouse.down();
      await page.mouse.move(
        live.x,
        live.y - 55 * (await pixelsPerMinute(page)),
        { steps: 8 },
      );
      await page
        .locator("#calendar-reschedule-bar")
        .waitFor({ state: "visible" });
      assert.equal(
        await page.locator("#calendar-reschedule-save").isEnabled(),
        true,
        "Archived history does not occupy a live booking slot",
      );
      assert.deepEqual(f.writes, [], "A mouse drag is not saved before drop");
      // Desktop drops commit automatically; the Save button belongs to the
      // active draft (and the touch confirmation flow), not a second click.
      const saved = page.waitForResponse(
        (response) =>
          response.request().method() === "PUT" &&
          new URL(response.url()).pathname === "/api/appointments/native",
      );
      await page.mouse.up();
      assert.equal((await saved).status(), 200);
      await page
        .locator("#calendar-reschedule-bar")
        .waitFor({ state: "hidden" });
      await page.waitForFunction(() =>
        document
          .querySelector(
            '[data-kind="therapist"] [data-appointment="native"] .event-time',
          )
          ?.textContent.includes("10:35–11:35"),
      );
      assert.equal(f.writes.length, 1);
      assert.equal(f.writes[0].method, "PUT");
      assert.equal(f.writes[0].path, "/api/appointments/native");
      assert.equal(f.writes[0].body.start, 635);
      assert.equal(f.history[0].start, 600);
      assert.match(
        await card(page, "history:linked").locator(".event-time").textContent(),
        /10:00–11:00/,
      );
    },
  );
  await scenario(
    "phone keeps three readable columns and imported long-press never starts a move",
    phone,
    async ({ page, f, open }) => {
      await open();
      await noOverflow(page);
      const sizes = await page
        .locator("#calendar-scroll")
        .evaluate((scroll) => ({
          width: scroll.clientWidth,
          column: scroll
            .querySelector(".calendar-column")
            .getBoundingClientRect().width,
          axis: scroll.querySelector(".time-axis").getBoundingClientRect()
            .width,
        }));
      assert.ok(
        Math.abs(sizes.width - sizes.axis - 3 * sizes.column) <= 3,
        "Three therapist columns fit on the phone",
      );
      const p = await point(card(page, "history:linked"));
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x: p.x, y: p.y, id: 1, force: 0.5 }],
      });
      await new Promise((done) => setTimeout(done, 550));
      assert.equal(
        await page.locator("#calendar-reschedule-bar").isVisible(),
        false,
      );
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
      await cdp.detach();
      await frames(page);
      if (!(await page.locator("#drawer").isVisible()))
        await card(page, "history:linked").tap();
      await page.locator(".is-imported-summary").waitFor();
      assert.equal(
        await page
          .locator("#appointment-summary-edit, #appointment-summary-reschedule")
          .count(),
        0,
      );
      await noOverflow(page);
      await capture(page, "phone-imported-calendar-details");
      assert.deepEqual(f.writes, []);
    },
  );
  await scenario(
    "therapist rendering cannot leak client identity even from an owner-shaped fixture",
    phone,
    async ({ page, f, open }) => {
      f.role = "therapist";
      f.history = [
        historical("linked", "tA", {
          note: "PRIVATE APPOINTMENT NOTE",
          phone: "+381600000099",
          netCents: 123456789,
          grossCents: 123456789,
          requestState: "yes",
          readOnly: false,
        }),
      ];
      await open();
      assert.doesNotMatch(
        await page.locator("#calendar-body").innerText(),
        /PRIVATE|381600000099|123456789/,
      );
      await card(page, "history:linked").tap();
      await page.locator(".is-imported-summary").waitFor();
      const content = await page.locator("#drawer-content").innerText();
      assert.doesNotMatch(
        content,
        /PRIVATE|381600000099|123456789|RSD|Walk-in/,
      );
      assert.match(content, /Original source massage/);
      assert.match(content, /request/i);
      assert.equal(
        await page
          .locator(
            "#appointment-summary-client, #appointment-summary-edit, #appointment-summary-edit-imported, #appointment-summary-reschedule",
          )
          .count(),
        0,
      );
      assert.deepEqual(f.writes, []);
    },
  );
  await scenario(
    "View as Reception cannot enter the imported edit form even with an editable projection",
    desktop,
    async ({ page, f, open }) => {
      f.role = "reception";
      f.memberPreview = true;
      f.history = [historical("linked", "tA", { readOnly: false })];
      await open();
      await page.locator("#account-preview-banner").waitFor();
      await card(page, "history:linked").click();
      await page.locator(".is-imported-summary").waitFor();
      assert.equal(
        await page.locator("#appointment-summary-edit-imported").count(),
        0,
      );
      assert.ok(
        !f.requests.some(({ path }) =>
          path.startsWith("/api/history/appointments/"),
        ),
      );
      assert.deepEqual(f.writes, []);
    },
  );
  await scenario(
    "room view explains missing room links and historical-only columns cannot create bookings",
    desktop,
    async ({ page, f, open }) => {
      f.appointments = [native()];
      await open();
      const sourceColumn = page.locator(`[data-resource="${sourceTherapist}"]`);
      assert.equal(
        await sourceColumn.getAttribute("data-history-only"),
        "true",
      );
      const minute = await pixelsPerMinute(page);
      await sourceColumn.evaluate((el, minute) => {
        el.closest(".calendar-scroll").scrollLeft = el.offsetLeft - 56;
        el.closest(".calendar-scroll").scrollTop = 540 * minute;
      }, minute);
      await sourceColumn.click({ position: { x: 90, y: 600 * minute } });
      assert.equal(
        await page.locator("#calendar-slot-menu").isVisible(),
        false,
      );
      assert.equal(await page.locator("#appointment-form").count(), 0);
      await selectMode(page, "rooms");
      assert.equal(await page.locator('[data-imported="true"]').count(), 0);
      assert.equal(
        await page.locator('[data-appointment="native"]').count(),
        1,
      );
      await page
        .locator("#calendar-history-notice")
        .waitFor({ state: "visible" });
      await page.locator("#calendar-history-view-therapists").click();
      assert.equal(await page.locator('[data-imported="true"]').count(), 5);
      assert.deepEqual(f.writes, []);
    },
  );
  await scenario(
    "empty dates clear imported columns and late historical responses cannot replace current date",
    desktop,
    async ({ page, f, open }) => {
      await open();
      await setDate(page, nextDate);
      assert.equal(await page.locator('[data-imported="true"]').count(), 0);
      assert.equal(
        await page.locator(`[data-resource="${sourceTherapist}"]`).count(),
        0,
      );
      let release;
      f.delayed.set(date, {
        promise: new Promise((done) => {
          release = done;
        }),
        release: () => release(),
      });
      const request = page.waitForRequest(
        (req) =>
          new URL(req.url()).pathname === "/api/appointments" &&
          new URL(req.url()).searchParams.get("from") === date,
      );
      await page.locator("#calendar-date").fill(date);
      await page.locator("#calendar-date").dispatchEvent("change");
      await request;
      await setDate(page, nextDate);
      const response = page.waitForResponse(
        (res) =>
          new URL(res.url()).pathname === "/api/appointments" &&
          new URL(res.url()).searchParams.get("from") === date,
      );
      release();
      await response;
      await frames(page);
      assert.equal(await page.locator("#calendar-date").inputValue(), nextDate);
      assert.equal(await page.locator('[data-imported="true"]').count(), 0);
      f.delayed.delete(date);
      f.omitHistory = true;
      await setDate(page, date);
      assert.equal(
        await page.locator('[data-imported="true"]').count(),
        0,
        "Native-only responses remain compatible",
      );
      assert.deepEqual(f.writes, []);
    },
  );
} finally {
  await browser.close();
  await new Promise((done) => server.close(done));
}
console.log(
  `Calendar history browser acceptance: ${passed} passed, ${failures.length} failed.`,
);
if (failures.length) process.exitCode = 1;
