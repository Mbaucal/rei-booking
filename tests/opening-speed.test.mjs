import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { Miniflare, Log, LogLevel, convertV4MiniflareOptions } from "miniflare";
import { defaultWeek } from "../src/domain.mjs";
import { HISTORY_DATE_SCHEMA } from "../src/history-appointment-correction-schema.mjs";
import { digest, token } from "../src/security.mjs";
import { version } from "../public/new-version.js";
import worker from "../src/worker.mjs";

const compact = (sql) => sql.replace(/\s+/g, " ").replace(/;$/, "").trim();
function statements(sql) {
  const out = [];
  let current = "";
  for (const line of sql.split("\n")) {
    if (!current.trim() && line.startsWith("--")) continue;
    current += line + "\n";
    if (
      current.trim().startsWith("CREATE TRIGGER")
        ? !/\bEND;\s*$/.test(line)
        : !line.trimEnd().endsWith(";")
    )
      continue;
    out.push(current.trim());
    current = "";
  }
  assert.equal(current.trim(), "");
  return out;
}

// Safari runs a script it has kept even after a refresh. An address of its own for
// every release brings the new ones together with the new page.
test("the page names every script it needs, each in the folder of its release", async () => {
  const html = await readFile("public/index.html", "utf8"),
    folder = `/v${version}`,
    needed = new Set(),
    read = async (file) => {
      if (needed.has(file)) return;
      needed.add(file);
      const source = await readFile("public" + file, "utf8");
      for (const [, name] of source.matchAll(
        /^(?:import|export)\b[^;"']*?(?:from\s*)?["']\.\/([\w-]+\.js)["'];/gm,
      ))
        await read("/" + name);
    };
  const entries = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map(
    ([, file]) => file,
  );
  assert.deepEqual(entries, [folder + "/first-answers.js", folder + "/app.js"]);
  for (const file of entries) await read(file.slice(folder.length));
  const named = [
    ...html.matchAll(/<link rel="modulepreload" href="([^"]+)"/g),
  ].map(([, file]) => file);
  assert.equal(new Set(named).size, named.length, "No script is named twice");
  assert.deepEqual(
    [...named].sort(),
    [...needed].map((file) => folder + file).sort(),
  );
});

test("the migration for one day of imported history matches the runtime schema", async () => {
  assert.deepEqual(
    statements(
      await readFile("migrations/0037_history_date_indexes.sql", "utf8"),
    ).map(compact),
    HISTORY_DATE_SCHEMA.map(compact),
  );
});

test("the browser may keep the page's own files, but never an answer or a gift page", async () => {
  const unchanged = '"same-file"',
    env = {
      APP_ENV: "test",
      ASSETS: {
        async fetch(request) {
          return request.headers.get("if-none-match") === unchanged
            ? new Response(null, { status: 304, headers: { ETag: unchanged } })
            : new Response("file", {
                headers: {
                  ETag: unchanged,
                  "Cache-Control": "public, max-age=0, must-revalidate",
                },
              });
        },
      },
    },
    ask = (path, headers = {}) =>
      worker.fetch(
        new Request("https://opening-speed.example" + path, { headers }),
        env,
      );
  for (const path of ["/", "/app.js", "/app.css", "/logo.png"]) {
    const first = await ask(path),
      again = await ask(path, { "if-none-match": unchanged });
    assert.equal(first.headers.get("cache-control"), "no-cache", path);
    assert.equal(first.headers.get("etag"), unchanged);
    assert.match(
      first.headers.get("content-security-policy"),
      /script-src 'self'/,
    );
    assert.equal(again.status, 304, "An unchanged file is not sent again");
    assert.equal(again.headers.get("cache-control"), "no-cache");
  }
  for (const path of [
    "/api/health",
    "/api/nothing-here",
    "/gift.html",
    "/gift/unknown",
  ])
    assert.equal(
      (await ask(path)).headers.get("cache-control"),
      "no-store",
      path,
    );
});

