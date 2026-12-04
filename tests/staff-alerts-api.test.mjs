import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { Log, LogLevel, Miniflare, convertV4MiniflareOptions } from "miniflare";
import { CLIENT_STAFF_ALERT_SCHEMA } from "../src/client-staff-alert-schema.mjs";
import { ensureHistoryArchiveSchema } from "../src/history-archive-schema.mjs";
import { ensureHistoryPreviewSchema } from "../src/history-preview-schema.mjs";
import { digest, token } from "../src/security.mjs";

const ORIGIN = "https://calendar-staff-alerts.test";
const timestamp = "2025-01-01T00:00:00.000Z";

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

test("Calendar staff alerts Worker + D1", async (t) => {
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
      d1Databases: {
        DB: "staff-alerts-tests",
        MIGRATION: "staff-alerts-migration",
      },
      log: new Log(LogLevel.ERROR),
    }),
  );
  t.after(() => mf.dispose());
  const db = await mf.getD1Database("DB");
  const migrationDb = await mf.getD1Database("MIGRATION");
  const core = statements(await readFile("migrations/0001_core.sql", "utf8"));
  for (const database of [db, migrationDb])
    await database.batch(core.map((statement) => database.prepare(statement)));

  const sql = (query, ...args) => db.prepare(query).bind(...args);
  const sessions = new Map();
  async function startSession(role, therapistId = null) {
    const raw = token(),
      csrf = token();
    await sql(
      "INSERT INTO users(id,email,name,password_hash,role,therapist_id,created_at) VALUES(?,?,?,?,?,?,?)",
      role,
      role + "@example.test",
      "Fixture " + role,
      "unused-fictional-password",
      role,
      therapistId,
      timestamp,
    ).run();
    await sql(
      "INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at) VALUES(?,?,?,?,?)",
      digest(raw),
      role,
      csrf,
      Date.now() + 3_600_000,
      timestamp,
    ).run();
    sessions.set(role, { raw, csrf });
  }
  async function raw(path, { method = "GET", body, role = "owner" } = {}) {
    const session = sessions.get(role);
    return mf.dispatchFetch(ORIGIN + "/api" + path, {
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
  }
  async function request(path, options) {
    const response = await raw(path, options);
    return { status: response.status, data: await response.json() };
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
  const contextPath = (id) => "/clients/" + id + "/calendar-context";
  const context = async (id, role) =>
    expect(await request(contextPath(id), { role }), 200);
  const clientProfile = async (id, role) =>
    expect(await request("/clients/" + id, { role }), 200).client;
  const editClient = (client, fields, role) =>
    write(
      "PUT",
      "/clients/" + client.id,
      {
        name: client.name,
        phone: client.phone,
        email: client.email,
        note: client.note,
        version: client.version,
        ...fields,
      },
      role,
    );

  await startSession("owner");
  await startSession("reception");

  await t.test(
    "runtime and migration 0021 preserve the existing client note",
    async () => {
      const legacy = "legacy-note-client";
      const note = "Fictional legacy profile note";
      const alertTable = (database) =>
        database
          .prepare(
            "SELECT name FROM sqlite_schema WHERE type='table' AND name='client_staff_alerts'",
          )
          .first();
      for (const database of [db, migrationDb]) {
        assert.equal(await alertTable(database), null);
        await database
          .prepare(
            "INSERT INTO clients(id,name,note,created_at,updated_at) VALUES(?,?,?,?,?)",
          )
          .bind(legacy, "Fictional legacy client", note, timestamp, timestamp)
          .run();
      }
      assert.deepEqual(await context(legacy, "reception"), {
        staffAlert: "",
        noShowCount: 0,
      });
      assert.deepEqual(await alertTable(db), { name: "client_staff_alerts" });
      assert.equal((await clientProfile(legacy)).note, note);

      const published = statements(
        await readFile("migrations/0021_client_staff_alerts.sql", "utf8"),
      );
      assert.deepEqual(
        published,
        []
          .concat(CLIENT_STAFF_ALERT_SCHEMA)
          .map((statement) => statement.trim().replace(/;$/, "") + ";"),
      );
      await migrationDb.batch(
        published.map((statement) => migrationDb.prepare(statement)),
      );
      const migrated = await migrationDb
        .prepare(
          "SELECT c.note,COALESCE(s.alert,'') AS staffAlert FROM clients c LEFT JOIN client_staff_alerts s ON s.client_id=c.id WHERE c.id=?",
        )
        .bind(legacy)
        .first();
      assert.deepEqual(migrated, { note, staffAlert: "" });
    },
  );

  const therapist = (
    await create("/therapists", { name: "Fictional alert therapist" })
  ).id;
  await startSession("therapist", therapist);
  const service = (
    await create("/services", {
      name: "Fictional alert treatment",
      duration: 60,
      priceCents: 470000,
      color: "#2e87a0",
    })
  ).id;
  let dayOffset = 1;
  const day = () =>
    new Date(Date.UTC(2031, 1, dayOffset++)).toISOString().slice(0, 10);
  const bookingInput = (extra = {}) => ({
    date: day(),
    start: 600,
    duration: 60,
    therapistId: therapist,
    serviceId: service,
    roomId: "r1",
    bed: 0,
    status: "booked",
    clientId: null,
    requestedTherapistId: null,
    note: "",
    ...extra,
  });
  const book = async (extra) =>
    (await create("/appointments", bookingInput(extra))).appointment;
  const editAppointment = (appointment, fields, role) =>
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
        ...fields,
      },
      role,
    );
  const range = (date, options = {}) =>
    new URLSearchParams({ from: date, to: date, ...options });

  await t.test(
    "staffAlert is separate, clears explicitly, and does not affect schedules or reporting",
    async () => {
      const privateNote = "Fictional ordinary profile note";
      const privateAlert = "Private calendar staff warning\nSecond line";
      const clientId = (
        await create("/clients", {
          name: "Fictional staff warning client",
          note: privateNote,
          staffAlert: "  Private calendar staff warning\r\nSecond line  ",
        })
      ).id;
      const original = await clientProfile(clientId);
      assert.equal(original.note, privateNote);
      assert.equal(original.staffAlert, privateAlert);
      assert.deepEqual(await context(clientId), {
        staffAlert: privateAlert,
        noShowCount: 0,
      });
      const appointment = await book({ clientId, status: "done" });
      const calendarPath = "/appointments?" + range(appointment.date);
      const reportPath =
        "/reports/appointments?" +
        range(appointment.date, {
          preset: "custom",
          source: "native",
        });
      const beforeCalendar = expect(await request(calendarPath), 200);
      const beforeTotals = expect(await request(reportPath), 200).totals;
      assert.equal(beforeTotals.revenueCents, 470000);
      const beforeSlots = (
        await sql(
          "SELECT * FROM booking_slots WHERE appointment_id=? ORDER BY minute",
          appointment.id,
        ).all()
      ).results;
      assert.equal(beforeSlots.length, 12);

      expect(
        await editClient(
          original,
          { note: "Updated ordinary note" },
          "reception",
        ),
        200,
      );
      expect(
        await editClient(original, { staffAlert: "Stale overwrite" }),
        409,
      );
      const current = await clientProfile(clientId);
      assert.equal(current.staffAlert, privateAlert);
      assert.equal(current.note, "Updated ordinary note");
      assert.equal(current.version, original.version + 1);
      expect(await editClient(current, { staffAlert: ["invalid"] }), 400);
      expect(await editClient(current, { staffAlert: "🧪".repeat(501) }), 400);
      assert.deepEqual(await context(clientId, "reception"), {
        staffAlert: privateAlert,
        noShowCount: 0,
      });
      expect(await editClient(current, { staffAlert: "  \n  " }), 200);
      assert.deepEqual(await context(clientId), {
        staffAlert: "",
        noShowCount: 0,
      });
      assert.equal(
        (await clientProfile(clientId)).note,
        "Updated ordinary note",
      );

      assert.deepEqual(
        expect(await request(calendarPath), 200),
        beforeCalendar,
      );
      assert.deepEqual(
        expect(await request(reportPath), 200).totals,
        beforeTotals,
      );
      assert.deepEqual(
        (
          await sql(
            "SELECT * FROM booking_slots WHERE appointment_id=? ORDER BY minute",
            appointment.id,
          ).all()
        ).results,
        beforeSlots,
      );
      expect(
        await write(
          "POST",
          "/appointments",
          bookingInput({ date: appointment.date }),
        ),
        409,
      );
    },
  );

  await t.test(
    "staff alerts and no-show counts stay out of calendars, CSV, and other roles",
    async () => {
      const label = "Private staff-only metadata test";
      const clientId = (
        await create(
          "/clients",
          {
            name: "Fictional private metadata client",
            staffAlert: label,
          },
          "reception",
        )
      ).id;
      const noShow = await book({ clientId, status: "no_show" });
      for (const role of ["owner", "reception"])
        assert.deepEqual(await context(clientId, role), {
          staffAlert: label,
          noShowCount: 1,
        });
      expect(await request(contextPath(clientId), { role: "signed-out" }), 401);
      expect(await request(contextPath(clientId), { role: "therapist" }), 403);
      expect(await request(contextPath("missing-client")), 404);
      expect(await request("/clients/" + clientId, { role: "therapist" }), 403);
      expect(
        await write(
          "PUT",
          "/clients/" + clientId,
          {
            name: "Fictional private metadata client",
            staffAlert: "Denied",
            version: 1,
          },
          "therapist",
        ),
        403,
      );

      for (const role of ["owner", "reception", "therapist"]) {
        const calendar = expect(
          await request("/appointments?" + range(noShow.date), { role }),
          200,
        );
        const text = JSON.stringify(calendar);
        assert.ok(!text.includes(label));
        assert.doesNotMatch(text, /staffAlert|noShowCount/);
      }
      for (const path of [
        "/clients/export.csv?notes=true",
        "/reports/appointments.csv?" +
          range(noShow.date, { preset: "custom", source: "native" }),
      ]) {
        const exportFile = await raw(path);
        assert.equal(exportFile.status, 200);
        const csv = await exportFile.text();
        assert.ok(!csv.includes(label));
        assert.doesNotMatch(csv, /staff[ _-]?alert|no[ _-]?show[ _-]?count/i);
      }
    },
  );

  await t.test(
    "counts one explicitly linked no-show per source visit and prefers native overlap",
    async () => {
      const primary = (
        await create("/clients", { name: "Fictional counted client" })
      ).id;
      const second = (
        await create("/clients", { name: "Fictional alternate client" })
      ).id;
      const mutable = await book({ clientId: primary, status: "no_show" });
      await book({ status: "no_show" });
      const correctionReason = "Record the fictional historical appointment.";
      await book({
        clientId: second,
        date: "2025-01-01",
        status: "no_show",
        correctionReason,
      });
      await book({
        clientId: primary,
        date: "2025-01-05",
        status: "done",
        correctionReason,
      });
      await book({
        clientId: primary,
        date: "2025-01-06",
        status: "cancelled",
        correctionReason,
      });

      await ensureHistoryPreviewSchema(db);
      await ensureHistoryArchiveSchema(db);
      for (const source of ["fresha", "second-fresha-account"])
        await sql(
          "INSERT INTO history_imports(id,owner_id,request_id,confirm_hash,commit_token,source,preview_id,preview_version,receipt_json,created_at) VALUES(?, 'owner', ?, 'fixture-hash', 'fixture-confirmation', ?, 'fixture-preview', 1, '{}', ?)",
          source,
          "fixture-request-" + source,
          source,
          timestamp,
        ).run();

      async function archive(
        id,
        {
          source = "fresha",
          reference = id,
          clientId = primary,
          reviewedClientId,
          line = "",
          status = "No Show",
          completion = "not_completed",
          date = "2025-01-01",
          start = 600,
        } = {},
      ) {
        await db.batch([
          sql(
            "INSERT OR IGNORE INTO history_archive_refs(source,ref_hash,reference,mode) VALUES(?,?,?,?)",
            source,
            reference,
            reference,
            line ? "service-line" : "appointment",
          ),
          sql(
            `INSERT INTO history_archive(
           id,import_id,source,ref_hash,line_key,client_id,evidence_hash,source_status,
           completion_state,date,start_minute,duration,record_json,imported_at
         ) VALUES(?,?,?,?,?,?,?,?,?,?,?,60,?,?)`,
            id,
            source,
            source,
            reference,
            line,
            clientId,
            "evidence-" + id,
            status,
            completion,
            date,
            start,
            JSON.stringify({ sourceClientLabel: "Fictional counted client" }),
            timestamp,
          ),
        ]);
        if (reviewedClientId)
          await sql(
            "INSERT INTO history_archive_client_links(archive_id,client_id,created_by,created_at) VALUES(?,?,'owner',?)",
            id,
            reviewedClientId,
            timestamp,
          ).run();
      }
      await archive("plain-aliased"); // Different client's native booking does not suppress this visit.
      await archive("service-line-a", {
        reference: "same-reference",
        line: "line:1",
        status: "No-Show",
      });
      await archive("service-line-b", {
        reference: "same-reference",
        line: "line:2",
        status: "NO_SHOW",
      });
      await archive("same-reference-other-source", {
        reference: "same-reference",
        source: "second-fresha-account",
        status: "Noshow",
      });
      await archive("reviewed-later", {
        clientId: null,
        reviewedClientId: primary,
        status: "  Ｎｏ＿Ｓｈｏｗ  ",
      });

      await archive("unknown-status", { status: null, completion: "unknown" });
      await archive("unlinked", { clientId: null });
      await archive("mixed-a", { reference: "mixed-visit", line: "line:1" });
      await archive("mixed-b", {
        reference: "mixed-visit",
        line: "line:2",
        status: "Cancelled",
      });
      await archive("mixed-unknown-a", {
        reference: "mixed-unknown",
        line: "line:1",
      });
      await archive("mixed-unknown-b", {
        reference: "mixed-unknown",
        line: "line:2",
        status: null,
        completion: "unknown",
      });
      await archive("overlapping-line", {
        reference: "overlapping-visit",
        line: "line:1",
        date: "2025-01-05",
        start: 630,
      });
      await archive("other-line-on-overlapping-visit", {
        reference: "overlapping-visit",
        line: "line:2",
        date: "2025-01-05",
        start: 720,
      });
      await archive("overlap-with-native-cancel", { date: "2025-01-06" });

      assert.deepEqual(await context(primary, "reception"), {
        staffAlert: "",
        noShowCount: 5,
      });
      assert.deepEqual(await context(second), {
        staffAlert: "",
        noShowCount: 1,
      });
      const corrected = expect(
        await editAppointment(mutable, { status: "done" }, "reception"),
        200,
      ).appointment;
      assert.equal((await context(primary)).noShowCount, 4);
      const noShowAgain = expect(
        await editAppointment(corrected, { status: "no_show" }),
        200,
      ).appointment;
      assert.equal((await context(primary)).noShowCount, 5);
      expect(
        await editAppointment(noShowAgain, { clientId: second }, "reception"),
        200,
      );
      assert.equal((await context(primary)).noShowCount, 4);
      assert.equal((await context(second, "reception")).noShowCount, 2);
    },
  );
});
