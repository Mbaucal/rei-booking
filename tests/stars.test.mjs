import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { Log, LogLevel, Miniflare, convertV4MiniflareOptions } from "miniflare";
import {
  RECEPTION_PERMISSIONS,
  STARRED_PERMISSIONS,
} from "../src/permissions.mjs";
import { belgradeToday, shiftDate } from "../src/reports.mjs";
import { digest, hashPassword, token } from "../src/security.mjs";
import { CALENDAR_OVERLAP_SCHEMA } from "../src/calendar-overlap-schema.mjs";
import { STAR_SCHEMA, STARRED_WORK_SCHEMA } from "../src/star-schema.mjs";
import { newStar, seen, starColumn, starView } from "../src/stars.mjs";
import { DEFAULT_DESIGN } from "../src/voucher-render.mjs";

const ORIGIN = "https://stars.test";
const PASSWORD = "Fictional-password-2026";
const CLOSED =
  /^403 .*You do not have access to this action|^404 .*not open to your account/;
const NO_STAR = /no longer has a star/;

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

test("the star migrations match the automatic schema", async () => {
  for (const [file, schema] of [
    ["0039_stars.sql", STAR_SCHEMA],
    ["0040_starred_work.sql", STARRED_WORK_SCHEMA],
    ["0041_calendar_overlaps.sql", CALENDAR_OVERLAP_SCHEMA],
  ])
    assert.equal(
      await readFile(`migrations/${file}`, "utf8"),
      schema.join(";\n\n") + ";\n",
    );
});

test("only an account that may use stars learns of them", () => {
  const without = {
      role: "reception",
      permissions: { ...RECEPTION_PERMISSIONS, stars: false },
    },
    starredOnly = { ...without, starredOnly: true };
  for (const kind of [
    "appointment",
    "imported",
    "package",
    "voucher",
    "block",
    "client",
  ]) {
    for (const role of ["owner", "reception"])
      assert.match(starColumn({ role }, kind, "x.id"), /AS starred$/);
    for (const user of [without, { role: "therapist" }, starredOnly])
      assert.equal(starColumn(user, kind, "x.id"), "");
    // Everyone else sees all of it, also a report that is made for nobody.
    for (const user of [{ role: "owner" }, without, { role: "therapist" }, {}])
      assert.equal(seen(user, kind, "x.id"), "1");
    assert.match(seen(starredOnly, kind, "x.id"), /x\.id/);
  }
  assert.deepEqual(starView({}), {});
  assert.deepEqual(starView({ starred: 0 }), { starred: false });
  assert.deepEqual(starView({ starred: 1 }), { starred: true });
  // A form without a star is the same as one that does not know of stars.
  for (const value of [undefined, false])
    assert.equal(newStar(without, value), false);
  assert.equal(newStar({ role: "reception" }, true), true);
  assert.throws(() => newStar(without, true), { status: 403 });
  // What this account adds has a star, whatever its form says.
  for (const value of [undefined, false, true])
    assert.equal(newStar(starredOnly, value), true);
  for (const value of [null, 1, "true", {}])
    assert.throws(() => newStar({ role: "owner" }, value), { status: 400 });
});

