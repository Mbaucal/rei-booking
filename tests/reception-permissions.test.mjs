import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { Log, LogLevel, Miniflare, convertV4MiniflareOptions } from "miniflare";
import * as page from "../public/permissions.js";
import { ACCOUNT_PERMISSIONS_SCHEMA } from "../src/account-access-schema.mjs";
import {
  RECEPTION_PERMISSIONS,
  can,
  permissionsInput,
  receptionPermissions,
} from "../src/permissions.mjs";
import { belgradeToday, shiftDate } from "../src/reports.mjs";
import { digest, hashPassword, token } from "../src/security.mjs";
import { DEFAULT_DESIGN } from "../src/voucher-render.mjs";

const ORIGIN = "https://reception-permissions.test";
const PASSWORD = "Fictional-password-2026";
const KEYS = Object.keys(RECEPTION_PERMISSIONS);
const all = (value) => Object.fromEntries(KEYS.map((key) => [key, value]));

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

test("the permissions migration matches the automatic schema", async () => {
  assert.equal(
    await readFile("migrations/0038_account_permissions.sql", "utf8"),
    ACCOUNT_PERMISSIONS_SCHEMA.join(";\n\n") + ";\n",
  );
});

test("the page and the server agree on every permission", () => {
  assert.deepEqual(
    Object.entries(page.receptionPermissions),
    Object.entries(RECEPTION_PERMISSIONS),
  );
  for (const role of ["owner", "reception", "therapist"])
    for (const permissions of [undefined, all(true), all(false)])
      for (const key of [...KEYS, "unknown"]) {
        const user = { role, permissions };
        assert.equal(page.can(user, key), can(user, key), `${role} ${key}`);
      }
  assert.equal(page.can(null, "vouchers"), false);
});

test("a choice the owner never made follows the usual permissions", () => {
  assert.deepEqual(receptionPermissions(), RECEPTION_PERMISSIONS);
  assert.deepEqual(receptionPermissions('{"reports":true}'), {
    ...RECEPTION_PERMISSIONS,
    reports: true,
  });
  // Anything unexpected in the database gives nothing away.
  assert.deepEqual(
    receptionPermissions('{"unknown":true,"reports":1,"prices":"no"}'),
    { ...RECEPTION_PERMISSIONS },
  );
  for (const key of KEYS) {
    assert.equal(can({ role: "owner" }, key), true);
    assert.equal(can({ role: "therapist" }, key), false);
    assert.equal(
      can({ role: "therapist", permissions: all(true) }, key),
      false,
    );
    assert.equal(can({ role: "reception" }, key), RECEPTION_PERMISSIONS[key]);
    for (const value of [true, false])
      assert.equal(
        can({ role: "reception", permissions: { [key]: value } }, key),
        value,
      );
  }
  for (const invalid of [
    null,
    [],
    {},
    "all",
    { unknown: true },
    { reports: 1 },
    { reports: true, constructor: true },
  ])
    assert.throws(
      () => permissionsInput(invalid, all(false)),
      (error) => error.status === 400,
      JSON.stringify(invalid),
    );
  assert.deepEqual(permissionsInput({ reports: true }, all(false)), {
    ...all(false),
    reports: true,
  });
});

