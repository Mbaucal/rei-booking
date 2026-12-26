import test from "node:test";
import assert from "node:assert/strict";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Miniflare, Log, LogLevel, convertV4MiniflareOptions } from "miniflare";
import { hashPassword } from "../src/security.mjs";
import { defaultWeek } from "../src/domain.mjs";
import { belgradeToday } from "../src/reports.mjs";
import { prepareOwnerConsole } from "../scripts/owner-console.mjs";

const ORIGIN = "https://rei-test.example";
const PASSWORD = "Fictional-test-password-2026";
function statements(sql) {
  const out = [];
  let current = "";
  for (const line of sql.split("\n")) {
    current += line + "\n";
    const trimmed = current.trim();
    if (
      trimmed.startsWith("CREATE TRIGGER")
        ? !/^END;\s*$/.test(line)
        : !line.trimEnd().endsWith(";")
    )
      continue;
    if (trimmed) out.push(trimmed);
    current = "";
  }
  assert.equal(
    current.trim(),
    "",
    "Migration contains an unterminated statement",
  );
  return out;
}
test("real Worker + D1: authenticated booking workflow, privacy and persistence", async (t) => {
  const persist = await mkdtemp(join(tmpdir(), "rei-d1-"));
  const options = convertV4MiniflareOptions({
    modules: [
      "worker.mjs",
      "massage-packages.mjs",
      "massage-package-schema.mjs",
      "account-access.mjs",
      "account-access-schema.mjs",
      "database-setup.mjs",
      "report-access.mjs",
      "report-access-schema.mjs",
      "tags.mjs",
      "tag-schema.mjs",
      "client-calendar-context.mjs",
      "client-staff-alert-schema.mjs",
      "reception-today.mjs",
      "report-data.mjs",
      "treatment-colours.mjs",
      "history-preview.mjs",
      "history-salon.mjs",
      "history-linking.mjs",
      "calendar-history.mjs",
      "history-identity-schema.mjs",
      "history-salon-schema.mjs",
      "history-reports.mjs",
      "history-archive.mjs",
      "history-bulk.mjs",
      "history-bulk-schema.mjs",
      "history-archive-schema.mjs",
      "history-source-details.mjs",
      "history-revision-schema.mjs",
      "history-appointment-correction-schema.mjs",
      "history-appointment-corrections.mjs",
      "voucher-sales-import.mjs",
      "voucher-sales-report.mjs",
      "history-preview-schema.mjs",
      "history-normalize.mjs",
      "history-import-plan.mjs",
      "calendar-blocks.mjs",
      "calendar-corrections.mjs",
      "calendar-corrections-schema.mjs",
      "calendar-block-schema.mjs",
      "client-contacts.mjs",
      "client-bulk.mjs",
      "client-bulk-schema.mjs",
      "client-transfer.mjs",
      "client-transfer-schema.mjs",
      "client-csv.mjs",
      "monthly-schema.mjs",
      "monthly-periods.mjs",
      "monthly-email.mjs",
      "monthly-reports.mjs",
      "photos.mjs",
      "photo-schema.mjs",
      "photo-codec.mjs",
      "security.mjs",
      "domain.mjs",
      "reports.mjs",
      "report-schema.mjs",
      "bonus-rules.mjs",
      "sales.mjs",
      "sales-schema.mjs",
      "redemption-schema.mjs",
      "voucher-redemption.mjs",
      "voucher-changes.mjs",
      "voucher-change-schema.mjs",
      "voucher-render.mjs",
      "voucher-gift-link.mjs",
      "voucher-code-sequence.mjs",
      "voucher-email.mjs",
    ].map((f) => ({
      type: "ESModule",
      path: resolve("src", f),
    })),
    modulesRoot: resolve("src"),
    compatibilityDate: "2026-09-22",
    compatibilityFlags: ["nodejs_compat"],
    bindings: { APP_ORIGIN: ORIGIN, APP_ENV: "test" },
    d1Databases: { DB: "rei-integration" },
    log: new Log(LogLevel.ERROR),
  });
  options.resourcePersistencePath = persist;
  let mf = new Miniflare(options);
  t.after(async () => {
    await mf.dispose();
    await rm(persist, { recursive: true, force: true });
  });
  let db = await mf.getD1Database("DB");
  for (const sql of statements(
    await readFile("migrations/0001_core.sql", "utf8"),
  ))
    await db.prepare(sql).run();
  const hash = await hashPassword(PASSWORD),
    ts = new Date().toISOString();
  await db
    .prepare(
      "INSERT INTO users(id,email,name,password_hash,role,created_at) VALUES(?,?,?,?,?,?)",
    )
    .bind("owner", "owner@example.test", "Test owner", hash, "owner", ts)
    .run();
  async function request(
    path,
    session = null,
    method = "GET",
    body = undefined,
    extra = {},
  ) {
    const response = await mf.dispatchFetch(ORIGIN + "/api" + path, {
      method,
      headers: {
        origin: ORIGIN,
        ...(session
          ? { cookie: session.cookie, "x-csrf-token": session.csrf }
          : {}),
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
        ...extra,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return {
      status: response.status,
      headers: response.headers,
      data: await response.json(),
    };
  }
  async function login(mail) {
    const r = await request("/login", null, "POST", {
      email: mail,
      password: PASSWORD,
    });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    return {
      cookie: r.headers.get("set-cookie").split(";")[0],
      csrf: r.data.csrf,
    };
  }
  async function create(path, body, session = owner) {
    const r = await request(path, session, "POST", body);
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data;
  }
  const owner = await login("owner@example.test");
  let therapistIds = [],
    serviceId,
    clientId,
    first;
  const DATE = "2030-01-08";
  const makeBooking = (extra = {}) => ({
    date: DATE,
    start: 600,
    duration: 60,
    therapistId: therapistIds[0],
    serviceId,
    roomId: "r1",
    bed: 0,
    status: "booked",
    clientId,
    requestedTherapistId: therapistIds[0],
    note: "Private booking note",
    ...extra,
  });

  await t.test("sign-in, origin and CSRF protect all mutations", async () => {
    assert.equal((await request("/catalogue")).status, 401);
    assert.equal(
      (
        await request(
          "/clients",
          owner,
          "POST",
          { name: "Denied" },
          { origin: "https://other.example" },
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await request(
          "/clients",
          owner,
          "POST",
          { name: "Denied" },
          { "x-csrf-token": "wrong" },
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await request("/login", null, "POST", {
          email: "owner@example.test",
          password: "incorrect",
        })
      ).status,
      401,
    );
    const session = await request("/session", owner);
    assert.equal(session.data.user.role, "owner");
    assert.equal("password_hash" in session.data.user, false);
    const r = await request("/login", null, "POST", {
      email: "owner@example.test",
      password: PASSWORD,
    });
    assert.match(
      r.headers.get("set-cookie"),
      /^__Host-rei_session=.+HttpOnly; SameSite=Strict.+Secure$/,
    );
  });
  await t.test(
    "persistent entities, deduplicated contacts and version checks",
    async () => {
      for (const name of ["Test Dao", "Test Niya", "Test Sarah"])
        therapistIds.push(
          (
            await create("/therapists", {
              name,
              fullName: name + " Private",
              note: "Private HR note",
              weekly: defaultWeek(),
            })
          ).id,
        );
      serviceId = (
        await create("/services", {
          name: "Test Thai Massage",
          duration: 60,
          priceCents: 470000,
          color: "#4f8a78",
        })
      ).id;
      clientId = (
        await create("/clients", {
          name: "Test Client Private",
          phone: "060 123 4567",
          email: "person@example.test",
          note: "Private client note",
        })
      ).id;
      assert.equal(
        (
          await request("/clients", owner, "POST", {
            name: "Duplicate",
            phone: "+381601234567",
          })
        ).status,
        409,
      );
      assert.equal(
        (
          await request("/clients", owner, "POST", {
            name: "Duplicate",
            email: "PERSON@example.test",
          })
        ).status,
        409,
      );
      assert.equal(
        (
          await request("/clients/" + clientId, owner, "PUT", {
            name: "Test Client Private",
            phone: "060 123 4567",
            email: "person@example.test",
            note: "Private client note",
            version: 1,
          })
        ).status,
        200,
      );
      assert.equal(
        (
          await request("/clients/" + clientId, owner, "PUT", {
            name: "Stale edit",
            version: 1,
          })
        ).status,
        409,
      );
      assert.equal(
        (await request("/clients/" + clientId, owner)).data.client.name,
        "Test Client Private",
      );
      assert.equal(
        (await request("/clients?q=0601234567", owner)).data.clients[0].id,
        clientId,
      );
    },
  );
  await t.test(
    "two tables work; overlapping therapists/tables and off-grid times fail",
    async () => {
      first = (await create("/appointments", makeBooking())).appointment;
      await create(
        "/appointments",
        makeBooking({ therapistId: therapistIds[1], bed: 1 }),
      );
      assert.equal(
        (
          await request(
            "/appointments",
            owner,
            "POST",
            makeBooking({ therapistId: therapistIds[2] }),
          )
        ).status,
        409,
      );
      assert.equal(
        (
          await request(
            "/appointments",
            owner,
            "POST",
            makeBooking({ roomId: "r2", bed: 0 }),
          )
        ).status,
        409,
      );
      assert.equal(
        (
          await request(
            "/appointments",
            owner,
            "POST",
            makeBooking({ start: 662 }),
          )
        ).status,
        400,
      );
      assert.equal(
        (
          await request(
            "/appointments",
            owner,
            "POST",
            makeBooking({ start: 660, roomId: "r3", bed: 1 }),
          )
        ).status,
        400,
      );
      await create(
        "/appointments",
        makeBooking({ start: 660, clientId: null, requestedTherapistId: null }),
      );
      assert.equal(
        (
          await db
            .prepare(
              "SELECT count(*) AS n FROM booking_slots WHERE appointment_id=?",
            )
            .bind(first.id)
            .first()
        ).n,
        12,
      );
    },
  );
  await t.test("parallel collision has exactly one winner", async () => {
    // Either therapist can win. Keep this race off the date used by move tests:
    // their 12:05–13:05 appointment otherwise overlaps this 13:00 booking.
    const collisionDate = "2030-01-09";
    const replies = await Promise.all([
      request(
        "/appointments",
        owner,
        "POST",
        makeBooking({
          date: collisionDate,
          start: 780,
          therapistId: therapistIds[1],
        }),
      ),
      request(
        "/appointments",
        owner,
        "POST",
        makeBooking({
          date: collisionDate,
          start: 780,
          therapistId: therapistIds[2],
        }),
      ),
    ]);
    assert.deepEqual(replies.map((r) => r.status).sort(), [201, 409]);
    const winner = replies.find((r) => r.status === 201).data.appointment;
    const persisted = (
      await request("/appointments?from=" + collisionDate, owner)
    ).data.appointments;
    assert.deepEqual(
      persisted.map((a) => a.id),
      [winner.id],
    );
    assert.equal(
      (
        await db
          .prepare("SELECT count(*) AS n FROM booking_slots WHERE date=?")
          .bind(collisionDate)
          .first()
      ).n,
      12,
    );
  });
  await t.test(
    "failed moves roll back slots; successful moves preserve creation and request",
    async () => {
      assert.equal(
        (
          await request("/appointments/" + first.id, owner, "PUT", {
            ...first,
            start: 660,
          })
        ).status,
        409,
      );
      assert.equal(
        (
          await db
            .prepare("SELECT start_minute FROM appointments WHERE id=?")
            .bind(first.id)
            .first()
        ).start_minute,
        600,
      );
      assert.equal(
        (
          await db
            .prepare(
              "SELECT min(minute) AS m FROM booking_slots WHERE appointment_id=?",
            )
            .bind(first.id)
            .first()
        ).m,
        600,
      );
      const moved = await request("/appointments/" + first.id, owner, "PUT", {
        ...first,
        start: 725,
        therapistId: therapistIds[2],
        roomId: "r2",
      });
      assert.equal(moved.status, 200, JSON.stringify(moved.data));
      assert.equal(moved.data.appointment.createdAt, first.createdAt);
      assert.equal(
        moved.data.appointment.requestedTherapistId,
        therapistIds[0],
      );
      assert.equal(
        (
          await request("/appointments/" + first.id, owner, "PUT", {
            ...first,
            start: 900,
          })
        ).status,
        409,
      );
      first = moved.data.appointment;
    },
  );
  await t.test(
    "new client + appointment is atomic; cancellations free the table",
    async () => {
      const before = (
        await db.prepare("SELECT count(*) AS n FROM clients").first()
      ).n;
      const failed = await request(
        "/appointments",
        owner,
        "POST",
        makeBooking({
          start: 660,
          clientId: null,
          newClient: { name: "Must roll back" },
        }),
      );
      assert.equal(failed.status, 409);
      assert.equal(
        (await db.prepare("SELECT count(*) AS n FROM clients").first()).n,
        before,
      );
      const made = (
        await create(
          "/appointments",
          makeBooking({
            start: 900,
            clientId: null,
            newClient: { name: "New walk-in customer" },
          }),
        )
      ).appointment;
      assert.ok(made.clientId);
      assert.equal(made.clientName, "New walk-in customer");
      const cancelled = await request(
        "/appointments/" + made.id,
        owner,
        "PUT",
        { ...made, status: "cancelled" },
      );
      assert.equal(cancelled.status, 200);
      assert.ok(cancelled.data.appointment.cancelledAt);
      const taken = (await create("/appointments", makeBooking({ start: 900 })))
        .appointment;

      // A booking cancelled by mistake can come back while its time is free.
      const restore = () =>
        request("/appointments/" + made.id, owner, "PUT", {
          ...cancelled.data.appointment,
          status: "booked",
        });
      const summary = async () =>
        (await request("/clients/" + made.clientId, owner)).data
          .appointmentSummary;
      assert.equal((await restore()).status, 409);
      assert.deepEqual(await summary(), {
        total: 1,
        completed: 0,
        cancelled: 1,
        noShow: 0,
      });
      assert.equal(
        (
          await request("/appointments/" + taken.id, owner, "PUT", {
            ...taken,
            status: "no_show",
          })
        ).status,
        200,
      );
      const restored = await restore();
      assert.equal(restored.status, 200);
      assert.equal(restored.data.appointment.status, "booked");
      assert.equal(restored.data.appointment.cancelledAt, null);
      assert.deepEqual(await summary(), {
        total: 1,
        completed: 0,
        cancelled: 0,
        noShow: 0,
      });
    },
  );
  await t.test(
    "working hours/time off reject bookings and conflicting availability changes",
    async () => {
      const id = (
        await create("/therapists", {
          name: "Test Limited",
          weekly: defaultWeek(),
          timeOff: [DATE],
        })
      ).id;
      assert.equal(
        (
          await request(
            "/appointments",
            owner,
            "POST",
            makeBooking({ start: 1000, therapistId: id }),
          )
        ).status,
        409,
      );
      assert.equal(
        (
          await request("/therapists/" + therapistIds[0], owner, "PUT", {
            name: "Test Dao",
            weekly: defaultWeek(),
            timeOff: [DATE],
            version: 1,
          })
        ).status,
        409,
      );
      const week = defaultWeek();
      week.forEach((d) => (d.start = 720));
      const late = (
        await create("/therapists", { name: "Test Late", weekly: week })
      ).id;
      assert.equal(
        (
          await request(
            "/appointments",
            owner,
            "POST",
            makeBooking({ therapistId: late, roomId: "r3" }),
          )
        ).status,
        409,
      );
    },
  );
  await t.test(
    "service edits do not rewrite appointment price and name snapshots",
    async () => {
      const r = await request("/services/" + serviceId, owner, "PUT", {
        name: "Changed menu",
        duration: 60,
        priceCents: 590000,
        color: "#ffaaaa",
        version: 1,
      });
      assert.equal(r.status, 200);
      const record = (
        await request("/appointments?from=" + DATE, owner)
      ).data.appointments.find((a) => a.id === first.id);
      assert.equal(record.grossCents, 470000);
      assert.equal(record.serviceName, "Test Thai Massage");
    },
  );
  let reception, therapistSession, receptionId;
  await t.test(
    "role projections omit client PII and financial data at API boundary",
    async () => {
      for (const [id, role, tid] of [
        ["reception", "reception", null],
        ["therapist", "therapist", therapistIds[0]],
      ])
        await db
          .prepare(
            "INSERT INTO users(id,email,name,password_hash,role,therapist_id,created_at) VALUES(?,?,?,?,?,?,?)",
          )
          .bind(id, id + "@example.test", "Test " + role, hash, role, tid, ts)
          .run();
      receptionId = "reception";
      reception = await login("reception@example.test");
      therapistSession = await login("therapist@example.test");
      const r = await request("/appointments?from=" + DATE, therapistSession);
      assert.ok(r.data.appointments.length >= 4);
      for (const a of r.data.appointments) {
        for (const key of [
          "clientId",
          "clientName",
          "note",
          "grossCents",
          "netCents",
          "createdAt",
        ])
          assert.equal(key in a, false, key);
      }
      assert.ok(r.data.appointments.some((a) => a.requestedTherapistId));
      assert.doesNotMatch(
        JSON.stringify(r.data),
        /Test Client Private|Private booking note|person@example/,
      );
      assert.equal((await request("/clients", therapistSession)).status, 403);
      assert.equal(
        (await request("/clients/" + clientId, therapistSession)).status,
        403,
      );
      assert.equal(
        (
          await request(
            "/appointments",
            therapistSession,
            "POST",
            makeBooking({ start: 1020 }),
          )
        ).status,
        403,
      );
      for (const session of [reception, therapistSession]) {
        for (const path of [
          "/reports/appointments?preset=last7",
          "/reports/appointments.csv?preset=last7",
        ])
          assert.equal((await request(path, session)).status, 403);
        const bonusCatalogue = (await request("/catalogue", session)).data;
        assert.ok(bonusCatalogue.therapists.every((t) => !("bonus" in t)));
        const catalogue = (await request("/catalogue", session)).data;
        assert.equal(
          "priceCents" in catalogue.services[0],
          session === reception,
        );
        assert.doesNotMatch(
          JSON.stringify(catalogue),
          /Private HR note|fullName|"email"/,
        );
        assert.equal((await request("/audit", session)).status, 403);
        assert.equal((await request("/users", session)).status, 403);
      }
      const receptionData = (
        await request("/appointments?from=" + DATE, reception)
      ).data;
      assert.ok(receptionData.appointments.some((a) => a.clientName));
      assert.equal(receptionData.appointments[0].grossCents, 470000);
      const { appointment } = await create(
        "/appointments",
        makeBooking({ start: 1080, grossCents: 400000, netCents: 380000 }),
        reception,
      );
      assert.equal(appointment.grossCents, 400000);
      assert.equal(appointment.netCents, 380000);
      const edited = await request(
        "/appointments/" + appointment.id,
        reception,
        "PUT",
        { ...appointment, grossCents: 420000, netCents: 350000 },
      );
      assert.equal(edited.status, 200, JSON.stringify(edited.data));
      assert.equal(edited.data.appointment.netCents, 350000);
      const priceAudit = await db
        .prepare(
          "SELECT actor_id,before_json,after_json FROM audit_log WHERE entity_id=? AND action='update'",
        )
        .bind(appointment.id)
        .first();
      assert.equal(priceAudit.actor_id, receptionId);
      assert.equal(JSON.parse(priceAudit.before_json).net, 380000);
      assert.equal(JSON.parse(priceAudit.after_json).net, 350000);
      assert.equal(
        (
          await request(
            "/appointments",
            reception,
            "POST",
            makeBooking({ start: 1140, grossCents: 1, netCents: 2 }),
          )
        ).status,
        400,
      );
      assert.equal(
        (await request("/therapists", reception, "POST", { name: "Denied" }))
          .status,
        403,
      );
    },
  );
  await t.test(
    "owner and reception correct a closed day with a reason after staff and availability change",
    async () => {
      const date = "2024-12-14";
      const therapist = await create("/therapists", {
        name: "Former therapist",
      });
      const archived = await create("/services", {
        name: "Archived treatment",
        duration: 60,
        priceCents: 450000,
        color: "#4f8a78",
      });
      const correctionReason = "Correct a fictional closed day";
      const { appointment: historical } = await create(
        "/appointments",
        makeBooking({
          date,
          therapistId: therapist.id,
          roomId: "r2",
          correctionReason,
        }),
      );
      await create(
        "/appointments",
        makeBooking({ date, start: 720, roomId: "r2", correctionReason }),
      );
      const deactivate = await request(
        "/therapists/" + therapist.id,
        owner,
        "PUT",
        {
          name: "Former therapist",
          version: 1,
          active: false,
          timeOff: [date],
        },
      );
      assert.equal(deactivate.status, 200, JSON.stringify(deactivate.data));
      const archive = await request("/services/" + archived.id, owner, "PUT", {
        name: "Archived treatment",
        duration: 60,
        priceCents: 450000,
        color: "#4f8a78",
        version: 1,
        active: false,
      });
      assert.equal(archive.status, 200, JSON.stringify(archive.data));

      const path = "/appointments/" + historical.id;
      for (const session of [owner, reception]) {
        const unexplained = await request(path, session, "PUT", {
          ...historical,
          status: "done",
        });
        assert.equal(unexplained.status, 400, JSON.stringify(unexplained.data));
        assert.match(unexplained.data.error, /reason for correcting/);
      }
      const correction = await request(path, reception, "PUT", {
        ...historical,
        correctionReason,
        start: 780,
        serviceId: archived.id,
        status: "done",
        grossCents: 450000,
        netCents: 400000,
      });
      assert.equal(correction.status, 200, JSON.stringify(correction.data));
      const saved = correction.data.appointment;
      assert.equal(saved.createdAt, historical.createdAt);
      assert.equal(saved.therapistId, therapist.id);
      assert.equal(saved.serviceName, "Archived treatment");
      assert.equal(saved.start, 780);
      assert.equal(saved.netCents, 400000);
      assert.equal(saved.version, historical.version + 1);

      const overlap = await request(path, owner, "PUT", {
        ...saved,
        start: 720,
        correctionReason,
      });
      assert.equal(overlap.status, 409, JSON.stringify(overlap.data));
      assert.match(overlap.data.error, /already booked/);
      const stale = await request(path, owner, "PUT", {
        ...historical,
        correctionReason,
      });
      assert.equal(stale.status, 409, JSON.stringify(stale.data));
      const future = await request(path, owner, "PUT", {
        ...saved,
        date: DATE,
        status: "booked",
        serviceId,
        correctionReason,
      });
      assert.equal(future.status, 409, JSON.stringify(future.data));
      assert.match(future.data.error, /not available/);
      const forgotten = await create(
        "/appointments",
        makeBooking({
          date,
          therapistId: therapist.id,
          serviceId: archived.id,
          roomId: "r3",
          status: "done",
          correctionReason,
        }),
        reception,
      );
      assert.equal(forgotten.appointment.therapistId, therapist.id);
      assert.equal(
        (
          await db
            .prepare(
              "SELECT min(minute) AS m FROM booking_slots WHERE appointment_id=?",
            )
            .bind(historical.id)
            .first()
        ).m,
        780,
      );
      assert.equal(
        (
          await db
            .prepare("SELECT count(*) AS n FROM calendar_correction_context")
            .first()
        ).n,
        0,
      );
    },
  );
  await t.test(
    "bonuses follow the treatment date and the therapist on it, and reconcile with CSV",
    async () => {
      const bonus = {
        mode: "hourly",
        regularRate: 15000,
        requestedRate: 60000,
      };
      const percent = {
        mode: "percent",
        regularRate: 1000,
        requestedRate: 2000,
      };
      const tid = (
        await create("/therapists", { name: "Report therapist", bonus })
      ).id;
      const colleague = (
        await create("/therapists", {
          name: "Report colleague",
          bonus: { ...bonus, regularRate: 20000 },
        })
      ).id;
      const reportDate = "2030-02-01",
        changedDate = "2030-02-02",
        bonusPath = `/therapists/${tid}/bonus`,
        fromStart = { validFrom: "2000-01-01", ...bonus },
        changed = { validFrom: changedDate, ...percent };
      const therapistProfile = async (id = tid) =>
        (await request("/catalogue", owner)).data.therapists.find(
          (t) => t.id === id,
        );
      const saveBonus = async (body, expected = 200) => {
        const result = await request(bonusPath, owner, "PUT", body);
        assert.equal(result.status, expected, JSON.stringify(result.data));
        return result.data;
      };
      let profile = await therapistProfile();
      assert.deepEqual(profile.bonus, bonus);
      assert.deepEqual(profile.bonusPeriods, [fromStart]);
      let made = (
        await create(
          "/appointments",
          makeBooking({
            therapistId: tid,
            date: reportDate,
            status: "done",
            duration: 90,
            requestedTherapistId: tid,
          }),
        )
      ).appointment;

      for (const session of [reception, null])
        assert.ok(
          [401, 403].includes(
            (await request(bonusPath, session, "PUT", changed)).status,
          ),
        );
      for (const invalid of [
        { validFrom: "2030-02-30" },
        { validFrom: "1999-12-31" },
        { mode: "fixed" },
        { regularRate: 10001 },
        { requestedRate: -1 },
      ])
        await saveBonus({ ...changed, ...invalid }, 400);
      assert.equal(
        (await request("/therapists/missing/bonus", owner, "PUT", changed))
          .status,
        404,
      );
      assert.deepEqual((await saveBonus(changed)).bonusPeriods, [
        changed,
        fromStart,
      ]);
      // Saving again on the same date replaces that rule; the audit keeps both.
      await saveBonus({ ...changed, regularRate: 1 });
      assert.deepEqual((await saveBonus(changed)).bonusPeriods, [
        changed,
        fromStart,
      ]);
      await saveBonus({ ...changed, replaces: "2030-01-01" }, 409);
      await saveBonus({ ...fromStart, replaces: changedDate }, 409);

      // A team save keeps the bonus unless it was changed in that same form.
      profile = await therapistProfile();
      const saveProfile = (extra) =>
        request("/therapists/" + tid, owner, "PUT", { ...profile, ...extra });
      assert.equal((await saveProfile()).status, 200);
      assert.equal(
        (await saveProfile({ bonus: { ...bonus, regularRate: 999 } })).status,
        409,
      );
      assert.deepEqual((await therapistProfile()).bonusPeriods, [
        changed,
        fromStart,
      ]);

      const oldCreated = made.createdAt;
      made = (
        await request("/appointments/" + made.id, owner, "PUT", {
          ...made,
          start: 720,
          note: "Edited report fixture",
        })
      ).data.appointment;
      assert.equal(made.createdAt, oldCreated);
      await create(
        "/appointments",
        makeBooking({
          therapistId: tid,
          date: changedDate,
          start: 840,
          status: "done",
          requestedTherapistId: tid,
          grossCents: 590000,
          netCents: 300000,
        }),
      );
      await create(
        "/appointments",
        makeBooking({
          therapistId: tid,
          date: changedDate,
          start: 960,
          status: "cancelled",
          requestedTherapistId: null,
        }),
      );
      const path =
        "/reports/appointments?preset=custom&from=" +
        reportDate +
        "&to=" +
        changedDate +
        "&therapist=";
      const bonusTotal = async (id = tid) =>
        (await request(path + id, owner)).data.totals.totalBonusCents;
      const r = await request(path + tid, owner);
      assert.equal(r.status, 200, JSON.stringify(r.data));
      assert.equal(r.data.totals.completed, 2);
      assert.equal(r.data.totals.cancelled, 1);
      assert.equal(r.data.totals.totalMinutes, 150);
      assert.equal(r.data.totals.requestedMinutes, 150);
      assert.equal(r.data.totals.totalBonusCents, 90000 + 118000);
      assert.equal(r.data.totals.revenueCents, 590000 + 300000);
      assert.doesNotMatch(
        JSON.stringify(r.data),
        /Private booking note|Test Client Private|Edited report fixture|client_id|clientName/,
      );
      const csv = await mf.dispatchFetch(
        ORIGIN +
          "/api" +
          (path + tid).replace("appointments?", "appointments.csv?") +
          "&view=details&bonuses=1",
        { headers: { origin: ORIGIN, cookie: owner.cookie } },
      );
      assert.equal(csv.status, 200);
      assert.match(csv.headers.get("content-type"), /text\/csv/);
      assert.match(csv.headers.get("content-disposition"), /attachment/);
      const content = await csv.text();
      assert.match(content, /"900.00"/);
      assert.match(content, /"1180.00"/);
      assert.doesNotMatch(content, /Private booking note|Test Client Private/);

      // Moving the start of a rule, or removing it, changes the treatments it covers.
      await saveBonus({
        ...changed,
        validFrom: reportDate,
        replaces: changedDate,
      });
      assert.equal(await bonusTotal(), 118000 + 118000);
      const remove = (from) =>
        request(`${bonusPath}?from=${from}`, owner, "DELETE");
      assert.equal((await remove(changedDate)).status, 409);
      const removed = await remove(reportDate);
      assert.equal(removed.status, 200, JSON.stringify(removed.data));
      assert.deepEqual(removed.data, { bonus, bonusPeriods: [fromStart] });
      assert.equal(await bonusTotal(), 90000 + 60000);
      assert.equal((await remove("2000-01-01")).status, 409);
      const audited = (
        await db
          .prepare(
            "SELECT action,before_json,after_json FROM audit_log WHERE entity='therapists' AND entity_id=? AND action LIKE '%_bonus' ORDER BY id",
          )
          .bind(tid)
          .all()
      ).results;
      assert.deepEqual(
        audited.map((row) => [
          row.action,
          JSON.parse(row.before_json),
          JSON.parse(row.after_json),
        ]),
        [
          ["save_bonus", null, changed],
          ["save_bonus", changed, { ...changed, regularRate: 1 }],
          ["save_bonus", { ...changed, regularRate: 1 }, changed],
          ["save_bonus", changed, { ...changed, validFrom: reportDate }],
          ["remove_bonus", { ...changed, validFrom: reportDate }, null],
        ],
      );

      // A corrected therapist earns the bonus at their own rate.
      made = (
        await request("/appointments/" + made.id, owner, "PUT", {
          ...made,
          therapistId: colleague,
          requestedTherapistId: null,
        })
      ).data.appointment;
      assert.equal(made.therapistId, colleague);
      assert.equal(await bonusTotal(), 60000);
      assert.equal(await bonusTotal(colleague), 30000);

      // An older open window still sends the bonus with the team profile.
      profile = await therapistProfile();
      assert.equal(
        (await saveProfile({ bonus: { ...bonus, requestedRate: 0 } })).status,
        200,
      );
      assert.deepEqual((await therapistProfile()).bonusPeriods, [
        { validFrom: belgradeToday(), ...bonus, requestedRate: 0 },
        fromStart,
      ]);

      // A planned bonus waits for its date: the one in use stays until then.
      const standard = {
          mode: "hourly",
          regularRate: 10000,
          requestedRate: 50000,
        },
        today = belgradeToday(),
        planned = { validFrom: "2099-01-01", ...bonus, regularRate: 20000 },
        inUse = { validFrom: today, ...standard };
      const plannedId = (
        await create("/therapists", { name: "Planned bonus therapist" })
      ).id;
      const plannedBonus = (method, body, from = "") =>
        request(
          `/therapists/${plannedId}/bonus${from && `?from=${from}`}`,
          owner,
          method,
          body,
        );
      assert.deepEqual((await therapistProfile(plannedId)).bonusPeriods, []);
      const first = await plannedBonus("PUT", planned);
      assert.equal(first.status, 200, JSON.stringify(first.data));
      assert.deepEqual(first.data, {
        bonus: standard,
        bonusPeriods: [planned, inUse],
      });
      assert.equal((await plannedBonus("DELETE", null, today)).status, 409);
      for (const validFrom of ["2098-01-01", planned.validFrom])
        assert.equal(
          (await plannedBonus("PUT", { ...inUse, validFrom, replaces: today }))
            .status,
          409,
        );
      assert.deepEqual((await therapistProfile(plannedId)).bonusPeriods, [
        planned,
        inUse,
      ]);
      const moved = { ...planned, validFrom: "2099-02-01" };
      assert.deepEqual(
        (
          await plannedBonus("PUT", {
            ...moved,
            replaces: planned.validFrom,
          })
        ).data,
        { bonus: standard, bonusPeriods: [moved, inUse] },
      );
      assert.deepEqual(
        (await plannedBonus("DELETE", null, moved.validFrom)).data,
        { bonus: standard, bonusPeriods: [inUse] },
      );
      // After the update the bonus in use can start tomorrow. One from today
      // takes its place, a later one does not.
      await db
        .prepare(
          "UPDATE therapist_bonus_periods SET valid_from=date(valid_from,'+1 day') WHERE therapist_id=?",
        )
        .bind(plannedId)
        .run();
      const later = await plannedBonus("PUT", planned);
      assert.equal(later.data.bonusPeriods.length, 2);
      assert.deepEqual(later.data.bonus, standard);
      const replaced = { validFrom: today, ...bonus };
      assert.deepEqual((await plannedBonus("PUT", replaced)).data, {
        bonus,
        bonusPeriods: [planned, replaced],
      });
      assert.equal(
        (
          await request(
            "/reports/appointments?preset=custom&from=bad&to=bad",
            owner,
          )
        ).status,
        400,
      );
    },
  );
  await t.test(
    "account creation, required password change, revocation and audit",
    async () => {
      const made = await create("/users", {
        name: "New colleague",
        email: "new@example.test",
        role: "reception",
        password: PASSWORD,
      });
      const session = await login("new@example.test");
      assert.equal((await request("/catalogue", session)).status, 403);
      assert.equal(
        (
          await request("/password", session, "POST", {
            currentPassword: PASSWORD,
            newPassword: "Another-fictional-password",
          })
        ).status,
        200,
      );
      assert.equal((await request("/session", session)).status, 401);
      assert.equal(
        (
          await db
            .prepare("SELECT must_change_password FROM users WHERE id=?")
            .bind(made.id)
            .first()
        ).must_change_password,
        0,
      );
      assert.equal(
        (
          await request("/users/" + receptionId + "/active", owner, "PUT", {
            active: false,
          })
        ).status,
        200,
      );
      assert.equal((await request("/session", reception)).status, 401);
      assert.equal(
        (await request("/users/owner/active", owner, "PUT", { active: false }))
          .status,
        400,
      );
      const audit = await request("/audit", owner);
      assert.ok(
        audit.data.events.some(
          (e) => e.entity === "appointment" && e.action === "update",
        ),
      );
      assert.doesNotMatch(JSON.stringify(audit.data), /password_hash|scrypt\$/);
      const rawCookie = owner.cookie.split("=")[1];
      assert.equal(
        (
          await db
            .prepare("SELECT count(*) AS n FROM sessions WHERE token_hash=?")
            .bind(rawCookie)
            .first()
        ).n,
        0,
      );
    },
  );
  await t.test(
    "D1 records survive Worker restart; session logout is permanent",
    async () => {
      const count = (
        await db
          .prepare("SELECT count(*) AS n FROM appointments WHERE date=?")
          .bind(DATE)
          .first()
      ).n;
      await mf.dispose();
      mf = new Miniflare(options);
      db = await mf.getD1Database("DB");
      const result = await request("/appointments?from=" + DATE, owner);
      assert.equal(result.status, 200);
      assert.equal(result.data.appointments.length, count);
      assert.equal((await request("/logout", owner, "POST")).status, 200);
      assert.equal((await request("/session", owner)).status, 401);
    },
  );
  await t.test(
    "offline console recovery permits sign-in and mandatory password replacement",
    async () => {
      const temporary = "Fictional-console-temporary";
      const prepared = await prepareOwnerConsole({
        email: "owner@example.test",
        name: "Test owner",
        password: temporary,
        repeat: temporary,
      });
      const applied = await db.batch(
        statements(prepared.sql).map((sql) => db.prepare(sql)),
      );
      assert.equal(applied.at(-1).results[0].result, "OWNER_READY");
      assert.equal(
        (
          await request("/login", null, "POST", {
            email: prepared.email,
            password: PASSWORD,
          })
        ).status,
        401,
      );
      const signedIn = await request("/login", null, "POST", {
        email: prepared.email,
        password: temporary,
      });
      assert.equal(signedIn.status, 200);
      assert.equal(signedIn.data.mustChangePassword, true);
      const recovered = {
        cookie: signedIn.headers.get("set-cookie").split(";")[0],
        csrf: signedIn.data.csrf,
      };
      assert.equal((await request("/catalogue", recovered)).status, 403);
      assert.equal(
        (
          await request("/password", recovered, "POST", {
            currentPassword: temporary,
            newPassword: PASSWORD,
          })
        ).status,
        200,
      );
      assert.equal((await request("/session", recovered)).status, 401);
      const fresh = await login(prepared.email);
      assert.equal((await request("/catalogue", fresh)).status, 200);
    },
  );
});