// One trip to the database takes about 20 ms on the live service. A newly started
// server once made two dozen of them, one after another, for a single refresh.
test("a refresh of the calendar waits for only a few database trips", async (t) => {
  const origin = "https://opening-speed.example",
    day = "2026-10-04",
    mf = new Miniflare(
      convertV4MiniflareOptions({
        modules: [
          {
            type: "ESModule",
            path: resolve("src", "counted-worker.mjs"),
            // A new wrapper is what a newly started server sees: nothing is
            // remembered about the database behind it.
            contents: `import worker from "./worker.mjs";
              let db, waits = 0;
              // Trips made at the same time are one wait. The pause stands for the
              // way to a real database and lets them overlap.
              const trip = async (work) => {
                const turn = waits + 1;
                await new Promise((done) => setTimeout(done, 20));
                try { return await work(); }
                finally { waits = Math.max(waits, turn); }
              };
              const counted = (real) => ({
                prepare: (sql) => statement(real.prepare(sql)),
                batch: (list) => trip(() => real.batch(list.map((s) => s.real))),
                exec: (sql) => trip(() => real.exec(sql)),
              });
              const statement = (real) => ({
                real,
                bind: (...values) => statement(real.bind(...values)),
                ...Object.fromEntries(["first", "all", "run", "raw"].map((name) =>
                  [name, (...args) => trip(() => real[name](...args))])),
              });
              export default {
                async fetch(request, env) {
                  const { pathname } = new URL(request.url);
                  if (pathname === "/restart") db = null;
                  if (pathname === "/restart" || pathname === "/waits") {
                    const counted = waits;
                    waits = 0;
                    return new Response(String(counted));
                  }
                  db ||= counted(env.DB);
                  return worker.fetch(request, { ...env, DB: db });
                },
              };`,
          },
          ...(await readdir("src"))
            .filter((file) => file.endsWith(".mjs"))
            .map((file) => ({ type: "ESModule", path: resolve("src", file) })),
        ],
        modulesRoot: resolve("src"),
        compatibilityDate: "2026-09-22",
        compatibilityFlags: ["nodejs_compat"],
        bindings: {
          APP_ORIGIN: origin,
          APP_ENV: "test",
          EMAIL_ENABLED: "false",
        },
        d1Databases: { DB: "opening-speed" },
        log: new Log(LogLevel.ERROR),
      }),
    );
  t.after(() => mf.dispose());
  const db = await mf.getD1Database("DB");
  for (const file of (await readdir("migrations")).sort())
    await db.batch(
      statements(await readFile("migrations/" + file, "utf8")).map((sql) =>
        db.prepare(sql),
      ),
    );
  const cookies = {};
  for (const role of ["owner", "reception"]) {
    const raw = token();
    await db.batch([
      db
        .prepare(
          "INSERT INTO users(id,email,name,password_hash,role,created_at) VALUES(?,?,?,'unused',?,?)",
        )
        .bind(role, `${role}@example.test`, "Fictional " + role, role, day),
      db
        .prepare(
          "INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at) VALUES(?,?,?,?,?)",
        )
        .bind(digest(raw), role, token(), Date.now() + 86400000, day),
    ]);
    cookies[role] = `__Host-rei_session=${raw}`;
  }
  await db
    .prepare(
      "INSERT INTO therapists(id,name,weekly_json,created_at,updated_at) VALUES('ana','Fictional Ana',?,?,?)",
    )
    .bind(JSON.stringify(defaultWeek()), day, day)
    .run();
  const ask = async (path, role) => {
    const response = await mf.dispatchFetch(origin + path, {
      headers: { cookie: cookies[role] || "" },
    });
    const body = await response.text();
    assert.equal(response.status, 200, `${path}: ${body.slice(0, 200)}`);
    return body;
  };
  // Reception opens only today and the days ahead.
  const coming = "2035-10-04",
    refresh = `/api/appointments?from=${coming}&to=${coming}`;
  for (const role of ["owner", "reception"]) {
    await ask(refresh, role);
    for (const [path, started, awake] of [
      [refresh, 3, 2],
      ["/api/catalogue", 3, 2],
      ["/api/session", 3, 1],
    ]) {
      await ask("/restart");
      await ask(path, role);
      const first = Number(await ask("/waits"));
      await ask(path, role);
      const next = Number(await ask("/waits"));
      assert.ok(
        first > 0 && first <= started,
        `${role} ${path}: ${first} waits on a newly started server`,
      );
      assert.ok(next > 0 && next <= awake, `${role} ${path}: ${next} waits`);
    }
  }
});