test("The owner's choices for reception on the real Worker + D1", async (t) => {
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
      d1Databases: { DB: "reception-permissions" },
      log: new Log(LogLevel.ERROR),
    }),
  );
  t.after(() => mf.dispose());
  const db = await mf.getD1Database("DB");
  const sql = (query, ...args) => db.prepare(query).bind(...args);
  for (const statement of statements(
    await readFile("migrations/0001_core.sql", "utf8"),
  ))
    await db.prepare(statement).run();
  const sessions = {};
  const hash = await hashPassword(PASSWORD);
  for (const [id, role] of [
    ["owner", "owner"],
    ["desk", "reception"],
    ["evening", "reception"],
  ]) {
    const raw = token(),
      csrf = token(),
      time = new Date().toISOString();
    await db.batch([
      sql(
        "INSERT INTO users(id,email,name,password_hash,role,created_at) VALUES(?,?,?,?,?,?)",
        id,
        `${id}@example.test`,
        "Fictional " + id,
        hash,
        role,
        time,
      ),
      sql(
        "INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at) VALUES(?,?,?,?,?)",
        digest(raw),
        id,
        csrf,
        Date.now() + 3600000,
        time,
      ),
    ]);
    sessions[id] = {
      cookie: "__Host-rei_session=" + raw,
      "x-csrf-token": csrf,
    };
  }
  async function send(who, method, path, body, status = 200) {
    const response = await mf.dispatchFetch(ORIGIN + "/api" + path, {
      method,
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        ...sessions[who],
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const raw = await response.text();
    assert.equal(
      response.status,
      status,
      `${who} ${method} ${path}: ${raw.slice(0, 300)}`,
    );
    return /json/.test(response.headers.get("content-type"))
      ? JSON.parse(raw)
      : raw;
  }
  const account = async (id = "desk") =>
    (await send("owner", "GET", "/users")).users.find((user) => user.id === id);
  const allow = async (permissions, id = "desk") =>
    (
      await send("owner", "PUT", `/users/${id}`, {
        version: (await account(id)).version,
        permissions,
      })
    ).account;
  const today = belgradeToday(),
    yesterday = shiftDate(today, -1),
    // Far enough ahead for every booking of this test to find a free place.
    coming = (
      (day) => () =>
        shiftDate(today, ++day)
    )(0);
  const week = Array.from({ length: 7 }, () => ({
    enabled: true,
    start: 600,
    end: 1320,
  }));
  const therapistId = (
    await send("owner", "POST", "/therapists", { name: "Fictional Ana" }, 201)
  ).id;
  const service = {
    name: "Fictional massage",
    duration: 60,
    priceCents: 470000,
    color: "#2e87a0",
  };
  const serviceId = (await send("owner", "POST", "/services", service, 201)).id,
    longer = (
      await send(
        "owner",
        "POST",
        "/services",
        { ...service, duration: 90, priceCents: 590000 },
        201,
      )
    ).id;
  const clientId = (
    await send("owner", "POST", "/clients", { name: "Fictional client" }, 201)
  ).id;
  const booking = (extra) => ({
    date: coming(),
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
  const book = async (who, extra, status = 201) =>
    (await send(who, "POST", "/appointments", booking(extra), status))
      .appointment;
  const gift = (extra) => ({
    kind: "amount",
    priceCents: 300000,
    recipientName: "Fictional recipient",
    senderName: "Fictional sender",
    message: "Enjoy",
    expiresOn: null,
    design: { ...DEFAULT_DESIGN },
    ...extra,
  });
  const sale = () => ({
    requestId: randomUUID(),
    items: [gift()],
    buyerId: clientId,
    paymentMethod: "cash",
    paymentReference: "",
    paymentConfirmed: true,
  });
  const voucher = async () =>
    (await send("owner", "POST", "/sales/checkout", sale(), 201)).sale
      .vouchers[0];
  const packageSale = (extra) => ({
    buyerClientId: clientId,
    serviceIds: [serviceId],
    shared: [],
    requestId: randomUUID(),
    ...extra,
  });
  const soldPackage = async () =>
    (await send("owner", "POST", "/packages", packageSale(), 201)).package;
  const visit = (date) => ({ clientId, requestId: randomUUID(), date });
  const earlier = "2026-01-15T10:00:00.000Z";
  const soldEarlier = async (sold) => {
    await sql(
      "UPDATE massage_packages SET created_at=? WHERE id=?",
      earlier,
      sold.id,
    ).run();
    return sold;
  };

  await t.test("nothing changes until the owner chooses", async () => {
    for (const id of ["desk", "evening"])
      assert.deepEqual((await account(id)).permissions, RECEPTION_PERMISSIONS);
    assert.deepEqual(
      (await send("desk", "GET", "/session")).user.permissions,
      RECEPTION_PERMISSIONS,
    );
    // Only reception has permissions to choose.
    assert.equal(
      Object.hasOwn(
        (await send("owner", "GET", "/session")).user,
        "permissions",
      ),
      false,
    );
    assert.equal(
      (await sql("SELECT count(*) AS n FROM account_permissions").first()).n,
      0,
    );
  });

  await t.test(
    "a choice applies at once, to one account, without a new sign-in",
    async () => {
      const before = await account();
      const saved = await allow({ reports: true, prices: false });
      const chosen = { ...RECEPTION_PERMISSIONS, reports: true, prices: false };
      assert.deepEqual(saved.permissions, chosen);
      assert.ok(saved.version > before.version);
      const session = await send("desk", "GET", "/session");
      assert.deepEqual(session.user.permissions, chosen);
      assert.equal(session.csrf, sessions.desk["x-csrf-token"]);
      assert.deepEqual(
        (await account("evening")).permissions,
        RECEPTION_PERMISSIONS,
      );
      const audit = await sql(
        "SELECT * FROM audit_log WHERE action='update_access' ORDER BY id DESC",
      ).first();
      assert.equal(audit.actor_id, "owner");
      assert.equal(audit.entity_id, "desk");
      assert.deepEqual(
        JSON.parse(audit.before_json).permissions,
        RECEPTION_PERMISSIONS,
      );
      assert.deepEqual(JSON.parse(audit.after_json).permissions, chosen);

      // A later save adds to the earlier choice, and one that says nothing about
      // permissions keeps it.
      assert.deepEqual((await allow({ teamHours: true })).permissions, {
        ...chosen,
        teamHours: true,
      });
      await send("owner", "PUT", "/users/desk", {
        version: (await account()).version,
        name: "Fictional desk",
      });
      assert.deepEqual((await account()).permissions, {
        ...chosen,
        teamHours: true,
      });
      await send("desk", "GET", "/session");
    },
  );

  await t.test("only the owner chooses, and only what exists", async () => {
    const { version, permissions } = await account();
    for (const invalid of [
      { accounts: true },
      { reports: "yes" },
      {},
      [],
      null,
      "all",
    ])
      await send(
        "owner",
        "PUT",
        "/users/desk",
        { version, permissions: invalid },
        400,
      );
    await send(
      "owner",
      "PUT",
      "/users/desk",
      { version: version - 1, permissions: all(true) },
      409,
    );
    await allow(all(true));
    const current = await account();
    for (const id of ["desk", "evening"])
      await send(
        "desk",
        "PUT",
        `/users/${id}`,
        { version: current.version, permissions: all(true) },
        403,
      );
    assert.deepEqual(
      (await account("evening")).permissions,
      RECEPTION_PERMISSIONS,
    );
    await allow(permissions);
  });

  await t.test("a new account can start with its own choice", async () => {
    const create = async (login, extra) =>
      (
        await send(
          "owner",
          "POST",
          "/users",
          {
            login,
            name: login,
            role: "reception",
            password: PASSWORD,
            ...extra,
          },
          201,
        )
      ).account;
    assert.deepEqual(
      (await create("usual.desk")).permissions,
      RECEPTION_PERMISSIONS,
    );
    const weekend = await create("weekend.desk", {
      permissions: { vouchers: false, packages: false },
    });
    const chosen = {
      ...RECEPTION_PERMISSIONS,
      vouchers: false,
      packages: false,
    };
    assert.deepEqual(weekend.permissions, chosen);
    // The page starts with the answer to the sign-in.
    const { user } = await send("nobody", "POST", "/login", {
      login: "weekend.desk",
      password: PASSWORD,
    });
    assert.deepEqual(user.permissions, chosen);
    // The choice waits while the account has another role.
    const change = async (id, body) =>
      (
        await send("owner", "PUT", `/users/${id}`, {
          version: (await account(id)).version,
          ...body,
        })
      ).account;
    await change(weekend.id, {
      role: "therapist",
      therapistId,
      permissions: all(true),
    });
    assert.deepEqual(
      (await change(weekend.id, { role: "reception" })).permissions,
      chosen,
    );
  });

  await t.test(
    "a new password still signs the account out, together with its permissions",
    async () => {
      await send("evening", "GET", "/session");
      await send("owner", "PUT", "/users/evening", {
        version: (await account("evening")).version,
        password: "Fictional-password-next",
        permissions: { reports: true },
      });
      await send("evening", "GET", "/session", null, 401);
      assert.equal((await account("evening")).permissions.reports, true);
    },
  );

  // Each entry lists what one permission opens: [method, address, body, answer].
  // The bodies are made for each try, since most of them can be used only once.
  const opens = {
    earlierDays: async () => {
      const past = await book("owner", { date: yesterday, start: pastStart() }),
        sold = await soldPackage(),
        used = await send(
          "owner",
          "POST",
          `/packages/${sold.id}/uses`,
          visit(yesterday),
          201,
        );
      return [
        ["GET", `/appointments?from=${yesterday}&to=${today}`],
        ["GET", `/calendar-blocks?from=${yesterday}&to=${yesterday}`],
        ["GET", `/sales/redemption-appointments?date=${yesterday}`],
        ["GET", `/sales/appointments/${past.id}`],
        [
          "POST",
          "/appointments",
          booking({ date: yesterday, start: pastStart() }),
          201,
        ],
        ["PUT", `/appointments/${past.id}`, { ...past, status: "done" }],
        ["POST", `/packages/${sold.id}/uses`, visit(yesterday), 201],
        ["DELETE", `/packages/${sold.id}/uses/${used.package.uses[0].id}`],
      ];
    },
    prices: async () => {
      const saved = await book("owner", {});
      return [
        ["POST", "/appointments", booking({ netCents: 400000 }), 201],
        [
          "POST",
          "/appointments",
          booking({ grossCents: 400000, netCents: 400000 }),
          201,
        ],
        ["PUT", `/appointments/${saved.id}`, { ...saved, netCents: 1 }],
      ];
    },
    vouchers: async () => {
      const sold = await voucher();
      return [
        ["GET", "/sales/settings"],
        ["GET", "/sales/vouchers"],
        ["GET", `/sales/vouchers/${sold.id}`],
        ["GET", `/sales/vouchers/${sold.id}/print`],
        ["POST", `/sales/vouchers/${sold.id}/gift-link`, {}],
        ["POST", "/sales/preview", gift()],
        ["POST", "/sales/checkout", sale(), 201],
      ];
    },
    packages: async () => {
      const sold = await soldPackage();
      return [
        ["GET", "/packages"],
        ["GET", `/packages/${sold.id}`],
        ["POST", "/packages", packageSale(), 201],
        [
          "PUT",
          `/packages/${sold.id}`,
          { version: sold.version, name: "Fictional name", shared: [] },
        ],
        ["POST", `/packages/${sold.id}/uses`, visit(today), 201],
      ];
    },
    refunds: async () => {
      const [first, second] = [await voucher(), await voucher()],
        sold = await soldPackage();
      const change = (kind, extra) => ({
        requestId: randomUUID(),
        kind,
        reason: "Entered twice",
        confirmed: true,
        noPaymentConfirmed: true,
        refundPaidConfirmed: true,
        expectedRemainingCents: 300000,
        ...extra,
      });
      return [
        ["POST", `/sales/vouchers/${first.id}/change`, change("void"), 201],
        [
          "POST",
          `/sales/vouchers/${second.id}/change`,
          change("refund", { paymentMethod: "cash" }),
          201,
        ],
        [
          "POST",
          `/packages/${sold.id}/changes`,
          change("void", { expectedRemaining: 10 }),
          201,
        ],
      ];
    },
    salesHistory: async () => [
      ["GET", `/sales/vouchers?from=${yesterday}&to=${today}`],
      ["GET", "/sales/vouchers.csv"],
    ],
    treatments: async () => {
      const id = (
        await send(
          "owner",
          "POST",
          "/services",
          { ...service, name: "Fictional " + randomUUID() },
          201,
        )
      ).id;
      return [
        [
          "POST",
          "/services",
          { ...service, name: "Fictional " + randomUUID() },
          201,
        ],
        [
          "PUT",
          `/services/${id}`,
          {
            ...service,
            name: "Fictional " + id,
            priceCents: 480000,
            version: 1,
          },
        ],
      ];
    },
    teamHours: async () => {
      const id = (
        await send(
          "owner",
          "POST",
          "/therapists",
          { name: "Fictional Mia", phone: "+381600000001", note: "Kept" },
          201,
        )
      ).id;
      return [
        [
          "PUT",
          `/therapists/${id}`,
          { version: 1, weekly: week, timeOff: [today] },
        ],
      ];
    },
    reports: async () => [
      [
        "GET",
        `/reports/appointments?preset=custom&from=${yesterday}&to=${today}`,
      ],
      [
        "GET",
        `/reports/appointments.csv?preset=custom&from=${yesterday}&to=${today}`,
      ],
      ["GET", `/reports/vouchers?preset=custom&from=${yesterday}&to=${today}`],
      [
        "GET",
        `/reports/vouchers.csv?preset=custom&from=${yesterday}&to=${today}`,
      ],
    ],
  };
  const pastStart = (
    (start) => () =>
      (start += 60)
  )(540);
  // These two open nothing while neither vouchers nor packages are allowed.
  const needs = {
    refunds: { vouchers: true, packages: true },
    salesHistory: { vouchers: true, packages: true },
    earlierDays: { packages: true },
  };
  const subject = {
    earlierDays: /no access to earlier days/,
    prices: /cannot change prices/,
    vouchers: /no access to gift voucher sales/,
    packages: /no access to massage package sales/,
    refunds: /no access to voids and refunds/,
    salesHistory: /no access to earlier sales and totals/,
    treatments: /no access to changing treatments/,
    teamHours: /no access to working hours/,
    reports: /no access to reports/,
  };
  assert.deepEqual(Object.keys(opens), KEYS, "Every permission is covered");

  for (const key of KEYS)
    await t.test(
      `${key} opens its own part and nothing else does`,
      async () => {
        // Everything else allowed is not enough ...
        await allow({ ...all(true), [key]: false });
        for (const [method, path, body] of await opens[key]()) {
          const { error } = await send("desk", method, path, body, 403);
          assert.match(error, subject[key], path);
          assert.match(error, /The owner can change that\./);
        }
        // ... and nothing else is needed.
        await allow({ ...all(false), ...needs[key], [key]: true });
        for (const [method, path, body, status] of await opens[key]())
          await send("desk", method, path, body, status);
      },
    );

  await t.test(
    "the daily work at the desk never depends on a permission",
    async () => {
      const sold = await voucher(),
        pack = await soldPackage();
      await allow(all(false));
      await send("desk", "GET", "/catalogue");
      await send("desk", "GET", "/clients?q=Fictional");
      const card = await send("desk", "GET", `/clients/${clientId}`);
      assert.equal(card.appointmentPagination.from, today);
      const someone = await send(
        "desk",
        "POST",
        "/clients",
        { name: "Fictional walk-in" },
        201,
      );
      assert.ok(someone.id);

      // A booking takes its price from the list and keeps what was agreed.
      const listed = await book("desk", {
        grossCents: 470000,
        netCents: 470000,
      });
      assert.equal(listed.netCents, 470000);
      const plain = await book("desk", {});
      assert.equal(plain.netCents, 470000);
      const agreed = await book("owner", { netCents: 400000 });
      const moved = (
        await send("desk", "PUT", `/appointments/${agreed.id}`, {
          ...agreed,
          start: 720,
        })
      ).appointment;
      assert.equal(moved.netCents, 400000);
      const refusal = await send(
        "desk",
        "PUT",
        `/appointments/${agreed.id}`,
        { ...moved, netCents: 470000 },
        403,
      );
      assert.equal(
        refusal.error,
        "Your account cannot change prices. This booking costs RSD 4,700, or RSD 4,000 after discount. The owner can change that.",
      );
      const { grossCents, netCents, ...unpriced } = moved;
      const changed = (
        await send("desk", "PUT", `/appointments/${agreed.id}`, {
          ...unpriced,
          serviceId: longer,
          duration: 90,
        })
      ).appointment;
      assert.deepEqual(
        [changed.grossCents, changed.netCents],
        [590000, 590000],
        "Another treatment has its own price",
      );

      // The client pays with what they already have.
      const eligible = await send(
        "desk",
        "GET",
        `/packages/eligible?clientId=${clientId}&serviceId=${serviceId}&duration=60`,
      );
      assert.ok(eligible.packages.some(({ id }) => id === pack.id));
      const byPackage = await book("desk", {
        payment: {
          method: "package",
          packageId: pack.id,
          requestId: randomUUID(),
        },
      });
      assert.equal(byPackage.payment.applied, true);
      const visitToday = await book("owner", {
        date: today,
        start: 600,
        status: "done",
      });
      const found = await send(
        "desk",
        "GET",
        `/sales/voucher-lookup?code=${sold.code}`,
      );
      assert.equal(found.voucher.remainingCents, 300000);
      await send("desk", "GET", `/sales/redemption-appointments?date=${today}`);
      const { redemption } = await send(
        "desk",
        "POST",
        "/sales/redemptions",
        {
          requestId: randomUUID(),
          voucherId: sold.id,
          voucherCode: sold.code,
          appointmentId: visitToday.id,
          appointmentVersion: visitToday.version,
          appliedCents: 100000,
          confirmed: true,
        },
        201,
      );
      const details = await send(
        "desk",
        "GET",
        `/sales/appointments/${visitToday.id}`,
      );
      assert.equal(details.redemptions.length, 1);
      await send(
        "desk",
        "POST",
        `/sales/redemptions/${redemption.id}/reverse`,
        {
          requestId: randomUUID(),
          reason: "Wrong voucher",
          confirmed: true,
        },
      );
    },
  );

  await t.test("sales show only as much as the owner allows", async () => {
    const pack = await soldPackage();
    for (let used = 0; used < 10; used++)
      await send(
        "owner",
        "POST",
        `/packages/${pack.id}/uses`,
        visit(yesterday),
        201,
      );
    await soldEarlier(pack);
    const current = await voucher();
    await db.batch([
      sql(
        `INSERT INTO sales(id,reference,request_id,request_hash,buyer_name,buyer_email,payment_method,payment_reference,total_cents,created_by,created_at)
         VALUES('old-sale','OLD','old-checkout','old-hash','','','cash','',200000,'owner',?)`,
        earlier,
      ),
      sql(
        `INSERT INTO gift_vouchers(id,sale_id,code,kind,service_name,price_cents,recipient_name,sender_name,message,design_json,issued_at)
         VALUES('old-voucher','old-sale','R-OLD','amount','Custom amount',200000,'','','',?,?)`,
        JSON.stringify(DEFAULT_DESIGN),
        earlier,
      ),
    ]);
    const lists = async () => ({
      vouchers: await send("desk", "GET", "/sales/vouchers?view=all"),
      packages: (await send("desk", "GET", "/packages")).packages,
    });
    const desk = { vouchers: true, packages: true };
    await allow({ ...all(false), ...desk });
    const limited = await lists();
    assert.equal(Object.hasOwn(limited.vouchers, "totalCents"), false);
    const ids = ({ vouchers }) => vouchers.vouchers.map(({ id }) => id);
    assert.ok(ids(limited).includes(current.id));
    assert.equal(ids(limited).includes("old-voucher"), false);
    assert.equal(
      limited.packages.some(({ id }) => id === pack.id),
      false,
    );
    await send("desk", "GET", `/packages/${pack.id}`, null, 404);

    await allow({ ...all(false), ...desk, salesHistory: true });
    const full = await lists(),
      owners = await send("owner", "GET", "/sales/vouchers?view=all");
    assert.deepEqual(full.vouchers, owners);
    assert.ok(ids(full).includes("old-voucher"));
    assert.ok(full.vouchers.totalCents > 0);
    assert.ok(full.packages.some(({ id }) => id === pack.id));
    // The dates of earlier visits still belong to the earlier days.
    const opened = await send("desk", "GET", `/packages/${pack.id}`);
    assert.equal(opened.package.earlierUses, 10);
    assert.deepEqual(opened.package.uses, []);
    await allow({
      ...all(false),
      ...desk,
      salesHistory: true,
      earlierDays: true,
    });
    const complete = await send("desk", "GET", `/packages/${pack.id}`);
    assert.equal(complete.package.earlierUses, undefined);
    assert.equal(complete.package.uses.length, 10);
  });

  await t.test(
    "a wrong detail can be corrected without the right to refund",
    async () => {
      const sold = await voucher();
      await allow({ ...all(false), vouchers: true });
      const corrected = await send(
        "desk",
        "POST",
        `/sales/vouchers/${sold.id}/change`,
        {
          requestId: randomUUID(),
          kind: "replaced",
          reason: "Wrong name",
          confirmed: true,
          expectedRemainingCents: 300000,
          details: {
            recipientName: "Fictional other name",
            senderName: "Fictional sender",
            message: "Enjoy",
            expiresOn: null,
            design: { ...DEFAULT_DESIGN },
          },
        },
        201,
      );
      assert.equal(corrected.kind, "replaced");
    },
  );

  await t.test(
    "working hours are the only part of a profile that reception may change",
    async () => {
      const { id: memberId } = await send(
        "owner",
        "POST",
        "/therapists",
        {
          name: "Fictional Iva",
          fullName: "Fictional Iva Test",
          phone: "+381600000002",
          email: "iva@example.test",
          note: "Kept",
          bonus: { mode: "hourly", regularRate: 10000, requestedRate: 20000 },
        },
        201,
      );
      const profile = async () =>
        (await send("owner", "GET", "/catalogue")).therapists.find(
          ({ id }) => id === memberId,
        );
      const member = await profile();
      await allow({ ...all(false), teamHours: true });
      const hours = {
        version: member.version,
        weekly: week.map((day, index) => ({ ...day, enabled: index !== 0 })),
        timeOff: [shiftDate(today, 40)],
      };
      for (const extra of [
        { name: "Another name" },
        { active: false },
        { bonus: { mode: "none" } },
        { photo: { version: 0, jpeg: null } },
      ]) {
        const { error } = await send(
          "desk",
          "PUT",
          `/therapists/${member.id}`,
          { ...hours, ...extra },
          403,
        );
        assert.match(error, /only working hours and days off/);
      }
      // What is left out must not be reset to a usual week.
      for (const key of ["weekly", "timeOff"]) {
        const { [key]: left, ...rest } = hours;
        await send("desk", "PUT", `/therapists/${member.id}`, rest, 400);
      }
      await send("desk", "PUT", `/therapists/${member.id}`, hours);
      await send("desk", "PUT", `/therapists/${member.id}`, hours, 409);
      await send("desk", "POST", "/therapists", { name: "Fictional" }, 403);
      const { version, weekly, timeOff, ...kept } = await profile();
      assert.equal(version, member.version + 1);
      assert.deepEqual(
        { weekly, timeOff },
        {
          weekly: hours.weekly,
          timeOff: hours.timeOff,
        },
      );
      const { version: v, weekly: w, timeOff: o, ...before } = member;
      assert.deepEqual(kept, before);
      assert.equal(kept.note, "Kept");
      assert.ok(kept.bonus);
      const { actor_id } = await sql(
        "SELECT actor_id FROM audit_log WHERE entity='therapists' AND action='update' ORDER BY id DESC",
      ).first();
      assert.equal(actor_id, "desk");
    },
  );

  await t.test("some things always stay with the owner", async () => {
    await allow(all(true));
    for (const [method, path, body] of [
      ["GET", "/users"],
      ["POST", "/users", { login: "someone.new", role: "owner" }],
      ["PUT", "/users/evening", { version: 1, password: PASSWORD }],
      ["PUT", "/users/evening/active", { active: false }],
      ["GET", `/therapists/${therapistId}/access`],
      ["PUT", `/therapists/${therapistId}/bonus`, { mode: "none" }],
      ["PUT", `/photos/therapists/${therapistId}`, { version: 0, jpeg: null }],
      ["POST", "/account-preview", { userId: "evening" }],
      ["GET", "/audit"],
      ["GET", "/clients/export.csv"],
      ["POST", "/clients/import/inspect", {}],
      ["POST", "/clients/import/bulk/start", {}],
      ["GET", "/calendar-corrections"],
      ["GET", "/reports/monthly"],
      ["GET", "/reports/archive"],
      ["POST", "/reports/recipients/request", {}],
      ["POST", "/reports/voucher-import/preview", {}],
      ["GET", "/report-access/tokens"],
      ["GET", "/history/jobs"],
      ["GET", "/history/links"],
      ["GET", "/history/previews"],
      ["POST", "/history/salon/preview", {}],
      ["POST", "/history/imports/review", {}],
    ])
      await send("desk", method, path, body, 403);
  });

  await t.test("View as member follows the chosen permissions", async () => {
    await allow({ ...all(false), earlierDays: true });
    const session = await send("owner", "POST", "/account-preview", {
      userId: "desk",
    });
    assert.deepEqual(session.user.permissions, {
      ...all(false),
      earlierDays: true,
    });
    assert.deepEqual(
      (await send("owner", "GET", "/session")).user.permissions,
      session.user.permissions,
    );
    await send("owner", "GET", `/appointments?from=${yesterday}`);
    await send("owner", "GET", "/sales/vouchers", null, 403);
    await send("owner", "GET", "/packages", null, 403);
    await send("owner", "DELETE", "/account-preview");
    await send("owner", "GET", "/sales/vouchers");
  });
});
