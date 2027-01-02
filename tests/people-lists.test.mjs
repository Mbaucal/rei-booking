import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { Log, LogLevel, Miniflare, convertV4MiniflareOptions } from "miniflare";
import { digest, hashPassword, token } from "../src/security.mjs";
import { THERAPIST_ORDER_SCHEMA } from "../src/therapist-order.mjs";

// Which clients a search finds and in which order, and who stands where in the
// calendar. Every name, number and address is made up.
const ORIGIN = "https://people-lists.test";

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

async function salon(t, name) {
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
      d1Databases: { DB: name },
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

  const sessions = {},
    hash = await hashPassword("Fictional-password-2026");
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
  async function account(id, role, therapistId = null) {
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
    return JSON.parse(raw);
  }
  // The owner decides what an account of reception may do.
  async function change(id, body) {
    const { version } = (await send("owner", "GET", "/users", null)).users.find(
      (user) => user.id === id,
    );
    await send("owner", "PUT", "/users/" + id, { version, ...body });
    await signIn(id);
  }
  await account("owner", "owner");
  await account("desk", "reception");
  return {
    sql,
    account,
    change,
    send,
    get: (who, path, status) => send(who, "GET", path, null, status),
    made: async (path, body) =>
      (await send("owner", "POST", path, body, 201)).id,
  };
}

test("the therapist order migration matches the automatic schema", async () => {
  assert.equal(
    await readFile("migrations/0042_therapist_order.sql", "utf8"),
    THERAPIST_ORDER_SCHEMA.join(";\n\n") + ";\n",
  );
});

