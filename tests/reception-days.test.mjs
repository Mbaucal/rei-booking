import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { Log, LogLevel, Miniflare, convertV4MiniflareOptions } from "miniflare";
import { RECEPTION_PERMISSIONS } from "../src/permissions.mjs";
import { firstOpenDay, requireOpenDays } from "../src/reception-days.mjs";
import { belgradeToday, shiftDate } from "../src/reports.mjs";
import { digest, token } from "../src/security.mjs";
import { readPageLocation } from "../public/navigation.js";

const ORIGIN = "https://reception-days.test";
const reception = { role: "reception" },
  withEarlierDays = {
    role: "reception",
    permissions: { ...RECEPTION_PERMISSIONS, earlierDays: true },
  };

function statements(sql) {
  const result = [];
  let pending = "";
  for (const line of sql.split("\n")) {
    if (line.trimStart().startsWith("--")) continue;
    pending += line + "\n";
    const current = pending.trim();
    const ended = current.startsWith("CREATE TRIGGER")
      ? /^END;\s*$/.test(line.trimStart())
      : line.trimEnd().endsWith(";");
    if (ended) {
      result.push(current);
      pending = "";
    }
  }
  assert.equal(pending.trim(), "");
  return result;
}

test("a day closes for reception at midnight in Belgrade, and never for the owner", (t) => {
  t.mock.timers.enable({
    apis: ["Date"],
    now: new Date("2027-07-15T21:59:59Z"),
  });
  assert.equal(firstOpenDay(reception), "2027-07-15");
  requireOpenDays(reception, "2027-07-15", undefined, null, "2027-12-31");
  t.mock.timers.setTime(Date.parse("2027-07-15T22:00:00Z"));
  assert.equal(firstOpenDay(reception), "2027-07-16");
  for (const dates of [["2027-07-15"], ["2027-07-20", "2027-07-15"]])
    assert.throws(
      () => requireOpenDays(reception, ...dates),
      (error) => error.status === 403 && /owner/.test(error.message),
    );
  for (const user of [
    { role: "owner" },
    { role: "therapist" },
    withEarlierDays,
  ]) {
    assert.equal(firstOpenDay(user), null);
    requireOpenDays(user, "2020-01-01");
  }
});

test("an address with an earlier day opens today for reception without earlier days", () => {
  const open = (user, day) =>
    readPageLocation(`#page=calendar&date=${day}&mode=all`, {
      user,
      compact: false,
      date: "2027-07-16",
      mode: "all",
    }).date;
  assert.equal(open(reception, "2027-07-15"), "2027-07-16");
  assert.equal(open(reception, "2027-07-16"), "2027-07-16");
  assert.equal(open(reception, "2027-08-01"), "2027-08-01");
  for (const user of [
    { role: "owner" },
    { role: "therapist" },
    withEarlierDays,
  ])
    assert.equal(open(user, "2027-07-15"), "2027-07-15");
});

