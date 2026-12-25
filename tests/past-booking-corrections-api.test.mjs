import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { Log, LogLevel, Miniflare, convertV4MiniflareOptions } from "miniflare";
import { CALENDAR_CORRECTION_SCHEMA } from "../src/calendar-corrections-schema.mjs";
import {
  PRICE_HISTORY_SCHEMA,
  calendarCorrection,
} from "../src/calendar-corrections.mjs";
import { defaultWeek } from "../src/domain.mjs";
import { belgradeToday } from "../src/reports.mjs";
import { digest, token } from "../src/security.mjs";
import { DEFAULT_DESIGN } from "../src/voucher-render.mjs";

const ORIGIN = "https://calendar-corrections.test";
const INITIAL_REASON = "Record the earlier fixture appointment.";
const shiftDay = (date, days) =>
  new Date(Date.parse(date + "T00:00:00Z") + days * 86_400_000)
    .toISOString()
    .slice(0, 10);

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

test("Calendar reason becomes mandatory at Belgrade midnight in both DST seasons", () => {
  const boundaries = [
    ["2027-01-15", "2027-01-15T22:59:59.999Z", "2027-01-15T23:00:00.000Z"],
    ["2027-07-15", "2027-07-15T21:59:59.999Z", "2027-07-15T22:00:00.000Z"],
  ];
  for (const [date, before, after] of boundaries) {
    for (const side of ["sourceDate", "destinationDate"]) {
      assert.equal(
        calendarCorrection(undefined, { [side]: date, time: before }),
        null,
      );
      assert.throws(
        () => calendarCorrection(undefined, { [side]: date, time: after }),
        (error) => error.status === 400 && /reason/i.test(error.message),
      );
      assert.deepEqual(
        calendarCorrection("  Test reason  ", { [side]: date, time: after }),
        { today: shiftDay(date, 1), reason: "Test reason" },
      );
    }
  }
});

