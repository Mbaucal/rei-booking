import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Miniflare, Log, LogLevel, convertV4MiniflareOptions } from "miniflare";
import { prepareOnce } from "../src/database-setup.mjs";
import { digest, token } from "../src/security.mjs";

const sources = (await readdir("src")).filter((file) => file.endsWith(".mjs"));
// Every step that a newly started server takes once, before its first use.
const steps = new Map();
for (const file of sources)
  for (const [name, value] of Object.entries(
    await import(pathToFileURL(resolve("src", file))),
  ))
    if (/^ensure[A-Z]/.test(name)) steps.set(name, value);

// The database as one server sees it. When its answers run out, what it is asked
// for never comes back, as for a request whose browser has gone.
function server(sqlite) {
  const db = { trips: 0, answers: Infinity };
  const trip = async (work) => {
    db.trips++;
    return db.answers-- > 0 ? work() : new Promise(() => {});
  };
  const prepare = (sql, values = []) => {
    const execute = () => {
      const query = sqlite.prepare(sql);
      return {
        results: query.columns().length
          ? query.all(...values)
          : (query.run(...values), []),
      };
    };
    return {
      execute,
      bind: (...next) => prepare(sql, next),
      all: () => trip(execute),
      run: () => trip(execute),
      first: () => trip(() => execute().results[0] ?? null),
    };
  };
  db.prepare = prepare;
  db.batch = (statements) =>
    trip(() => {
      sqlite.exec("SAVEPOINT batch");
      try {
        return statements.map((statement) => statement.execute());
      } catch (error) {
        sqlite.exec("ROLLBACK TO batch");
        throw error;
      } finally {
        sqlite.exec("RELEASE batch");
      }
    });
  return db;
}
function statements(sql) {
  const out = [];
  let current = "";
  for (const line of sql.split("\n")) {
    if (!current.trim() && line.startsWith("--")) continue;
    current += line + "\n";
    if (
      current.trim().startsWith("CREATE TRIGGER")
        ? /\bEND;\s*$/.test(line)
        : line.trimEnd().endsWith(";")
    ) {
      out.push(current.trim());
      current = "";
    }
  }
  return out;
}
const schema = (sqlite) =>
  sqlite
    .prepare(
      "SELECT type,name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name",
    )
    .all()
    .map(({ type, name, sql }) => `${type} ${name}: ${sql}`);
// Lets everything that can go on do so. What is stuck then is stuck for good.
const settle = async () => {
  for (let turn = 0; turn < 5; turn++)
    await new Promise((done) => setImmediate(done));
};

test("a finished step is remembered, an unfinished one and a failed one are not", async () => {
  const db = {},
    begun = [];
  const step = prepareOnce((_, name, finish) => {
    begun.push(name);
    return new Promise((done, fail) => finish?.({ done, fail }));
  });
  let first, second, third;
  void step(db, "first", (own) => (first = own));
  const waiting = step(db, "second", (own) => (second = own));
  const failing = step(db, "third", (own) => (third = own));
  assert.deepEqual(begun, ["first", "second", "third"]);
  third.fail(new Error("No answer"));
  await assert.rejects(failing, /No answer/);
  second.done("changed");
  assert.equal(await waiting, "changed");
  assert.equal(await step(db, "fourth"), undefined);
  assert.equal(begun.length, 3, "The step is taken");
  first.done();
  void step({}, "another database");
  assert.equal(begun.length, 4);
});

// Each step is tried on the database as it was right before its own migration.
test("every step can be taken by two pages at once, and a dropped one holds up nobody", async () => {
  const sqlite = new DatabaseSync(":memory:"),
    unchecked = new Map(steps),
    migrations = (await readdir("migrations"))
      .filter((file) => file.endsWith(".sql"))
      .sort();
  assert.ok(steps.size > 25);
  const attempt = async (work) => {
    sqlite.exec("SAVEPOINT attempt");
    try {
      return await work();
    } finally {
      sqlite.exec("ROLLBACK TO attempt; RELEASE attempt");
    }
  };
  const alone = (step) =>
    attempt(async () => {
      const db = server(sqlite);
      await step(db, "owner");
      return { after: schema(sqlite), trips: db.trips };
    }).catch(() => null);
  try {
    for (const file of migrations) {
      sqlite.exec(await readFile("migrations/" + file, "utf8"));
      const before = schema(sqlite);
      for (const [name, step] of unchecked) {
        // Some steps need what another one adds first.
        const once = await alone(step);
        if (!once || once.after.join() === before.join()) continue;
        unchecked.delete(name);
        for (const same of [true, false])
          await attempt(async () => {
            const one = server(sqlite),
              other = same ? one : server(sqlite);
            await Promise.all([step(one, "owner"), step(other, "owner")]);
            assert.deepEqual(schema(sqlite), once.after, `${name}, ${file}`);
          });
        for (let answers = 0; answers < once.trips; answers++)
          await attempt(async () => {
            const db = server(sqlite);
            db.answers = answers;
            void step(db, "dropped");
            await settle();
            db.answers = Infinity;
            let ready = false;
            void step(db, "owner").then(() => (ready = true));
            await settle();
            assert.ok(ready, `${name} waits for a page that has gone`);
            assert.deepEqual(schema(sqlite), once.after, `${name}, ${file}`);
          });
      }
    }
    // This one changes only rows; treatment-colours.test.mjs takes it twice.
    assert.deepEqual([...unchecked.keys()], ["ensureImportedTreatmentColours"]);
  } finally {
    sqlite.close();
  }
});