test("Reception works with today and later days on the real Worker + D1", async (t) => {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: [
        "worker.mjs",
        ...(await readdir("src")).filter(
          (file) => file.endsWith(".mjs") && file !== "worker.mjs",
        ),
      ].map((file) => ({ type: "ESModule", path: resolve("src", file) })),
      modulesRoot: resolve("src"),
      compatibilityDate: "2026-09-22",
      compatibilityFlags: ["nodejs_compat"],
      bindings: { APP_ORIGIN: ORIGIN, APP_ENV: "test", EMAIL_ENABLED: "false" },
      d1Databases: { DB: "reception-days" },
      log: new Log(LogLevel.ERROR),
    }),
  );
  t.after(() => mf.dispose());
  const db = await mf.getD1Database("DB");
  for (const sql of statements(
    await readFile("migrations/0001_core.sql", "utf8"),
  ))
    await db.prepare(sql).run();
  const sessions = {};
  for (const role of ["owner", "reception"]) {
    const raw = token(),
      csrf = token(),
      time = new Date().toISOString();
    await db.batch([
      db
        .prepare(
          "INSERT INTO users(id,email,name,password_hash,role,created_at) VALUES(?,?,?,'unused',?,?)",
        )
        .bind(role, `${role}@example.test`, "Fictional " + role, role, time),
      db
        .prepare(
          "INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at) VALUES(?,?,?,?,?)",
        )
        .bind(digest(raw), role, csrf, Date.now() + 3600000, time),
    ]);
    sessions[role] = {
      cookie: "__Host-rei_session=" + raw,
      "x-csrf-token": csrf,
    };
  }
  async function send(role, method, path, body, status = 200) {
    const response = await mf.dispatchFetch(ORIGIN + "/api" + path, {
      method,
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        ...sessions[role],
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data = await response.json();
    assert.equal(
      response.status,
      status,
      `${role} ${method} ${path}: ${JSON.stringify(data)}`,
    );
    if (status === 403) assert.match(data.error, /no access to earlier days/);
    return data;
  }
  const today = belgradeToday(),
    yesterday = shiftDate(today, -1),
    tomorrow = shiftDate(today, 1);
  const therapistId = (
    await send("owner", "POST", "/therapists", { name: "Fictional Ana" }, 201)
  ).id;
  const serviceId = (
    await send(
      "owner",
      "POST",
      "/services",
      {
        name: "Fictional massage",
        duration: 60,
        priceCents: 470000,
        color: "#2e87a0",
      },
      201,
    )
  ).id;
  const clientId = (
    await send("owner", "POST", "/clients", { name: "Fictional client" }, 201)
  ).id;
  const booking = (date, extra) => ({
    date,
    start: 600,
    duration: 60,
    therapistId,
    serviceId,
    roomId: "r1",
    bed: 0,
    status: "booked",
    clientId,
    ...extra,
  });
  const block = (date, extra) => ({
    date,
    start: 900,
    duration: 30,
    resourceType: "room",
    resourceId: "r2",
    bed: 0,
    title: "Fictional note",
    note: "",
    blocksAvailability: true,
    ...extra,
  });
  const visits = {},
    blocks = {};
  for (const date of [yesterday, today, tomorrow]) {
    visits[date] = (
      await send("owner", "POST", "/appointments", booking(date), 201)
    ).appointment;
    blocks[date] = (
      await send("owner", "POST", "/calendar-blocks", block(date), 201)
    ).block;
  }
  const saved = async () => [
    (await db.prepare("SELECT * FROM appointments ORDER BY id").all()).results,
    (await db.prepare("SELECT * FROM calendar_blocks ORDER BY id").all())
      .results,
    (await db.prepare("SELECT count(*) AS n FROM audit_log").first()).n,
  ];
  const day = (from, to = from) => `from=${from}&to=${to}`;

  await t.test("it reads no earlier day, not even inside a range", async () => {
    for (const path of ["/appointments", "/calendar-blocks"]) {
      for (const range of [day(yesterday), day(yesterday, tomorrow)]) {
        await send("reception", "GET", `${path}?${range}`, null, 403);
        await send("owner", "GET", `${path}?${range}`);
      }
      await send("reception", "GET", `${path}?${day(today, tomorrow)}`);
    }
  });

  await t.test("it changes nothing on, from or to an earlier day", async () => {
    const before = await saved(),
      past = visits[yesterday],
      note = blocks[yesterday];
    for (const [method, path, body] of [
      ["POST", "/appointments", booking(yesterday, { start: 720 })],
      ["PUT", `/appointments/${past.id}`, { ...past, status: "done" }],
      ["PUT", `/appointments/${past.id}`, { ...past, date: tomorrow }],
      [
        "PUT",
        `/appointments/${visits[today].id}`,
        { ...visits[today], date: yesterday, start: 720 },
      ],
      ["POST", "/calendar-blocks", block(yesterday, { start: 960 })],
      ["PUT", `/calendar-blocks/${note.id}`, { ...note, date: today }],
      [
        "PUT",
        `/calendar-blocks/${blocks[today].id}`,
        { ...blocks[today], date: yesterday, start: 960 },
      ],
      ["DELETE", `/calendar-blocks/${note.id}`, { version: note.version }],
    ])
      await send("reception", method, path, body, 403);
    assert.deepEqual(await saved(), before);
  });

  await t.test("today and later days stay as they were", async () => {
    for (const date of [today, tomorrow]) {
      const { appointment } = await send(
        "reception",
        "PUT",
        `/appointments/${visits[date].id}`,
        { ...visits[date], status: "confirmed" },
      );
      assert.equal(appointment.status, "confirmed");
      await send("reception", "DELETE", `/calendar-blocks/${blocks[date].id}`, {
        version: blocks[date].version,
      });
    }
    const { appointment } = await send(
      "reception",
      "POST",
      "/appointments",
      booking(tomorrow, { start: 720 }),
      201,
    );
    assert.equal(appointment.date, tomorrow);
    await send("owner", "PUT", `/appointments/${visits[yesterday].id}`, {
      ...visits[yesterday],
      status: "no_show",
    });
  });

  await t.test(
    "a client's card lists visits from today on and counts all of them",
    async () => {
      const path = `/clients/${clientId}`;
      const all = await send("owner", "GET", path),
        open = await send("reception", "GET", path);
      assert.deepEqual(
        all.appointments.map((a) => a.date),
        [tomorrow, tomorrow, today, yesterday],
      );
      assert.equal(Object.hasOwn(all.appointmentPagination, "from"), false);
      assert.deepEqual(
        open.appointments.map((a) => a.date),
        [tomorrow, tomorrow, today],
      );
      assert.equal(open.appointmentPagination.from, today);
      assert.deepEqual(open.appointmentSummary, all.appointmentSummary);
      assert.equal(open.appointmentSummary.noShow, 1);
      assert.equal(
        (await send("reception", "GET", path + "/calendar-context"))
          .noShowCount,
        1,
      );
    },
  );

  await t.test(
    "imported visits follow the same rule in the client's card",
    async () => {
      const time = new Date().toISOString();
      const path = `/clients/${clientId}/history`;
      await send("owner", "GET", path);
      await db
        .prepare(
          "INSERT INTO history_imports VALUES('import','owner','request','hash','commit','fresha','preview',1,'{}',?)",
        )
        .bind(time)
        .run();
      for (const [id, date, status] of [
        ["old", "2025-01-05", "Completed"],
        ["missed", yesterday, "No Show"],
        ["coming", tomorrow, "Confirmed"],
      ])
        await db.batch([
          db
            .prepare(
              "INSERT INTO history_archive_refs VALUES('fresha',?,?,'appointment')",
            )
            .bind(id, id),
          db
            .prepare(
              "INSERT INTO history_archive VALUES(?,'import','fresha',?,'',?,?,?,'unknown',?,780,60,?,?)",
            )
            .bind(
              id,
              id,
              clientId,
              `evidence-${id}`,
              status,
              date,
              JSON.stringify({ sourceServiceLabel: "Fictional earlier visit" }),
              time,
            ),
        ]);
      const all = await send("owner", "GET", path),
        open = await send("reception", "GET", path);
      assert.deepEqual(
        all.rows.map((row) => row.id),
        ["coming", "missed", "old"],
      );
      assert.equal(Object.hasOwn(all, "from"), false);
      assert.deepEqual(
        open.rows.map((row) => row.id),
        ["coming"],
      );
      assert.equal(open.from, today);
      assert.equal(open.totalPages, 1);
      for (const key of ["total", "visitCount", "statusCounts"])
        assert.deepEqual(open[key], all[key], key);
      for (const key of ["record", "sourceNetSalesMinor", "provenance"])
        assert.equal(Object.hasOwn(open.rows[0], key), false, key);
      await send("reception", "GET", "/history/appointments/missed", null, 403);
      await send("reception", "GET", "/history/appointments/coming");
    },
  );

  await t.test("View as member shows the owner the same limit", async () => {
    const session = await send("owner", "POST", "/account-preview", {
      userId: "reception",
    });
    assert.equal(session.user.role, "reception");
    await send("owner", "GET", `/appointments?${day(yesterday)}`, null, 403);
    await send("owner", "GET", `/appointments?${day(today)}`);
    await send("owner", "DELETE", "/account-preview");
    await send("owner", "GET", `/appointments?${day(yesterday)}`);
  });
});
