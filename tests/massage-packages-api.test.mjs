import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { Log, LogLevel, Miniflare, convertV4MiniflareOptions } from "miniflare";
import {
  MASSAGE_PACKAGE_CHANGE_SCHEMA,
  MASSAGE_PACKAGE_LEDGER_SCHEMA,
  MASSAGE_PACKAGE_NAME_SCHEMA,
  MASSAGE_PACKAGE_SCHEMA,
} from "../src/massage-package-schema.mjs";
import { belgradeToday, shiftDate } from "../src/reports.mjs";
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
  const detailPath = (id) => "/packages/" + id;
  const usesPath = (id) => detailPath(id) + "/uses";
  const details = async (id) =>
    expect(await request(detailPath(id)), 200).package;
  const removeUse = (packageId, useId, role) =>
    request(usesPath(packageId) + "/" + useId, { method: "DELETE", role });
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
    new Date(Date.UTC(2035, 0, dayOffset++)).toISOString().slice(0, 10);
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
      const priorPackageId = randomUUID();
      const priorUseId = randomUUID();
      const priorPurchase = issueInput();
      const priorRequestHash = digest(
        JSON.stringify({
          buyerClientId: buyer,
          services: [sixty],
          shared: [],
        }),
      );
      await db.batch([
        sql(
          `INSERT INTO massage_packages(id,code,buyer_client_id,request_id,request_hash,mutation_id,
           created_by,created_at,updated_by,updated_at) VALUES(?, 'PACKAGE-LEGACY', ?, ?, ?, ?,
           'owner', ?, 'owner', ?)`,
          priorPackageId,
          buyer,
          priorPurchase.requestId,
          priorRequestHash,
          randomUUID(),
          timestamp,
          timestamp,
        ),
        sql(
          "INSERT INTO massage_package_services(package_id,service_id,duration) VALUES(?,?,60)",
          priorPackageId,
          sixty,
        ),
        sql(
          `INSERT INTO appointments(id,client_id,therapist_id,service_id,service_name,date,
           start_minute,duration,room_id,bed,status,note,gross_cents,net_cents,created_at,
           updated_at,updated_by,mutation_id)
           SELECT ?,client_id,therapist_id,service_id,service_name,date,700,duration,room_id,bed,
           status,note,gross_cents,net_cents,created_at,updated_at,updated_by,?
           FROM appointments WHERE id=?`,
          priorUseId,
          randomUUID(),
          legacy.id,
        ),
        sql(
          `INSERT INTO appointment_package_payments(appointment_id,method,package_id,client_id,
           service_id,duration,units,updated_by,updated_at) VALUES(?,'package',?,?,?,60,1,'owner',?)`,
          priorUseId,
          priorPackageId,
          buyer,
          sixty,
          timestamp,
        ),
      ]);
      const publishedLedger = (
        await readFile("migrations/0030_massage_package_ledger.sql", "utf8")
      ).replace(/^(?:--[^\n]*\n)+/, "");
      assert.equal(
        publishedLedger.trim(),
        MASSAGE_PACKAGE_LEDGER_SCHEMA.join(";\n\n") + ";",
      );
      const ledgerStatements = MASSAGE_PACKAGE_LEDGER_SCHEMA.map((statement) =>
        db.prepare(statement),
      );
      await db.batch(ledgerStatements);
      await db.batch(ledgerStatements);
      assert.equal(
        await sql(
          "SELECT name FROM sqlite_master WHERE name='massage_package_names'",
        ).first(),
        null,
      );
      const migrated = await details(priorPackageId);
      assert.equal(migrated.code, "PACKAGE-LEGACY");
      assert.equal(migrated.name, "10-massage package");
      assert.equal(migrated.sale, null);
      assert.equal(migrated.remaining, 9);
      assert.equal(migrated.uses.length, 1);
      assert.equal(migrated.uses[0].source, "appointment");
      assert.equal(migrated.uses[0].date, legacy.date);
      assert.equal(migrated.uses[0].consumesUse, true);
      const publishedNames = await readFile(
        "migrations/0031_massage_package_names.sql",
        "utf8",
      );
      assert.equal(
        publishedNames.trim(),
        MASSAGE_PACKAGE_NAME_SCHEMA.join(";\n\n") + ";",
      );
      const nameStatements = MASSAGE_PACKAGE_NAME_SCHEMA.map((statement) =>
        db.prepare(statement),
      );
      await db.batch(nameStatements);
      await db.batch(nameStatements);
      assert.equal(
        await readFile("migrations/0034_massage_package_changes.sql", "utf8"),
        MASSAGE_PACKAGE_CHANGE_SCHEMA.map((sql) => sql + ";").join("\n\n") +
          "\n",
      );
      const changeStatements = MASSAGE_PACKAGE_CHANGE_SCHEMA.map((statement) =>
        db.prepare(statement),
      );
      await db.batch(changeStatements);
      await db.batch(changeStatements);
      assert.deepEqual(await details(priorPackageId), migrated);
      assert.deepEqual(
        expect(await post("/packages", priorPurchase), 200).package,
        migrated,
      );
      const existing = await calendar(legacy.date, "reception");
      const appointment = existing.find(({ id }) => id === legacy.id);
      assertPayment(
        existing.find(({ id }) => id === priorUseId),
        migrated,
      );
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
      const before = expect(await request("/packages"), 200).packages;
      const input = issueInput({
        serviceIds: [sixty, ninety],
        shared: [{ clientId: shared, limit: 1 }],
      });
      expect(await request("/packages", { role: "signed-out" }), 401);
      expect(await request("/packages", { role: "therapist" }), 403);
      expect(await post("/packages", input, "therapist"), 403);
      expect(
        await request("/packages", {
          method: "POST",
          body: input,
          sendCsrf: false,
        }),
        403,
      );
      assert.deepEqual(
        expect(await request("/packages"), 200).packages,
        before,
      );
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
      assert.equal(pkg.name, "10-massage package");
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
        { clientId: shared, name: sharedName, limit: 1, used: 0 },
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
        {
          id: pkg.id,
          code: pkg.code,
          name: "10-massage package",
          remaining: 10,
          total: 10,
        },
      );
      assert.ok(!(await eligible(buyer, sixty, 90)).includes(pkg.id));
      assert.ok(!(await eligible(buyer, other, 60)).includes(pkg.id));
      assert.ok(!(await eligible(outsider, sixty, 60)).includes(pkg.id));
      const sharing = {
        shared: [{ clientId: shared, limit: 2 }],
        version: pkg.version,
      };
      expect(await put("/packages/" + pkg.id, sharing, "therapist"), 403);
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
    "named purchases retain separate visible IDs and can be selected independently",
    async () => {
      const namedBuyer = (
        await create("/clients", { name: "Fictional named package buyer" })
      ).id;
      const secondBuyer = (
        await create("/clients", {
          name: "Fictional second named package buyer",
        })
      ).id;
      const label = "Fictional wellness package";
      const input = issueInput({
        buyerClientId: namedBuyer,
        name: `  ${label}  `,
      });
      for (const name of ["", "  ", "a".repeat(101), null])
        expect(await post("/packages", { ...input, name }), 400);
      const first = (await create("/packages", input)).package;
      const replay = expect(
        await post("/packages", { ...input, name: label }),
        200,
      ).package;
      assert.deepEqual(replay, first);
      expect(
        await post("/packages", {
          ...input,
          name: "Fictional different package",
        }),
        409,
      );
      expect(await post("/packages", { ...input, name: undefined }), 409);
      const repeatBuyer = await issue({
        buyerClientId: namedBuyer,
        name: label,
      });
      const otherBuyer = await issue({
        buyerClientId: secondBuyer,
        name: label,
      });
      assert.equal(new Set([first.id, repeatBuyer.id, otherBuyer.id]).size, 3);
      assert.equal(
        new Set([first.code, repeatBuyer.code, otherBuyer.code]).size,
        3,
      );
      for (const item of [first, repeatBuyer, otherBuyer]) {
        assert.equal(item.name, label);
        assert.equal((await details(item.id)).name, label);
        assert.equal((await packageState(item.id)).name, label);
      }
      const options = (clientId) =>
        request(eligiblePath(clientId), { role: "reception" }).then(
          (response) => expect(response, 200).packages,
        );
      assert.deepEqual(
        new Set((await options(namedBuyer)).map(({ id }) => id)),
        new Set([first.id, repeatBuyer.id]),
      );
      assert.deepEqual(await options(secondBuyer), [
        {
          id: otherBuyer.id,
          code: otherBuyer.code,
          name: label,
          remaining: 10,
          total: 10,
        },
      ]);
      const applied = await booking(
        { clientId: namedBuyer, payment: packagePayment(repeatBuyer.id) },
        "reception",
      );
      const projected = (await calendar(applied.date, "reception")).find(
        ({ id }) => id === applied.id,
      );
      assert.equal(projected.payment.name, label);
      assert.equal(projected.payment.packageId, repeatBuyer.id);
      assert.equal(projected.payment.code, repeatBuyer.code);
      assert.equal((await details(repeatBuyer.id)).remaining, 9);
      assert.equal((await details(first.id)).remaining, 10);
      assert.equal((await details(otherBuyer.id)).remaining, 10);
    },
  );

  await t.test(
    "rename and sharing are independent, audited and subject to one version check",
    async () => {
      const purchase = issueInput({
        name: "Fictional original package",
        shared: [{ clientId: shared, limit: 1 }],
        amountCents: 1_500_000,
        paymentMethod: "cash",
      });
      const initial = (await create("/packages", purchase)).package;
      const path = detailPath(initial.id);
      const visit = await booking(
        { clientId: shared, payment: packagePayment(initial.id) },
        "reception",
      );
      const before = await details(initial.id);
      assert.equal(before.remaining, 9);
      assert.equal(before.shared[0].used, 1);
      const name = "Fictional revised package";
      const change = { version: before.version, name: `  ${name}  ` };
      expect(await put(path, change, "therapist"), 403);
      expect(await put(path, { version: before.version }), 400);
      for (const invalid of ["", "  ", null, "x".repeat(101)])
        expect(await put(path, { ...change, name: invalid }), 400);

      const renamed = expect(await put(path, change), 200).package;
      assert.deepEqual(renamed, {
        ...before,
        name,
        version: before.version + 1,
      });
      assert.equal((await details(initial.id)).name, name);
      assert.equal((await packageState(initial.id)).name, name);
      const eligibleOption = expect(
        await request(eligiblePath(buyer), { role: "reception" }),
        200,
      ).packages.find(({ id }) => id === initial.id);
      assert.equal(eligibleOption.name, name);
      assert.equal(eligibleOption.code, initial.code);
      const appointment = (await calendar(visit.date, "reception")).find(
        ({ id }) => id === visit.id,
      );
      assert.equal(appointment.payment.name, name);
      assert.equal(appointment.payment.code, initial.code);
      const audit = async () =>
        (
          await sql(
            `SELECT action,before_json,after_json FROM audit_log WHERE entity='massage_package' AND entity_id=?
           AND action IN ('rename_package','update_package_sharing') ORDER BY id`,
            initial.id,
          ).all()
        ).results;
      assert.deepEqual(await audit(), [
        {
          action: "rename_package",
          before_json: JSON.stringify({ name: purchase.name }),
          after_json: JSON.stringify({ name }),
        },
      ]);
      assert.deepEqual(
        expect(await put(path, { version: renamed.version, name }), 200)
          .package,
        renamed,
      );
      expect(await put(path, change), 409);
      assert.equal((await audit()).length, 1);

      const concurrentName = "Fictional competing title";
      const concurrentSharing = [{ clientId: shared, limit: 3 }];
      const [renameResult, shareResult] = await Promise.all([
        put(path, { version: renamed.version, name: concurrentName }),
        put(path, { version: renamed.version, shared: concurrentSharing }),
      ]);
      assert.deepEqual(
        [renameResult.status, shareResult.status].sort(),
        [200, 409],
      );
      const current = await details(initial.id);
      assert.equal(current.version, renamed.version + 1);
      assert.equal(
        current.name,
        renameResult.status === 200 ? concurrentName : name,
      );
      assert.equal(current.shared[0].limit, shareResult.status === 200 ? 3 : 1);
      assert.equal(current.shared[0].used, 1);
      assert.equal((await audit()).length, 2);

      const finalName = "Fictional final package";
      expect(
        await put(path, {
          version: current.version,
          name: finalName,
          shared: [{ clientId: randomUUID(), limit: 2 }],
        }),
        400,
      );
      assert.deepEqual(await details(initial.id), current);
      assert.equal((await audit()).length, 2);
      const combined = expect(
        await put(path, {
          version: current.version,
          name: finalName,
          shared: [{ clientId: shared, limit: 4 }],
        }),
        200,
      ).package;
      assert.equal(combined.name, finalName);
      assert.equal(combined.shared[0].limit, 4);
      assert.equal(combined.shared[0].used, 1);
      assert.equal(combined.version, current.version + 1);
      for (const key of ["id", "code", "remaining", "sale", "uses"])
        assert.deepEqual(combined[key], before[key]);
      assert.equal((await audit()).length, 4);
      assert.deepEqual(
        expect(await post("/packages", purchase), 200).package,
        combined,
      );
      expect(await post("/packages", { ...purchase, name: finalName }), 409);

      const legacy = await issue();
      assert.equal(legacy.name, "10-massage package");
      assert.equal(
        expect(
          await put(detailPath(legacy.id), {
            version: legacy.version,
            name,
          }),
          200,
        ).package.name,
        name,
      );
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
    "dated manual and booked uses share capacity and each client's quota",
    async () => {
      const pkg = await issue({
        shared: [
          { clientId: shared, limit: 2 },
          { clientId: secondShared, limit: 1 },
        ],
      });
      const path = usesPath(pkg.id);
      const usage = {
        requestId: randomUUID(),
        clientId: shared,
        date: "2025-01-14",
      };
      const duplicateRequests = await Promise.all([
        post(path, usage),
        post(path, usage),
      ]);
      assert.deepEqual(
        duplicateRequests.map(({ status }) => status).sort(),
        [200, 201],
      );
      const recorded = duplicateRequests[0].data.package;
      assert.deepEqual(duplicateRequests[1].data.package, recorded);
      const [manual] = recorded.uses;
      assert.ok(manual.id);
      assert.deepEqual(manual, {
        id: manual.id,
        clientId: shared,
        clientName: sharedName,
        date: usage.date,
        source: "manual",
        status: "recorded",
        consumesUse: true,
      });
      assert.equal(recorded.remaining, 9);
      assert.deepEqual(expect(await post(path, usage), 200).package, recorded);
      expect(await post(path, { ...usage, date: "2025-01-15" }), 409);

      const appointment = await booking(
        { clientId: shared, payment: packagePayment(pkg.id) },
        "reception",
      );
      assertPayment(appointment, pkg);
      const used = await details(pkg.id);
      const linked = used.uses.find(({ source }) => source === "appointment");
      assert.ok(linked?.id);
      assert.equal(linked.date, appointment.date);
      assert.equal(linked.status, "booked");
      assert.equal(linked.clientId, shared);
      assert.equal(linked.consumesUse, true);
      assert.equal(used.remaining, 8);
      assert.equal(
        used.shared.find(({ clientId }) => clientId === shared).used,
        2,
      );
      assert.deepEqual(expect(await post(path, usage), 200).package, used);
      assert.ok(
        !(await eligible(shared, sixty, 60, "reception")).includes(pkg.id),
      );
      assert.ok((await eligible(secondShared, sixty, 60)).includes(pkg.id));
      expect(
        await post(path, {
          ...usage,
          requestId: randomUUID(),
          date: "2025-01-16",
        }),
        409,
      );
      const denied = bookingInput({
        clientId: shared,
        payment: packagePayment(pkg.id),
      });
      expect(await post("/appointments", denied, "reception"), 409);
      assert.deepEqual(await calendar(denied.date), []);

      expect(await removeUse(pkg.id, linked.id), 409);
      const restored = expect(await removeUse(pkg.id, manual.id), 200).package;
      assert.equal(restored.remaining, 9);
      assert.equal(
        restored.shared.find(({ clientId }) => clientId === shared).used,
        1,
      );
      assert.deepEqual(
        restored.uses.find(({ id }) => id === manual.id),
        {
          ...manual,
          status: "reversed",
          consumesUse: false,
        },
      );
      assert.ok(
        (await eligible(shared, sixty, 60, "reception")).includes(pkg.id),
      );
      assert.deepEqual(
        expect(await removeUse(pkg.id, manual.id), 200).package,
        restored,
      );
      assert.deepEqual(expect(await post(path, usage), 200).package, restored);
      assert.deepEqual(await details(pkg.id), restored);
    },
  );

  await t.test(
    "a manual use and a reception booking compete atomically for the last unit",
    async () => {
      const pkg = await issue();
      const path = usesPath(pkg.id);
      for (let day = 1; day <= 9; day++) {
        await create(path, {
          clientId: buyer,
          requestId: randomUUID(),
          date: `2025-02-0${day}`,
        });
      }
      const lastUse = {
        clientId: buyer,
        requestId: randomUUID(),
        date: "2025-02-10",
      };
      const input = bookingInput({ payment: packagePayment(pkg.id) });
      const [manualResult, bookingResult] = await Promise.all([
        post(path, lastUse),
        post("/appointments", input, "reception"),
      ]);
      assert.deepEqual(
        [manualResult.status, bookingResult.status].sort(),
        [201, 409],
      );
      const exhausted = await details(pkg.id);
      assert.equal(exhausted.remaining, 0);
      assert.equal(
        exhausted.uses.filter(({ consumesUse }) => consumesUse).length,
        10,
      );
      assert.ok(
        !(await eligible(buyer, sixty, 60, "reception")).includes(pkg.id),
      );
      let appointment;
      if (manualResult.status === 201) {
        assert.deepEqual(await calendar(input.date), []);
        const last = exhausted.uses.find(
          ({ date, source }) => source === "manual" && date === lastUse.date,
        );
        assert.equal(last?.source, "manual");
        const restored = expect(await removeUse(pkg.id, last.id), 200).package;
        assert.equal(restored.remaining, 1);
        appointment = (await create("/appointments", input, "reception"))
          .appointment;
      } else {
        assert.equal(
          exhausted.uses.some(
            ({ date, source }) => source === "manual" && date === lastUse.date,
          ),
          false,
        );
        appointment = expect(bookingResult, 201).appointment;
      }
      assertPayment(appointment, pkg);
      assert.equal((await details(pkg.id)).remaining, 0);

      const cash = await saved(appointment, { payment: CASH }, "reception");
      assert.equal(cash.payment.method, "cash");
      const returned = await details(pkg.id);
      assert.equal(returned.remaining, 1);
      assert.equal(
        returned.uses.filter(({ consumesUse }) => consumesUse).length,
        9,
      );
      assert.ok(
        (await eligible(buyer, sixty, 60, "reception")).includes(pkg.id),
      );
      await saved(cash, { payment: CASH }, "reception");
      assert.deepEqual(await details(pkg.id), returned);
    },
  );

  await t.test(
    "dated use and optional paid sale records reject invalid inputs",
    async () => {
      const issuePaid = issueInput({
        amountCents: 2_800_000,
        paymentMethod: "card",
      });
      expect(
        await post("/packages", issueInput({ amountCents: 2_800_000 })),
        400,
      );
      expect(
        await post("/packages", issueInput({ paymentMethod: "card" })),
        400,
      );
      expect(
        await post(
          "/packages",
          issueInput({ amountCents: 0, paymentMethod: "card" }),
        ),
        400,
      );
      expect(
        await post(
          "/packages",
          issueInput({ amountCents: 100, paymentMethod: "unsupported" }),
        ),
        400,
      );
      const beforeIssue = belgradeToday();
      const pkg = (await create("/packages", issuePaid)).package;
      assert.equal(pkg.sale.amountCents, issuePaid.amountCents);
      assert.equal(pkg.sale.paymentMethod, issuePaid.paymentMethod);
      assert.ok([beforeIssue, belgradeToday()].includes(pkg.sale.date));
      assert.deepEqual((await details(pkg.id)).sale, pkg.sale);
      assert.deepEqual((await packageState(pkg.id)).sale, pkg.sale);
      assert.equal((await issue()).sale, null);
      const replay = expect(await post("/packages", issuePaid), 200).package;
      assert.equal(replay.id, pkg.id);
      assert.deepEqual(replay.sale, pkg.sale);
      expect(
        await post("/packages", { ...issuePaid, amountCents: 2_700_000 }),
        409,
      );

      const path = usesPath(pkg.id);
      const usage = {
        clientId: buyer,
        requestId: randomUUID(),
        date: belgradeToday(),
      };
      const used = (await create(path, usage)).package;
      expect(await request(detailPath(pkg.id), { role: "therapist" }), 403);
      expect(await post(path, usage, "therapist"), 403);
      expect(await removeUse(pkg.id, used.uses[0].id, "therapist"), 403);
      expect(
        await request(path, { method: "POST", body: usage, sendCsrf: false }),
        403,
      );
      for (const date of ["", "2099-01-01", "2025-02-30"]) {
        expect(
          await post(path, { ...usage, requestId: randomUUID(), date }),
          400,
        );
      }
      expect(
        await post(path, {
          ...usage,
          requestId: randomUUID(),
          clientId: outsider,
        }),
        409,
      );
      assert.deepEqual(await details(pkg.id), used);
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
        date: "2025-03-01",
        status: "done",
        payment: packagePayment(pkg.id),
      });
      const paidWithCash = await booking({
        date: "2025-03-02",
        status: "done",
        payment: CASH,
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

  const paid = (extra) =>
    issue({ amountCents: 4_000_000, paymentMethod: "cash", ...extra });
  const changesPath = (id) => detailPath(id) + "/changes";
  const voidInput = (extra = {}) => ({
    requestId: randomUUID(),
    kind: "void",
    reason: "Entered twice by mistake",
    expectedRemaining: 10,
    confirmed: true,
    ...extra,
  });
  const refundInput = (extra = {}) => ({
    requestId: randomUUID(),
    kind: "refund",
    reason: "Client is moving away",
    expectedRemaining: 10,
    amountCents: 4_000_000,
    paymentMethod: "cash",
    confirmed: true,
    ...extra,
  });
  const closedMessage = /voided or refunded/;
  const soldToday = async () => {
    const today = belgradeToday();
    return expect(
      await request(
        "/reports/appointments?" +
          new URLSearchParams({ preset: "custom", from: today, to: today }),
      ),
      200,
    ).totals.packageSalesCents;
  };
  const audited = async (id, action) =>
    (
      await sql(
        "SELECT actor_id AS actor,after_json AS after FROM audit_log WHERE entity='massage_package' AND entity_id=? AND action=? ORDER BY id",
        id,
        action,
      ).all()
    ).results.map(({ actor, after }) => ({ actor, ...JSON.parse(after) }));

  await t.test(
    "a package entered by mistake can be voided once, only while it is unused",
    async () => {
      const before = await soldToday();
      const pkg = await paid();
      assert.equal(pkg.voided, false);
      assert.equal(pkg.refundedCents, 0);
      assert.deepEqual(pkg.changes, []);
      assert.equal(await soldToday(), before + 4_000_000);
      const input = voidInput();
      expect(await post(changesPath(pkg.id), input, "therapist"), 403);
      expect(
        await request(changesPath(pkg.id), {
          method: "POST",
          body: input,
          sendCsrf: false,
        }),
        403,
      );
      expect(await post(changesPath("missing-package"), input), 404);
      for (const invalid of [
        { kind: "replace" },
        { reason: "no" },
        { reason: "👍👍" },
        { reason: "x".repeat(501) },
        { confirmed: false },
        { expectedRemaining: 0 },
        { requestId: "" },
      ])
        expect(await post(changesPath(pkg.id), { ...input, ...invalid }), 400);
      expect(
        await post(changesPath(pkg.id), { ...input, expectedRemaining: 9 }),
        409,
      );
      assert.equal((await packageState(pkg.id)).voided, false);

      // A cancelled booking holds no massage, so the entry is still unused.
      const cancelled = await saved(
        await booking({ payment: packagePayment(pkg.id) }),
        { status: "cancelled" },
      );
      const voided = expect(
        await post(changesPath(pkg.id), input),
        201,
      ).package;
      assert.equal(voided.voided, true);
      assert.equal(voided.remaining, 0);
      assert.equal(voided.closedUnits, 10);
      assert.deepEqual(voided.sale, pkg.sale);
      const [change] = voided.changes;
      assert.deepEqual(
        { ...change, id: null, createdAt: null },
        {
          id: null,
          kind: "void",
          units: 10,
          amountCents: 4_000_000,
          paymentMethod: "",
          reason: "Entered twice by mistake",
          actorName: "owner",
          createdAt: null,
        },
      );
      assert.deepEqual(
        expect(await post(changesPath(pkg.id), input), 200).package,
        voided,
      );
      expect(
        await post(changesPath(pkg.id), { ...input, reason: "Other reason" }),
        409,
      );
      expect(await post(changesPath(pkg.id), voidInput()), 409);
      expect(
        await post(
          changesPath(pkg.id),
          refundInput({ expectedRemaining: 1, amountCents: 1 }),
        ),
        409,
      );
      assert.deepEqual(await audited(pkg.id, "void_package"), [
        {
          actor: "owner",
          changeId: change.id,
          units: 10,
          amountCents: 4_000_000,
          paymentMethod: "",
          reason: "Entered twice by mistake",
        },
      ]);
      assert.equal(await soldToday(), before);

      assert.ok(!(await eligible(buyer)).includes(pkg.id));
      for (const attempt of [
        await post(
          "/appointments",
          bookingInput({ payment: packagePayment(pkg.id) }),
        ),
        await update(cancelled, { status: "booked" }),
        await post(usesPath(pkg.id), {
          clientId: buyer,
          requestId: randomUUID(),
          date: belgradeToday(),
        }),
      ])
        assert.match(expect(attempt, 409).error, closedMessage);
      await saved(cancelled, { status: "booked", payment: CASH });
      assert.equal((await packageState(pkg.id)).remaining, 0);
      for (const statement of [
        "UPDATE massage_package_changes SET amount_cents=1",
        "DELETE FROM massage_package_changes",
      ])
        await assert.rejects(
          sql(statement).run(),
          /massage_package_ledger_immutable/,
        );

      const booked = await paid();
      await booking({ payment: packagePayment(booked.id) });
      assert.match(
        expect(
          await post(
            changesPath(booked.id),
            voidInput({ expectedRemaining: 9 }),
          ),
          409,
        ).error,
        /Record a refund instead/,
      );
      assert.equal((await packageState(booked.id)).remaining, 9);

      // Packages issued before sale amounts were recorded have no money to reverse.
      const unpriced = await issue();
      await booking({ payment: packagePayment(unpriced.id) });
      expect(
        await post(
          changesPath(unpriced.id),
          refundInput({ expectedRemaining: 9, amountCents: 100 }),
        ),
        409,
      );
      const closed = expect(
        await post(
          changesPath(unpriced.id),
          voidInput({ expectedRemaining: 9 }),
        ),
        201,
      ).package;
      assert.equal(closed.remaining, 0);
      assert.equal(closed.changes[0].amountCents, 0);
    },
  );

  await t.test(
    "a refund closes the massages that are left and keeps the used and booked ones",
    async () => {
      const pkg = await paid();
      expect(
        await post(usesPath(pkg.id), {
          clientId: buyer,
          requestId: randomUUID(),
          date: belgradeToday(),
        }),
        201,
      );
      let booked = await booking({ payment: packagePayment(pkg.id) });
      const before = await soldToday();
      const refund = (extra) =>
        refundInput({ expectedRemaining: 8, amountCents: 3_200_000, ...extra });
      for (const invalid of [
        { amountCents: 0 },
        { amountCents: 10.5 },
        { paymentMethod: "" },
        { confirmed: undefined },
      ])
        expect(await post(changesPath(pkg.id), refund(invalid)), 400);
      assert.match(
        expect(
          await post(changesPath(pkg.id), refund({ amountCents: 4_000_001 })),
          409,
        ).error,
        /higher than the recorded package sale/,
      );
      const refunded = expect(
        await post(changesPath(pkg.id), refund()),
        201,
      ).package;
      assert.equal(refunded.remaining, 0);
      assert.equal(refunded.closedUnits, 8);
      assert.equal(refunded.voided, false);
      assert.equal(refunded.refundedCents, 3_200_000);
      assert.equal(refunded.changes[0].paymentMethod, "cash");
      assert.equal(refunded.uses.filter((use) => use.consumesUse).length, 2);
      // Sold and refunded today, so only the kept part stays in today's sales.
      assert.equal(await soldToday(), before - 3_200_000);
      assert.match(
        expect(
          await post(
            "/appointments",
            bookingInput({ payment: packagePayment(pkg.id) }),
          ),
          409,
        ).error,
        closedMessage,
      );

      // The booked massage was not refunded: it can be completed, or returned and used again.
      booked = await saved(booked, { status: "done" });
      assertPayment(booked, pkg);
      booked = await saved(booked, { status: "cancelled" });
      assert.equal((await packageState(pkg.id)).remaining, 1);
      assert.ok((await eligible(buyer)).includes(pkg.id));
      const next = await booking({ payment: packagePayment(pkg.id) });
      assert.match(
        expect(await update(booked, { status: "booked" }), 409).error,
        closedMessage,
      );
      await saved(next, { status: "cancelled" });
      booked = await saved(booked, { status: "booked" });
      assertPayment(booked, pkg);
      await saved(booked, { status: "cancelled" });
      assert.match(
        expect(
          await post(
            changesPath(pkg.id),
            refund({ expectedRemaining: 1, amountCents: 800_001 }),
          ),
          409,
        ).error,
        /higher than the recorded package sale/,
      );
      const second = expect(
        await post(
          changesPath(pkg.id),
          refund({ expectedRemaining: 1, amountCents: 400_000 }),
        ),
        201,
      ).package;
      assert.equal(second.remaining, 0);
      assert.equal(second.refundedCents, 3_600_000);
      assert.equal(second.closedUnits, 9);
      assert.equal((await audited(pkg.id, "refund_package")).length, 2);
    },
  );

  await t.test(
    "reception sells, shares, uses and closes packages, and sees only what is still in use",
    async () => {
      const today = belgradeToday(),
        yesterday = shiftDate(today, -1),
        earlier = "2026-01-15T10:00:00.000Z";
      const as = "reception";
      const seen = async (id) => {
        const { packages } = expect(
          await request("/packages", { role: as }),
          200,
        );
        const listed = packages.find((item) => item.id === id);
        const opened = await request(detailPath(id), { role: as });
        assert.equal(opened.status, listed ? 200 : 404);
        if (listed) {
          const { uses, earlierUses, changes, ...item } = opened.data.package;
          assert.deepEqual(item, listed);
        }
        return listed ? opened.data.package : null;
      };
      // As if the package had been sold on an earlier day.
      const backdate = (id) =>
        sql(
          "UPDATE massage_packages SET created_at=? WHERE id=?",
          earlier,
          id,
        ).run();
      const visit = (id, date, role) =>
        post(
          usesPath(id),
          { clientId: buyer, requestId: randomUUID(), date },
          role,
        );
      const fill = async (id, count, date) => {
        for (let index = 0; index < count; index++)
          expect(await visit(id, date), 201);
      };

      const sold = (
        await create(
          "/packages",
          issueInput({
            name: "Fictional desk package",
            amountCents: 4_000_000,
            paymentMethod: "card",
          }),
          as,
        )
      ).package;
      assert.equal(sold.sale.amountCents, 4_000_000);
      assert.equal(sold.earlierUses, 0);
      const shares = expect(
        await put(
          detailPath(sold.id),
          {
            version: sold.version,
            name: "Fictional renamed desk package",
            shared: [{ clientId: shared, limit: 2 }],
          },
          as,
        ),
        200,
      ).package;
      assert.equal(shares.name, "Fictional renamed desk package");
      assert.equal(shares.shared[0].limit, 2);

      // A visit is recorded, and taken back, only on its own day.
      await backdate(sold.id);
      await fill(sold.id, 2, yesterday);
      expect(await visit(sold.id, yesterday, as), 403);
      expect(await visit(sold.id, today, as), 201);
      const ahead = await booking({ payment: packagePayment(sold.id) }, as);
      const working = await seen(sold.id);
      assert.equal(working.remaining, 6);
      assert.equal(working.earlierUses, 2);
      assert.deepEqual(
        working.uses.map(({ date, clientName }) => [date, clientName]).sort(),
        [
          [today, buyerName],
          [ahead.date, buyerName],
        ].sort(),
      );
      assert.doesNotMatch(JSON.stringify(working.uses), new RegExp(yesterday));
      const full = await details(sold.id);
      assert.equal(full.earlierUses, undefined);
      assert.equal(full.uses.length, 4);
      const use = (date) => full.uses.find((entry) => entry.date === date).id;
      expect(await removeUse(sold.id, use(yesterday), as), 403);
      expect(await removeUse(sold.id, "missing-use", as), 404);
      const unchecked = expect(
        await removeUse(sold.id, use(today), as),
        200,
      ).package;
      assert.equal(unchecked.remaining, 7);
      assert.equal(unchecked.earlierUses, 2);

      // Whoever closes a package is named to the owner only.
      const refunded = expect(
        await post(
          changesPath(sold.id),
          refundInput({ expectedRemaining: 7, amountCents: 2_800_000 }),
          as,
        ),
        201,
      ).package;
      assert.equal(refunded.refundedCents, 2_800_000);
      assert.equal(refunded.changes[0].reason, "Client is moving away");
      assert.equal(refunded.changes[0].actorName, undefined);
      assert.equal((await details(sold.id)).changes[0].actorName, as);
      const mistake = await issue({ amountCents: 100, paymentMethod: "cash" });
      const voided = expect(
        await post(changesPath(mistake.id), voidInput(), as),
        201,
      ).package;
      assert.equal(voided.voided, true);
      assert.equal((await details(mistake.id)).changes[0].actorName, as);
      assert.deepEqual(
        (await audited(mistake.id, "void_package")).map(({ actor }) => actor),
        [as],
      );
      await backdate(mistake.id);
      assert.ok(await seen(mistake.id), "Closed today");

      // Finished packages leave reception's list; the owner keeps them all.
      const finished = await issue();
      await fill(finished.id, 9, yesterday);
      await backdate(finished.id);
      assert.equal((await seen(finished.id)).earlierUses, 9);
      const last = expect(await visit(finished.id, today, as), 201).package;
      assert.equal(last.remaining, 0);
      assert.ok(await seen(finished.id), "Used up today");
      const reserved = await issue();
      await fill(reserved.id, 9, yesterday);
      await backdate(reserved.id);
      const booked = await booking({ payment: packagePayment(reserved.id) });
      assert.equal((await seen(reserved.id)).remaining, 0);
      await saved(booked, { status: "cancelled" });
      await fill(reserved.id, 1, yesterday);
      assert.equal(await seen(reserved.id), null, "Used up earlier");
      assert.match(
        expect(await request(detailPath(reserved.id), { role: as }), 404).error,
        /no longer in use, so it is not open/,
      );
      assert.equal((await packageState(reserved.id)).remaining, 0);
      const fresh = await issue();
      await fill(fresh.id, 10, yesterday);
      assert.ok(await seen(fresh.id), "Sold today");
      const closed = await issue();
      await sql(
        `INSERT INTO massage_package_changes(id,package_id,request_id,request_hash,kind,units,amount_cents,reason,created_by,created_at)
         VALUES('earlier-change',?,'earlier-change','hash','void',10,0,'Entered twice','owner',?)`,
        closed.id,
        earlier,
      ).run();
      assert.ok(await seen(closed.id));
      await backdate(closed.id);
      assert.equal(await seen(closed.id), null, "Closed earlier");
    },
  );

  await t.test(
    "closing a package and using it at the same moment never both succeed",
    async () => {
      for (const change of [voidInput, refundInput])
        for (let round = 0; round < 3; round++) {
          const pkg = await paid();
          const [closed, used] = await Promise.all([
            post(changesPath(pkg.id), change()),
            post(
              "/appointments",
              bookingInput({ payment: packagePayment(pkg.id) }),
              "reception",
            ),
          ]);
          assert.deepEqual(
            [closed.status, used.status].sort(),
            [201, 409],
            JSON.stringify([closed.data, used.data]),
          );
          assert.equal(
            (await packageState(pkg.id)).remaining,
            closed.status === 201 ? 0 : 9,
          );
        }
      const pkg = await paid();
      const attempts = await Promise.all([
        post(changesPath(pkg.id), refundInput()),
        post(changesPath(pkg.id), refundInput()),
        post(changesPath(pkg.id), voidInput()),
      ]);
      assert.deepEqual(
        attempts.map(({ status }) => status).sort(),
        [201, 409, 409],
      );
      assert.equal((await details(pkg.id)).changes.length, 1);
    },
  );

  await t.test(
    "reports count a package sale once and show which treatments it already paid",
    async () => {
      const today = belgradeToday(),
        yesterday = shiftDate(today, -1);
      const load = async (extra = {}) =>
        expect(
          await request(
            "/reports/appointments?" +
              new URLSearchParams({
                preset: "custom",
                from: yesterday,
                to: today,
                ...extra,
              }),
          ),
          200,
        );
      const before = await load();
      const pkg = await paid();
      const visit = (index, extra) =>
        booking({
          date: yesterday,
          start: 600 + index * 60,
          status: "done",
          ...extra,
        });
      for (let index = 0; index < 10; index++)
        await visit(index, { payment: packagePayment(pkg.id) });
      await visit(0, { therapistId: therapistB, bed: 1 });

      const after = await load();
      const grown = (key) => after.totals[key] - (before.totals[key] ?? 0);
      assert.deepEqual(
        Object.fromEntries(
          [
            "completed",
            "revenueCents",
            "packageCents",
            "voucherCents",
            "directCents",
            "packageSalesCents",
            "voucherSalesCents",
            "receivedCents",
          ].map((key) => [key, grown(key)]),
        ),
        {
          completed: 11,
          revenueCents: 5_170_000,
          packageCents: 4_700_000,
          voucherCents: 0,
          directCents: 470_000,
          packageSalesCents: 4_000_000,
          voucherSalesCents: 0,
          receivedCents: 4_470_000,
        },
      );
      assert.equal(after.sales.package.count, before.sales.package.count + 1);
      const row = after.groups.find(({ key }) => key.includes(therapistA));
      assert.equal(row.packageCents, 4_700_000);
      assert.equal(row.directCents, 0);
      assert.equal(Object.hasOwn(row, "receivedCents"), false);

      // Sales have no therapist, so a filtered report leaves them out.
      const filtered = await load({ therapist: therapistB });
      assert.equal(filtered.sales, null);
      assert.equal(filtered.totals.directCents, 470_000);
      assert.equal(Object.hasOwn(filtered.totals, "receivedCents"), false);
      assert.equal((await load({ source: "history" })).sales, null);

      // The refund lowers the original sale; the treatments keep their value.
      const second = await paid();
      expect(
        await post(
          changesPath(second.id),
          refundInput({ amountCents: 1_500_000 }),
        ),
        201,
      );
      const refunded = await load();
      assert.equal(
        refunded.totals.receivedCents - after.totals.receivedCents,
        2_500_000,
      );
      assert.equal(
        refunded.sales.package.refundCents - after.sales.package.refundCents,
        1_500_000,
      );
      assert.equal(refunded.totals.revenueCents, after.totals.revenueCents);
    },
  );
});