test("a client is found by any part of the name, the number or the contact", async (t) => {
  const { sql, account, change, send, get, made } = await salon(
      t,
      "client-search",
    ),
    found = async (q, who = "owner") =>
      (await get(who, `/clients?${new URLSearchParams({ q })}`)).clients.map(
        ({ name, phone }) => (name === "Jelena" ? phone.slice(-3) : name),
      ),
    ids = {};
  for (const [key, client] of Object.entries({
    first: { name: "Jelena", phone: "+381601110234" },
    second: { name: "Jelena", phone: "+381601110567" },
    surname: { name: "Jelena Živković", phone: "+381639876543" },
    later: { name: "Ana Jelena Primer", phone: "+381601110777" },
    djordje: { name: "Đorđe Ćirilov", phone: "+381601110888" },
    sana: { name: "Šana Čavić", email: "sana@example.test" },
    mail: { name: "Milica", email: "jelena.mail@example.test" },
    instagram: { name: "Petar", instagram: "jelena.insta" },
    inside: { name: "Vera", phone: "+381 60 063 1234" },
    other: { name: "Zora", phone: "+381601119999" },
  }))
    ids[key] = await made("/clients", client);

  // Whose name begins with the text comes first, then a later word of it, and
  // last who has the text only in a contact.
  const jelenas = [
    "234",
    "567",
    "Jelena Živković",
    "Ana Jelena Primer",
    "Milica",
    "Petar",
  ];
  for (const q of ["jelena", "JELENA", "Jel", "  jelena "])
    assert.deepEqual(await found(q), jelenas, q);

  for (const [q, names] of [
    // Each typed word has to be found somewhere, in any order.
    ["jelena 234", ["234"]],
    ["234 jelena", ["234"]],
    ["jelena 063", ["Jelena Živković"]],
    ["jelena primer", ["Ana Jelena Primer"]],
    ["jelena example", ["Milica"]],
    ["jelena zora", []],
    // With the Serbian letters or without them, in small or capital letters.
    ["zivkovic", ["Jelena Živković"]],
    ["živković", ["Jelena Živković"]],
    ["ŽIVKOVIĆ jel", ["Jelena Živković"]],
    ["djordje", ["Đorđe Ćirilov"]],
    ["đorđe", ["Đorđe Ćirilov"]],
    ["ĐORĐE ćirilov", ["Đorđe Ćirilov"]],
    ["cirilov", ["Đorđe Ćirilov"]],
    ["sana cavic", ["Šana Čavić"]],
    // A number as it is written down, whole or in part.
    ["063 987 65 43", ["Jelena Živković"]],
    ["+381 63 987-65-43", ["Jelena Živković"]],
    ["9876", ["Jelena Živković"]],
    // The same digits begin one number and stand inside another.
    ["063", ["Jelena Živković", "Vera"]],
    ["0631", ["Vera"]],
    // Instagram with the sign, and a link to the profile.
    ["@jelena.insta", ["Petar"]],
    ["https://www.instagram.com/jelena.insta/", ["Petar"]],
    // These are no signs for “anything”.
    ["%", []],
    ["_", []],
    ["jel%na", []],
    ["'", []],
  ])
    assert.deepEqual(await found(q), names, q);
  // The alphabet knows no small letters, and the Serbian ones beside the others.
  await made("/clients", { name: "ana mala", phone: "+381601110999" });
  assert.deepEqual(await found(""), [
    "Ana Jelena Primer",
    "ana mala",
    "Đorđe Ćirilov",
    "234",
    "567",
    "Jelena Živković",
    "Milica",
    "Petar",
    "Šana Čavić",
    "Vera",
    "Zora",
  ]);
  assert.deepEqual(await found("ana"), [
    "Ana Jelena Primer",
    "ana mala",
    "Šana Čavić",
  ]);

  // Long texts are answered too, and the longest are refused.
  assert.deepEqual(await found("šđčćž ".repeat(16)), []);
  assert.deepEqual(
    (await found("jelena ".repeat(14))).sort(),
    [...jelenas].sort(),
  );
  // So many words that the database would not take a value for each of them.
  assert.ok((await found("j 1 ".repeat(25))).includes("Jelena Živković"));
  await get("owner", "/clients?q=" + "a".repeat(101), 400);

  // A form that knows its client reads this one, with the contact details.
  const one = async (id, who = "owner") =>
    (await get(who, "/clients?id=" + encodeURIComponent(id))).clients;
  assert.deepEqual(
    (await one(ids.surname)).map(({ id, name, phone }) => [id, name, phone]),
    [[ids.surname, "Jelena Živković", "+381639876543"]],
  );
  assert.deepEqual(
    (await one(ids.instagram)).map(({ instagram }) => instagram),
    ["jelena.insta"],
  );
  for (const id of ["", "unknown", "%", ids.first.slice(0, 8)])
    assert.deepEqual(await one(id), [], id);

  // At most a hundred are listed, and the closest ones are among them.
  await sql(
    `INSERT INTO clients(id,name,phone,email,note,created_at,updated_at)
WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<130)
SELECT 'many-'||i,printf('Aaa Jelena %03d',i),'','','',?,? FROM n`,
    "2026-01-01T10:00:00Z",
    "2026-01-01T10:00:00Z",
  ).run();
  const many = await found("jelena");
  assert.equal(many.length, 100);
  assert.deepEqual(many.slice(0, 4), [
    "234",
    "567",
    "Jelena Živković",
    "Aaa Jelena 001",
  ]);

  // Who may book finds clients, a therapist does not.
  assert.deepEqual(await found("jelena 234", "desk"), ["234"]);
  const ana = await made("/therapists", { name: "Fictional Ana" });
  await account("ana", "therapist", ana);
  await get("ana", "/clients?q=jelena", 403);
  await get("ana", "/clients?id=" + ids.first, 403);

  // An account with “Starred only” finds who has something with a star, and the
  // address of anybody else says nothing.
  const massage = await made("/services", {
      name: "Fictional massage",
      duration: 60,
      priceCents: 470000,
      color: "#2e87a0",
    }),
    { appointment } = await send(
      "owner",
      "POST",
      "/appointments",
      {
        date: "2030-05-06",
        start: 600,
        duration: 60,
        therapistId: ana,
        serviceId: massage,
        roomId: "r1",
        bed: 0,
        status: "booked",
        clientId: ids.second,
        note: "",
        starred: true,
      },
      201,
    );
  assert.ok(appointment.id);
  await account("info", "reception");
  await change("info", { role: "starred" });
  assert.deepEqual(await found("jelena", "info"), ["567"]);
  assert.deepEqual(await found("jelena 234", "info"), []);
  assert.equal((await one(ids.second, "info")).length, 1);
  for (const key of ["first", "surname", "later"])
    assert.deepEqual(await one(ids[key], "info"), [], key);
});