test("only finished answers about the database are kept between requests", async () => {
  const keeping = [];
  for (const file of sources)
    if (/\bnew WeakMap\(/.test(await readFile("src/" + file, "utf8")))
      keeping.push(file);
  assert.deepEqual(keeping, ["database-setup.mjs"]);
});

// Cloudflare drops a request when its browser leaves. Someone who opened the page
// again while a new server was starting then waited for answers that never came,
// and so did everybody after that.
test("a page closed while the server starts leaves everybody else their answers", async (t) => {
  const origin = "https://starting.example",
    settings = {
      compatibilityDate: "2026-09-22",
      compatibilityFlags: ["nodejs_compat"],
    },
    module = (file) => ({ type: "ESModule", path: resolve("src", file) }),
    mf = new Miniflare(
      convertV4MiniflareOptions({
        log: new Log(LogLevel.NONE),
        workers: [
          {
            name: "browser",
            ...settings,
            modules: true,
            serviceBindings: { APP: "app" },
            // The page leaves after the given time and drops its request.
            script: `export default {
              async fetch(request, { APP }) {
                const leaves = Number(request.headers.get("x-leaves"));
                if (!leaves) return APP.fetch(request);
                const page = new AbortController();
                setTimeout(() => page.abort(), leaves);
                try {
                  const answer = await APP.fetch(new Request(request, { signal: page.signal }));
                  await answer.text();
                  return new Response("stayed");
                } catch {
                  return new Response("left");
                }
              },
            };`,
          },
          {
            name: "app",
            ...settings,
            modules: [
              {
                ...module("starting-worker.mjs"),
                // A new wrapper is what a newly started server sees. The pause
                // stands for the way to a real database.
                contents: `import worker from "./worker.mjs";
                  let db;
                  const trip = async (work) => {
                    await new Promise((done) => setTimeout(done, 50));
                    return work();
                  };
                  const statement = (real) => ({
                    real,
                    bind: (...values) => statement(real.bind(...values)),
                    ...Object.fromEntries(["first", "all", "run", "raw"].map((name) =>
                      [name, (...args) => trip(() => real[name](...args))])),
                  });
                  const slow = (real) => ({
                    prepare: (sql) => statement(real.prepare(sql)),
                    batch: (list) => trip(() => real.batch(list.map((s) => s.real))),
                  });
                  export default {
                    async fetch(request, env) {
                      if (new URL(request.url).pathname === "/restart") {
                        db = slow(env.DB);
                        return new Response("started");
                      }
                      return worker.fetch(request, { ...env, DB: db });
                    },
                  };`,
              },
              ...sources.map(module),
            ],
            modulesRoot: resolve("src"),
            bindings: {
              APP_ORIGIN: origin,
              APP_ENV: "test",
              EMAIL_ENABLED: "false",
            },
            d1Databases: { DB: "starting" },
          },
        ],
      }),
    );
  t.after(() => mf.dispose());
  const db = await mf.getD1Database("DB", "app"),
    raw = token(),
    day = "2026-10-04";
  for (const file of (await readdir("migrations")).sort())
    await db.batch(
      statements(await readFile("migrations/" + file, "utf8")).map((sql) =>
        db.prepare(sql),
      ),
    );
  await db.batch([
    db
      .prepare(
        "INSERT INTO users(id,email,name,password_hash,role,created_at) VALUES('owner','owner@example.test','Fictional owner','unused','owner',?)",
      )
      .bind(day),
    db
      .prepare(
        "INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at) VALUES(?,'owner',?,?,?)",
      )
      .bind(digest(raw), token(), Date.now() + 86400000, day),
  ]);
  const opening = [
      "/api/session",
      "/api/catalogue",
      `/api/appointments?from=${day}&to=${day}`,
    ],
    ask = async (path, leaves) => {
      const request = mf.dispatchFetch(origin + path, {
        headers: {
          cookie: `__Host-rei_session=${raw}`,
          ...(leaves ? { "x-leaves": String(leaves) } : {}),
        },
      });
      let timer;
      const answer = await Promise.race([
        request.then(async (response) =>
          leaves ? response.text() : (await response.text(), response.status),
        ),
        new Promise((done) => (timer = setTimeout(done, 8000, "no answer"))),
      ]);
      clearTimeout(timer);
      return answer;
    },
    open = (leaves) => Promise.all(opening.map((path) => ask(path, leaves)));
  // On its way to the database for the first, the second and the third time.
  let left = 0;
  for (const leaves of [25, 75, 125]) {
    await ask("/restart");
    const closed = open(leaves);
    await new Promise((done) => setTimeout(done, leaves + 10));
    assert.deepEqual(await open(), [200, 200, 200], `Left after ${leaves} ms`);
    left += (await closed).filter((page) => page === "left").length;
  }
  assert.ok(left > 0, "A page left before its answers came");
});