test("Calendar corrections Worker + D1", async (t) => {
  const modules = [
    "worker.mjs",
    ...(await readdir("src")).filter(
      (file) => file.endsWith(".mjs") && file !== "worker.mjs",
    ),
  ];
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: modules.map((file) => ({
        type: "ESModule",
        path: resolve("src", file),
      })),
      modulesRoot: resolve("src"),
      compatibilityDate: "2026-09-22",
      compatibilityFlags: ["nodejs_compat"],
      bindings: { APP_ORIGIN: ORIGIN, APP_ENV: "test", EMAIL_ENABLED: "false" },
      d1Databases: { DB: "calendar-corrections-tests" },
      log: new Log(LogLevel.ERROR),
    }),
  );
  t.after(() => mf.dispose());
  const db = await mf.getD1Database("DB");
  for (const statement of statements(
    await readFile("migrations/0001_core.sql", "utf8"),
  ))
    await db.prepare(statement).run();

  const sessions = new Map();
  async function startSession(role, therapistId = null) {
    const raw = token();
    const csrf = token();
    const createdAt = new Date().toISOString();
    await db
      .prepare(
        "INSERT INTO users(id,email,name,password_hash,role,therapist_id,created_at) VALUES(?,?,?,?,?,?,?)",
      )
      .bind(
        role,
        role + "@example.test",
        "Fixture " + role,
        "unused-fictional-password",
        role,
        therapistId,
        createdAt,
      )
      .run();
    await db
      .prepare(
        "INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at) VALUES(?,?,?,?,?)",
      )
      .bind(digest(raw), role, csrf, Date.now() + 3_600_000, createdAt)
      .run();
    sessions.set(role, { raw, csrf });
  }
  async function request(path, { method = "GET", body, role = "owner" } = {}) {
    const session = sessions.get(role);
    const result = await mf.dispatchFetch(ORIGIN + "/api" + path, {
      method,
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        ...(session
          ? {
              cookie: "__Host-rei_session=" + session.raw,
              "x-csrf-token": session.csrf,
            }
          : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: result.status, data: await result.json() };
  }
  const write = (method, path, body, role) =>
    request(path, { method, body, role });
  function expect(result, status) {
    assert.equal(result.status, status, JSON.stringify(result.data));
    return result.data;
  }
  async function create(path, body, role) {
    return expect(await write("POST", path, body, role), 201);
  }

  await startSession("owner");
  await startSession("reception");
  const makeTherapist = async (name) =>
    (await create("/therapists", { name })).id;
  const staff = await makeTherapist("Fictional calendar therapist");
  await startSession("therapist", staff);
  const serviceId = (
    await create("/services", {
      name: "Fictional calendar treatment",
      duration: 60,
      priceCents: 470000,
      color: "#2e87a0",
    })
  ).id;
  const today = belgradeToday();
  let dayOffset = 1;
  const pastDay = () => shiftDay("2025-02-01", dayOffset++);
  const appointmentInput = (extra = {}) => ({
    date: today,
    start: 600,
    duration: 60,
    therapistId: staff,
    serviceId,
    roomId: "r1",
    bed: 0,
    status: "booked",
    clientId: null,
    requestedTherapistId: null,
    note: "",
    ...extra,
  });
  const addAppointment = async (extra, role) =>
    (await create("/appointments", appointmentInput(extra), role)).appointment;
  const editAppointment = (appointment, extra = {}, role) =>
    write(
      "PUT",
      "/appointments/" + appointment.id,
      {
        date: appointment.date,
        start: appointment.start,
        duration: appointment.duration,
        therapistId: appointment.therapistId,
        serviceId: appointment.serviceId,
        roomId: appointment.roomId,
        bed: appointment.bed,
        status: appointment.status,
        clientId: appointment.clientId,
        requestedTherapistId: appointment.requestedTherapistId,
        note: appointment.note,
        version: appointment.version,
        ...extra,
      },
      role,
    );
  const calendarPath = (date) =>
    "/appointments?" + new URLSearchParams({ from: date, to: date });
  const calendar = async (date, role) =>
    expect(await request(calendarPath(date), { role }), 200);
  const correctionPath = (entity, id) =>
    "/calendar-corrections?" + new URLSearchParams({ entity, id });
  const correction = async (entity, id, role) =>
    expect(await request(correctionPath(entity, id), { role }), 200).correction;
  const audit = async (id) =>
    expect(await request("/audit"), 200).events.filter(
      ({ entity_id }) => entity_id === id,
    );
  async function changeTherapist(id, extra) {
    const therapist = expect(await request("/catalogue"), 200).therapists.find(
      (item) => item.id === id,
    );
    assert.ok(therapist);
    expect(
      await write("PUT", "/therapists/" + id, {
        name: therapist.name,
        active: therapist.active,
        weekly: therapist.weekly,
        timeOff: therapist.timeOff,
        version: therapist.version,
        ...extra,
      }),
      200,
    );
  }
  const blockInput = (extra = {}) => ({
    date: today,
    start: 600,
    duration: 60,
    resourceType: "room",
    resourceId: "r1",
    bed: 0,
    title: "Fictional blocked time",
    note: "",
    blocksAvailability: true,
    ...extra,
  });
  const addBlock = async (extra, role) =>
    (await create("/calendar-blocks", blockInput(extra), role)).block;
  const editBlock = (block, extra = {}, role) =>
    write("PUT", "/calendar-blocks/" + block.id, { ...block, ...extra }, role);
  const deleteBlock = (block, extra = {}, role) =>
    write(
      "DELETE",
      "/calendar-blocks/" + block.id,
      { version: block.version, ...extra },
      role,
    );

  await t.test(
    "Owner and Reception can correct locked appointments, with owner-only attribution",
    async () => {
      const current = await addAppointment({ start: 610 });
      assert.equal(await correction("appointment", current.id), null);
      expect(
        await editAppointment(current, { note: "Open day note" }, "reception"),
        200,
      );

      const date = pastDay();
      const late = appointmentInput({ date });
      for (const reason of [
        undefined,
        "  \u{1f9ea}\u{1f9ea} ",
        "\u{1f9ea}".repeat(501),
      ])
        expect(
          await write("POST", "/appointments", {
            ...late,
            correctionReason: reason,
          }),
          400,
        );
      assert.deepEqual((await calendar(date)).appointments, []);

      const first = await addAppointment({
        date,
        correctionReason: "  Entered from fixture log  ",
      });
      const ownerRecord = await correction("appointment", first.id);
      assert.equal(ownerRecord.actorName, "Fixture owner");
      assert.equal(ownerRecord.reason, "Entered from fixture log");
      assert.ok(!Number.isNaN(Date.parse(ownerRecord.createdAt)));
      expect(
        await editAppointment(first, { note: "Missing reason" }, "reception"),
        400,
      );
      expect(
        await editAppointment(
          first,
          { correctionReason: "Unauthorized change." },
          "therapist",
        ),
        403,
      );
      const reason = "\u{1f9ea}".repeat(500);
      const saved = expect(
        await editAppointment(
          first,
          {
            note: "Fixture status reviewed",
            status: "confirmed",
            correctionReason: reason,
          },
          "reception",
        ),
        200,
      ).appointment;
      assert.equal(saved.status, "confirmed");
      assert.equal(saved.version, first.version + 1);
      const latest = await correction("appointment", first.id);
      assert.equal(latest.actorName, "Fixture reception");
      assert.equal(latest.reason, reason);
      assert.ok(!Number.isNaN(Date.parse(latest.createdAt)));
      for (const role of ["reception", "therapist"]) {
        expect(
          await request(correctionPath("appointment", first.id), { role }),
          403,
        );
        expect(await request("/audit", { role }), 403);
        assert.ok(!JSON.stringify(await calendar(date, role)).includes(reason));
      }
      const corrected = (await audit(first.id)).filter(
        ({ action }) => action === "correct",
      );
      assert.equal(corrected.length, 2);
      assert.equal(corrected[0].actor_id, "reception");
      const before = JSON.parse(corrected[0].before_json);
      const after = JSON.parse(corrected[0].after_json);
      assert.equal(before.status, "booked");
      assert.equal(after.status, "confirmed");
      assert.equal(after.note, "Fixture status reviewed");
      assert.equal(after.reason, reason);
      assert.equal(corrected[1].actor_id, "owner");
    },
  );

  await t.test(
    "past work stays correctable after deactivation, working-hour, time-off and block changes",
    async () => {
      const inactive = await makeTherapist("Fictional retired therapist");
      const hours = await makeTherapist("Fictional hours therapist");
      const leave = await makeTherapist("Fictional leave therapist");
      const dates = [pastDay(), pastDay(), pastDay()];
      const appointments = [];
      for (const [index, id] of [inactive, hours, leave].entries())
        appointments.push(
          await addAppointment({
            date: dates[index],
            therapistId: id,
            status: "confirmed",
            grossCents: 540000,
            netCents: 430000,
            correctionReason: INITIAL_REASON,
          }),
        );
      await changeTherapist(inactive, { active: false });
      await changeTherapist(hours, {
        weekly: defaultWeek().map((entry) => ({ ...entry, enabled: false })),
      });
      await changeTherapist(leave, { timeOff: [dates[2]] });
      for (const before of appointments) {
        const after = expect(
          await editAppointment(before, {
            status: "done",
            note: "Corrected after schedule change",
            correctionReason: "Confirm the treatment actually performed.",
          }),
          200,
        ).appointment;
        assert.equal(after.status, "done");
        assert.equal(after.createdAt, before.createdAt);
        assert.equal(after.grossCents, 540000);
        assert.equal(after.netCents, 430000);
      }
      const date = pastDay();
      const moving = await addAppointment({
        date,
        correctionReason: INITIAL_REASON,
      });
      await addBlock({ date, start: 720, correctionReason: INITIAL_REASON });
      const saved = expect(
        await editAppointment(moving, {
          therapistId: inactive,
          start: 720,
          correctionReason:
            "Match the retired therapist's actual treatment record.",
        }),
        200,
      ).appointment;
      assert.equal(saved.therapistId, inactive);
      assert.equal(saved.start, 720);
      assert.equal(
        (await calendar(date)).appointments.find(({ id }) => id === moving.id)
          .therapistId,
        inactive,
      );
      const report = expect(
        await request(
          "/reports/appointments?" +
            new URLSearchParams({
              from: dates[0],
              to: dates[0],
              preset: "custom",
              group: "therapist",
            }),
        ),
        200,
      );
      assert.equal(report.totals.revenueCents, 430000);
    },
  );

  await t.test(
    "historical overlap, room capacity, destination rules and stale versions remain atomic",
    async () => {
      const retired = await makeTherapist("Fictional past-only therapist");
      const alternate = await makeTherapist("Fictional overlap therapist");
      const date = pastDay();
      const source = await addAppointment({
        date,
        therapistId: retired,
        correctionReason: INITIAL_REASON,
      });
      await addAppointment({
        date,
        start: 660,
        therapistId: retired,
        roomId: "r2",
        correctionReason: INITIAL_REASON,
      });
      await addAppointment({
        date,
        start: 720,
        therapistId: alternate,
        roomId: "r1",
        correctionReason: INITIAL_REASON,
      });
      await changeTherapist(retired, { active: false });

      const skipped = "Attempt that must leave no audit.";
      expect(await editAppointment(source, { date: today, start: 800 }), 400);
      expect(
        await editAppointment(source, {
          date: today,
          start: 800,
          correctionReason: skipped,
        }),
        409,
      );
      expect(
        await editAppointment(source, {
          start: 660,
          correctionReason: skipped,
        }),
        409,
      );
      expect(
        await editAppointment(source, {
          start: 720,
          correctionReason: skipped,
        }),
        409,
      );
      expect(
        await editAppointment(source, {
          roomId: "r3",
          bed: 1,
          correctionReason: skipped,
        }),
        400,
      );
      assert.deepEqual(
        (await calendar(date)).appointments.find(({ id }) => id === source.id),
        source,
      );
      assert.equal(
        (await audit(source.id)).filter(({ action }) => action === "correct")
          .length,
        1,
      );
      assert.equal(
        (await correction("appointment", source.id)).reason,
        INITIAL_REASON,
      );

      const actual = expect(
        await editAppointment(source, {
          note: "New revision",
          correctionReason: "Record the accepted correction.",
        }),
        200,
      ).appointment;
      expect(
        await editAppointment(source, {
          start: 900,
          correctionReason: skipped,
        }),
        409,
      );
      assert.equal(
        (await correction("appointment", source.id)).reason,
        "Record the accepted correction.",
      );
      assert.deepEqual(
        (await calendar(date)).appointments.find(({ id }) => id === source.id),
        actual,
      );

      const open = await addAppointment({ date: shiftDay(today, 7) });
      expect(await editAppointment(open, { date: pastDay() }), 400);
      const next = shiftDay(today, 10);
      await addBlock({ date: next, start: 700 });
      expect(await editAppointment(open, { date: next, start: 700 }), 409);
      expect(
        await editAppointment(actual, {
          date: next,
          start: 700,
          therapistId: alternate,
          correctionReason: skipped,
        }),
        409,
      );
      assert.deepEqual((await calendar(open.date)).appointments[0], open);
      const cancelled = expect(
        await editAppointment(actual, {
          status: "cancelled",
          correctionReason: "Correct this historical cancellation.",
        }),
        200,
      ).appointment;
      await addAppointment({
        date,
        therapistId: alternate,
        correctionReason: INITIAL_REASON,
      });
      expect(await editAppointment(cancelled, { status: "booked" }), 400);
      expect(
        await editAppointment(cancelled, {
          status: "booked",
          correctionReason: skipped,
        }),
        409,
      );
      assert.equal(
        (await correction("appointment", actual.id)).reason,
        "Correct this historical cancellation.",
      );
      assert.deepEqual(
        await db
          .prepare("SELECT COUNT(*) AS count FROM calendar_correction_context")
          .first(),
        { count: 0 },
      );
    },
  );

  await t.test(
    "today metadata edits do not revalidate scheduling; creating and moving still do",
    async () => {
      const therapistId = await makeTherapist(
        "Fictional same-day retired therapist",
      );
      const record = await addAppointment({
        therapistId,
        start: 1100,
        status: "done",
      });
      await changeTherapist(therapistId, { active: false });
      const edited = expect(
        await editAppointment(record, { note: "Open-day metadata correction" }),
        200,
      ).appointment;
      assert.equal(await correction("appointment", record.id), null);
      expect(await editAppointment(edited, { start: 1110 }), 409);
      expect(
        await write(
          "POST",
          "/appointments",
          appointmentInput({
            therapistId,
            start: 1200,
          }),
        ),
        409,
      );
    },
  );

  await t.test(
    "locked calendar block create, edit and delete require reasons and preserve attribution",
    async () => {
      const date = pastDay();
      const input = blockInput({ date, blocksAvailability: false });
      expect(await write("POST", "/calendar-blocks", input), 400);
      const block = await addBlock(
        { ...input, correctionReason: "Record the earlier fixture block." },
        "reception",
      );
      const prior = await correction("block", block.id);
      assert.equal(prior.actorName, "Fixture reception");
      expect(await editBlock(block, { date: today, start: 760 }), 400);
      expect(await deleteBlock(block), 400);
      expect(
        await editBlock(
          block,
          { correctionReason: "Unauthorized block mutation." },
          "therapist",
        ),
        403,
      );
      const saved = expect(
        await editBlock(block, {
          note: "Edited block note",
          correctionReason: "Clarify the earlier calendar note.",
        }),
        200,
      ).block;
      expect(
        await deleteBlock(block, {
          correctionReason: "Stale deletion attempt.",
        }),
        409,
      );
      assert.equal(
        (await correction("block", block.id)).reason,
        "Clarify the earlier calendar note.",
      );
      expect(
        await deleteBlock(
          saved,
          {
            correctionReason: "Remove the incorrectly entered note.",
          },
          "reception",
        ),
        200,
      );
      assert.deepEqual((await calendar(date)).blocks, []);
      const corrections = (await audit(block.id)).filter(
        ({ action }) => action === "correct",
      );
      assert.equal(corrections.length, 3);
      assert.equal(corrections[0].actor_id, "reception");
      assert.equal(
        JSON.parse(corrections[0].after_json).reason,
        "Remove the incorrectly entered note.",
      );
      assert.equal(
        (await correction("block", block.id)).reason,
        "Remove the incorrectly entered note.",
      );
    },
  );

  await t.test(
    "voucher protection and frozen monthly snapshots survive historical corrections",
    async () => {
      const completedMonth = shiftDay(today.slice(0, 7) + "-01", -1).slice(
        0,
        7,
      );
      const reportDate = completedMonth + "-10";
      const voucherAppointment = await addAppointment({
        date: reportDate,
        status: "done",
        correctionReason: INITIAL_REASON,
      });
      const reportAppointment = await addAppointment({
        date: reportDate,
        start: 720,
        status: "done",
        correctionReason: INITIAL_REASON,
      });
      const { sale } = await create("/sales/checkout", {
        requestId: randomUUID(),
        paymentMethod: "cash",
        paymentConfirmed: true,
        items: [
          {
            kind: "amount",
            priceCents: 470000,
            expiresOn: null,
            design: DEFAULT_DESIGN,
          },
        ],
      });
      await create("/sales/redemptions", {
        requestId: randomUUID(),
        voucherId: sale.vouchers[0].id,
        appointmentId: voucherAppointment.id,
        appointmentVersion: voucherAppointment.version,
        appliedCents: 470000,
        confirmed: true,
      });
      expect(
        await editAppointment(voucherAppointment, {
          netCents: 450000,
          correctionReason: "Attempt a price change with the voucher active.",
        }),
        409,
      );
      assert.equal(
        (await correction("appointment", voucherAppointment.id)).reason,
        INITIAL_REASON,
      );
      const note = expect(
        await editAppointment(voucherAppointment, {
          note: "Allowed historical note only",
          correctionReason: "Clarify the record without touching payment.",
        }),
        200,
      ).appointment;
      assert.equal(note.netCents, voucherAppointment.netCents);

      const schedule = await create("/reports/monthly", {
        name: "Fixture completed-month freeze",
        minute: 540,
        filters: {
          group: "therapist",
          status: "all",
          requested: "all",
          dayBasis: "active",
          bonuses: true,
        },
        notifications: false,
        paused: false,
      });
      const generated = expect(
        await write("POST", "/reports/monthly/" + schedule.id + "/generate", {
          period: completedMonth,
        }),
        200,
      );
      const archivePath = "/reports/archive/" + generated.id;
      const frozen = expect(await request(archivePath), 200);
      expect(
        await editAppointment(reportAppointment, {
          netCents: 440000,
          correctionReason: "Record the documented historical discount.",
        }),
        200,
      );
      assert.deepEqual(expect(await request(archivePath), 200), frozen);
      const report = expect(
        await request(
          "/reports/appointments?" +
            new URLSearchParams({
              from: reportDate,
              to: reportDate,
              preset: "custom",
              group: "therapist",
            }),
        ),
        200,
      );
      assert.equal(
        report.totals.revenueCents,
        frozen.report.totals.revenueCents - 30000,
      );
    },
  );

  await t.test(
    "historical corrections and both tag scopes commit or roll back together",
    async () => {
      const unchangedTags = Array.from(
        { length: 19 },
        (_, index) => "Fixture visit label " + String(index).padStart(2, "0"),
      );
      const appointment = await addAppointment(
        {
          date: pastDay(),
          newClient: { name: "Fictional tagged correction client" },
          correctionReason: INITIAL_REASON,
          tagChanges: {
            client: { add: ["Initial client label"], remove: [] },
            appointment: {
              add: [...unchangedTags, "Initial visit label"],
              remove: [],
            },
          },
        },
        "reception",
      );
      const tagPath =
        "/tags?" +
        new URLSearchParams({
          clientId: appointment.clientId,
          appointmentId: appointment.id,
        });
      assert.deepEqual(expect(await request(tagPath), 200), {
        clientTags: ["Initial client label"],
        appointmentTags: [...unchangedTags, "Initial visit label"],
      });
      assert.equal(
        (await correction("appointment", appointment.id)).reason,
        INITIAL_REASON,
      );

      const reason = "Correct the time and both fixture labels.";
      const saved = expect(
        await editAppointment(appointment, {
          start: 610,
          correctionReason: reason,
          tagChanges: {
            client: {
              add: ["Saved client label"],
              remove: ["Initial client label"],
            },
            appointment: {
              add: ["Saved visit label"],
              remove: ["Initial visit label"],
            },
          },
        }),
        200,
      ).appointment;
      const savedTags = {
        clientTags: ["Saved client label"],
        appointmentTags: [...unchangedTags, "Saved visit label"],
      };
      assert.equal(saved.start, 610);
      assert.deepEqual(expect(await request(tagPath), 200), savedTags);
      assert.equal((await correction("appointment", saved.id)).reason, reason);
      const savedAudit = await audit(saved.id);
      const savedClientAudit = await audit(saved.clientId);
      assert.equal(
        savedAudit.filter(({ action }) => action === "correct").length,
        2,
      );

      expect(
        await editAppointment(saved, {
          start: 620,
          correctionReason: "This over-cap change must roll back.",
          tagChanges: {
            client: { add: ["Uncommitted client label"], remove: [] },
            appointment: { add: ["Uncommitted visit label"], remove: [] },
          },
        }),
        409,
      );
      assert.deepEqual(expect(await request(tagPath), 200), savedTags);
      assert.deepEqual((await calendar(saved.date)).appointments[0], saved);
      assert.deepEqual(await audit(saved.id), savedAudit);
      assert.deepEqual(await audit(saved.clientId), savedClientAudit);
    },
  );

  await t.test(
    "the owner sees who changed a price, when, and from what to what",
    async () => {
      const longer = (
        await create("/services", {
          name: "Fictional longer treatment",
          duration: 90,
          priceCents: 590000,
          color: "#2e87a0",
        })
      ).id;
      const priceChanges = async (id) =>
        expect(await request(correctionPath("appointment", id)), 200)
          .priceChanges;
      const date = shiftDay(today, 9);
      const plain = await addAppointment({ date }, "reception");
      assert.deepEqual(await priceChanges(plain.id), []);
      const noted = expect(
        await editAppointment(plain, { note: "Price unchanged" }, "reception"),
        200,
      ).appointment;
      assert.deepEqual(await priceChanges(plain.id), []);

      const discounted = expect(
        await editAppointment(
          noted,
          { grossCents: 470000, netCents: 420000 },
          "reception",
        ),
        200,
      ).appointment;
      expect(
        await editAppointment(discounted, {
          serviceId: longer,
          duration: 90,
          grossCents: 590000,
          netCents: 590000,
        }),
        200,
      );
      const changes = await priceChanges(plain.id);
      const first = {
        serviceName: "Fictional calendar treatment",
        duration: 60,
        grossCents: 470000,
      };
      assert.deepEqual(
        changes.map(({ createdAt, ...change }) => {
          assert.ok(!Number.isNaN(Date.parse(createdAt)));
          return change;
        }),
        [
          {
            actorName: "Fixture owner",
            from: { ...first, netCents: 420000 },
            to: {
              serviceName: "Fictional longer treatment",
              duration: 90,
              grossCents: 590000,
              netCents: 590000,
            },
          },
          {
            actorName: "Fixture reception",
            from: { ...first, netCents: 470000 },
            to: { ...first, netCents: 420000 },
          },
        ],
      );
      expect(
        await request(correctionPath("appointment", plain.id), {
          role: "reception",
        }),
        403,
      );

      const booked = await addAppointment(
        { date, start: 900, grossCents: 470000, netCents: 400000 },
        "reception",
      );
      const [discount] = await priceChanges(booked.id);
      assert.equal(discount.actorName, "Fixture reception");
      assert.equal(discount.from, null);
      assert.deepEqual(discount.to, { ...first, netCents: 400000 });
      assert.deepEqual(
        statements(
          await readFile(
            "migrations/0033_appointment_price_history.sql",
            "utf8",
          ),
        ),
        PRICE_HISTORY_SCHEMA.map((statement) => statement + ";"),
      );
    },
  );

  await t.test(
    "published schema matches the runtime and can be reapplied without changing records",
    async () => {
      const before = await calendar(today);
      const published = statements(
        await readFile("migrations/0020_calendar_corrections.sql", "utf8"),
      );
      assert.deepEqual(
        published,
        CALENDAR_CORRECTION_SCHEMA.map((statement) => statement + ";"),
      );
      await db.batch(published.map((statement) => db.prepare(statement)));
      assert.deepEqual(await calendar(today), before);
      assert.deepEqual(
        await db
          .prepare("SELECT COUNT(*) AS count FROM calendar_correction_context")
          .first(),
        { count: 0 },
      );
    },
  );
});