test("the owner decides who stands where in the calendar", async (t) => {
  const { sql, account, change, send, get, made } = await salon(
      t,
      "therapist-order",
    ),
    ids = {};
  // Joined in this order, which also gives each her colour.
  for (const name of ["Dunja", "Ana", "Ceca", "Bea"])
    ids[name] = await made("/therapists", { name });
  await account("ana", "therapist", ids.Ana);
  await account("info", "reception");
  await change("info", { role: "starred" });
  const catalogue = async (who) => (await get(who, "/catalogue")).therapists,
    standing = async (who = "owner") =>
      (await catalogue(who)).map(({ name }) => name),
    save = (names, { who = "owner", status = 200 } = {}) =>
      send(
        who,
        "PUT",
        "/therapist-order",
        { order: names.map((name) => ids[name] ?? name) },
        status,
      ),
    log = async () =>
      (
        await sql(
          "SELECT actor_id,action,entity_id,before_json,after_json FROM audit_log WHERE entity='therapist_order' ORDER BY id",
        ).all()
      ).results.map((row) => ({
        who: row.actor_id,
        what: `${row.action} ${row.entity_id}`,
        before: JSON.parse(row.before_json),
        after: JSON.parse(row.after_json),
      }));

  // By name for as long as nobody chose anything.
  assert.deepEqual(await standing(), ["Ana", "Bea", "Ceca", "Dunja"]);
  const colours = async () =>
      Object.fromEntries(
        (await catalogue("owner")).map(({ name, joined }) => [name, joined]),
      ),
    joined = { Dunja: 1, Ana: 2, Ceca: 3, Bea: 4 };
  assert.deepEqual(await colours(), joined);

  await save(["Ceca", "Ana", "Dunja", "Bea"]);
  for (const who of ["owner", "desk", "info", "ana"])
    assert.deepEqual(await standing(who), ["Ceca", "Ana", "Dunja", "Bea"], who);
  assert.deepEqual(await colours(), joined, "Nobody gets another colour");
  assert.deepEqual(await log(), [
    {
      who: "owner",
      what: "update calendar",
      before: [ids.Ana, ids.Bea, ids.Ceca, ids.Dunja],
      after: [ids.Ceca, ids.Ana, ids.Dunja, ids.Bea],
    },
  ]);

  // Nobody else changes it, and nothing but a list of the team is taken.
  for (const who of ["desk", "info", "ana"])
    await save(["Ana", "Bea", "Ceca", "Dunja"], { who, status: 403 });
  await get("owner", "/therapist-order", 405);
  for (const wrong of [
    [],
    ["Ana", "Ana", "Bea"],
    ["Ana", "unknown"],
    ["Ana", null],
    ["Ana", 1],
  ]) {
    const { error } = await save(wrong, { status: 400 });
    assert.match(error, /Open the order again/);
  }
  for (const order of [undefined, null, "Ana", { 0: ids.Ana }])
    await send("owner", "PUT", "/therapist-order", { order }, 400);
  assert.deepEqual(await standing(), ["Ceca", "Ana", "Dunja", "Bea"]);
  assert.equal((await log()).length, 1);

  // New members come last, by name, until they get a place.
  for (const name of ["Ada", "Aca"])
    ids[name] = await made("/therapists", { name });
  assert.deepEqual(await standing(), [
    "Ceca",
    "Ana",
    "Dunja",
    "Bea",
    "Aca",
    "Ada",
  ]);

  // Who does not work at present is not in the list and keeps her old place.
  const ana = (await catalogue("owner")).find(({ id }) => id === ids.Ana),
    work = (active, version) =>
      send("owner", "PUT", "/therapists/" + ids.Ana, {
        name: "Ana",
        fullName: ana.fullName,
        email: ana.email,
        phone: ana.phone,
        note: ana.note,
        weekly: ana.weekly,
        timeOff: ana.timeOff,
        active,
        version,
      });
  await work(false, ana.version);
  await save(["Bea", "Dunja", "Ceca", "Ada", "Aca"]);
  const working = async () =>
    (await catalogue("owner"))
      .filter(({ active }) => active)
      .map(({ name }) => name);
  assert.deepEqual(await working(), ["Bea", "Dunja", "Ceca", "Ada", "Aca"]);
  await work(
    true,
    (await catalogue("owner")).find(({ id }) => id === ids.Ana).version,
  );
  assert.deepEqual(await working(), [
    "Bea",
    "Ana",
    "Dunja",
    "Ceca",
    "Ada",
    "Aca",
  ]);
  assert.deepEqual(await colours(), { ...joined, Ada: 5, Aca: 6 });
});
