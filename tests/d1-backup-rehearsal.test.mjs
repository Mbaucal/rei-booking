import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import jpeg from "jpeg-js";
import { Log, LogLevel, Miniflare, convertV4MiniflareOptions } from "miniflare";
import { prepareBackup } from "../scripts/prepare-d1-backup.mjs";
import { defaultWeek } from "../src/domain.mjs";
import { digest, hashPassword } from "../src/security.mjs";

const run = promisify(execFile);
const root = fileURLToPath(new URL("../", import.meta.url));
const origin = "https://rei-recovery.test";
const password = "Fictional-only-backup-QA";
const previousToken = "a".repeat(43);
const previousCookie = `__Host-rei_session=${previousToken}`;

function largePortrait() {
  const image = jpeg.encode(
    { data: Buffer.from([14, 39, 34, 255]), width: 1, height: 1 },
    90,
  ).data;
  // Valid JPEG comment segments fill the image to the application limit.
  const sizes = [65_536, 65_536, 153_600 - image.length - 131_072];
  const comments = sizes.map((size) => {
    const segment = Buffer.alloc(size, 65);
    segment.writeUInt16BE(0xfffe, 0);
    segment.writeUInt16BE(size - 2, 2);
    return segment;
  });
  return Buffer.concat([image.subarray(0, 2), ...comments, image.subarray(2)]);
}

async function databaseFile(directory) {
  const files = (await readdir(directory, { recursive: true })).filter((path) =>
    /[0-9a-f]{64}\.sqlite$/u.test(path),
  );
  assert.equal(files.length, 1);
  return join(directory, files[0]);
}

async function seed(directory) {
  const db = new DatabaseSync(await databaseFile(directory));
  const stamp = "2030-01-10T10:00:00Z";
  try {
    db.prepare(
      "INSERT INTO therapists (id,name,weekly_json,created_at,updated_at) VALUES ('t1','Fictional Therapist',?,?,?)",
    ).run(JSON.stringify(defaultWeek()), stamp, stamp);
    db.prepare(
      "INSERT INTO users (id,email,name,password_hash,role,created_at) VALUES ('owner','owner@example.test','Fictional owner',?,'owner',?)",
    ).run(await hashPassword(password), stamp);
    db.prepare(
      "INSERT INTO sessions (token_hash,user_id,csrf_token,expires_at,created_at) VALUES (?,'owner','fixture-csrf',9999999999999,?)",
    ).run(digest(previousToken), stamp);
    db.prepare(
      "INSERT INTO clients (id,name,note,created_at,updated_at) VALUES ('c1','Fictional Client',?,?,?)",
    ).run("Quote ' and semicolon;\r\nLine two", stamp, stamp);
    db.prepare(
      "INSERT INTO services (id,name,duration,price_cents,created_at,updated_at) VALUES ('s1','Fictional Treatment',60,560000,?,?)",
    ).run(stamp, stamp);
    db.prepare(
      `INSERT INTO appointments (id,client_id,therapist_id,service_id,service_name,date,start_minute,duration,room_id,bed,status,requested_therapist_id,gross_cents,net_cents,created_at,updated_at,updated_by,mutation_id)
      VALUES ('a1','c1','t1','s1','Fictional Treatment','2030-01-10',630,60,'r1',0,'booked','t1',560000,490000,?,?,'owner','fixture-mutation')`,
    ).run(stamp, stamp);
    const photo = largePortrait();
    assert.equal(photo.length, 153_600);
    assert.equal(jpeg.decode(photo).width, 1);
    db.prepare(
      "INSERT INTO profile_photos (kind,entity_id,version,expected_version,jpeg,width,height,updated_by,updated_at) VALUES ('clients','c1',1,0,?,1,1,'owner',?)",
    ).run(photo, stamp);
    db.exec(
      "UPDATE profile_photos SET version=2,expected_version=1 WHERE entity_id='c1'",
    );
    db.prepare(
      "INSERT INTO profile_photos (kind,entity_id,version,expected_version,updated_by,updated_at) VALUES ('therapists','t1',1,0,'owner',?)",
    ).run(stamp);
  } finally {
    db.close();
  }
}

async function compare(source, restore) {
  const original = new DatabaseSync(await databaseFile(source), {
    readOnly: true,
  });
  const restored = new DatabaseSync(await databaseFile(restore), {
    readOnly: true,
  });
  const objects =
    "SELECT type,name,tbl_name FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY type,name";
  const stable = (db, sql) =>
    db
      .prepare(sql)
      .all()
      .map((row) => JSON.stringify(row))
      .sort();
  const equal = (sql) =>
    assert.deepEqual(stable(restored, sql), stable(original, sql), sql);
  try {
    assert.equal(
      restored.prepare("PRAGMA integrity_check").get().integrity_check,
      "ok",
    );
    assert.deepEqual(restored.prepare("PRAGMA foreign_key_check").all(), []);
    equal(objects);
    for (const item of original.prepare(objects).all()) {
      if (item.type !== "table" || item.name === "profile_photos") continue;
      assert.match(item.name, /^[a-z0-9_]+$/iu);
      equal(`SELECT * FROM "${item.name}"`);
    }
    equal(
      "SELECT kind,entity_id,version,expected_version,updated_by,updated_at FROM profile_photos",
    );
    assert.equal(
      restored
        .prepare(
          "SELECT COUNT(*) AS n FROM profile_photos WHERE jpeg IS NULL AND width IS NULL AND height IS NULL",
        )
        .get().n,
      2,
    );
    assert.equal(
      restored.prepare("SELECT COUNT(*) AS n FROM booking_slots").get().n,
      12,
    );
    assert.equal(
      restored.prepare("SELECT COUNT(*) AS n FROM audit_log").get().n,
      4,
    );
    assert.equal(
      restored.prepare("SELECT token_hash FROM sessions").get().token_hash,
      digest(previousToken),
    );
  } finally {
    original.close();
    restored.close();
  }
}

