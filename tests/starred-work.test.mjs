import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { Log, LogLevel, Miniflare, convertV4MiniflareOptions } from "miniflare";
import { STARRED_PERMISSIONS } from "../src/permissions.mjs";
import { belgradeToday, shiftDate } from "../src/reports.mjs";
import { digest, hashPassword, token } from "../src/security.mjs";
import { DEFAULT_DESIGN } from "../src/voucher-render.mjs";

// What an account with "Starred only" does with the rest of the app. Everything
// without a star has the word "plain" in each of its texts, so that none of it can
// reach the account unnoticed.
const ORIGIN = "https://starred-work.test";
const PASSWORD = "Fictional-password-2026";
const NO_STAR = /no longer has a star/;
const NO_CLIENT = /This client is not open to your account/;
const NO_VOUCHER = /No voucher with a star was found/;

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

test("An account with Starred only works with the whole app on the real Worker + D1", async (t) => {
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
      d1Databases: { DB: "starred-work" },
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
  async function signIn(id) {
    const raw = token(),
      csrf = token();
    await sql(
      "INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at) VALUES(?,?,?,?,?)",
      digest(raw),
      id,
      csrf,
      Date.now() + 3600000,
      new Date().toISOString(),
    ).run();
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
    return raw && /json/.test(response.headers.get("content-type"))
      ? JSON.parse(raw)
      : raw;
  }
  const get = (who, path, status) => send(who, "GET", path, null, status);
  for (const [id, role] of [
    ["owner", "owner"],
    ["desk", "reception"],
    ["info", "reception"],
  ]) {
    await sql(
      "INSERT INTO users(id,email,name,password_hash,role,created_at) VALUES(?,?,?,?,?,?)",
      id,
      `${id}@example.test`,
      "Fictional " + id,
      hash,
      role,
      new Date().toISOString(),
    ).run();
    await signIn(id);
  }
  const change = async (body) => {
    const { version } = (await get("owner", "/users")).users.find(
      ({ id }) => id === "info",
    );
    await send("owner", "PUT", "/users/info", { version, ...body });
    await signIn("info");
  };
  await change({ role: "starred" });

  const today = belgradeToday(),
    yesterday = shiftDate(today, -1),
    day = shiftDate(today, 3),
    coming = (
      (step) => () =>
        shiftDate(today, ++step)
    )(9);
  const made = async (path, body) =>
      (await send("owner", "POST", path, body, 201)).id,
    ana = await made("/therapists", { name: "Fictional Ana" }),
    bea = await made("/therapists", { name: "Fictional Bea" }),
    massage = await made("/services", {
      name: "Fictional massage",
      duration: 60,
      priceCents: 470000,
      color: "#2e87a0",
    });
  const mila = {
      name: "Fictional Mila",
      phone: "+381600000101",
      email: "mila@example.test",
      instagram: "fictional.mila",
      note: "Likes it warm",
    },
    plain = {
      name: "Plain Person",
      phone: "+381600000999",
      email: "plain@example.test",
      instagram: "plain.person",
      note: "Plain note",
    },
    milaId = await made("/clients", mila),
    plainId = await made("/clients", plain);

  const booking = (extra) => ({
      date: day,
      start: 600,
      duration: 60,
      therapistId: ana,
      serviceId: massage,
      roomId: "r1",
      bed: 0,
      status: "booked",
      clientId: milaId,
      ...extra,
    }),
    book = async (who, extra, status = 201) =>
      (await send(who, "POST", "/appointments", booking(extra), status))
        .appointment,
    rest = (extra) => ({
      date: day,
      start: 900,
      duration: 60,
      resourceType: "therapist",
      resourceId: ana,
      bed: null,
      title: "Fictional pause",
      blocksAvailability: true,
      ...extra,
    }),
    block = async (who, extra, status = 201) =>
      (await send(who, "POST", "/calendar-blocks", rest(extra), status)).block,
    gift = (extra) => ({
      kind: "amount",
      priceCents: 300000,
      recipientName: "Fictional recipient",
      senderName: "Fictional sender",
      message: "Enjoy",
      expiresOn: null,
      design: { ...DEFAULT_DESIGN },
      ...extra,
    }),
    plainGift = (extra) =>
      gift({
        recipientName: "Plain recipient",
        senderName: "Plain sender",
        message: "Plain message",
        ...extra,
      }),
    sell = async (who, items, extra, status = 201) =>
      (
        await send(
          who,
          "POST",
          "/sales/checkout",
          {
            requestId: randomUUID(),
            items,
            buyerId: milaId,
            paymentMethod: "cash",
            paymentReference: "",
            paymentConfirmed: true,
            ...extra,
          },
          status,
        )
      ).sale,
    pack = async (who, extra, status = 201) =>
      (
        await send(
          who,
          "POST",
          "/packages",
          {
            buyerClientId: milaId,
            serviceIds: [massage],
            shared: [],
            amountCents: 3900000,
            paymentMethod: "card",
            requestId: randomUUID(),
            ...extra,
          },
          status,
        )
      ).package,
    use = (who, voucher, appointment, status = 201, extra = {}) =>
      send(
        who,
        "POST",
        "/sales/redemptions",
        {
          requestId: randomUUID(),
          voucherId: voucher.id,
          voucherCode: voucher.code,
          appointmentId: appointment.id,
          appointmentVersion: appointment.version,
          appliedCents: 100000,
          confirmed: true,
          ...extra,
        },
        status,
      ),
    reverse = (who, id, status = 200) =>
      send(
        who,
        "POST",
        `/sales/redemptions/${id}/reverse`,
        {
          requestId: randomUUID(),
          reason: "Fictional mistake",
          confirmed: true,
        },
        status,
      ),
    calendar = (who, date) => get(who, `/appointments?from=${date}&to=${date}`),
    star = (path, starred = true) =>
      send("owner", "PUT", path + "/star", { starred }),
    hasStar = async (table, id) =>
      Boolean(await sql(`SELECT 1 FROM ${table} WHERE item_id=?`, id).first());
  async function imported(id, date, record, clientId = null) {
    await db.batch([
      sql(
        "INSERT INTO history_archive_refs VALUES('fresha',?,?,'appointment')",
        id,
        id,
      ),
      sql(
        "INSERT INTO history_archive VALUES(?,'import','fresha',?,'',?,?,'New','unknown',?,600,60,?,'2026-10-25')",
        id,
        id,
        clientId,
        `evidence-${id}`,
        date,
        JSON.stringify({ requestState: "no", ...record }),
      ),
    ]);
    return id;
  }

  // The same of everything twice: once with a star, once without.
  await calendar("owner", today);
  await sql(
    "INSERT INTO history_imports VALUES('import','owner','request','hash','commit','fresha','preview',1,'{}','2026-10-25')",
  ).run();
  const marked = await book("owner", {
      starred: true,
      note: "Marked note",
      tagChanges: { appointment: { add: ["Marked tag"] } },
    }),
    unmarked = await book("owner", {
      start: 720,
      clientId: plainId,
      note: "Plain note",
      tagChanges: {
        appointment: { add: ["Plain tag"] },
        client: { add: ["Plain client tag"] },
      },
    }),
    [markedGift, plainOfMila] = (
      await sell("owner", [gift({ starred: true }), plainGift()])
    ).vouchers,
    [plainVoucher] = (
      await sell("owner", [plainGift()], {
        buyerId: plainId,
        paymentReference: "Plain reference",
      })
    ).vouchers,
    markedPack = await pack("owner", { starred: true, name: "Marked package" }),
    plainPack = await pack("owner", {
      buyerClientId: plainId,
      name: "Plain package",
    }),
    markedRest = await block("owner", { starred: true }),
    plainRest = await block("owner", {
      start: 1020,
      title: "Plain pause",
      note: "Plain note",
    }),
    markedOld = await imported("marked-import", day, {
      sourceClientLabel: "Marked Client",
      sourceTherapistLabel: "Marked Therapist",
      sourceServiceLabel: "Marked Treatment",
      sourceRoomLabel: "Marked Room",
      note: "Marked note",
    }),
    plainOld = await imported(
      "plain-import",
      day,
      {
        sourceClientLabel: "Plain Client",
        sourceTherapistLabel: "Plain Therapist",
        sourceServiceLabel: "Plain Treatment",
        sourceRoomLabel: "Plain Room",
        note: "Plain note",
      },
      plainId,
    ),
    doneMarked = await book("owner", {
      date: today,
      status: "done",
      starred: true,
    }),
    donePlain = await book("owner", {
      date: today,
      status: "done",
      start: 720,
      clientId: plainId,
      note: "Plain note",
    });
  await star(`/history/appointments/${markedOld}`);
  const hidden = [
    plainId,
    unmarked.id,
    plainOfMila.id,
    plainOfMila.code,
    plainVoucher.id,
    plainVoucher.code,
    plainPack.id,
    plainPack.code,
    plainRest.id,
    plainOld,
    donePlain.id,
  ];
  const saleOf = async (id) =>
    (await sql("SELECT sale_id FROM gift_vouchers WHERE id=?", id).first())
      .sale_id;
  const saleId = await saleOf(markedGift.id),
    plainSaleId = await saleOf(plainVoucher.id);

  await t.test("nothing without a star is in any answer", async () => {
    const month = `from=${shiftDate(day, -30)}&to=${day}`,
      report = `preset=custom&from=${shiftDate(day, -40)}&to=${shiftDate(day, 40)}`,
      reports = [
        report,
        ...["therapist", "day", "month", "treatment"].map(
          (group) => `${report}&group=${group}`,
        ),
        `${report}&status=done`,
        `${report}&source=history`,
        `${report}&source=native&compare=1`,
      ],
      answers = new Map();
    for (const path of [
      "/session",
      "/catalogue",
      `/appointments?${month}`,
      `/appointments?from=${today}&to=${today}`,
      `/history/appointments/${markedOld}`,
      "/clients?q=",
      ...[
        plain.name,
        "plain",
        plain.phone,
        "0999",
        plain.email,
        plain.instagram,
      ].map((q) => `/clients?q=${encodeURIComponent(q)}`),
      `/clients/${milaId}`,
      `/clients/${milaId}/calendar-context`,
      `/clients/${milaId}/history?page=0`,
      `/tags?clientId=${milaId}&appointmentId=${marked.id}`,
      ...["client", "appointment"].flatMap((scope) => [
        `/tags/suggestions?scope=${scope}&q=`,
        `/tags/suggestions?scope=${scope}&q=pla`,
      ]),
      "/packages",
      `/packages/${markedPack.id}`,
      ...[milaId, plainId].map(
        (id) =>
          `/packages/eligible?clientId=${id}&serviceId=${massage}&duration=60`,
      ),
      "/sales/settings",
      "/sales/checkout-options",
      "/sales/vouchers",
      "/sales/vouchers?q=plain",
      `/sales/vouchers?q=${plainVoucher.code}`,
      "/sales/vouchers.csv",
      "/sales/vouchers.csv?q=plain",
      `/sales/vouchers/${markedGift.id}`,
      `/sales/vouchers/${markedGift.id}/print`,
      `/sales/orders/${saleId}`,
      `/sales/voucher-lookup?code=${markedGift.code}`,
      `/sales/redemption-appointments?date=${today}`,
      `/sales/appointments/${marked.id}`,
      ...reports.map((query) => `/reports/appointments?${query}`),
      ...["summary", "details"].map(
        (view) => `/reports/appointments.csv?${report}&view=${view}`,
      ),
      ...["", ".csv"].flatMap((kind) => [
        `/reports/vouchers${kind}?${report}`,
        `/reports/vouchers${kind}?${report}&source=native&appointments=1`,
      ]),
      ...["bookings", "packages", "vouchers"].flatMap((section) => [
        `/starred/${section}`,
        `/starred/${section}?q=plain`,
        `/starred/${section}?q=${plainVoucher.code}`,
      ]),
      `/starred/bookings/${marked.id}`,
      `/starred/bookings/${markedOld}`,
      `/starred/packages/${markedPack.id}`,
      `/starred/vouchers/${markedGift.id}`,
      `/calendar-free?date=${day}&start=720&duration=60`,
    ])
      answers.set(path, await get("info", path));
    for (const [path, answer] of answers) {
      const text = JSON.stringify(answer);
      assert.doesNotMatch(text, /plain/i, path);
      for (const id of hidden)
        assert.equal(text.includes(id), false, `${path} ${id}`);
    }
    // And the same addresses do hold it for the owner, so the check is not blind.
    for (const path of [
      `/appointments?${month}`,
      "/clients?q=plain",
      "/sales/vouchers?q=plain",
      "/sales/vouchers.csv",
      "/packages",
      "/tags/suggestions?scope=appointment&q=pla",
      `/reports/appointments.csv?${report}&view=details`,
      `/sales/vouchers/${markedGift.id}`,
    ])
      assert.match(
        JSON.stringify(await get("owner", path)),
        /plain/i,
        `owner ${path}`,
      );
    // What has a star is there.
    for (const [path, expected] of [
      [`/appointments?${month}`, marked.id],
      [`/appointments?${month}`, "Marked Client"],
      [`/appointments?${month}`, markedRest.id],
      ["/clients?q=", milaId],
      [`/clients/${milaId}`, "Likes it warm"],
      ["/packages", markedPack.id],
      ["/sales/vouchers", markedGift.code],
      ["/tags/suggestions?scope=appointment&q=", "Marked tag"],
    ])
      assert.ok(JSON.stringify(answers.get(path)).includes(expected), path);
  });

  await t.test("what has no star cannot be opened or changed", async () => {
    const state = async () =>
      (
        await db.batch(
          [
            "SELECT * FROM appointments ORDER BY id",
            "SELECT * FROM clients ORDER BY id",
            "SELECT * FROM calendar_blocks ORDER BY id",
            "SELECT * FROM voucher_register ORDER BY id",
            "SELECT * FROM massage_package_balances ORDER BY id",
            "SELECT * FROM history_appointment_corrections ORDER BY id",
            "SELECT count(*) FROM audit_log",
          ].map((query) => db.prepare(query)),
        )
      ).map(({ results }) => results);
    const before = await state(),
      details = { recipientName: "", expiresOn: null, design: DEFAULT_DESIGN },
      { redemption } = await use("owner", plainVoucher, donePlain);
    await reverse("owner", redemption.id);
    const after = await state();
    after.at(-1)[0] = before.at(-1)[0];
    assert.deepEqual(after, before);
    const settled = await state();
    for (const [method, path, body, message = NO_STAR] of [
      ["PUT", `/appointments/${unmarked.id}`, { ...unmarked, note: "x" }],
      ["GET", `/history/appointments/${plainOld}`],
      [
        "PATCH",
        `/history/appointments/${plainOld}`,
        { version: "x", changes: { note: "x" } },
      ],
      ["PUT", `/calendar-blocks/${plainRest.id}`, { ...plainRest, title: "x" }],
      [
        "DELETE",
        `/calendar-blocks/${plainRest.id}`,
        { version: plainRest.version },
      ],
      ["GET", `/clients/${plainId}`, null, NO_CLIENT],
      ["GET", `/clients/${plainId}/calendar-context`, null, NO_CLIENT],
      ["GET", `/clients/${plainId}/history`, null, NO_CLIENT],
      ["PUT", `/clients/${plainId}`, { ...plain, version: 1 }, NO_CLIENT],
      ["GET", `/photos/clients/${plainId}`, null, NO_CLIENT],
      ["PATCH", `/tags/clients/${plainId}`, { add: ["x"] }, NO_CLIENT],
      ["GET", `/tags?clientId=${plainId}`, null, NO_CLIENT],
      ["GET", `/tags?appointmentId=${unmarked.id}`],
      ["GET", `/packages/${plainPack.id}`],
      [
        "PUT",
        `/packages/${plainPack.id}`,
        { name: "x", version: plainPack.version },
      ],
      [
        "POST",
        `/packages/${plainPack.id}/changes`,
        { kind: "void", requestId: randomUUID(), reason: "xxx" },
      ],
      [
        "POST",
        `/packages/${plainPack.id}/uses`,
        { clientId: plainId, requestId: randomUUID(), date: today },
      ],
      ["DELETE", `/packages/${plainPack.id}/uses/some-use`],
      ["GET", `/sales/orders/${plainSaleId}`],
      ["GET", `/sales/vouchers/${plainVoucher.id}`],
      ["GET", `/sales/vouchers/${plainOfMila.id}`],
      ["GET", `/sales/vouchers/${plainVoucher.id}/print`],
      ["POST", `/sales/vouchers/${plainVoucher.id}/gift-link`, {}],
      [
        "POST",
        `/sales/vouchers/${plainVoucher.id}/email-preview`,
        { recipientEmail: "x@example.test", subject: "x" },
      ],
      [
        "POST",
        `/sales/vouchers/${plainVoucher.id}/correction-preview`,
        { details },
      ],
      [
        "POST",
        `/sales/vouchers/${plainVoucher.id}/change`,
        {
          kind: "void",
          requestId: randomUUID(),
          expectedRemainingCents: 300000,
          reason: "xxx",
          confirmed: true,
          noPaymentConfirmed: true,
        },
      ],
      [
        "GET",
        `/sales/voucher-lookup?code=${plainVoucher.code}`,
        null,
        NO_VOUCHER,
      ],
      ["GET", `/sales/appointments/${donePlain.id}`],
      ["POST", `/sales/redemptions/${redemption.id}/reverse`, {}],
      ["GET", `/starred/bookings/${unmarked.id}`],
      ["GET", `/starred/bookings/${plainOld}`],
      ["GET", `/starred/packages/${plainPack.id}`],
      ["GET", `/starred/vouchers/${plainVoucher.id}`],
      // One that never existed gets the same answer.
      ["GET", `/clients/${randomUUID()}`, null, NO_CLIENT],
      ["GET", `/sales/vouchers/${randomUUID()}`],
      ["GET", "/sales/voucher-lookup?code=R-99999", null, NO_VOUCHER],
    ]) {
      const { error } = await send("info", method, path, body, 404);
      assert.match(error, message, `${method} ${path}`);
    }

    // Neither does a form of its own bring it in.
    for (const [path, body, message = NO_CLIENT] of [
      ["/appointments", booking({ date: coming(), clientId: plainId })],
      [
        "/appointments",
        booking({
          date: coming(),
          payment: {
            method: "package",
            packageId: plainPack.id,
            requestId: randomUUID(),
          },
        }),
        NO_STAR,
      ],
      [
        "/packages",
        {
          buyerClientId: plainId,
          serviceIds: [massage],
          shared: [],
          amountCents: 100000,
          paymentMethod: "cash",
          requestId: randomUUID(),
        },
      ],
      [
        "/packages",
        {
          buyerClientId: milaId,
          serviceIds: [massage],
          shared: [{ clientId: plainId, limit: 1 }],
          amountCents: 100000,
          paymentMethod: "cash",
          requestId: randomUUID(),
        },
      ],
      [
        "/sales/checkout",
        {
          requestId: randomUUID(),
          items: [gift()],
          buyerId: plainId,
          paymentMethod: "cash",
          paymentReference: "",
          paymentConfirmed: true,
        },
      ],
      [
        "/sales/redemptions",
        {
          requestId: randomUUID(),
          voucherId: plainVoucher.id,
          appointmentId: doneMarked.id,
          appointmentVersion: doneMarked.version,
          appliedCents: 100000,
          confirmed: true,
        },
        NO_VOUCHER,
      ],
      [
        "/sales/redemptions",
        {
          requestId: randomUUID(),
          voucherId: markedGift.id,
          appointmentId: donePlain.id,
          appointmentVersion: donePlain.version,
          appliedCents: 100000,
          confirmed: true,
        },
        NO_STAR,
      ],
    ]) {
      const { error } = await send("info", "POST", path, body, 404);
      assert.match(error, message, path);
    }
    for (const [path, body, message = NO_CLIENT] of [
      [`/appointments/${marked.id}`, { ...marked, clientId: plainId }],
      [
        `/packages/${markedPack.id}`,
        {
          name: markedPack.name,
          version: markedPack.version,
          shared: [{ clientId: plainId, limit: 1 }],
        },
      ],
      [
        `/appointments/${marked.id}`,
        {
          ...marked,
          payment: { method: "package", packageId: plainPack.id },
        },
        NO_STAR,
      ],
    ]) {
      const { error } = await send("info", "PUT", path, body, 404);
      assert.match(error, message, path);
    }
    const { version } = await get("info", `/history/appointments/${markedOld}`);
    for (const clientId of [plainId, randomUUID()]) {
      const { error } = await send(
        "info",
        "PATCH",
        `/history/appointments/${markedOld}`,
        { version, changes: { clientId } },
        404,
      );
      assert.match(error, NO_CLIENT);
    }
    assert.deepEqual(await state(), settled);
  });

  await t.test("a booking of its own has a star", async () => {
    const date = coming(),
      mine = await book("info", {
        date,
        grossCents: 470000,
        netCents: 400000,
        note: "From the info account",
        starred: false,
      });
    // It learns of no star, and the owner sees it with one.
    assert.equal(Object.hasOwn(mine, "starred"), false);
    assert.equal(mine.netCents, 400000);
    const [seen] = (await calendar("owner", date)).appointments;
    assert.deepEqual([seen.id, seen.starred], [mine.id, true]);
    const moved = (
      await send("info", "PUT", `/appointments/${mine.id}`, {
        ...mine,
        start: 660,
        therapistId: bea,
        status: "confirmed",
      })
    ).appointment;
    assert.deepEqual(
      (await calendar("info", date)).appointments.map((a) => [
        a.id,
        a.start,
        a.therapistId,
        a.status,
      ]),
      [[mine.id, 660, bea, "confirmed"]],
    );
    // An earlier day is open to it too.
    const earlier = await book("info", { date: yesterday, status: "done" });
    assert.equal(earlier.status, "done");
    await send("info", "PUT", `/appointments/${moved.id}`, {
      ...moved,
      status: "cancelled",
    });

    // A star that is taken off takes the booking away from it.
    await star(`/appointments/${mine.id}`, false);
    await send(
      "info",
      "PUT",
      `/appointments/${mine.id}`,
      { ...moved, note: "x" },
      404,
    );
    assert.deepEqual((await calendar("info", date)).appointments, []);
  });

  // Changes a booking as it is now, whoever saved it last.
  const saved = async (id, date) =>
      (await calendar("owner", date)).appointments.find((a) => a.id === id),
    alter = async (who, { id, date }, values, status) =>
      (
        await send(
          who,
          "PUT",
          `/appointments/${id}`,
          { ...(await saved(id, date)), ...values },
          status,
        )
      ).appointment,
    places = (list) =>
      list.map((a) => [a.start, a.duration, a.therapistId, a.roomId, a.bed]);

  await t.test(
    "it books over what it does not see, and the salon sees both",
    async () => {
      const date = coming(),
        theirs = await book("desk", { date, clientId: plainId }),
        mine = await book("info", { date, start: 630 });
      assert.deepEqual(places((await calendar("info", date)).appointments), [
        [630, 60, ana, "r1", 0],
      ]);
      const both = (await calendar("desk", date)).appointments;
      assert.deepEqual(places(both), [
        [600, 60, ana, "r1", 0],
        [630, 60, ana, "r1", 0],
      ]);
      assert.deepEqual(
        both.map((a) => [a.id, a.starred]),
        [
          [theirs.id, false],
          [mine.id, true],
        ],
      );

      // What it sees stops it, as everything stops everyone else. The answer names
      // nobody.
      const taken = [
        ["info", { start: 640, roomId: "r3" }],
        ["info", { start: 640, therapistId: bea }],
        ["desk", { start: 610, roomId: "r3" }],
        ["desk", { start: 675, roomId: "r3" }],
        ["owner", { start: 610, therapistId: bea }],
        ["owner", { start: 675, therapistId: bea }],
      ];
      for (const [who, extra] of taken) {
        const { error } = await send(
          who,
          "POST",
          "/appointments",
          booking({ date, clientId: null, ...extra }),
          409,
        );
        assert.equal(
          error,
          "That therapist or table is already booked. Choose another time or resource.",
        );
      }
      // A setting left over from another role opens nothing.
      const leftover = "account_permissions WHERE user_id='owner'";
      assert.equal(await sql(`SELECT 1 FROM ${leftover}`).first(), null);
      await sql(
        "INSERT INTO account_permissions(user_id,starred_only,updated_at) VALUES('owner',1,'2026-12-28')",
      ).run();
      await book("owner", { date, start: 610, roomId: "r3" }, 409);
      await sql(`DELETE FROM ${leftover}`).run();
      // One right after the other is no overlap.
      await book("info", { date, start: 690 });
      await book("desk", { date, start: 750 });
      assert.equal((await calendar("owner", date)).appointments.length, 4);

      // Without its star it is one more thing that the account does not see.
      await star(`/appointments/${mine.id}`, false);
      await book("info", { date, start: 630, roomId: "r3" });
      await book("desk", { date, start: 630, roomId: "r2" }, 409);
    },
  );

  await t.test("either of two that meet can still be changed", async () => {
    // In the room with one table, so that both of them stay on it.
    const single = { date: coming(), roomId: "r3" },
      { date } = single,
      theirs = await book("desk", single),
      mine = await book("info", { ...single, start: 630 }),
      later = await book("desk", { ...single, start: 720 });
    // Everything short of meeting something else.
    for (const booked of [theirs, mine])
      for (const values of [
        { status: "confirmed", note: "Fictional" },
        { duration: 55 },
        { start: booked.start + 5 },
        { status: "done" },
      ])
        await alter("desk", booked, values);
    await alter("desk", mine, { duration: 90 }, 409);
    await alter("desk", theirs, { start: 700 }, 409);
    await alter("info", mine, { duration: 90 });
    assert.deepEqual(places((await calendar("owner", date)).appointments), [
      [605, 55, ana, "r3", 0],
      [635, 90, ana, "r3", 0],
      [720, 60, ana, "r3", 0],
    ]);

    // Reception takes them apart, first the therapist and then the table.
    await alter("desk", mine, { therapistId: bea });
    await alter("desk", mine, { therapistId: ana }, 409);
    await alter("desk", mine, { roomId: "r2" });
    await alter("desk", mine, { roomId: "r3" }, 409);
    await alter("desk", mine, { therapistId: ana }, 409);

    // Given back its place, a cancelled booking is a new one.
    await alter("info", mine, { roomId: "r3", therapistId: ana });
    await alter("desk", mine, { status: "cancelled" });
    await alter("desk", mine, { status: "booked" }, 409);
    await alter("info", mine, { status: "booked" });
    await alter("desk", later, { status: "no_show" });
    await alter("desk", later, { status: "booked" }, 409);
    await alter("desk", mine, { duration: 60 });
    await alter("desk", later, { status: "booked" });
  });

  await t.test("blocked time and bookings can meet the same way", async () => {
    const date = coming(),
      later = coming(),
      stops = "This time conflicts with an appointment or blocked time.",
      refused = async (who, path, body, method = "POST") =>
        assert.ok(
          (await send(who, method, path, body, 409)).error.startsWith(stops),
        );
    const theirs = await book("desk", { date }),
      mine = await block("info", { date, start: 630, duration: 90 });
    assert.deepEqual((await calendar("info", date)).appointments, []);
    assert.deepEqual(
      (await calendar("owner", date)).blocks.map((b) => [b.id, b.starred]),
      [[mine.id, true]],
    );
    await refused("info", "/appointments", booking({ date, start: 660 }));
    await refused("desk", "/appointments", booking({ date, start: 660 }));
    await refused("desk", "/calendar-blocks", rest({ date, start: 615 }));
    await refused("info", "/calendar-blocks", rest({ date, start: 700 }));
    // Under it the booking stays as good as any other.
    await alter("desk", theirs, { status: "confirmed" });
    await alter("desk", theirs, { duration: 90 });
    await alter("desk", theirs, { start: 615, roomId: "r3" });
    // And so does the blocked time above it, up to the next booking.
    await book("desk", { date, start: 780 });
    const longer = { ...mine, title: "Fictional", duration: 120 };
    const { block: now } = await send(
      "desk",
      "PUT",
      `/calendar-blocks/${mine.id}`,
      longer,
    );
    await refused(
      "desk",
      `/calendar-blocks/${mine.id}`,
      { ...now, duration: 180 },
      "PUT",
    );
    await send("info", "PUT", `/calendar-blocks/${mine.id}`, {
      ...now,
      duration: 180,
    });

    // The other way round: a room that the salon has closed.
    const closed = { resourceType: "room", resourceId: "r1" };
    await block("owner", { ...closed, date: later, start: 600 });
    await refused("desk", "/appointments", booking({ date: later }));
    const inside = await book("info", { date: later });
    await alter("desk", inside, { status: "confirmed", duration: 45 });
    await alter("desk", inside, { start: 660 });
    await refused(
      "desk",
      `/appointments/${inside.id}`,
      { ...(await saved(inside.id, later)), start: 615 },
      "PUT",
    );
  });

  await t.test(
    "a table it cannot know to be taken gives way to a free one",
    async () => {
      const date = coming(),
        mine = await book("info", { date, start: 600 }),
        table = async (values) => (await alter("info", mine, values)).bed;
      await book("desk", { date, start: 720, therapistId: bea });
      // Moved there, at another time or from another room.
      assert.equal(await table({ start: 720 }), 1);
      assert.equal(await table({ start: 840 }), 1);
      assert.equal(await table({ start: 840, roomId: "r2", bed: 0 }), 0);
      assert.equal(await table({ start: 720, roomId: "r1", bed: 0 }), 1);
      // Chosen by hand in the same room, and then left alone.
      assert.equal(await table({ bed: 0 }), 0);
      assert.equal(await table({ note: "Fictional", status: "confirmed" }), 0);
      assert.equal(await table({ duration: 75 }), 1);
      // With nothing free it stays where it was put.
      await block("desk", {
        date,
        start: 960,
        resourceType: "room",
        resourceId: "r1",
      });
      assert.equal(await table({ start: 960, duration: 60 }), 1);
      // A room with one table has no other, and a wrong table is still refused.
      await book("desk", { date, start: 1080, therapistId: bea, roomId: "r3" });
      assert.equal(await table({ start: 1080, roomId: "r3", bed: 0 }), 0);
      await alter("info", mine, { start: 1200, roomId: "r3", bed: 1 }, 400);
      // On an earlier day blocked time stands in nobody's way.
      const past = { date: shiftDate(today, -3), start: 600 };
      await block("owner", {
        ...past,
        resourceType: "room",
        resourceId: "r1",
        bed: 0,
      });
      const done = await book("info", { ...past, start: 720, status: "done" });
      assert.equal((await alter("info", done, { start: 600 })).bed, 0);
      // Everyone else is told, and chooses.
      const other = await book("desk", { date, start: 660, roomId: "r2" });
      await alter("desk", other, { start: 720, roomId: "r1" }, 409);
    },
  );

  await t.test(
    "it learns who is free at one time, and nothing else",
    async () => {
      const free = (query, status) =>
        get("info", `/calendar-free?${new URLSearchParams(query)}`, status);
      // Only what it sees stops it. The rest is told apart.
      const taken = async (query, { seen = [], hidden = [] }) => {
        const then = (list) => list.map((place) => ({ ...query, ...place }));
        assert.deepEqual(await free(query), {
          appointments: then(seen),
          hidden: then(hidden),
        });
      };
      const time = { date: day, start: 740, duration: 30 },
        table = (bed) => ({ roomId: "r1", bed });
      await taken(time, { hidden: [table(0), { therapistId: ana }] });
      await taken(
        { ...time, start: 620 },
        {
          seen: [table(0), { therapistId: ana }],
        },
      );
      // Blocked time is taken like any other.
      await taken(
        { date: day, start: 1035, duration: 5 },
        {
          hidden: [{ therapistId: ana }],
        },
      );
      await taken(
        { date: day, start: 930, duration: 5 },
        {
          seen: [{ therapistId: ana }],
        },
      );
      // The whole day tells neither how often nor why.
      const all = [table(0), { therapistId: ana }];
      await taken(
        { date: day, start: 600, duration: 720 },
        {
          seen: all,
          hidden: all,
        },
      );
      // Next to it is free, and so is a cancelled booking.
      for (const start of [660, 780])
        await taken({ date: day, start, duration: 60 }, {});

      const date = coming(),
        closed = { date, resourceType: "room", resourceId: "r1" };
      await block("owner", { ...closed, start: 600 });
      await block("owner", { ...closed, start: 720, bed: 1 });
      await block("owner", {
        ...closed,
        start: 840,
        blocksAvailability: false,
      });
      await taken(
        { date, start: 600, duration: 60 },
        {
          hidden: [table(0), table(1)],
        },
      );
      await taken({ date, start: 720, duration: 60 }, { hidden: [table(1)] });
      await taken({ date, start: 840, duration: 60 }, {});
      // On an earlier day blocked time stands in nobody's way.
      const earlier = {
        date: shiftDate(today, -2),
        start: 1200,
        duration: 60,
      };
      await block("owner", earlier);
      await taken(earlier, {});
      await book("info", { ...earlier, status: "done" });
      await taken(earlier, { seen: [table(0), { therapistId: ana }] });
      for (const wrong of [
        { ...time, date: "2026-02-30" },
        { ...time, start: "ten" },
        { ...time, start: -5 },
        { ...time, duration: 0 },
        { ...time, duration: 1445 },
        {},
      ])
        await free(wrong, 400);
    },
  );

  await t.test("blocked time of its own has a star", async () => {
    const date = coming(),
      mine = await block("info", { date, title: "Own pause" });
    assert.equal(Object.hasOwn(mine, "starred"), false);
    assert.equal((await calendar("owner", date)).blocks[0].starred, true);
    const { block: later } = await send(
      "info",
      "PUT",
      `/calendar-blocks/${mine.id}`,
      { ...mine, start: 960 },
    );
    assert.equal(later.start, 960);
    await send("info", "DELETE", `/calendar-blocks/${mine.id}`, {
      version: later.version,
    });
    assert.deepEqual((await calendar("info", date)).blocks, []);
  });

  await t.test(
    "a client comes with a star, by adding or by a full contact",
    async () => {
      const list = async (q = "") =>
        (await get("info", `/clients?q=${encodeURIComponent(q)}`)).clients.map(
          ({ id }) => id,
        );
      assert.deepEqual(await list(), [milaId]);
      const { id: addedId } = await send(
        "info",
        "POST",
        "/clients",
        { name: "Fictional Added", phone: "+381600000102" },
        201,
      );
      assert.deepEqual(await list("added"), [addedId]);
      await send("info", "PUT", `/clients/${addedId}`, {
        name: "Fictional Added",
        phone: "+381600000102",
        note: "Changed by info",
        version: 1,
      });
      const withBooking = await book("info", {
        date: coming(),
        clientId: undefined,
        newClient: { name: "Fictional Walk", phone: "+381600000103" },
      });
      assert.ok((await list()).includes(withBooking.clientId));
      // Also after the booking has lost its star.
      await star(`/appointments/${withBooking.id}`, false);
      assert.ok((await list()).includes(withBooking.clientId));

      // One it does not see yet is recognised, so nobody is added twice.
      const typed = async (query) =>
        (await get("info", `/clients/matches?${new URLSearchParams(query)}`))
          .matches;
      assert.deepEqual(await typed({ phone: "060 000 0999" }), [
        {
          id: plainId,
          name: plain.name,
          phone: plain.phone,
          instagram: "",
          matchedOn: ["phone"],
          closed: true,
        },
      ]);
      assert.deepEqual(await typed({ email: "PLAIN@example.test" }), [
        {
          id: plainId,
          name: plain.name,
          phone: "",
          instagram: "",
          matchedOn: ["email"],
          closed: true,
        },
      ]);
      const [known] = await typed({ phone: mila.phone });
      assert.equal(known.instagram, mila.instagram);
      assert.equal(Object.hasOwn(known, "closed"), false);
      for (const query of [
        { phone: "060 000 099" },
        { instagram: "plain.perso" },
        {},
      ])
        assert.deepEqual(await typed(query), []);
      const refused = await send(
        "info",
        "POST",
        "/clients",
        { name: "Somebody", phone: plain.phone },
        409,
      );
      assert.equal(refused.matches[0].closed, true);
      assert.doesNotMatch(
        JSON.stringify(refused),
        /plain@example|plain\.person|note/i,
      );

      // It opens with the whole contact, and with nothing less.
      const open = (body, status, id = plainId) =>
        send("info", "POST", `/clients/${id}/open`, body, status);
      for (const [body, status] of [
        [{}, 404],
        [{ phone: "+38160000099" }, 404],
        [{ phone: mila.phone }, 404],
        [{ email: "plain@example.tes" }, 404],
        [{ instagram: "not an address" }, 400],
        [{ name: plain.name }, 404],
      ])
        await open(body, status);
      await open({ phone: plain.phone }, 404, randomUUID());
      assert.equal(await hasStar("starred_clients", plainId), false);
      const { client } = await open({ phone: "0600000999" });
      assert.deepEqual(client, {
        id: plainId,
        name: plain.name,
        phone: plain.phone,
        email: plain.email,
        instagram: plain.instagram,
      });
      assert.deepEqual(
        await sql(
          "SELECT actor_id,action,entity FROM audit_log WHERE entity_id=? ORDER BY id DESC LIMIT 1",
          plainId,
        ).first(),
        { actor_id: "info", action: "add_star", entity: "clients" },
      );
      // The whole card, and of the visits only those with a star.
      const card = await get("info", `/clients/${plainId}`);
      assert.equal(card.client.note, plain.note);
      assert.deepEqual(card.appointments, []);
      assert.equal(card.appointmentSummary.total, 0);
      const history = await get("info", `/clients/${plainId}/history?page=0`);
      assert.equal(JSON.stringify(history).includes("Plain Treatment"), false);
      const theirs = await book("info", {
        date: coming(),
        clientId: plainId,
        note: "Second visit",
      });
      const again = await get("info", `/clients/${plainId}`);
      assert.deepEqual(
        again.appointments.map(({ id }) => id),
        [theirs.id],
      );
      assert.deepEqual(
        [again.appointmentSummary.total, again.appointmentSummary.completed],
        [1, 0],
      );
      assert.ok(
        (await get("owner", `/clients/${plainId}`)).appointmentSummary.total >
          1,
      );
      // No list of clients to take away.
      await get("info", "/clients/export.csv", 403);
      await sql("DELETE FROM starred_clients WHERE item_id=?", plainId).run();
      await star(`/appointments/${theirs.id}`, false);
      await get("info", `/clients/${plainId}`, 404);
    },
  );

  await t.test("it sells vouchers and works with them", async () => {
    const sale = await sell("info", [gift(), gift({ priceCents: 200000 })]);
    assert.equal(sale.totalCents, 500000);
    assert.equal(sale.vouchers.length, 2);
    for (const { id } of sale.vouchers)
      assert.equal(await hasStar("starred_vouchers", id), true);
    // A buyer it adds while selling stays open to it.
    const other = await sell("info", [gift()], {
      buyerId: undefined,
      newBuyer: { name: "Fictional Buyer", phone: "+381600000104" },
    });
    await get("info", `/clients/${other.buyerId}`);
    assert.equal(await hasStar("starred_clients", other.buyerId), true);

    // Of a sale with more vouchers it sees and counts those with a star.
    const shared = (await get("info", `/sales/vouchers/${markedGift.id}`)).sale;
    assert.deepEqual(
      shared.vouchers.map(({ id }) => id),
      [markedGift.id],
    );
    assert.deepEqual([shared.totalCents, shared.netCents], [300000, 300000]);
    assert.deepEqual(
      (await get("info", `/sales/orders/${saleId}`)).sale,
      shared,
    );
    assert.equal(
      (await get("owner", `/sales/orders/${saleId}`)).sale.totalCents,
      600000,
    );

    const register = await get("info", "/sales/vouchers"),
      stars = await sql(
        "SELECT COUNT(*) AS n,SUM(net_sale_cents) AS net FROM voucher_register v JOIN starred_vouchers x ON x.item_id=v.id",
      ).first();
    assert.equal(register.vouchers.length, stars.n);
    assert.ok(
      (await get("owner", "/sales/vouchers")).vouchers.length > stars.n,
    );

    const [first, second] = sale.vouchers;
    const { voucher } = await get(
      "info",
      `/sales/voucher-lookup?code=${first.code.toLowerCase()}`,
    );
    assert.equal(voucher.id, first.id);
    assert.match(
      await get("info", `/sales/vouchers/${first.id}/print`),
      new RegExp(first.code),
    );
    const link = await send(
      "info",
      "POST",
      `/sales/vouchers/${first.id}/gift-link`,
      {},
    );
    assert.match(JSON.stringify(link), /\/gift\//);
    const { delivery } = await send(
      "info",
      "POST",
      `/sales/vouchers/${first.id}/email-preview`,
      { recipientEmail: "friend@example.test", subject: "A gift" },
    );
    await get("info", `/sales/deliveries/${delivery.id}`);

    // The correction keeps the star, and the same correction once more is no
    // problem although the first voucher has lost its own.
    const correction = {
        kind: "replaced",
        requestId: randomUUID(),
        expectedRemainingCents: 200000,
        reason: "Fictional spelling",
        confirmed: true,
        details: {
          recipientName: "Fictional Corrected",
          expiresOn: null,
          design: { ...DEFAULT_DESIGN },
        },
      },
      fix = (status) =>
        send(
          "info",
          "POST",
          `/sales/vouchers/${second.id}/change`,
          correction,
          status,
        );
    const { replacementId } = await fix(201);
    assert.equal((await fix(200)).replacementId, replacementId);
    const corrected = (await get("info", `/sales/vouchers/${replacementId}`))
      .voucher;
    assert.equal(corrected.recipientName, "Fictional Corrected");
    assert.equal(corrected.replacesId, null);
    assert.equal(
      (await get("owner", `/sales/vouchers/${replacementId}`)).voucher
        .replacesId,
      second.id,
    );
    await get("info", `/sales/vouchers/${second.id}`, 404);
    for (const path of [
      `/sales/vouchers/${replacementId}`,
      `/sales/orders/${corrected.saleId}`,
      "/sales/vouchers",
      "/sales/vouchers.csv",
      `/sales/voucher-lookup?code=${corrected.code}`,
      "/starred/vouchers",
      `/starred/vouchers/${replacementId}`,
      `/appointments?from=${today}&to=${today}`,
    ]) {
      const answer = JSON.stringify(await get("info", path));
      assert.ok(answer.includes(corrected.code), path);
      assert.equal(answer.includes(second.id), false, path);
    }

    const close = (id, body) =>
      send(
        "info",
        "POST",
        `/sales/vouchers/${id}/change`,
        {
          requestId: randomUUID(),
          reason: "Fictional reason",
          confirmed: true,
          ...body,
        },
        201,
      );
    await close(replacementId, {
      kind: "void",
      expectedRemainingCents: 200000,
      noPaymentConfirmed: true,
    });
    await close(other.vouchers[0].id, {
      kind: "refund",
      expectedRemainingCents: 300000,
      refundPaidConfirmed: true,
      paymentMethod: "cash",
    });
    const closed = await get("info", `/sales/vouchers/${other.vouchers[0].id}`);
    assert.equal(closed.voucher.closure.kind, "refund");
  });

  await t.test(
    "a voucher pays for a booking when both have a star",
    async () => {
      const [voucher] = (await sell("info", [gift()])).vouchers;
      const { appointments } = await get(
        "info",
        `/sales/redemption-appointments?date=${today}`,
      );
      assert.deepEqual(
        appointments.map(({ id }) => id),
        [doneMarked.id],
      );
      const { redemption } = await use("info", voucher, doneMarked);
      const { redemptions } = await get(
        "info",
        `/sales/appointments/${doneMarked.id}`,
      );
      assert.equal(redemptions[0].id, redemption.id);

      // One of the two is enough to take the use back.
      await star(`/sales/vouchers/${voucher.id}`, false);
      await reverse("info", redemption.id);
      await star(`/sales/vouchers/${voucher.id}`);
      const { redemption: next } = await use("info", voucher, doneMarked);
      await star(`/appointments/${doneMarked.id}`, false);
      await reverse("info", next.id);
      const { redemption: last } = await use("owner", voucher, doneMarked);
      await star(`/sales/vouchers/${voucher.id}`, false);
      await reverse("info", last.id, 404);
      await reverse("owner", last.id);
      await star(`/appointments/${doneMarked.id}`);
      await star(`/sales/vouchers/${voucher.id}`);
    },
  );

  await t.test("it sells packages and works with them", async () => {
    const own = await pack("info", { name: "Own package" });
    assert.equal(await hasStar("starred_packages", own.id), true);
    const { packages } = await get("info", "/packages");
    assert.deepEqual(
      new Set(packages.map(({ id }) => id)),
      new Set([own.id, markedPack.id]),
    );
    const eligible = async () =>
      (
        await get(
          "info",
          `/packages/eligible?clientId=${milaId}&serviceId=${massage}&duration=60`,
        )
      ).packages.map(({ id }) => id);
    assert.deepEqual(
      new Set(await eligible()),
      new Set(packages.map((p) => p.id)),
    );

    const request = {
        date: coming(),
        payment: {
          method: "package",
          packageId: own.id,
          requestId: randomUUID(),
        },
      },
      paid = await book("info", request);
    // The same request once more finds the booking while it has a star.
    assert.equal((await book("info", request, 200)).id, paid.id);
    await star(`/appointments/${paid.id}`, false);
    const { error } = await send(
      "info",
      "POST",
      "/appointments",
      booking(request),
      404,
    );
    assert.match(error, NO_STAR);
    await star(`/appointments/${paid.id}`);
    assert.equal(
      (await get("info", `/packages/${own.id}`)).package.remaining,
      9,
    );
    const { id: useId } = (
      await send(
        "info",
        "POST",
        `/packages/${own.id}/uses`,
        { clientId: milaId, requestId: randomUUID(), date: today },
        201,
      )
    ).package.uses.find(({ source }) => source !== "appointment");
    await send("info", "DELETE", `/packages/${own.id}/uses/${useId}`);
    const { package: renamed } = await send(
      "info",
      "PUT",
      `/packages/${own.id}`,
      { name: "Renamed", version: own.version },
    );
    assert.equal(renamed.name, "Renamed");

    // The package that pays for a booking may stay when it has lost its star.
    await star(`/packages/${own.id}`, false);
    const { appointment } = await send(
      "info",
      "PUT",
      `/appointments/${paid.id}`,
      {
        ...paid,
        note: "Still paid",
        payment: { method: "package", packageId: own.id },
      },
    );
    assert.equal(appointment.note, "Still paid");
    assert.equal(appointment.payment.packageId, own.id);
    await get("info", `/packages/${own.id}`, 404);
    await star(`/packages/${own.id}`);
    await send(
      "info",
      "POST",
      `/packages/${own.id}/changes`,
      {
        kind: "refund",
        requestId: randomUUID(),
        expectedRemaining: 9,
        amountCents: 3000000,
        paymentMethod: "cash",
        reason: "Fictional refund",
        confirmed: true,
      },
      201,
    );
  });

  await t.test("reports count what has a star, and say so", async () => {
    const period = `preset=custom&from=${shiftDate(today, -30)}&to=${shiftDate(today, 60)}`,
      [own, all] = await Promise.all(
        ["info", "owner"].map((who) =>
          get(who, `/reports/appointments?${period}`),
        ),
      ),
      count = async (query) => (await sql(query).first()).n;
    const bookings = await count(
      "SELECT COUNT(*) AS n FROM appointments a JOIN starred_appointments x ON x.item_id=a.id",
    );
    assert.equal(own.totals.appointments, bookings + 1);
    assert.equal(
      all.totals.appointments,
      (await count("SELECT COUNT(*) AS n FROM appointments")) + 2,
    );
    const done = await sql(
      "SELECT COUNT(*) AS n,SUM(net_cents) AS net FROM appointments a JOIN starred_appointments x ON x.item_id=a.id WHERE a.status='done'",
    ).first();
    assert.equal(own.totals.completed, done.n);
    assert.equal(own.totals.revenueCents, done.net);
    assert.ok(all.totals.revenueCents > done.net);
    assert.equal(
      own.totals.voucherSalesCents,
      (
        await sql(
          "SELECT SUM(net_sale_cents) AS net FROM voucher_register v JOIN starred_vouchers x ON x.item_id=v.id WHERE v.closure_kind IS NOT 'replaced'",
        ).first()
      ).net,
    );
    assert.equal(
      own.totals.packageSalesCents,
      (
        await sql(
          "SELECT SUM(net_cents) AS net FROM massage_package_sale_totals p JOIN starred_packages x ON x.item_id=p.package_id",
        ).first()
      ).net,
    );
    assert.ok(all.totals.voucherSalesCents > own.totals.voucherSalesCents);
    assert.ok(all.totals.packageSalesCents > own.totals.packageSalesCents);

    // The same money on the page of voucher sales.
    const sales = await get(
      "info",
      `/reports/vouchers?${period}&appointments=1`,
    );
    assert.equal(sales.totals.netCents, own.totals.voucherSalesCents);
    assert.equal(sales.packages.netCents, own.totals.packageSalesCents);
    assert.equal(
      sales.days.reduce((sum, { appointmentsCents: cents }) => sum + cents, 0),
      own.totals.revenueCents,
    );

    // Every file says that it is only a part.
    for (const [path, name] of [
      [`/reports/appointments.csv?${period}&view=summary`, "appointments"],
      [`/reports/appointments.csv?${period}&view=details`, "appointments"],
      [`/reports/vouchers.csv?${period}`, "voucher-sales"],
      ["/sales/vouchers.csv", "gift-vouchers"],
    ])
      for (const who of ["info", "owner"]) {
        const response = await mf.dispatchFetch(ORIGIN + "/api" + path, {
            headers: sessions[who],
          }),
          [header, ...rows] = (await response.text())
            .trim()
            .replaceAll('"', "")
            .split(/\r?\n/),
          file = response.headers.get("content-disposition"),
          mine = who === "info";
        assert.ok(rows.length > 0, path);
        assert.equal(
          file.includes(`filename="rei-${mine ? "starred-" : ""}${name}`),
          true,
          file,
        );
        assert.equal(/,Records$/.test(header), mine, `${who} ${header}`);
        for (const row of rows)
          assert.equal(/,Only with a star$/.test(row), mine, `${who} ${row}`);
        assert.equal(/whole salon/.test(header), !mine && /summary/.test(path));
      }
  });

  await t.test("a tag is spelled like one that it sees", async () => {
    const tag = async (id, change) =>
      (await send("info", "PATCH", `/tags/clients/${id}`, change)).tags;
    // "Plain client tag" is on a client without a star.
    assert.deepEqual(await tag(milaId, { add: ["PLAIN client TAG"] }), [
      "PLAIN client TAG",
    ]);
    const { id } = await send(
      "info",
      "POST",
      "/clients",
      { name: "Fictional Tagged", phone: "+381600000105" },
      201,
    );
    assert.deepEqual(await tag(id, { add: ["plain CLIENT tag"] }), [
      "PLAIN client TAG",
    ]);
    await tag(milaId, { remove: ["plain client tag"] });
    await tag(id, { remove: ["plain client tag"] });
    // Everyone else keeps one spelling for the whole salon.
    const { tags } = await send("desk", "PATCH", `/tags/clients/${milaId}`, {
      add: ["PLAIN client TAG"],
    });
    assert.deepEqual(tags, ["Plain client tag"]);
    await tag(milaId, { remove: ["plain client tag"] });
  });

  await t.test("it changes treatments and working hours", async () => {
    const { id } = await send(
      "info",
      "POST",
      "/services",
      {
        name: "Fictional new massage",
        duration: 30,
        priceCents: 250000,
        color: "#2e87a0",
      },
      201,
    );
    assert.ok(id);
    const { therapists } = await get("info", "/catalogue"),
      { version, weekly } = therapists.find((t) => t.id === bea);
    await send("info", "PUT", `/therapists/${bea}`, {
      version,
      weekly,
      timeOff: [shiftDate(today, 200)],
    });
    // The rest of a profile stays with the owner.
    const { version: now } = (await get("info", "/catalogue")).therapists.find(
      (t) => t.id === bea,
    );
    // It cannot move what it does not see, so it hears who can.
    const date = coming();
    await book("owner", { date, therapistId: bea, clientId: plainId });
    for (const [who, message] of [
      ["info", /If you do not see them, ask the owner to move them first\.$/],
      ["owner", /working hours\. Move them first\.$/],
    ]) {
      const { error } = await send(
        who,
        "PUT",
        `/therapists/${bea}`,
        {
          version: now,
          weekly,
          timeOff: [date],
          ...(who === "owner" && { name: "Fictional Bea" }),
        },
        409,
      );
      assert.match(error, message);
    }
    await send(
      "info",
      "PUT",
      `/therapists/${bea}`,
      { version: now, weekly, timeOff: [], name: "Another name" },
      403,
    );
    await send("info", "POST", "/therapists", { name: "Somebody" }, 403);
  });

  await t.test("every function has its own switch", async () => {
    const only = (off) =>
      change({ permissions: { ...STARRED_PERMISSIONS, [off]: false } });
    const { appointments } = await calendar("info", day),
      mine = appointments.find(({ id }) => id === marked.id);
    for (const [off, attempts] of Object.entries({
      bookings: [
        ["POST", "/appointments", booking({ date: coming() })],
        ["PUT", `/appointments/${marked.id}`, mine],
        ["POST", "/calendar-blocks", rest({ date: coming() })],
        ["GET", `/calendar-free?date=${day}&start=720&duration=60`],
        ["GET", `/history/appointments/${markedOld}`],
      ],
      prices: [
        ["PUT", `/appointments/${marked.id}`, { ...mine, netCents: 100000 }],
      ],
      clients: [
        ["GET", `/clients/${milaId}`],
        ["POST", "/clients", { name: "Fictional" }],
      ],
      vouchers: [
        ["GET", "/sales/vouchers"],
        ["GET", "/sales/vouchers.csv"],
        ["GET", `/sales/vouchers/${markedGift.id}`],
        ["POST", "/sales/checkout", {}],
      ],
      packages: [
        ["GET", "/packages"],
        ["GET", `/packages/${markedPack.id}`],
        ["POST", "/packages", {}],
      ],
      refunds: [
        [
          "POST",
          `/sales/vouchers/${markedGift.id}/change`,
          {
            kind: "void",
            requestId: randomUUID(),
            expectedRemainingCents: 300000,
            reason: "Fictional",
            confirmed: true,
            noPaymentConfirmed: true,
          },
        ],
        [
          "POST",
          `/packages/${markedPack.id}/changes`,
          { kind: "void", requestId: randomUUID() },
        ],
      ],
      treatments: [["POST", "/services", {}]],
      teamHours: [["PUT", `/therapists/${ana}`, { version: 1 }]],
      reports: [
        ["GET", "/reports/appointments?preset=today"],
        ["GET", "/reports/appointments.csv?preset=today"],
        ["GET", "/reports/vouchers?preset=today"],
        ["GET", "/reports/vouchers.csv?preset=today"],
      ],
    })) {
      await only(off);
      for (const [method, path, body] of attempts) {
        const { error } = await send("info", method, path, body, 403);
        assert.match(error, /^Your account (has no access to|cannot change)/);
      }
      assert.equal((await calendar("info", day)).appointments.length, 1);
    }
    // With all of them off it still sees every detail, and changes nothing.
    await change({
      permissions: Object.fromEntries(
        Object.keys(STARRED_PERMISSIONS).map((key) => [key, false]),
      ),
    });
    const before = await sql("SELECT count(*) AS n FROM audit_log").first();
    assert.equal((await calendar("info", day)).appointments.length, 1);
    assert.equal((await calendar("info", yesterday)).appointments.length, 1);
    await get("info", "/catalogue");
    for (const [section, id] of [
      ["bookings", marked.id],
      ["bookings", markedOld],
      ["packages", markedPack.id],
      ["vouchers", markedGift.id],
    ]) {
      await get("info", `/starred/${section}`);
      const { item } = await get("info", `/starred/${section}/${id}`);
      assert.equal(item.id, id);
    }
    for (const [method, path, body] of [
      ["POST", "/appointments", booking({ date: coming() })],
      ["PUT", `/appointments/${marked.id}`, mine],
      ["DELETE", `/calendar-blocks/${markedRest.id}`, { version: 1 }],
      ["GET", "/clients?q="],
      ["GET", `/clients/matches?phone=${encodeURIComponent(mila.phone)}`],
      ["POST", `/clients/${plainId}/open`, { phone: plain.phone }],
      ["GET", "/sales/settings"],
      ["GET", `/sales/voucher-lookup?code=${markedGift.code}`],
      ["POST", "/sales/redemptions", {}],
    ])
      await send("info", method, path, body, 403);
    assert.deepEqual(
      await sql("SELECT count(*) AS n FROM audit_log").first(),
      before,
    );
  });
});
