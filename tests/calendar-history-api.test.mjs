import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { Miniflare, Log, LogLevel, convertV4MiniflareOptions } from "miniflare";
import { loadCalendarHistory } from "../src/calendar-history.mjs";
import { readHistorySalonContext } from "../src/history-salon.mjs";
import { defaultWeek } from "../src/domain.mjs";
import { digest, token } from "../src/security.mjs";
import { TREATMENT_COLOURS } from "../src/treatment-colours.mjs";

function statements(input) {
  const out = [];
  let current = "";
  for (const line of input.split("\n")) {
    current += `${line}\n`;
    if (
      current.trim().startsWith("CREATE TRIGGER")
        ? !/^END;\s*$/.test(line)
        : !line.trimEnd().endsWith(";")
    )
      continue;
    out.push(current.trim());
    current = "";
  }
  assert.equal(current.trim(), "");
  return out;
}
const period = { from: "2026-10-04", to: "2026-10-04" };

test("Imported calendar projection uses real D1 source evidence, explicit mappings and role privacy", async (t) => {
  const origin = "https://calendar-history.example";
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
      bindings: { APP_ORIGIN: origin, APP_ENV: "test", EMAIL_ENABLED: "false" },
      d1Databases: { DB: "calendar-history" },
      log: new Log(LogLevel.ERROR),
    }),
  );
  t.after(() => mf.dispose());
  const db = await mf.getD1Database("DB");
  const sql = (query, ...args) => db.prepare(query).bind(...args);
  await db.batch(
    statements(await readFile("migrations/0001_core.sql", "utf8")).map((q) =>
      db.prepare(q),
    ),
  );
  await sql(
    "INSERT INTO users(id,email,name,password_hash,role,created_at) VALUES(?,?,?,?,?,?)",
    "owner",
    "fictional-owner@example.test",
    "Fictional Owner",
    "unused",
    "owner",
    "2026-10-25",
  ).run();

  await t.test(
    "empty initialized calendar does not manufacture resources or bookings",
    async () => {
      const result = await loadCalendarHistory(db, period, { role: "owner" });
      assert.deepEqual(result.appointments, []);
      assert.deepEqual(result.therapists, []);
      assert.equal(result.metadata.loadedRows, 0);
      for (const table of [
        "appointments",
        "booking_slots",
        "therapists",
        "services",
        "clients",
      ])
        assert.equal(
          (await db.prepare(`SELECT count(*) AS n FROM ${table}`).first()).n,
          0,
        );
    },
  );
  await sql(
    "INSERT INTO clients(id,name,phone,email,note,created_at,updated_at) VALUES(?,?,?,?,?,?,?)",
    "linked-client",
    "Fictional Current Client",
    "+381600001111",
    "fictional-client@example.test",
    "Private client note must never enter calendar history",
    "2026-10-25",
    "2026-10-25",
  ).run();
  for (const [id, name, active] of [
    ["mapped-therapist", "Renamed Current Therapist", 0],
    ["name-lookalike", "Original Therapist", 1],
    ["native-therapist", "Native Therapist", 1],
  ])
    await sql(
      "INSERT INTO therapists(id,name,active,weekly_json,created_at,updated_at) VALUES(?,?,?,?,?,?)",
      id,
      name,
      active,
      JSON.stringify(defaultWeek()),
      "2026-10-25",
      "2026-10-25",
    ).run();
  await sql(
    "INSERT INTO services(id,name,duration,price_cents,color,active,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",
    "mapped-service",
    "Renamed Current Treatment",
    60,
    999900,
    "#123456",
    0,
    "2026-10-25",
    "2026-10-25",
  ).run();
  await db
    .prepare(
      "INSERT INTO history_imports VALUES('import','owner','request','hash','commit','fresha','preview',1,'{}','2026-10-25')",
    )
    .run();
  const insert = async (
    id,
    {
      source = "fresha",
      date = period.from,
      start = 600,
      duration = 60,
      clientId = null,
      status = "New",
      completion = "unknown",
      record = {},
    } = {},
  ) => {
    await db.batch([
      sql(
        "INSERT INTO history_archive_refs VALUES(?,?,?,'appointment')",
        source,
        id,
        id,
      ),
      sql(
        "INSERT INTO history_archive VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        id,
        "import",
        source,
        id,
        "",
        clientId,
        `evidence-${id}`,
        status,
        completion,
        date,
        start,
        duration,
        JSON.stringify({
          sourceClientLabel: "Fictional Source Client",
          sourceTherapistLabel: "Original Therapist",
          sourceServiceLabel: "Original Treatment",
          sourceRoomLabel: "Original Room",
          requestState: "unknown",
          sourceNetSalesMinor: 470000,
          phone: "+381600002222",
          email: "source-private@example.test",
          note: "Source private note",
          raw: { netSales: "4700", secret: "private raw source" },
          ...record,
        }),
        "2026-10-25",
      ),
    ]);
  };
  await insert("unlinked");
  await insert("linked", {
    start: 660,
    clientId: "linked-client",
    status: "Confirmed",
    record: { requestState: "yes" },
  });
  await insert("cancelled", { start: 720, status: "Cancelled" });
  await insert("noshow", {
    start: 780,
    status: "No Show",
    record: { requestState: "no" },
  });
  await insert("started", { start: 840, status: "Started" });
  await insert("completed", {
    start: 900,
    status: "Completed",
    completion: "completed",
  });
  await insert("other-source", { source: "other-system", start: 960 });
  await insert("unknown-labels", {
    start: 1020,
    status: null,
    record: {
      sourceClientLabel: null,
      sourceTherapistLabel: null,
      sourceServiceLabel: null,
      sourceRoomLabel: null,
      requestState: "unexpected",
    },
  });
  await insert("different-duration", { start: 1080, duration: 90 });
  await insert("other-day", {
    date: "2026-10-05",
    record: { sourceServiceLabel: "🌿 Relaxing Aroma Oil 60min" },
  });

  await t.test(
    "source appointments appear on their day before catalogue or client linking; no name guessing",
    async () => {
      const result = await loadCalendarHistory(db, period, { role: "owner" });
      assert.equal(result.appointments.length, 9);
      assert.equal(result.metadata.loadedRows, 9);
      assert.equal(result.metadata.roomlessRows, 9);
      const unlinked = result.appointments.find(
        (a) => a.id === "history:unlinked",
      );
      assert.equal(unlinked.clientId, null);
      assert.equal(unlinked.clientName, "Fictional Source Client");
      assert.match(unlinked.therapistId, /^history:therapist:[a-f0-9]{64}$/);
      assert.notEqual(unlinked.therapistId, "name-lookalike");
      assert.equal(unlinked.roomId, null);
      assert.equal(unlinked.bed, null);
      assert.equal(unlinked.roomName, "Original Room");
      assert.equal(unlinked.requestState, "unknown");
      assert.equal(unlinked.color, "#a8863d");
      const other = result.appointments.find(
        (a) => a.id === "history:other-source",
      );
      assert.notEqual(other.therapistId, unlinked.therapistId);
      const tomorrow = await loadCalendarHistory(
        db,
        { from: "2026-10-05" },
        { role: "owner" },
      );
      assert.equal(tomorrow.appointments[0].therapistId, unlinked.therapistId);
      assert.equal(
        tomorrow.appointments[0].serviceName,
        "🌿 Relaxing Aroma Oil 60min",
      );
      assert.equal(
        tomorrow.appointments[0].color,
        TREATMENT_COLOURS.find(({ key }) => key === "aroma").color,
      );
      assert.deepEqual(
        tomorrow.appointments.map((a) => a.id),
        ["history:other-day"],
      );
      const unknown = result.appointments.find(
        (a) => a.id === "history:unknown-labels",
      );
      assert.equal(unknown.therapistName, "Unknown source therapist");
      assert.equal(unknown.serviceName, "Unknown source treatment");
      assert.equal(unknown.clientName, "Client name unavailable");
      assert.equal(unknown.roomName, null);
      assert.equal(unknown.requestState, "unknown");
      assert.equal(unknown.status, "unknown");
      assert.equal(unknown.sourceStatus, null);
      assert.ok(result.appointments.every((a) => a.imported && !a.readOnly));
      assert.ok(
        result.therapists.every(
          (r) => r.historyOnly && !r.active && r.kind === "therapist",
        ),
      );
    },
  );

  await t.test(
    "all original statuses stay visible including cancellation and no-show",
    async () => {
      const result = await loadCalendarHistory(db, period, { role: "owner" });
      const expected = {
        unlinked: ["booked", "New"],
        linked: ["confirmed", "Confirmed"],
        cancelled: ["cancelled", "Cancelled"],
        noshow: ["no_show", "No Show"],
        started: ["unknown", "Started"],
        completed: ["done", "Completed"],
      };
      for (const [id, statuses] of Object.entries(expected)) {
        const item = result.appointments.find((a) => a.id === `history:${id}`);
        assert.deepEqual([item.status, item.sourceStatus], statuses);
      }
    },
  );

  await t.test(
    "explicit mappings restore inactive therapist columns while preserving source snapshots",
    async () => {
      await db.batch([
        db.prepare(
          "INSERT INTO history_catalogue_links VALUES('therapist','fresha','original therapist',0,'mapped-therapist','owner','2026-10-25')",
        ),
        db.prepare(
          "INSERT INTO history_catalogue_links VALUES('service','fresha','original treatment',60,'mapped-service','owner','2026-10-25')",
        ),
      ]);
      const result = await loadCalendarHistory(db, period, { role: "owner" });
      const linked = result.appointments.find((a) => a.id === "history:linked");
      assert.equal(linked.therapistId, "mapped-therapist");
      assert.equal(linked.therapistName, "Original Therapist");
      assert.equal(linked.serviceId, "mapped-service");
      assert.equal(linked.serviceName, "Original Treatment");
      assert.equal(linked.color, "#123456");
      assert.deepEqual(
        result.therapists.find((r) => r.id === "mapped-therapist"),
        {
          id: "mapped-therapist",
          name: "Renamed Current Therapist",
          kind: "therapist",
          historyOnly: true,
          active: false,
        },
      );
      assert.equal(
        (
          await db
            .prepare(
              "SELECT active FROM therapists WHERE id='mapped-therapist'",
            )
            .first()
        ).active,
        0,
      );
      assert.match(
        result.appointments.find((a) => a.id === "history:different-duration")
          .serviceId,
        /^history:service:/,
      );
      assert.equal(
        result.appointments.find((a) => a.id === "history:different-duration")
          .color,
        "#a8863d",
      );
    },
  );

  await t.test(
    "server role projection omits identity and financial information before serialization",
    async () => {
      const owner = await loadCalendarHistory(db, period, { role: "owner" });
      const reception = await loadCalendarHistory(db, period, {
        role: "reception",
      });
      assert.deepEqual(reception, owner);
      assert.equal(
        owner.appointments.find((a) => a.id === "history:linked").clientName,
        "Fictional Current Client",
      );
      const therapist = await loadCalendarHistory(db, period, {
        role: "therapist",
      });
      const allowedKeys = [
        "id",
        "imported",
        "readOnly",
        "source",
        "date",
        "start",
        "duration",
        "status",
        "statusLabel",
        "sourceStatus",
        "therapistId",
        "therapistName",
        "serviceId",
        "serviceName",
        "roomId",
        "bed",
        "roomName",
        "requestState",
        "color",
      ].sort();
      for (const row of therapist.appointments) {
        assert.deepEqual(Object.keys(row).sort(), allowedKeys);
        assert.equal(row.readOnly, true);
      }
      assert.doesNotMatch(
        JSON.stringify(therapist),
        /Fictional (Source|Current) Client|linked-client|@example|38160000|Private|private|470000|999900/,
      );
      assert.doesNotMatch(
        JSON.stringify(owner),
        /source-private|client@example|38160000|[Pp]rivate|470000|999900|netSales|netCents|grossCents/,
      );
      assert.equal(
        therapist.appointments.find((a) => a.id === "history:linked")
          .requestState,
        "yes",
      );
      assert.equal(
        therapist.appointments.find((a) => a.id === "history:noshow")
          .requestState,
        "no",
      );
    },
  );

  const sessions = {};
  await t.test(
    "authenticated Worker calendar API includes history and enforces the same role boundary",
    async () => {
      const url = `${origin}/api/appointments?from=${period.from}&to=${period.to}`;
      assert.equal((await mf.dispatchFetch(url)).status, 401);
      const bodies = {};
      for (const role of ["owner", "reception", "therapist"]) {
        const raw = token(),
          csrf = token();
        sessions[role] = {
          cookie: `__Host-rei_session=${raw}`,
          "x-csrf-token": csrf,
          origin,
        };
        if (role !== "owner")
          await sql(
            "INSERT INTO users(id,email,name,password_hash,role,therapist_id,created_at) VALUES(?,?,?,?,?,?,?)",
            role,
            `${role}@example.test`,
            `Fictional ${role}`,
            "unused",
            role,
            role === "therapist" ? "native-therapist" : null,
            "2026-10-25",
          ).run();
        await sql(
          "INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at) VALUES(?,?,?,?,?)",
          digest(raw),
          role,
          csrf,
          Date.now() + 3600000,
          "2026-10-25",
        ).run();
        const response = await mf.dispatchFetch(url, {
          headers: { cookie: `__Host-rei_session=${raw}` },
        });
        bodies[role] = await response.json();
        if (role === "reception") {
          assert.equal(response.status, 403, JSON.stringify(bodies[role]));
          continue;
        }
        assert.equal(response.status, 200, JSON.stringify(bodies[role]));
        assert.deepEqual(bodies[role].appointments, []);
        assert.equal(bodies[role].history.appointments.length, 9);
        assert.deepEqual(
          bodies[role].history,
          await loadCalendarHistory(db, period, { role }),
        );
      }
      assert.doesNotMatch(
        JSON.stringify(bodies.therapist),
        /Fictional (Source|Current) Client|linked-client|@example|38160000|[Pp]rivate|netCents|grossCents|sourceNetSales/,
      );
      // Reception's day is a coming one; earlier days are open to the owner.
      const coming = { from: "2035-10-06", to: "2035-10-06" };
      await insert("coming", { date: coming.from, clientId: "linked-client" });
      const response = await mf.dispatchFetch(
        `${origin}/api/appointments?from=${coming.from}&to=${coming.to}`,
        { headers: { cookie: sessions.reception.cookie } },
      );
      const day = await response.json();
      assert.equal(response.status, 200, JSON.stringify(day));
      assert.deepEqual(
        day.history,
        await loadCalendarHistory(db, coming, { role: "reception" }),
      );
      const [booking] = day.history.appointments;
      assert.equal(booking.id, "history:coming");
      assert.equal(booking.clientName, "Fictional Current Client");
      assert.doesNotMatch(
        JSON.stringify(day.history),
        /netCents|grossCents|sourceNetSales/,
      );
    },
  );

  await t.test(
    "later reviewed client links appear without modifying archived evidence or scheduling tables",
    async () => {
      const before = (
        await db.prepare("SELECT * FROM history_archive ORDER BY id").all()
      ).results;
      await db
        .prepare(
          "INSERT INTO history_archive_client_links(archive_id,client_id,created_by,created_at) VALUES('unlinked','linked-client','owner','2026-10-25')",
        )
        .run();
      const result = await loadCalendarHistory(db, period, { role: "owner" });
      const unlinked = result.appointments.find(
        (a) => a.id === "history:unlinked",
      );
      assert.equal(unlinked.clientId, "linked-client");
      assert.equal(unlinked.clientName, "Fictional Current Client");
      assert.deepEqual(
        (await db.prepare("SELECT * FROM history_archive ORDER BY id").all())
          .results,
        before,
      );
      assert.equal(
        (await db.prepare("SELECT count(*) AS n FROM appointments").first()).n,
        0,
      );
      assert.equal(
        (await db.prepare("SELECT count(*) AS n FROM booking_slots").first()).n,
        0,
      );
      await assert.rejects(
        db
          .prepare(
            "UPDATE history_archive SET source_status='Changed' WHERE id='unlinked'",
          )
          .run(),
        /history_archive_immutable/,
      );
    },
  );

  await t.test(
    "an overlapping native booking does not erase distinct imported evidence or reserve extra slots",
    async () => {
      await sql(
        `INSERT INTO appointments(id,client_id,therapist_id,service_id,service_name,date,start_minute,duration,room_id,bed,status,gross_cents,net_cents,created_at,updated_at,updated_by,mutation_id)
       VALUES('native','linked-client','native-therapist','mapped-service','Native treatment',?,600,60,'r1',0,'done',10000,10000,'2026-10-25','2026-10-25','owner','mutation')`,
        period.from,
      ).run();
      const before = (
        await db.prepare("SELECT * FROM booking_slots ORDER BY minute").all()
      ).results;
      const result = await loadCalendarHistory(db, period, { role: "owner" });
      assert.equal(result.appointments.length, 9);
      assert.ok(result.appointments.some((a) => a.id === "history:unlinked"));
      assert.deepEqual(
        (await db.prepare("SELECT * FROM booking_slots ORDER BY minute").all())
          .results,
        before,
      );
    },
  );

  await t.test(
    "range and roles are validated; names, links and records come from one moment",
    async () => {
      for (const range of [
        { from: "2026-02-30" },
        { from: "2026-10-02", to: "2026-10-01" },
        { from: "2026-10-01", to: "2026-11-01" },
      ])
        await assert.rejects(
          loadCalendarHistory(db, range, { role: "owner" }),
          (e) => e.status === 400,
        );
      await assert.rejects(
        loadCalendarHistory({}, period, { role: "untrusted" }),
        (e) => e.status === 403,
      );
      assert.equal(
        (
          await loadCalendarHistory(
            db,
            { from: "2026-10-01", to: "2026-10-31" },
            { role: "owner" },
          )
        ).appointments.length,
        10,
      );
      const reads = [];
      const watched = {
        prepare(query) {
          const statement = db.prepare(query);
          return {
            query,
            bind(...args) {
              return { query, statement: statement.bind(...args) };
            },
            statement,
          };
        },
        async batch(items) {
          reads.push(items.map((item) => item.query).join(";"));
          return db.batch(items.map((item) => item.statement));
        },
      };
      // One batch is one transaction, so a change by someone else is seen by
      // all of it or by none of it.
      await loadCalendarHistory(watched, period, { role: "owner" });
      assert.deepEqual(
        [
          /FROM history_catalogue_links ORDER BY/,
          /history_appointments_effective h/,
          /SELECT id,name FROM therapists/,
          /SELECT id,color FROM services/,
        ].map((part) => reads.findIndex((read) => part.test(read))),
        Array(4).fill(reads.length - 1),
      );
    },
  );

  await t.test(
    "too many records produce an explicit error rather than a partial empty-looking calendar",
    async () => {
      await readHistorySalonContext(db);
      await db.batch([
        db.prepare(
          "WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<5001) INSERT INTO history_archive_refs SELECT 'capacity',CAST(x AS TEXT),CAST(x AS TEXT),'appointment' FROM n",
        ),
        db.prepare(
          `INSERT INTO history_archive SELECT 'capacity-'||ref_hash,'import',source,ref_hash,'',NULL,'evidence',NULL,'unknown','2030-01-01',600,60,'{}','2026-10-25' FROM history_archive_refs WHERE source='capacity'`,
        ),
      ]);
      await assert.rejects(
        loadCalendarHistory(db, { from: "2030-01-01" }, { role: "owner" }),
        (e) => e.status === 422 && /5,000/.test(e.message),
      );
      assert.equal(
        (
          await db
            .prepare(
              "SELECT count(*) AS n FROM history_archive WHERE source='capacity'",
            )
            .first()
        ).n,
        5001,
      );
    },
  );

  await t.test(
    "edits update the calendar, client history and reports while retaining source evidence",
    async () => {
      await sql(
        "INSERT INTO clients(id,name,created_at,updated_at) VALUES('corrected-client','Corrected Client','2026-10-25','2026-10-25')",
      ).run();
      await sql(
        "INSERT INTO services(id,name,duration,price_cents,color,active,created_at,updated_at) VALUES('corrected-service','Corrected Treatment',45,700000,'#386659',1,'2026-10-25','2026-10-25')",
      ).run();
      const request = (role, path, body) =>
        mf.dispatchFetch(origin + path, {
          method: body ? "PATCH" : "GET",
          headers: {
            ...sessions[role],
            ...(body ? { "content-type": "application/json" } : {}),
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        });
      const get = async (role, path) => {
        const response = await request(role, path);
        const body = await response.json();
        assert.equal(response.status, 200, JSON.stringify(body));
        return body;
      };
      const editPath = "/api/history/appointments/linked";
      assert.equal((await request("therapist", editPath)).status, 403);
      assert.equal((await request("signed-out", editPath)).status, 401);
      const original = await get("owner", editPath);
      assert.equal(original.values.note, "Source private note");
      assert.equal(original.values.statusLabel, "Confirmed");
      const before = await sql(
        "SELECT * FROM history_archive_effective WHERE id='linked'",
      ).first();
      const nativeBefore = await sql("SELECT * FROM appointments").all();
      const slotsBefore = await sql("SELECT * FROM booking_slots").all();
      const oldClient = await get(
        "owner",
        "/api/clients/linked-client/history",
      );

      const updatedDate = "2026-10-06";
      const changes = {
        date: updatedDate,
        start: 805,
        duration: 45,
        status: "no_show",
        clientId: "corrected-client",
        therapistId: "native-therapist",
        serviceId: "corrected-service",
        roomId: "r1",
        bed: 1,
        requestState: "no",
        note: "Corrected private note",
      };
      const edit = { version: original.version, changes };
      for (const role of ["reception", "therapist"])
        assert.equal((await request(role, editPath, edit)).status, 403);
      assert.equal((await request("reception", editPath)).status, 403);
      assert.equal(
        (
          await request("owner", editPath, {
            ...edit,
            changes: { ...changes, bed: 5 },
          })
        ).status,
        400,
      );
      const response = await request("owner", editPath, edit);
      const result = await response.json();
      assert.equal(response.status, 200, JSON.stringify(result));
      assert.equal(result.date, updatedDate);
      assert.notEqual(result.version, original.version);
      assert.equal((await request("owner", editPath, edit)).status, 409);
      assert.equal((await get("owner", editPath)).values.note, changes.note);

      const oldDay = await loadCalendarHistory(db, period, { role: "owner" });
      assert.ok(
        !oldDay.appointments.some((item) => item.id === "history:linked"),
      );
      const newDay = await loadCalendarHistory(
        db,
        { from: updatedDate },
        { role: "owner" },
      );
      const [item] = newDay.appointments;
      assert.equal(item.id, "history:linked");
      assert.equal(item.sourceStatus, "Confirmed");
      assert.equal(item.status, "no_show");
      assert.equal(item.statusLabel, "No Show");
      assert.equal(item.start, changes.start);
      assert.equal(item.duration, changes.duration);
      assert.equal(item.clientName, "Corrected Client");
      assert.equal(item.therapistId, changes.therapistId);
      assert.equal(item.serviceName, "Corrected Treatment");
      assert.equal(item.roomId, changes.roomId);
      assert.equal(item.bed, changes.bed);
      assert.equal(newDay.metadata.roomlessRows, 0);
      assert.doesNotMatch(JSON.stringify(item), /Corrected private note/);
      const therapistDay = await loadCalendarHistory(
        db,
        { from: updatedDate },
        { role: "therapist" },
      );
      assert.doesNotMatch(
        JSON.stringify(therapistDay),
        /Corrected Client|corrected-client|Corrected private note/,
      );

      const history = await get(
        "owner",
        "/api/clients/corrected-client/history",
      );
      assert.equal(history.total, 1);
      assert.equal(history.visitCount, 0);
      assert.deepEqual(history.statusCounts, [{ status: "No Show", count: 1 }]);
      assert.equal(history.rows[0].sourceStatus, "Confirmed");
      assert.equal(history.rows[0].record.sourceRoomLabel, "Original Room");
      assert.equal(
        (await get("owner", "/api/clients/linked-client/history")).total,
        oldClient.total - 1,
      );
      assert.equal(
        (
          await get(
            "reception",
            "/api/clients/corrected-client/calendar-context",
          )
        ).noShowCount,
        1,
      );

      const report = await get(
        "owner",
        `/api/reports/appointments?preset=custom&from=${updatedDate}&to=${updatedDate}&source=history`,
      );
      assert.equal(report.details.length, 1);
      assert.equal(report.details[0].status, "no_show");
      assert.equal(report.details[0].sourceStatus, "Confirmed");
      assert.equal(report.details[0].therapist, "Native Therapist");
      assert.equal(report.details[0].treatment, "Corrected Treatment");
      assert.equal(report.details[0].included, false);
      assert.deepEqual(
        await sql(
          "SELECT * FROM history_archive_effective WHERE id='linked'",
        ).first(),
        before,
      );
      assert.deepEqual(
        (await sql("SELECT * FROM appointments").all()).results,
        nativeBefore.results,
      );
      assert.deepEqual(
        (await sql("SELECT * FROM booking_slots").all()).results,
        slotsBefore.results,
      );
      const ledger = await sql(
        "SELECT actor_id,entity_id FROM audit_log WHERE entity='history_appointment'",
      ).all();
      assert.deepEqual(ledger.results, [
        { actor_id: "owner", entity_id: "linked" },
      ]);
    },
  );

  await t.test(
    "Owner corrects imported pricing without changing source evidence or native revenue",
    async () => {
      const date = "2026-09-01";
      const id = "imported-price";
      await insert(id, {
        date,
        status: "Completed",
        completion: "completed",
        record: {
          currency: "RSD",
          interpretation: { money: { minorUnitDigits: 2 } },
        },
      });
      const path = `/api/history/appointments/${id}`;
      const request = async (role, route, body, status = 200) => {
        const response = await mf.dispatchFetch(origin + route, {
          method: body ? "PATCH" : "GET",
          headers: {
            ...sessions[role],
            ...(body ? { "content-type": "application/json" } : {}),
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        });
        const result = await response.json();
        assert.equal(response.status, status, JSON.stringify(result));
        return result;
      };
      const original = await request("owner", path);
      assert.equal(original.values.grossCents, null);
      assert.equal(original.values.netCents, 470000);
      const change = {
        version: original.version,
        changes: { grossCents: 500000, netCents: 420000 },
      };
      await request(
        "owner",
        path,
        { ...change, changes: { grossCents: 400000 } },
        400,
      );
      const saved = await request("owner", path, change);
      await request("owner", path, change, 409);
      const amended = await request("owner", path);
      assert.equal(amended.values.grossCents, 500000);
      assert.equal(amended.values.netCents, 420000);

      const reportPath = `/api/reports/appointments?preset=custom&from=${date}&to=${date}&source=history`;
      const report = await request("owner", reportPath);
      assert.equal(report.details[0].grossCents, 500000);
      assert.equal(report.details[0].netCents, 420000);
      assert.equal(report.details[0].moneyBasis, "owner-corrected");
      assert.equal(report.totals.sourceNetSales[0].amountMinor, 420000);
      assert.equal(report.totals.revenueCents, 0);
      assert.equal(report.totals.totalBonusCents, 0);
      assert.equal(report.totals.unavailableFullPriceRows, 0);
      assert.equal(
        (
          await sql(
            "SELECT json_extract(record_json,'$.sourceNetSalesMinor') AS amount FROM history_archive WHERE id=?",
            id,
          ).first()
        ).amount,
        470000,
      );

      await request("owner", path, {
        version: saved.version,
        changes: { grossCents: null, netCents: null },
      });
      const reverted = await request("owner", path);
      assert.equal(reverted.values.grossCents, null);
      assert.equal(reverted.values.netCents, 470000);
      const sourceReport = await request("owner", reportPath);
      assert.equal(sourceReport.details[0].moneyBasis, "source");
      assert.equal(sourceReport.totals.sourceNetSales[0].amountMinor, 470000);

      // Reception changes a coming appointment, but neither sees nor sets its
      // price, and cannot move it to a day that is closed to it.
      const coming = "/api/history/appointments/coming";
      const { version, values } = await request("reception", coming);
      assert.equal(Object.hasOwn(values, "grossCents"), false);
      assert.equal(Object.hasOwn(values, "netCents"), false);
      await request("reception", coming, { ...change, version }, 403);
      const priced = await request("owner", coming, { ...change, version });
      const move = (day) => ({
        version: priced.version,
        changes: { date: day, note: "Corrected by reception" },
      });
      await request("reception", coming, move("2026-09-01"), 403);
      const moved = await request("reception", coming, move("2035-10-07"));
      assert.equal(moved.date, "2035-10-07");
      assert.equal((await request("owner", coming)).values.netCents, 420000);
    },
  );
});