test(
  "local Wrangler restores all business records from a 150 KiB portrait export",
  { timeout: 120_000 },
  async (t) => {
    const work = await mkdtemp(join(tmpdir(), "rei-d1-rehearsal-"));
    t.after(() => rm(work, { recursive: true, force: true }));
    const source = join(work, "source"),
      restore = join(work, "restore");
    const input = join(work, "original.sql"),
      output = join(work, "restore.sql");
    const sourceId = "10000000-0000-4000-8000-000000000001";
    const restoreId = "10000000-0000-4000-8000-000000000002";
    await mkdir(join(work, "logs"));
    await mkdir(join(work, "config"));
    for (const [directory, id, name] of [
      [source, sourceId, "rei-qa-source"],
      [restore, restoreId, "rei-qa-restore"],
    ]) {
      await mkdir(directory);
      await writeFile(
        join(directory, "wrangler.json"),
        JSON.stringify({
          name,
          compatibility_date: "2026-09-22",
          d1_databases: [
            { binding: "DB", database_name: name, database_id: id },
          ],
        }),
      );
    }
    await cp(join(root, "migrations"), join(source, "migrations"), {
      recursive: true,
    });
    const wrangler = (cwd, ...args) =>
      run(
        process.execPath,
        [
          join(root, "node_modules/wrangler/bin/wrangler.js"),
          ...args,
          "--config",
          join(cwd, "wrangler.json"),
          "--local",
        ],
        {
          cwd,
          env: {
            XDG_CONFIG_HOME: join(work, "config"),
            WRANGLER_LOG_PATH: join(work, "logs"),
            WRANGLER_SEND_METRICS: "false",
          },
        },
      );
    await wrangler(source, "d1", "migrations", "apply", "DB");
    await seed(source);
    await wrangler(source, "d1", "export", "DB", "--output", input);
    assert.match(await readFile(input, "utf8"), /x'[a-f0-9]{307200}'/iu);
    const prepared = await prepareBackup(input, output);
    assert.equal(prepared.portraitMarkers, 2);
    assert.equal(prepared.portraitsOmitted, 1);
    await wrangler(restore, "d1", "execute", "DB", "--file", output);
    await compare(source, restore);
    await wrangler(
      restore,
      "d1",
      "execute",
      "DB",
      "--command",
      "DELETE FROM sessions;",
    );

    const src = join(root, "src");
    const names = (await readdir(src)).filter(
      (name) => name.endsWith(".mjs") && name !== "worker.mjs",
    );
    const options = convertV4MiniflareOptions({
      modules: ["worker.mjs", ...names].map((name) => ({
        type: "ESModule",
        path: join(src, name),
      })),
      modulesRoot: src,
      compatibilityDate: "2026-09-22",
      compatibilityFlags: ["nodejs_compat"],
      bindings: { APP_ORIGIN: origin, APP_ENV: "test", EMAIL_ENABLED: "false" },
      d1Databases: { DB: restoreId },
      log: new Log(LogLevel.ERROR),
    });
    options.resourcePersistencePath = join(restore, ".wrangler", "state", "v3");
    const worker = new Miniflare(options);
    try {
      const old = await worker.dispatchFetch(origin + "/api/session", {
        headers: { cookie: previousCookie },
      });
      assert.equal(old.status, 401);
      const restoredDb = await worker.getD1Database("DB");
      assert.equal(
        (await restoredDb.prepare("SELECT COUNT(*) AS n FROM sessions").first())
          .n,
        0,
      );
      const login = await worker.dispatchFetch(origin + "/api/login", {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify({ email: "owner@example.test", password }),
      });
      assert.equal(login.status, 200);
      const cookie = login.headers.get("set-cookie").split(";")[0];
      const result = await worker.dispatchFetch(
        origin + "/api/appointments?from=2030-01-10&to=2030-01-10",
        { headers: { cookie } },
      );
      assert.equal(result.status, 200);
      const { appointments } = await result.json();
      assert.equal(appointments.length, 1);
      assert.equal(appointments[0].requestedTherapistId, "t1");
      assert.equal(appointments[0].grossCents, 560000);
      assert.equal(appointments[0].netCents, 490000);
    } finally {
      await worker.dispose();
    }
  },
);