test("Stars and the account that sees only them on the real Worker + D1", async (t) => {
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
      d1Databases: { DB: "stars" },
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
  async function person(id, role, therapistId = null) {
    await sql(
      "INSERT INTO users(id,email,name,password_hash,role,therapist_id,created_at) VALUES(?,?,?,?,?,?,?)",
      id,
      `${id}@example.test`,
      "Fictional " + id,
      hash,
      role,
      therapistId,
      new Date().toISOString(),
    ).run();
    await signIn(id);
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
  for (const [id, role] of [
    ["owner", "owner"],
    ["desk", "reception"],
    ["info", "reception"],
  ])
    await person(id, role);

  const today = belgradeToday(),
    yesterday = shiftDate(today, -1),
    // Far enough ahead for every booking of this test to find a free place.
    coming = (
      (day) => () =>
        shiftDate(today, ++day)
    )(0);
  const therapistId = (
    await send("owner", "POST", "/therapists", { name: "Fictional Ana" }, 201)
  ).id;
  await person("therapist", "therapist", therapistId);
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
  const client = async (body) =>
    (await send("owner", "POST", "/clients", body, 201)).id;
  const mila = {
      name: "Fictional Mila",
      phone: "+381600000101",
      email: "mila@example.test",
      instagram: "fictional.mila",
      note: "Only for the salon",
    },
    milaId = await client(mila),
    joviId = await client({
      name: "Fictional Jovi",
      phone: "+381600000202",
      email: "jovi@example.test",
    });
  const booking = (extra) => ({
    date: coming(),
    start: 600,
    duration: 60,
    therapistId,
    serviceId,
    roomId: "r1",
    bed: 0,
    status: "booked",
    clientId: milaId,
    ...extra,
  });
  const book = async (extra, who = "owner", status = 201) =>
    (await send(who, "POST", "/appointments", booking(extra), status))
      .appointment;
  const rest = async (extra, who = "owner", status = 201) =>
    (
      await send(
        who,
        "POST",
        "/calendar-blocks",
        {
          date: coming(),
          start: 600,
          duration: 60,
          resourceType: "therapist",
          resourceId: therapistId,
          bed: null,
          title: "Fictional pause",
          blocksAvailability: true,
          ...extra,
        },
        status,
      )
    ).block;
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
  const sell = async (items, who = "owner", status = 201, extra = {}) =>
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
    ).sale;
  const pack = async (extra, who = "owner", status = 201) =>
    (
      await send(
        who,
        "POST",
        "/packages",
        {
          buyerClientId: milaId,
          serviceIds: [serviceId],
          shared: [],
          amountCents: 3900000,
          paymentMethod: "card",
          requestId: randomUUID(),
          ...extra,
        },
        status,
      )
    ).package;
  const star = (path, starred = true, who = "owner", status = 200) =>
    send(who, "PUT", path + "/star", { starred }, status);
  const calendar = (date, who = "owner") =>
    send(who, "GET", `/appointments?from=${date}&to=${date}`);
  const allow = async (permissions) =>
    send("owner", "PUT", "/users/desk", {
      version: (await account("desk")).version,
      permissions,
    });
  const account = async (id) =>
    (await send("owner", "GET", "/users")).users.find((user) => user.id === id);
  const starred = async (section, query = {}, who = "info") =>
    send(
      who,
      "GET",
      `/starred/${section}?${new URLSearchParams({ q: "", page: 0, ...query })}`,
    );
  const audit = async (id) =>
    (
      await sql(
        "SELECT actor_id,action,entity FROM audit_log WHERE entity_id=? AND action IN ('add_star','remove_star') ORDER BY id",
        id,
      ).all()
    ).results;

  // The calendar prepares the tables of the imported bookings.
  await calendar(today);
  await sql(
    "INSERT INTO history_imports VALUES('import','owner','request','hash','commit','fresha','preview',1,'{}','2026-10-25')",
  ).run();
  async function imported(id, date, record = {}, clientId = null) {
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
        JSON.stringify({
          sourceClientLabel: "Fictional Source Client",
          sourceTherapistLabel: "Original Therapist",
          sourceServiceLabel: "Original Treatment",
          sourceRoomLabel: "Original Room",
          requestState: "yes",
          note: "Imported note",
          ...record,
        }),
      ),
    ]);
    return id;
  }

  // One of each kind, with the address of its star and where it is read again.
  const visit = await book({}),
    [voucher] = (await sell([gift()])).vouchers,
    pack10 = await pack(),
    old = await imported("import-1", coming()),
    pause = await rest({});
  const kinds = {
    appointment: [
      `/appointments/${visit.id}`,
      visit.id,
      async (who) =>
        (await calendar(visit.date, who)).appointments.find(
          ({ id }) => id === visit.id,
        ),
    ],
    imported_appointment: [
      `/history/appointments/${old}`,
      old,
      async (who) =>
        (
          await calendar(shiftDate(visit.date, 1), who)
        ).history.appointments.find(({ id }) => id === `history:${old}`),
    ],
    voucher: [
      `/sales/vouchers/${voucher.id}`,
      voucher.id,
      async (who) =>
        (await send(who, "GET", `/sales/vouchers/${voucher.id}`)).voucher,
    ],
    massage_package: [
      `/packages/${pack10.id}`,
      pack10.id,
      async (who) =>
        (await send(who, "GET", "/packages")).packages.find(
          ({ id }) => id === pack10.id,
        ),
    ],
    calendar_blocks: [
      `/calendar-blocks/${pause.id}`,
      pause.id,
      async (who) =>
        (await calendar(pause.date, who)).blocks.find(
          ({ id }) => id === pause.id,
        ),
    ],
  };

  await t.test(
    "reception and the owner put a star and take it off",
    async () => {
      for (const [entity, [path, id, read]] of Object.entries(kinds)) {
        for (const who of ["owner", "desk"])
          assert.equal((await read(who)).starred, false, entity);
        const before = await read("owner");
        assert.deepEqual(await star(path, true, "desk"), { starred: true });
        for (const who of ["owner", "desk"])
          assert.equal((await read(who)).starred, true, entity);
        // Someone else may have been faster. The answer is the same.
        await star(path, true, "owner");
        // An open form can still be saved: a star is not a change of its details.
        assert.deepEqual({ ...(await read("owner")), starred: false }, before);
        await star(path, false, "owner");
        await star(path, false, "desk");
        assert.equal((await read("desk")).starred, false, entity);
        assert.deepEqual(await audit(id), [
          { actor_id: "desk", action: "add_star", entity },
          { actor_id: "owner", action: "remove_star", entity },
        ]);
        for (const invalid of [{}, { starred: 1 }, { starred: "yes" }])
          await send("owner", "PUT", path + "/star", invalid, 400);
        await send(
          "owner",
          "PUT",
          path.replace(id, "unknown") + "/star",
          {
            starred: true,
          },
          404,
        );
        await star(path, true, "therapist", 403);
      }
    },
  );

  await t.test(
    "without the right to use stars nobody learns of one",
    async () => {
      for (const [path] of Object.values(kinds)) await star(path);
      await allow({ stars: false });
      for (const [entity, [path, , read]] of Object.entries(kinds)) {
        assert.equal(
          Object.hasOwn(await read("desk"), "starred"),
          false,
          entity,
        );
        const { error } = await star(path, false, "desk", 403);
        assert.match(error, /no access to stars/);
        assert.equal((await read("owner")).starred, true, entity);
      }
      const seen = JSON.stringify(await calendar(visit.date, "therapist"));
      assert.match(seen, new RegExp(visit.id));
      assert.doesNotMatch(seen, /starred/i);

      // The form without a star still works, and one with a star is refused whole.
      const bookings = await sql(
        "SELECT count(*) AS n FROM appointments",
      ).first();
      await book({ starred: true }, "desk", 403);
      await sell([gift({ starred: true })], "desk", 403);
      await pack({ starred: true }, "desk", 403);
      await rest({ starred: true }, "desk", 403);
      assert.deepEqual(
        await sql("SELECT count(*) AS n FROM appointments").first(),
        bookings,
      );
      await book({ starred: false }, "desk");
      await sell([gift({ starred: false })], "desk");
      await pack({ starred: false }, "desk");
      await rest({ starred: false }, "desk");
      await allow({ stars: true });
    },
  );

  await t.test("a star waits for what it belongs to in the form", async () => {
    const newBooking = await book({ starred: true }, "desk");
    assert.equal(newBooking.starred, true);
    assert.equal((await book({}, "desk")).starred, false);
    const sale = await sell(
      [gift({ starred: true }), gift(), gift({ starred: true })],
      "desk",
    );
    assert.deepEqual(
      sale.vouchers.map((item) => item.starred),
      [true, false, true],
    );
    const newPackage = await pack({ starred: true }, "desk");
    assert.equal(newPackage.starred, true);
    const newBlock = await rest({ starred: true }, "desk");
    assert.equal(newBlock.starred, true);
    assert.equal((await rest({}, "desk")).starred, false);
    for (const { id } of [newBooking, sale.vouchers[0], newPackage, newBlock])
      assert.deepEqual(
        (await audit(id)).map(({ actor_id, action }) => [actor_id, action]),
        [["desk", "add_star"]],
      );
    await book({ starred: "yes" }, "owner", 400);
    await sell([gift({ starred: 1 })], "owner", 400);
    await pack({ starred: null }, "owner", 400);
    await rest({ starred: "" }, "owner", 400);

    // A booking that was not saved leaves no star behind.
    const count = () =>
      sql("SELECT count(*) AS n FROM starred_appointments").first();
    const before = await count();
    await book(
      { date: newBooking.date, start: newBooking.start, starred: true },
      "desk",
      409,
    );
    assert.deepEqual(await count(), before);

    // Saving the booking again says nothing of its star, whatever is sent.
    const { appointment } = await send(
      "desk",
      "PUT",
      `/appointments/${newBooking.id}`,
      { ...newBooking, note: "Later", starred: false },
    );
    assert.equal(appointment.note, "Later");
    assert.equal(appointment.starred, true);
    const { block } = await send(
      "desk",
      "PUT",
      `/calendar-blocks/${newBlock.id}`,
      { ...newBlock, title: "Later", starred: false },
    );
    assert.equal(block.title, "Later");
    assert.equal(block.starred, true);
  });

  await t.test("a star needs what it belongs to within reach", async () => {
    const before = "2026-01-15T10:00:00.000Z",
      earlier = await book({ date: yesterday, status: "done" }),
      importedEarlier = await imported("import-earlier", yesterday),
      pauseEarlier = await rest({ date: yesterday }),
      finished = await pack(),
      [used] = (await sell([gift()])).vouchers;
    await db.batch([
      sql(
        "UPDATE massage_packages SET created_at=? WHERE id=?",
        before,
        finished.id,
      ),
      sql(
        `INSERT INTO massage_package_changes(id,package_id,request_id,request_hash,kind,units,amount_cents,reason,created_by,created_at)
 VALUES('closed-package',?,'closed-package','hash','void',10,0,'Fictional mistake','owner',?)`,
        finished.id,
        before,
      ),
      sql(
        `INSERT INTO voucher_changes(id,voucher_id,request_id,request_hash,kind,expected_remaining_cents,amount_cents,reason,created_by,created_at)
 VALUES('closed-voucher',?,'closed-voucher','hash','void',300000,300000,'Fictional mistake','owner',?)`,
        used.id,
        before,
      ),
    ]);
    for (const [path, status] of [
      [`/appointments/${earlier.id}`, 403],
      [`/history/appointments/${importedEarlier}`, 403],
      [`/calendar-blocks/${pauseEarlier.id}`, 403],
      [`/packages/${finished.id}`, 404],
    ]) {
      await star(path, true, "desk", status);
      await star(path, true, "owner");
      await star(path, false, "owner");
    }
    for (const [switched, path] of [
      ["calendar", `/appointments/${visit.id}`],
      ["calendar", `/history/appointments/${old}`],
      ["calendar", `/calendar-blocks/${pause.id}`],
      ["vouchers", `/sales/vouchers/${voucher.id}`],
      ["packages", `/packages/${pack10.id}`],
    ]) {
      await allow({ [switched]: false });
      await star(path, false, "desk", 403);
      await allow({ [switched]: true });
    }
  });

  await t.test("a corrected voucher keeps the star", async () => {
    const [wrong] = (await sell([gift({ starred: true })])).vouchers;
    const { replacementId } = await send(
      "desk",
      "POST",
      `/sales/vouchers/${wrong.id}/change`,
      {
        kind: "replaced",
        requestId: randomUUID(),
        expectedRemainingCents: wrong.remainingCents,
        reason: "Fictional spelling",
        confirmed: true,
        details: {
          recipientName: "Fictional Recipient",
          expiresOn: null,
          design: { ...DEFAULT_DESIGN },
        },
      },
      201,
    );
    const read = async (id) =>
      (await send("owner", "GET", `/sales/vouchers/${id}`)).voucher;
    assert.equal((await read(wrong.id)).starred, false);
    assert.equal((await read(replacementId)).starred, true);
  });

  await t.test("the owner makes an account that sees only stars", async () => {
    const make = (body, status = 201) =>
      send(
        "owner",
        "POST",
        "/users",
        { password: PASSWORD, role: "starred", ...body },
        status,
      );
    const { account: made } = await make({
      login: "marketing@example.test",
      name: "Fictional marketing",
      permissions: { reports: false },
    });
    assert.equal(made.role, "starred");
    assert.equal(made.permissionId, null);
    // Its own switches, and those of reception stay as they are.
    assert.deepEqual(made.starredPermissions, {
      ...STARRED_PERMISSIONS,
      reports: false,
    });
    assert.deepEqual(made.permissions, RECEPTION_PERMISSIONS);
    const { user, mustChangePassword } = await send(
      "nobody",
      "POST",
      "/login",
      { login: "marketing@example.test", password: PASSWORD },
    );
    assert.deepEqual(user, {
      id: made.id,
      name: "Fictional marketing",
      role: "reception",
      starredOnly: true,
      therapistId: null,
      permissionName: null,
      permissions: {
        ...STARRED_PERMISSIONS,
        reports: false,
        calendar: true,
        earlierDays: true,
        salesHistory: true,
        stars: false,
      },
    });
    assert.equal(mustChangePassword, true);
    await signIn(made.id);
    // The temporary password comes first here too.
    const { error } = await send(
      made.id,
      "GET",
      "/starred/bookings",
      null,
      403,
    );
    assert.match(error, /Change your temporary password/);

    // A reception account that becomes one starts again from the sign-in.
    const change = async (body) =>
        (
          await send("owner", "PUT", "/users/info", {
            version: (await account("info")).version,
            ...body,
          })
        ).account,
      onlyStarred = async () =>
        (await send("info", "GET", "/session")).user.starredOnly;
    const { permission } = await send(
      "owner",
      "POST",
      "/permissions",
      { name: "Fictional weekend", permissions: { packages: false } },
      201,
    );
    await change({ permissionId: permission.id });
    assert.equal((await change({ role: "starred" })).permissionId, null);
    await send("info", "GET", "/session", null, 401);
    await signIn("info");
    assert.equal(await onlyStarred(), true);
    // A later change that says nothing of the role keeps it, and the sign-in.
    assert.equal((await change({ name: "Fictional info" })).role, "starred");
    await signIn("info");
    assert.equal((await change({})).role, "starred");
    await send("info", "GET", "/session");
    // Back to reception it is reception again, and the other way round.
    const packages = async (who = "info") =>
      (await send(who, "GET", "/packages")).packages.map(({ id }) => id);
    assert.equal((await change({ role: "reception" })).role, "reception");
    await signIn("info");
    assert.equal(await onlyStarred(), undefined);
    assert.deepEqual(await packages(), await packages("desk"));
    await change({ role: "starred" });
    await signIn("info");
    assert.equal(await onlyStarred(), true);
    assert.ok((await packages()).length < (await packages("desk")).length);
  });

  await t.test("each kind of account keeps its own switches", async () => {
    const change = async (body) =>
      (
        await send("owner", "PUT", "/users/info", {
          version: (await account("info")).version,
          ...body,
        })
      ).account;
    await change({ permissions: { bookings: false, reports: false } });
    const turnedOff = {
      ...STARRED_PERMISSIONS,
      bookings: false,
      reports: false,
    };
    let saved = await account("info");
    assert.deepEqual(saved.starredPermissions, turnedOff);
    assert.deepEqual(saved.permissions, RECEPTION_PERMISSIONS);
    saved = await change({
      role: "reception",
      permissions: { bookings: true, stars: false },
    });
    assert.deepEqual(saved.starredPermissions, turnedOff);
    assert.deepEqual(saved.permissions, {
      ...RECEPTION_PERMISSIONS,
      stars: false,
    });
    saved = await change({ role: "starred" });
    assert.deepEqual(saved.starredPermissions, turnedOff);
    assert.equal(saved.permissions.stars, false);
    // What the star decides is no switch here.
    for (const permissions of [
      { calendar: false },
      { earlierDays: true },
      { salesHistory: true },
      { stars: true },
      { starred: {} },
      {},
      null,
    ])
      await send(
        "owner",
        "PUT",
        "/users/info",
        { version: (await account("info")).version, permissions },
        400,
      );
    await change({ permissions: { ...STARRED_PERMISSIONS } });
    await signIn("info");
  });

  await t.test("the lists hold what has a star, and only that", async () => {
    const count = async (name) =>
      (await sql(`SELECT count(*) AS n FROM starred_${name}`).first()).n;
    const counts = {
      bookings:
        (await count("appointments")) + (await count("imported_appointments")),
      packages: await count("packages"),
      vouchers: await count("vouchers"),
    };
    assert.ok(Object.values(counts).every((n) => n > 0));
    for (const section of ["bookings", "packages", "vouchers"]) {
      const answer = await starred(section);
      assert.deepEqual(answer.counts, counts);
      assert.equal(answer.count, counts[section]);
      assert.equal(answer.items.length, counts[section]);
      assert.equal(answer.pageSize, 50);
    }
    const { items } = await starred("bookings");
    assert.deepEqual(
      items.find(({ id }) => id === visit.id),
      {
        kind: "booking",
        id: visit.id,
        date: visit.date,
        start: 600,
        duration: 60,
        status: "booked",
        serviceName: "Fictional massage",
        clientName: mila.name,
        therapistName: "Fictional Ana",
        roomName: (await send("owner", "GET", "/catalogue")).rooms.find(
          ({ id }) => id === "r1",
        ).name,
        netCents: 470000,
      },
    );
    assert.deepEqual(
      items.find(({ id }) => id === old),
      {
        kind: "imported",
        id: old,
        date: shiftDate(visit.date, 1),
        start: 600,
        duration: 60,
        status: "booked",
        serviceName: "Original Treatment",
        clientName: "Fictional Source Client",
        therapistName: "Original Therapist",
        roomName: "Original Room",
        netCents: null,
      },
    );
  });

  await t.test(
    "what is coming stands first, then the days behind",
    async () => {
      const days = [-3, -1, 0, 200, 201].map((step) => shiftDate(today, step));
      const made = [];
      for (const date of [days[3], days[0], days[4], days[1], days[2]])
        made.push(
          await book({
            date,
            start: 900,
            clientId: joviId,
            starred: true,
            roomId: "r2",
          }),
        );
      const { items, count, counts } = await starred("bookings", { q: "jovi" });
      assert.deepEqual(
        items.map(({ date }) => date),
        [days[2], days[3], days[4], days[1], days[0]],
      );
      assert.equal(count, 5);
      assert.ok(counts.bookings > 5);
      for (const { id } of made) await star(`/appointments/${id}`, false);
      assert.equal((await starred("bookings", { q: "jovi" })).count, 0);
    },
  );

  await t.test("the search finds a name, a phone and a code", async () => {
    const [named] = (
      await sell(
        [gift({ starred: true, recipientName: "100% Fictional_Friend" })],
        "owner",
        201,
        { buyerId: joviId },
      )
    ).vouchers;
    const found = async (section, q) =>
      (await starred(section, { q })).items.map(({ id }) => id);
    assert.ok((await found("bookings", "fictional mila")).includes(visit.id));
    assert.ok((await found("bookings", "Fictional Ana")).includes(visit.id));
    // However the number is written.
    for (const q of ["060 0000 101", "+381600000101", "0101"])
      assert.ok((await found("bookings", q)).includes(visit.id), q);
    assert.deepEqual(await found("bookings", "no such person"), []);
    assert.deepEqual(await found("packages", pack10.code), [pack10.id]);
    assert.deepEqual(await found("vouchers", named.code), [named.id]);
    assert.deepEqual(await found("vouchers", "fictional jovi"), [named.id]);
    // The signs that a database reads as "anything" are only letters here.
    assert.deepEqual(await found("vouchers", "100%"), [named.id]);
    assert.deepEqual(await found("vouchers", "l_f"), [named.id]);
    assert.deepEqual(await found("vouchers", "%_%"), []);
    for (const section of ["bookings", "packages", "vouchers"])
      assert.deepEqual(await found(section, "no such person ".repeat(6)), []);
    for (const query of [{ q: "x".repeat(101) }, { page: -1 }, { page: "a" }])
      await send(
        "info",
        "GET",
        `/starred/bookings?${new URLSearchParams(query)}`,
        null,
        400,
      );
  });

  await t.test("more than fifty come in pages", async () => {
    const sales = [];
    for (let step = 0; step < 3; step++)
      sales.push(
        ...(
          await sell(
            Array.from({ length: 18 }, () =>
              gift({ starred: true, recipientName: "Fictional page" }),
            ),
          )
        ).vouchers,
      );
    const query = { q: "fictional page" },
      pages = [
        await starred("vouchers", query),
        await starred("vouchers", { ...query, page: 1 }),
        await starred("vouchers", { ...query, page: 2 }),
      ];
    assert.deepEqual(
      pages.map(({ items, count, page }) => [items.length, count, page]),
      [
        [50, 54, 0],
        [4, 54, 1],
        [0, 54, 2],
      ],
    );
    assert.deepEqual(
      new Set(pages.flatMap(({ items }) => items.map(({ id }) => id))),
      new Set(sales.map(({ id }) => id)),
    );
  });

  await t.test("the details hold everything that belongs to it", async () => {
    const open = async (section, id) =>
      (await send("info", "GET", `/starred/${section}/${id}`)).item;
    const paid = await book({
      date: today,
      status: "done",
      start: 1200,
      bed: 1,
      requestedTherapistId: therapistId,
      grossCents: 470000,
      netCents: 400000,
      note: "Prefers a warm room",
      payment: { method: "cash" },
      tagChanges: { appointment: { add: ["Fictional tag"] } },
      starred: true,
    });
    const [used] = (await sell([gift({ starred: true })])).vouchers;
    await send(
      "owner",
      "POST",
      "/sales/redemptions",
      {
        requestId: randomUUID(),
        voucherId: used.id,
        voucherCode: used.code,
        appointmentId: paid.id,
        appointmentVersion: paid.version,
        appliedCents: 100000,
        confirmed: true,
      },
      201,
    );
    const contact = {
      name: mila.name,
      phone: mila.phone,
      email: mila.email,
      instagram: mila.instagram,
    };
    const { roomName, createdAt, ...rest } = await open("bookings", paid.id);
    assert.ok(roomName && createdAt);
    assert.deepEqual(rest, {
      kind: "booking",
      id: paid.id,
      date: today,
      start: 1200,
      duration: 60,
      status: "done",
      serviceName: "Fictional massage",
      client: contact,
      therapistName: "Fictional Ana",
      requestedTherapistName: "Fictional Ana",
      bed: 1,
      grossCents: 470000,
      netCents: 400000,
      payment: { method: "cash" },
      vouchers: [{ code: used.code, appliedCents: 100000 }],
      tags: ["Fictional tag"],
      note: "Prefers a warm room",
    });

    const fromFresha = await open("bookings", old);
    assert.equal(fromFresha.kind, "imported");
    assert.deepEqual(fromFresha.client, { name: "Fictional Source Client" });
    assert.equal(fromFresha.requestedTherapistName, "Original Therapist");
    assert.equal(fromFresha.note, "Imported note");

    await send(
      "owner",
      "POST",
      `/packages/${pack10.id}/uses`,
      { clientId: milaId, requestId: randomUUID(), date: today },
      201,
    );
    const item = await open("packages", pack10.id);
    assert.deepEqual(item.buyer, contact);
    assert.deepEqual(item.treatments, [
      { name: "Fictional massage", duration: 60 },
    ]);
    assert.equal(item.remaining, 9);
    assert.deepEqual(
      item.uses.map(({ clientName, date }) => [clientName, date]),
      [[mila.name, today]],
    );
    assert.deepEqual(item.sale, {
      amountCents: 3900000,
      paymentMethod: "card",
      date: today,
    });

    const bought = await open("vouchers", used.id);
    assert.equal(bought.code, used.code);
    assert.equal(bought.buyerName, mila.name);
    assert.equal(bought.buyerEmail, mila.email);
    assert.equal(bought.paymentMethod, "cash");
    assert.equal(bought.remainingCents, 200000);
    assert.equal(bought.uses.length, 1);
  });

  await t.test(
    "a star that is taken off closes everything at once",
    async () => {
      for (const [section, [path, id]] of [
        ["bookings", kinds.appointment],
        ["bookings", kinds.imported_appointment],
        ["packages", kinds.massage_package],
        ["vouchers", kinds.voucher],
      ]) {
        await send("info", "GET", `/starred/${section}/${id}`);
        await star(path, false, "desk");
        const { error } = await send(
          "info",
          "GET",
          `/starred/${section}/${id}`,
          null,
          404,
        );
        assert.match(error, NO_STAR);
        assert.equal(
          (await starred(section)).items.some((item) => item.id === id),
          false,
        );
        await star(path, true, "desk");
      }
      // Neither does the wrong list open it.
      for (const [section, id] of [
        ["packages", visit.id],
        ["vouchers", pack10.id],
        ["bookings", voucher.id],
        ["bookings", "%"],
      ])
        await send("info", "GET", `/starred/${section}/${id}`, null, 404);
    },
  );

  await t.test("its calendar holds only what has a star", async () => {
    const day = coming(),
      marked = await book({
        date: day,
        starred: true,
        requestedTherapistId: therapistId,
        note: "Fictional marked note",
      }),
      cancelled = await book({
        date: day,
        start: 840,
        status: "cancelled",
        starred: true,
      });
    await book({
      date: day,
      start: 720,
      clientId: joviId,
      note: "Fictional plain note",
    });
    await rest({ date: day, start: 960, title: "Fictional plain pause" });
    const lunch = await rest({ date: day, start: 1080, starred: true });
    await imported("import-marked", day);
    await imported("import-plain", day, {
      sourceClientLabel: "Fictional plain client",
      sourceTherapistLabel: "Fictional plain therapist",
      sourceServiceLabel: "Fictional plain treatment",
    });
    await star("/history/appointments/import-marked");
    const [all, own] = [await calendar(day), await calendar(day, "info")];
    // What it gets is what the owner gets, without the mark that says nothing
    // where everything has a star.
    const same = (list) =>
      list
        .filter(({ starred }) => starred)
        .map(({ starred, ...record }) => record);
    assert.deepEqual(own.appointments, same(all.appointments));
    assert.deepEqual(
      own.appointments.map(({ id }) => id),
      [marked.id, cancelled.id],
    );
    assert.equal(own.appointments[0].clientName, mila.name);
    assert.equal(own.appointments[0].netCents, 470000);
    assert.deepEqual(own.history, {
      appointments: same(all.history.appointments),
      therapists: all.history.therapists.filter(
        ({ name }) => name === "Original Therapist",
      ),
      metadata: { ...all.history.metadata, loadedRows: 1, roomlessRows: 1 },
    });
    assert.equal(own.history.appointments.length, 1);
    assert.equal(all.appointments.length, 3);
    assert.equal(all.history.appointments.length, 2);
    assert.equal(all.blocks.length, 2);
    assert.deepEqual(own.blocks, same(all.blocks));
    assert.deepEqual(
      own.blocks.map(({ id }) => id),
      [lunch.id],
    );
    assert.deepEqual([own.packages, own.vouchers], [[], []]);
    assert.doesNotMatch(JSON.stringify(own), /plain|jovi/i);
    // The owner's calendar says nothing of sales.
    assert.equal("packages" in all || "vouchers" in all, false);

    // Every day is open to it, and as many at once as for anyone.
    const month = await send(
      "info",
      "GET",
      `/appointments?from=${shiftDate(day, -30)}&to=${day}`,
    );
    for (const { id } of [visit, marked])
      assert.ok(month.appointments.some((a) => a.id === id));
    assert.ok(
      month.history.appointments.some(({ id }) => id === `history:${old}`),
    );
    for (const query of [
      "",
      "from=2026-02-30",
      `from=${day}&to=${shiftDate(day, -1)}`,
      `from=${shiftDate(day, -31)}&to=${day}`,
    ])
      await send("info", "GET", `/appointments?${query}`, null, 400);

    await star(`/appointments/${marked.id}`, false);
    await star("/history/appointments/import-marked", false);
    const later = await calendar(day, "info");
    assert.deepEqual(
      later.appointments.map(({ id }) => id),
      [cancelled.id],
    );
    assert.deepEqual(later.history.appointments, []);
    assert.deepEqual(later.history.therapists, []);
  });

  await t.test(
    "a package and a voucher stand on the day of their sale",
    async () => {
      const soldOn = async (date) => {
        const { packages, vouchers } = await calendar(date, "info");
        return [packages, vouchers].map((sold) => sold.map(({ id }) => id));
      };
      const [marked, plain] = (
          await sell([
            gift({ starred: true }),
            gift({ recipientName: "Fictional plain" }),
          ])
        ).vouchers,
        kept = await pack({ starred: true }),
        other = await pack();
      const [packages, vouchers] = await soldOn(today);
      // What was sold together stands in the order of its codes.
      const { vouchers: five } = await sell(
          [1, 2, 3, 4, 5].map(() => gift({ starred: true })),
        ),
        inOrder = five
          .toSorted((a, b) => (a.code < b.code ? -1 : 1))
          .map(({ id }) => id);
      for (const list of [
        (await calendar(today, "info")).vouchers,
        (await starred("vouchers")).items,
      ])
        assert.deepEqual(
          list.slice(0, 5).map(({ id }) => id),
          inOrder,
        );
      assert.ok(packages.includes(kept.id) && !packages.includes(other.id));
      assert.ok(vouchers.includes(marked.id) && !vouchers.includes(plain.id));
      // The same as in the lists.
      const own = await calendar(today, "info");
      for (const [section, id] of [
        ["packages", kept.id],
        ["vouchers", marked.id],
      ]) {
        const { items } = await starred(section),
          found = (list) => list.find((item) => item.id === id);
        assert.deepEqual(found(own[section]), found(items));
      }

      // A day starts at midnight in Belgrade, also when the clocks change.
      const earlier = async (instant) => {
        const id = randomUUID();
        await sql(
          "INSERT INTO sales(id,reference,request_id,request_hash,buyer_name,buyer_email,payment_method,payment_reference,total_cents,created_by,created_at) VALUES(?1,?1,?1,'hash','Fictional buyer','buyer@example.test','card','',5000,'owner',?2)",
          id,
          instant,
        ).run();
        await sql(
          "INSERT INTO gift_vouchers(id,sale_id,code,kind,service_name,price_cents,recipient_name,sender_name,message,design_json,issued_at) VALUES(?1,?1,?1,'amount','Custom amount',5000,'','','',?2,?3)",
          id,
          JSON.stringify(DEFAULT_DESIGN),
          instant,
        ).run();
        await star(`/sales/vouchers/${id}`);
        return id;
      };
      for (const [last, first, day] of [
        ["2026-01-14T22:59:59.999Z", "2026-01-14T23:00:00.000Z", "2026-01-15"],
        ["2026-03-28T22:59:59.999Z", "2026-03-28T23:00:00.000Z", "2026-03-29"],
        ["2026-03-29T21:59:59.999Z", "2026-03-29T22:00:00.000Z", "2026-03-30"],
        ["2026-10-24T21:59:59.999Z", "2026-10-24T22:00:00.000Z", "2026-10-25"],
        ["2026-10-25T22:59:59.999Z", "2026-10-25T23:00:00.000Z", "2026-10-26"],
      ]) {
        const [before, after] = [await earlier(last), await earlier(first)],
          [, on] = await soldOn(day),
          [, dayBefore] = await soldOn(shiftDate(day, -1));
        assert.ok(on.includes(after) && !on.includes(before), day);
        assert.ok(
          dayBefore.includes(before) && !dayBefore.includes(after),
          day,
        );
      }

      // A package from before the sales were recorded, on the day it was made.
      await sql(
        "INSERT INTO massage_packages(id,code,buyer_client_id,request_id,request_hash,mutation_id,created_by,created_at,updated_by,updated_at) VALUES('unrecorded','PKG-UNRECORDED',?,'unrecorded','hash','unrecorded','owner','2026-06-30T22:30:00.000Z','owner','2026-06-30T22:30:00.000Z')",
        milaId,
      ).run();
      await star("/packages/unrecorded");
      assert.deepEqual((await soldOn("2026-07-01"))[0], ["unrecorded"]);
      assert.deepEqual((await soldOn("2026-06-30"))[0], []);
      const [{ sale }] = (await calendar("2026-07-01", "info")).packages;
      assert.equal(sale, null);
    },
  );

  await t.test(
    "the team, the rooms and the treatments are those of reception",
    async () => {
      await sql(
        "UPDATE therapists SET full_name='Fictional Ana Full',email='ana@example.test',phone='+381600000303',note='Fictional private note' WHERE id=?",
        therapistId,
      ).run();
      const own = await send("info", "GET", "/catalogue");
      assert.deepEqual(own, await send("desk", "GET", "/catalogue"));
      const [ana] = own.therapists;
      assert.equal(ana.name, "Fictional Ana");
      assert.ok(ana.weekly.length === 7 && Array.isArray(ana.timeOff));
      assert.equal(own.rooms.length > 0 && own.services.length > 0, true);
      assert.doesNotMatch(
        JSON.stringify(own),
        /bonus|Full|\+381|example\.test|private/i,
      );
      // The portraits of the team are open, and those of the clients it sees.
      const { error } = await send(
        "info",
        "GET",
        `/photos/therapists/${therapistId}`,
        null,
        404,
      );
      assert.equal(error, "No profile photo.");
      const strangerId = await client({ name: "Fictional stranger" });
      for (const [kind, id, status] of [
        ["therapists", therapistId, 200],
        ["clients", milaId, 200],
        ["clients", strangerId, 404],
      ]) {
        await sql(
          "INSERT INTO profile_photos(kind,entity_id,version,expected_version,jpeg,width,height,updated_by,updated_at) VALUES(?,?,1,0,x'ffd8ffd9',1,1,'owner','2026-10-25')",
          kind,
          id,
        ).run();
        await send("info", "GET", `/photos/${kind}/${id}`, null, status);
      }
      const [{ hasPhoto }] = (await send("info", "GET", "/catalogue"))
        .therapists;
      assert.equal(hasPhoto, true);
    },
  );

  await t.test(
    "an address is closed to this account until it is opened on purpose",
    async () => {
      // Every address that stands complete in the server's own code, so that a new
      // one cannot be forgotten here, and the ones that contain a record.
      const addresses = new Set();
      for (const file of await readdir("src"))
        if (file.endsWith(".mjs"))
          for (const [, path] of (
            await readFile(resolve("src", file), "utf8")
          ).matchAll(/["'`]\/api(\/[\w/.-]+)["'`]/g))
            addresses.add(path);
      // These answer before anyone has signed in, or belong to the sign-in.
      for (const path of [
        "/health",
        "/login",
        "/logout",
        "/session",
        "/password",
        "/account-preview",
        "/email/webhook",
        "/gift",
        "/gift/",
        "/v1/reports/performance",
      ])
        assert.ok(addresses.delete(path), path);
      const [sale] = (
        await sql(
          "SELECT sale_id AS id FROM gift_vouchers WHERE id=?",
          voucher.id,
        ).all()
      ).results;
      const record = {
        appointment: visit.id,
        imported: old,
        block: pause.id,
        client: milaId,
        package: pack10.id,
        voucher: voucher.id,
        sale: sale.id,
        service: serviceId,
        therapist: therapistId,
        other: "some-record",
      };
      const named = (path) =>
        path.replace(/:(\w+)/g, (_, kind) => {
          assert.ok(record[kind], path);
          return record[kind];
        });
      // What stands here is open, with these methods. The rest is closed.
      const open = Object.entries({
        "/appointments": "GET POST",
        "/appointments/:appointment": "PUT",
        "/calendar-blocks": "POST",
        "/calendar-blocks/:block": "PUT DELETE",
        "/calendar-free": "GET",
        "/catalogue": "GET",
        "/clients": "GET POST",
        "/clients/matches": "GET",
        "/clients/:client": "GET PUT",
        "/clients/:client/calendar-context": "GET",
        "/clients/:client/history": "GET",
        "/clients/:client/open": "POST",
        "/history/appointments/:imported": "GET PATCH",
        "/packages": "GET POST",
        "/packages/eligible": "GET",
        "/packages/:package": "GET PUT",
        "/packages/:package/changes": "POST",
        "/packages/:package/uses": "POST",
        "/packages/:package/uses/:other": "DELETE",
        "/photos/clients/:client": "GET PUT",
        "/photos/therapists/:therapist": "GET",
        "/reports/appointments": "GET",
        "/reports/appointments.csv": "GET",
        "/reports/vouchers": "GET",
        "/reports/vouchers.csv": "GET",
        "/sales/appointments/:appointment": "GET",
        "/sales/checkout": "POST",
        "/sales/checkout-options": "GET",
        "/sales/orders/:sale": "GET",
        "/sales/preview": "POST",
        "/sales/redemption-appointments": "GET",
        "/sales/redemptions": "POST",
        "/sales/settings": "GET PUT",
        "/sales/voucher-lookup": "GET",
        "/sales/vouchers": "GET",
        "/sales/vouchers.csv": "GET",
        "/sales/vouchers/:voucher": "GET",
        "/sales/vouchers/:voucher/change": "POST",
        "/sales/vouchers/:voucher/correction-preview": "POST",
        "/sales/vouchers/:voucher/email-preview": "POST",
        "/sales/vouchers/:voucher/gift-link": "POST",
        "/sales/vouchers/:voucher/print": "GET",
        "/services": "POST",
        "/services/:service": "PUT",
        "/starred/bookings": "GET",
        "/starred/bookings/:appointment": "GET",
        "/starred/packages": "GET",
        "/starred/packages/:package": "GET",
        "/starred/vouchers": "GET",
        "/starred/vouchers/:voucher": "GET",
        "/tags": "GET",
        "/tags/clients/:client": "PATCH",
        "/tags/suggestions": "GET",
        "/therapists/:therapist": "PUT",
      }).map(([path, methods]) => [named(path), methods.split(" ")]);
      const allowed = new Map(open);
      for (const [path] of open) addresses.add(path);
      for (const path of [
        "/calendar-corrections?entity=appointment&id=:appointment",
        "/appointments/:appointment/star",
        "/calendar-blocks/:block/star",
        "/clients/:client/star",
        "/history/appointments/:imported/star",
        "/history/jobs/:other",
        "/history/previews/:other",
        "/packages/:package/star",
        "/permissions",
        "/permissions/:other",
        "/photos/therapists",
        "/photos/therapists/:therapist/original",
        "/report-access/tokens/:other",
        "/reports/archive/2026-11",
        "/reports/monthly/2026-11",
        "/reports/notifications/:other/retry",
        "/reports/recipients",
        "/sales/vouchers/:voucher/star",
        "/therapists/:therapist/access",
        "/therapists/:therapist/bonus",
        "/users/info",
        "/users/info/active",
        "/starred",
        "/starred/",
        "/starred/clients",
        "/starred/bookings/:appointment/star",
        "/STARRED/bookings",
        "/unknown",
        "/",
      ])
        addresses.add(named(path));
      const answer = async (method, path) => {
        const response = await mf.dispatchFetch(ORIGIN + "/api" + path, {
          method,
          headers: {
            origin: ORIGIN,
            "content-type": "application/json",
            ...sessions.info,
          },
          // Nothing that could be saved.
          ...(method === "GET"
            ? {}
            : { body: JSON.stringify({ starred: true }) }),
        });
        return [response.status, await response.text()];
      };
      const saved = async () =>
        (
          await sql(
            "SELECT action,entity_id FROM audit_log ORDER BY id DESC LIMIT 2",
          ).all()
        ).results;
      const [before] = await saved();
      await Promise.all(
        [...addresses].map(async (path) => {
          for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE"]) {
            const [status, text] = await answer(method, path),
              what = `${method} ${path}: ${status} ${text.slice(0, 200)}`;
            if (allowed.get(path)?.includes(method)) {
              assert.doesNotMatch(`${status} ${text}`, CLOSED, what);
              assert.ok(status < 500, what);
            } else {
              // An address like /clients/matches could also be a client.
              assert.match(`${status} ${text}`, CLOSED, what);
            }
          }
        }),
      );
      // The lists are for no other account.
      for (const path of ["/starred/bookings", `/starred/bookings/${visit.id}`])
        for (const who of ["owner", "desk", "therapist"])
          await send(who, "GET", path, null, 404);
      await send(
        "info",
        "POST",
        "/account-preview",
        { userId: "therapist" },
        403,
      );
      // Only the link of a gift needs no more than a click.
      assert.deepEqual(await saved(), [
        { action: "create_gift_link", entity_id: voucher.id },
        before,
      ]);
    },
  );

  await t.test("the owner sees with View as member what it sees", async () => {
    const session = await send("owner", "POST", "/account-preview", {
      userId: "info",
    });
    assert.equal(session.preview.role, "starred");
    assert.equal(session.user.starredOnly, true);
    assert.deepEqual(
      (await send("owner", "GET", "/session")).user,
      (await send("info", "GET", "/session")).user,
    );
    assert.deepEqual(
      await starred("bookings", {}, "owner"),
      await starred("bookings"),
    );
    assert.deepEqual(
      await calendar(visit.date, "owner"),
      await calendar(visit.date, "info"),
    );
    assert.deepEqual(
      await send("owner", "GET", "/catalogue"),
      await send("info", "GET", "/catalogue"),
    );
    for (const path of [
      "/packages",
      "/sales/vouchers",
      `/clients/${milaId}`,
      "/clients?q=",
      `/reports/appointments?preset=custom&from=${today}&to=${today}`,
    ])
      assert.deepEqual(
        await send("owner", "GET", path),
        await send("info", "GET", path),
      );
    // It is only for looking.
    await send("owner", "GET", "/users", null, 403);
    await star(`/appointments/${visit.id}`, false, "owner", 403);
    await book({}, "owner", 403);
    await send("owner", "DELETE", "/account-preview");
    await send("owner", "GET", "/users");
    // It says so when the account has changed in the meantime.
    await send("owner", "POST", "/account-preview", { userId: "info" });
    await sql("UPDATE users SET active=0 WHERE id='info'").run();
    await send("owner", "GET", "/starred/bookings", null, 409);
    await send("owner", "DELETE", "/account-preview");
    await send("info", "GET", "/starred/bookings", null, 401);
  });
});

