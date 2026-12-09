import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { Log, LogLevel, Miniflare, convertV4MiniflareOptions } from "miniflare";
import { MASSAGE_PACKAGE_SCHEMA } from "../src/massage-package-schema.mjs";
import { digest, token } from "../src/security.mjs";
import { DEFAULT_DESIGN } from "../src/voucher-render.mjs";

const ORIGIN = "https://massage-packages.example";
const CASH = { method: "cash" };
const packagePayment = (packageId) => ({ method: "package", packageId });

function migrationStatements(sql) {
  const statements = [];
  let pending = "";
  for (const line of sql.split("\n")) {
    pending += line + "\n";
    const statement = pending.trim();
    const complete = statement.startsWith("CREATE TRIGGER")
      ? /^END;\s*$/.test(line)
      : line.trimEnd().endsWith(";");
    if (complete) {
      statements.push(statement);
      pending = "";
    }
  }
  assert.equal(pending.trim(), "");
  return statements;
}

test("Massage packages Worker + D1", async (t) => {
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
      d1Databases: { DB: "massage-packages-tests" },
      log: new Log(LogLevel.ERROR),
    }),
  );
  t.after(() => mf.dispose());
  const db = await mf.getD1Database("DB");
  const sql = (query, ...args) => db.prepare(query).bind(...args);
  for (const migration of [
    "0001_core",
    "0003_sales",
    "0004_voucher_redemptions",
  ])
    for (const statement of migrationStatements(
      await readFile(`migrations/${migration}.sql`, "utf8"),
    ))
      await db.prepare(statement).run();

  const sessions = new Map();
  async function startSession(role, therapistId = null) {
    const raw = token();
    const csrf = token();
    const createdAt = new Date().toISOString();
    await sql(
      "INSERT INTO users(id,email,name,password_hash,role,therapist_id,created_at) VALUES(?,?,?,?,?,?,?)",
      role,
      role + "@example.test",
      role,
      "fictional-fixture",
      role,
      therapistId,
      createdAt,
    ).run();
    await sql(
      "INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at) VALUES(?,?,?,?,?)",
      digest(raw),
      role,
      csrf,
      Date.now() + 3_600_000,
      createdAt,
    ).run();
    sessions.set(role, { raw, csrf });
  }
  async function request(
    path,
    {
      method = "GET",
      body,
      role = "owner",
      sendCsrf = true,
      origin = ORIGIN,
    } = {},
  ) {
    const session = sessions.get(role);
    const res = await mf.dispatchFetch(ORIGIN + "/api" + path, {
      method,
      headers: {
        origin,
        "content-type": "application/json",
        ...(session
          ? {
              cookie: "__Host-rei_session=" + session.raw,
              ...(sendCsrf ? { "x-csrf-token": session.csrf } : {}),
            }
          : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, data: await res.json() };
  }
  const post = (path, body, role) =>
    request(path, { method: "POST", body, role });
  const put = (path, body, role) =>
    request(path, { method: "PUT", body, role });
  function expect(result, status) {
    assert.equal(result.status, status, JSON.stringify(result.data));
    return result.data;
  }
  async function create(path, body, role) {
    return expect(await post(path, body, role), 201);
  }

  await startSession("owner");
  await startSession("reception");
  const therapistA = (
    await create("/therapists", { name: "Fictional package therapist A" })
  ).id;
  const therapistB = (
    await create("/therapists", { name: "Fictional package therapist B" })
  ).id;
  await startSession("therapist", therapistA);

  const addService = (name, duration) =>
    create("/services", {
      name,
      duration,
      priceCents: 470000,
      color: "#2e87a0",
    });
  const sixty = (await addService("Fictional Thai massage", 60)).id;
  const ninety = (await addService("Fictional Thai massage", 90)).id;
  const other = (await addService("Fictional Aroma massage", 60)).id;
  const buyerName = "Fictional package buyer";
  const sharedName = "Fictional gift recipient";
  const secondSharedName = "Fictional second gift recipient";
  const buyer = (await create("/clients", { name: buyerName })).id;
  const shared = (await create("/clients", { name: sharedName })).id;
  const secondShared = (await create("/clients", { name: secondSharedName }))
    .id;
  const outsider = (
    await create("/clients", { name: "Fictional unrelated client" })
  ).id;

  const issueInput = (extra = {}) => ({
    buyerClientId: buyer,
    serviceIds: [sixty],
    shared: [],
    requestId: randomUUID(),
    ...extra,
  });
  const issue = async (extra) =>
    (await create("/packages", issueInput(extra))).package;
  async function packageState(id) {
    const { packages } = expect(await request("/packages"), 200);
    const pkg = packages.find((entry) => entry.id === id);
    assert.ok(pkg, `Package ${id} is visible in the owner register`);
    return pkg;
  }
  function eligiblePath(clientId, serviceId = sixty, duration = 60) {
    return (
      "/packages/eligible?" +
      new URLSearchParams({ clientId, serviceId, duration: String(duration) })
    );
  }
  async function eligible(clientId, serviceId, duration, role = "owner") {
    const { packages } = expect(
      await request(eligiblePath(clientId, serviceId, duration), { role }),
      200,
    );
    return packages.map((pkg) => pkg.id);
  }

  let dayOffset = 1;
  const day = () =>
    new Date(Date.UTC(2025, 0, dayOffset++)).toISOString().slice(0, 10);
  function bookingInput(extra = {}) {
    const body = {
      date: day(),
      start: 600,
      duration: 60,
      therapistId: therapistA,
      serviceId: sixty,
      roomId: "r1",
      bed: 0,
      status: "booked",
      clientId: buyer,
      requestedTherapistId: null,
      note: "Fictional appointment note",
      ...extra,
    };
    if (body.payment?.method === "package")
      body.payment = { requestId: randomUUID(), ...body.payment };
    return body;
  }
  async function booking(extra, role) {
    return (await create("/appointments", bookingInput(extra), role))
      .appointment;
  }
  const update = (appointment, extra = {}, role) =>
    put(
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
  async function saved(appointment, extra, role) {
    return expect(await update(appointment, extra, role), 200).appointment;
  }
  async function calendar(date, role) {
    const query = new URLSearchParams({ from: date, to: date });
    return expect(await request("/appointments?" + query, { role }), 200)
      .appointments;
  }
  async function tagState(clientId, appointmentId) {
    const query = new URLSearchParams({ clientId });
    if (appointmentId) query.set("appointmentId", appointmentId);
    return expect(await request("/tags?" + query, { role: "reception" }), 200);
  }
  function assertPayment(appointment, pkg, applied = true) {
    assert.equal(appointment.payment?.method, "package");
    assert.equal(appointment.payment.packageId, pkg.id);
    assert.equal(appointment.payment.code, pkg.code);
    assert.equal(appointment.payment.applied, applied);
  }

  await t.test(
    "published schema matches the runtime and preserves pre-migration bookings",
    async () => {
      const legacy = {
        id: randomUUID(),
        date: day(),
        note: "Legacy booking note",
      };
      const timestamp = new Date().toISOString();
      await sql(
        `INSERT INTO appointments(id,client_id,therapist_id,service_id,service_name,date,
         start_minute,duration,room_id,bed,status,note,gross_cents,net_cents,created_at,
         updated_at,updated_by,mutation_id) VALUES(?,?,?,?,?,?,600,60,'r1',0,'booked',?,470000,470000,?,?,'owner',?)`,
        legacy.id,
        buyer,
        therapistA,
        sixty,
        "Fictional Thai massage",
        legacy.date,
        legacy.note,
        timestamp,
        timestamp,
        randomUUID(),
      ).run();
      assert.equal(
        await db
          .prepare(
            "SELECT name FROM sqlite_master WHERE name='massage_packages'",
          )
          .first(),
        null,
      );
      const published = (
        await readFile("migrations/0025_massage_packages.sql", "utf8")
      ).replace(/^--[^\n]*\n/, "");
      const statements = migrationStatements(published);
      assert.deepEqual(
        statements,
        MASSAGE_PACKAGE_SCHEMA.map((statement) => statement + ";"),
      );
      await db.batch(statements.map((statement) => db.prepare(statement)));
      await db.batch(statements.map((statement) => db.prepare(statement)));
      assert.deepEqual(expect(await request("/packages"), 200).packages, []);
      const [appointment] = await calendar(legacy.date, "reception");
      assert.equal(appointment.id, legacy.id);
      assert.equal(appointment.note, legacy.note);
      assert.equal(Object.hasOwn(appointment, "payment"), false);
      const edited = await saved(appointment, { start: 610 }, "reception");
      assert.equal(edited.start, 610);
      assert.equal(Object.hasOwn(edited, "payment"), false);
      assert.equal(
        await sql(
          "SELECT method FROM appointment_package_payments WHERE appointment_id=?",
          legacy.id,
        ).first(),
        null,
      );
    },
  );

  await t.test(
    "owner issuance, exact treatment variants, sharing and role boundaries",
    async () => {
      const input = issueInput({
        serviceIds: [sixty, ninety],
        shared: [{ clientId: shared, limit: 1 }],
      });
      expect(await request("/packages", { role: "signed-out" }), 401);
      for (const role of ["reception", "therapist"]) {
        expect(await request("/packages", { role }), 403);
        expect(await post("/packages", input, role), 403);
      }
      expect(
        await request("/packages", {
          method: "POST",
          body: input,
          sendCsrf: false,
        }),
        403,
      );
      assert.deepEqual(expect(await request("/packages"), 200).packages, []);
      expect(await request(eligiblePath(buyer), { role: "therapist" }), 403);
      expect(await post("/packages", issueInput({ serviceIds: [] })), 400);
      expect(
        await post(
          "/packages",
          issueInput({ shared: [{ clientId: shared, limit: 0 }] }),
        ),
        400,
      );
      const pkg = (await create("/packages", input)).package;
      assert.ok(pkg.id && pkg.code);
      assert.equal(pkg.buyerClientId, buyer);
      assert.equal(pkg.buyerName, buyerName);
      assert.equal(pkg.total, 10);
      assert.equal(pkg.remaining, 10);
      assert.deepEqual([...pkg.serviceIds].sort(), [sixty, ninety].sort());
      assert.deepEqual(
        [...pkg.services].sort((a, b) => a.duration - b.duration),
        [
          { id: sixty, duration: 60 },
          { id: ninety, duration: 90 },
        ],
      );
      assert.deepEqual(pkg.shared, [
        { clientId: shared, name: sharedName, limit: 1 },
      ]);

      const replay = expect(await post("/packages", input), 200).package;
      assert.equal(replay.id, pkg.id);
      assert.equal(replay.code, pkg.code);
      expect(await post("/packages", { ...input, serviceIds: [other] }), 409);
      const { packages } = expect(await request("/packages"), 200);
      assert.equal(packages.filter(({ id }) => id === pkg.id).length, 1);

      assert.ok((await eligible(buyer, sixty, 60)).includes(pkg.id));
      assert.ok(
        (await eligible(shared, ninety, 90, "reception")).includes(pkg.id),
      );
      assert.deepEqual(
        expect(
          await request(eligiblePath(shared, ninety, 90), {
            role: "reception",
          }),
          200,
        ).packages.find(({ id }) => id === pkg.id),
        { id: pkg.id, code: pkg.code, remaining: 10, total: 10 },
      );
      assert.ok(!(await eligible(buyer, sixty, 90)).includes(pkg.id));
      assert.ok(!(await eligible(buyer, other, 60)).includes(pkg.id));
      assert.ok(!(await eligible(outsider, sixty, 60)).includes(pkg.id));
      const sharing = {
        shared: [{ clientId: shared, limit: 2 }],
        version: pkg.version,
      };
      for (const role of ["reception", "therapist"])
        expect(await put("/packages/" + pkg.id, sharing, role), 403);
      const edited = expect(
        await put("/packages/" + pkg.id, sharing),
        200,
      ).package;
      assert.equal(edited.shared[0].limit, 2);
      assert.equal(edited.remaining, 10);
      assert.ok(edited.version > pkg.version);
      expect(await put("/packages/" + pkg.id, sharing), 409);

      expect(
        await post(
          "/appointments",
          bookingInput({ payment: packagePayment(pkg.id) }),
          "therapist",
        ),
        403,
      );
      const denied = bookingInput({
        serviceId: other,
        payment: packagePayment(pkg.id),
      });
      expect(await post("/appointments", denied), 409);
      assert.equal((await calendar(denied.date)).length, 0);
      assert.equal((await packageState(pkg.id)).remaining, 10);
    },
  );

  await t.test(
    "saving, normal edits and cash transitions preserve exact package units",
    async () => {
      const pkg = await issue();
      const input = bookingInput({ payment: packagePayment(pkg.id) });
      assert.equal(input.status, "booked");
      assert.equal(Object.hasOwn(input, "paymentConfirmed"), false);
      for (const headers of [
        { sendCsrf: false },
        { origin: "https://other.example" },
      ])
        expect(
          await request("/appointments", {
            method: "POST",
            body: input,
            role: "reception",
            ...headers,
          }),
          403,
        );
      assert.deepEqual(await calendar(input.date), []);
      assert.equal((await packageState(pkg.id)).remaining, 10);
      let appointment = (await create("/appointments", input, "reception"))
        .appointment;
      assert.equal(appointment.status, "booked");
      assertPayment(appointment, pkg);
      assert.equal((await packageState(pkg.id)).remaining, 9);

      appointment = await saved(appointment, {
        payment: packagePayment(pkg.id),
      });
      assertPayment(appointment, pkg);
      assert.equal((await packageState(pkg.id)).remaining, 9);
      appointment = await saved(
        appointment,
        { start: 610, note: "Fictional move" },
        "reception",
      );
      assertPayment(appointment, pkg);
      assert.equal(appointment.start, 610);
      assert.equal((await packageState(pkg.id)).remaining, 9);

      for (const changedEntitlement of [
        { clientId: outsider },
        { serviceId: other },
        { duration: 90 },
      ])
        expect(await update(appointment, changedEntitlement), 409);
      const unchanged = (await calendar(appointment.date, "reception"))[0];
      assert.deepEqual(unchanged, appointment);
      assert.equal((await packageState(pkg.id)).remaining, 9);

      const therapistBookings = await calendar(appointment.date, "therapist");
      assert.equal(therapistBookings.length, 1);
      assert.equal(Object.hasOwn(therapistBookings[0], "payment"), false);
      assert.ok(!JSON.stringify(therapistBookings).includes(pkg.code));
      assert.ok(!JSON.stringify(therapistBookings).includes(pkg.id));

      appointment = await saved(appointment, { payment: CASH });
      assert.equal(appointment.payment?.method, "cash");
      assert.equal((await packageState(pkg.id)).remaining, 10);
      await saved(appointment, { payment: CASH });
      await booking({ payment: CASH });
      assert.equal((await packageState(pkg.id)).remaining, 10);
      const { results: events } = await sql(
        `SELECT action FROM audit_log WHERE entity_id=? AND entity='massage_package'
         AND action IN ('use_package_session','return_package_session') ORDER BY id`,
        pkg.id,
      ).all();
      assert.deepEqual(
        events.map(({ action }) => action),
        ["use_package_session", "return_package_session"],
      );
    },
  );

  await t.test(
    "two Shared clients draw from the same pool at independent personal limits",
    async () => {
      const pkg = await issue({
        shared: [
          { clientId: shared, limit: 1 },
          { clientId: secondShared, limit: 2 },
        ],
      });
      await booking({ payment: packagePayment(pkg.id) });
      const gifted = await booking(
        { clientId: shared, payment: packagePayment(pkg.id) },
        "reception",
      );
      assertPayment(gifted, pkg);
      assert.equal((await packageState(pkg.id)).remaining, 8);
      assert.ok((await eligible(buyer, sixty, 60)).includes(pkg.id));
      assert.ok(!(await eligible(shared, sixty, 60)).includes(pkg.id));
      assert.ok((await eligible(secondShared, sixty, 60)).includes(pkg.id));
      const spendSecondShared = () =>
        booking(
          { clientId: secondShared, payment: packagePayment(pkg.id) },
          "reception",
        );
      assertPayment(await spendSecondShared(), pkg);
      assert.equal((await packageState(pkg.id)).remaining, 7);
      assert.ok((await eligible(secondShared, sixty, 60)).includes(pkg.id));
      assertPayment(await spendSecondShared(), pkg);
      assert.ok(!(await eligible(secondShared, sixty, 60)).includes(pkg.id));
      for (const clientId of [shared, secondShared, outsider]) {
        const denied = bookingInput({
          clientId,
          payment: packagePayment(pkg.id),
        });
        expect(await post("/appointments", denied, "reception"), 409);
        assert.equal((await calendar(denied.date)).length, 0);
      }
      assert.equal((await packageState(pkg.id)).remaining, 6);
      await saved(gifted, { payment: CASH }, "reception");
      assert.equal((await packageState(pkg.id)).remaining, 7);
      assert.ok(
        (await eligible(shared, sixty, 60, "reception")).includes(pkg.id),
      );
      assert.ok(!(await eligible(secondShared, sixty, 60)).includes(pkg.id));
    },
  );

  await t.test(
    "cancellation returns a unit exactly once and a no-show retains its unit",
    async () => {
      const pkg = await issue();
      let appointment = await booking({ payment: packagePayment(pkg.id) });
      appointment = await saved(appointment, { status: "cancelled" });
      assertPayment(appointment, pkg, false);
      assert.equal((await packageState(pkg.id)).remaining, 10);
      appointment = await saved(appointment, { status: "cancelled" });
      assert.equal((await packageState(pkg.id)).remaining, 10);

      appointment = await saved(appointment, { status: "booked" });
      assertPayment(appointment, pkg);
      appointment = await saved(appointment, { status: "no_show" });
      assertPayment(appointment, pkg);
      assert.equal((await packageState(pkg.id)).remaining, 9);
      await saved(appointment, { status: "no_show" });
      assert.equal((await packageState(pkg.id)).remaining, 9);
    },
  );

  await t.test(
    "new package appointments with tags replay safely even without occupied slots",
    async () => {
      const pkg = await issue();
      const input = bookingInput({
        status: "no_show",
        payment: packagePayment(pkg.id),
        tagChanges: {
          client: { add: ["Fictional shared preference"], remove: [] },
          appointment: { add: ["Fictional visit reminder"], remove: [] },
        },
      });
      expect(
        await post("/appointments", {
          ...input,
          payment: packagePayment(pkg.id),
        }),
        400,
      );
      const attempts = await Promise.all([
        post("/appointments", input, "reception"),
        post("/appointments", input, "reception"),
      ]);
      assert.deepEqual(attempts.map(({ status }) => status).sort(), [200, 201]);
      const [first, replay] = attempts.map(({ data }) => data.appointment);
      assert.equal(first.id, replay.id);
      assertPayment(first, pkg);
      assert.equal(first.hasTags, true);
      assert.deepEqual(first, replay);
      assert.deepEqual(await tagState(buyer, first.id), {
        clientTags: ["Fictional shared preference"],
        appointmentTags: ["Fictional visit reminder"],
      });
      assert.equal((await packageState(pkg.id)).remaining, 9);
      assert.deepEqual(await calendar(input.date, "reception"), [first]);
      const [therapistBooking] = await calendar(input.date, "therapist");
      assert.equal(Object.hasOwn(therapistBooking, "hasTags"), false);
      assert.equal(Object.hasOwn(therapistBooking, "payment"), false);
      expect(
        await post(
          "/appointments",
          {
            ...input,
            tagChanges: { appointment: { add: ["Changed retry details"] } },
          },
          "reception",
        ),
        409,
      );

      const changed = await saved(first, { payment: CASH });
      const repeated = expect(
        await post("/appointments", input, "reception"),
        200,
      );
      assert.equal(repeated.appointment.id, changed.id);
      assert.equal((await calendar(input.date)).length, 1);
      assert.equal((await packageState(pkg.id)).remaining, 10);
    },
  );

  await t.test(
    "concurrent last unit succeeds once, zero rejects and a return reopens the package",
    async () => {
      const pkg = await issue();
      for (let used = 0; used < 9; used++)
        await booking({ payment: packagePayment(pkg.id) });
      assert.equal((await packageState(pkg.id)).remaining, 1);
      const attempts = [
        "Fictional race first label",
        "Fictional race second label",
      ].map((name) =>
        bookingInput({
          payment: packagePayment(pkg.id),
          tagChanges: { client: { add: [name] } },
        }),
      );
      const { clientTags: previousTags } = await tagState(buyer);
      const results = await Promise.all(
        attempts.map((body) => post("/appointments", body)),
      );
      assert.deepEqual(results.map(({ status }) => status).sort(), [201, 409]);
      const winner = results.findIndex(({ status }) => status === 201);
      const appointment = results[winner].data.appointment;
      assertPayment(appointment, pkg);
      assert.equal((await calendar(attempts[1 - winner].date)).length, 0);
      assert.deepEqual(
        (await tagState(buyer)).clientTags.sort(),
        [...previousTags, ...attempts[winner].tagChanges.client.add].sort(),
      );
      assert.equal((await packageState(pkg.id)).remaining, 0);
      assert.ok(!(await eligible(buyer, sixty, 60)).includes(pkg.id));

      const denied = bookingInput({ payment: packagePayment(pkg.id) });
      expect(await post("/appointments", denied), 409);
      assert.equal((await calendar(denied.date)).length, 0);
      const same = await saved(appointment, {
        payment: packagePayment(pkg.id),
      });
      assertPayment(same, pkg);
      assert.equal((await packageState(pkg.id)).remaining, 0);

      const changed = await saved(same, { payment: CASH });
      assert.equal((await packageState(pkg.id)).remaining, 1);
      assert.ok((await eligible(buyer, sixty, 60)).includes(pkg.id));
      await saved(changed, { payment: CASH });
      assert.equal((await packageState(pkg.id)).remaining, 1);
      await booking({ payment: packagePayment(pkg.id) });
      assert.equal((await packageState(pkg.id)).remaining, 0);
    },
  );

  await t.test(
    "package and booking make one atomic change on slot conflicts and replacement",
    async () => {
      const originalPackage = await issue();
      const replacementPackage = await issue();
      const appointment = await booking({
        payment: packagePayment(originalPackage.id),
      });
      await booking({
        date: appointment.date,
        start: 660,
        therapistId: therapistB,
        payment: CASH,
      });
      expect(
        await post(
          "/appointments",
          bookingInput({
            date: appointment.date,
            start: 660,
            payment: packagePayment(replacementPackage.id),
          }),
        ),
        409,
      );
      expect(
        await update(appointment, {
          start: 660,
          payment: packagePayment(replacementPackage.id),
        }),
        409,
      );
      const before = await calendar(appointment.date);
      assert.equal(before.length, 2);
      const original = before.find(({ id }) => id === appointment.id);
      assert.equal(original.start, 600);
      assert.equal(original.version, appointment.version);
      assertPayment(original, originalPackage);
      assert.equal((await packageState(originalPackage.id)).remaining, 9);
      assert.equal((await packageState(replacementPackage.id)).remaining, 10);

      const edited = await saved(appointment, {
        start: 720,
        payment: packagePayment(replacementPackage.id),
      });
      assertPayment(edited, replacementPackage);
      assert.equal(edited.start, 720);
      assert.equal(edited.version, appointment.version + 1);
      assert.equal((await packageState(originalPackage.id)).remaining, 10);
      assert.equal((await packageState(replacementPackage.id)).remaining, 9);
      expect(
        await update(appointment, {
          payment: packagePayment(originalPackage.id),
        }),
        409,
      );
      assert.equal((await packageState(originalPackage.id)).remaining, 10);
      assert.equal((await packageState(replacementPackage.id)).remaining, 9);
    },
  );

  await t.test(
    "package and gift voucher cannot pay the same appointment",
    async () => {
      const pkg = await issue();
      const paidWithPackage = await booking({
        status: "done",
        payment: packagePayment(pkg.id),
      });
      const paidWithCash = await booking({ status: "done", payment: CASH });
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
      const [voucher] = sale.vouchers;
      const useVoucher = (appointment) =>
        post("/sales/redemptions", {
          requestId: randomUUID(),
          voucherId: voucher.id,
          appointmentId: appointment.id,
          appointmentVersion: appointment.version,
          appliedCents: 470000,
          confirmed: true,
        });

      expect(await useVoucher(paidWithPackage), 409);
      expect(await useVoucher(paidWithCash), 201);
      expect(
        await update(paidWithCash, { payment: packagePayment(pkg.id) }),
        409,
      );
      assert.equal((await packageState(pkg.id)).remaining, 9);
      assertPayment((await calendar(paidWithPackage.date))[0], pkg);
      assert.equal(
        (await calendar(paidWithCash.date))[0].payment?.method,
        "cash",
      );
    },
  );
});
