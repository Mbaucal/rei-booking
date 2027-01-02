import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { goodMoment, version } from "../public/new-version.js";
import worker from "../src/worker.mjs";

const later = "99.0.0",
  origin = "https://new-version.example",
  ask = (path) =>
    worker.fetch(new Request(origin + path), {
      APP_ENV: "test",
      APP_ORIGIN: origin,
      ASSETS: { fetch: async () => new Response("file") },
    });

test("the page, the server, the package and the notes name the same version", async () => {
  const [own, lock] = await Promise.all(
    ["package.json", "package-lock.json"].map(async (file) =>
      JSON.parse(await readFile(file, "utf8")),
    ),
  );
  assert.equal(own.version, version);
  assert.equal(lock.version, version);
  assert.equal(lock.packages[""].version, version);
  assert.equal((await (await ask("/api/health")).json()).version, version);
  assert.ok(
    (await readFile("README.md", "utf8")).includes(`release, **${version}**`),
  );
});

test("every answer names the version of the server, also one that refuses", async () => {
  for (const [path, status] of [
    ["/api/health", 200],
    ["/api/session", 401],
    ["/api/gift/unknown", 404],
  ]) {
    const answer = await ask(path);
    assert.equal(answer.status, status, path);
    assert.equal(answer.headers.get("x-app-version"), version, path);
  }
  assert.equal((await ask("/app.js")).headers.get("x-app-version"), null);
});

test("the folder of a release holds the scripts the server has, and nothing else", async () => {
  const asked = [],
    env = {
      ASSETS: {
        async fetch(request) {
          asked.push([
            new URL(request.url).pathname,
            request.headers.get("if-none-match"),
          ]);
          return new Response("file");
        },
      },
    },
    ask = (path) =>
      worker.fetch(
        new Request(origin + path, { headers: { "if-none-match": '"kept"' } }),
        env,
      );
  for (const path of [
    `/v${version}/app.js`,
    "/v0.29.0/app.js",
    "/app.js",
    `/v${version}/logo.png`,
    `/v${version}/api/session.js`,
    "/",
  ])
    assert.equal((await ask(path)).headers.get("cache-control"), "no-cache");
  assert.deepEqual(
    asked,
    [
      "/app.js",
      "/app.js",
      "/app.js",
      `/v${version}/logo.png`,
      `/v${version}/api/session.js`,
      "/",
    ].map((path) => [path, '"kept"']),
  );
});

test("a page opens itself again only where nobody is using it", () => {
  const second = 1000,
    now = 10_000 * second,
    moment = ({ noticed, seen, touched }) =>
      goodMoment({
        now,
        since: now - noticed * second,
        shown: now - seen * second,
        used: touched === undefined ? 0 : now - touched * second,
      });
  // It came into view a moment ago and nobody has touched it yet.
  assert.equal(moment({ noticed: 0, seen: 1 }), true);
  assert.equal(moment({ noticed: 0, seen: 1, touched: 3600 }), true);
  assert.equal(moment({ noticed: 0, seen: 2, touched: 1 }), false);
  assert.equal(moment({ noticed: 0, seen: 11 }), false);
  // Somebody may be reading it: left alone for a while, and the release is out.
  assert.equal(moment({ noticed: 60, seen: 3600, touched: 20 }), true);
  assert.equal(moment({ noticed: 59, seen: 3600, touched: 20 }), false);
  assert.equal(moment({ noticed: 60, seen: 3600, touched: 19 }), false);
});

test("a page from before a release opens itself again once, and later once more if the old files come back", async (t) => {
  const kept = {},
    kind = ["location", "sessionStorage"].map((name) => [
      name,
      Object.getOwnPropertyDescriptor(globalThis, name),
    ]);
  let opened = 0,
    copies = 0,
    storage = true,
    now = Date.parse("2027-01-02T08:00:00Z");
  t.mock.method(Date, "now", () => now);
  const put = (name, value) =>
    Object.defineProperty(globalThis, name, { value, configurable: true });
  put("location", { reload: () => opened++ });
  put("sessionStorage", {
    getItem: (key) => kept[key] ?? null,
    setItem(key, value) {
      if (!storage) throw new Error("Storage is closed.");
      kept[key] = String(value);
    },
  });
  t.after(() => {
    for (const [name, before] of kind)
      if (before) Object.defineProperty(globalThis, name, before);
      else delete globalThis[name];
  });
  // Each opening of the page is a new copy of the module. The tab is the same.
  const open = () => import(`../public/new-version.js?copy=${copies++}`),
    says = (name) =>
      new Response("", { headers: name ? { "X-App-Version": name } : {} }),
    atOnce = { atOnce: true };

  let page = await open();
  assert.equal(page.openNewVersion(atOnce), false, "Nothing heard yet");
  page.noteVersion(says(version));
  assert.equal(page.openNewVersion(atOnce), false, "The same version");
  page.noteVersion(says(later));
  // An answer from somewhere on the way changes nothing.
  page.noteVersion(says(null));
  assert.equal(page.openNewVersion(atOnce), true);
  assert.equal(opened, 1);

  // The old files once more: not again at once, but after ten minutes.
  page = await open();
  page.noteVersion(says(later));
  assert.equal(page.openNewVersion(atOnce), false);
  now += 9 * 60_000;
  assert.equal(page.openNewVersion(atOnce), false);
  now += 60_000;
  assert.equal(page.openNewVersion(atOnce), true);
  assert.equal(opened, 2);
  // The next release does not wait for that.
  page.noteVersion(says("99.0.1"));
  assert.equal(page.openNewVersion(atOnce), true);
  // And a server that went back to the version of the page needs nothing.
  page.noteVersion(says(version));
  now += 3_600_000;
  assert.equal(page.openNewVersion(atOnce), false);

  // Where the browser keeps nothing, the page could not tell that it has tried.
  page.noteVersion(says(later));
  storage = false;
  assert.equal(page.openNewVersion(atOnce), false);
  assert.equal(opened, 3);
});