test("a new server knows the account before its first answer", async (t) => {
  // The database of a salon that has never heard of stars.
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
      d1Databases: { DB: "stars-first" },
      log: new Log(LogLevel.ERROR),
    }),
  );
  t.after(() => mf.dispose());
  const db = await mf.getD1Database("DB");
  for (const statement of statements(
    await readFile("migrations/0001_core.sql", "utf8"),
  ))
    await db.prepare(statement).run();
  const login = (body) =>
    mf.dispatchFetch(ORIGIN + "/api/login", {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  await db
    .prepare(
      "INSERT INTO users(id,email,name,password_hash,role,created_at) VALUES('desk','desk@example.test','Fictional desk',?,'reception','2026-10-25')",
    )
    .bind(await hashPassword(PASSWORD))
    .run();
  const answer = await login({
    login: "desk@example.test",
    password: PASSWORD,
  });
  assert.equal(answer.status, 200);
  assert.equal((await answer.json()).user.role, "reception");
  await db
    .prepare(
      "INSERT INTO account_permissions(user_id,starred_only,updated_at) VALUES('desk',1,'2026-10-25')",
    )
    .run();
  const { user } = await (
    await login({ login: "desk@example.test", password: PASSWORD })
  ).json();
  assert.equal(user.starredOnly, true);
  assert.equal(user.permissions.stars, false);
});
