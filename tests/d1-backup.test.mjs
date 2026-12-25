import assert from "node:assert/strict";
import {
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { prepareBackup } from "../scripts/prepare-d1-backup.mjs";

async function files(t) {
  const directory = await mkdtemp(join(tmpdir(), "rei-d1-backup-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return {
    directory,
    input: join(directory, "original.sql"),
    output: join(directory, "restore.sql"),
  };
}

test("prepares a complete D1 dump and keeps photo versions, business text and triggers", async (t) => {
  const { input, output } = await files(t);
  const schema = `CREATE TABLE "clients" (id TEXT PRIMARY KEY, note TEXT NOT NULL);\nCREATE TABLE profile_photos (
kind TEXT, entity_id TEXT REFERENCES clients(id), version INTEGER, expected_version INTEGER,
jpeg BLOB, width INTEGER, height INTEGER, updated_by TEXT, updated_at TEXT,
CHECK((jpeg IS NULL AND width IS NULL AND height IS NULL) OR (jpeg IS NOT NULL AND width > 0 AND height > 0))
);\nCREATE TABLE audit_log (note TEXT);`;
  // A line that looks like a portrait export is still client text here.
  const clients = `INSERT INTO "clients" VALUES ('first','A client''s note;\r\nINSERT INTO "profile_photos" VALUES (''not a statement'');\r\nend'),('second','Another client');`;
  const portrait = `INSERT INTO "profile_photos" ("kind","entity_id","version","expected_version","jpeg","width","height","updated_by","updated_at") VALUES('clients','first',4,3,x'${"17".repeat(153_600)}',512,512,'user,name','date\ntext');`;
  const tombstone = `INSERT INTO "profile_photos" ("width","height","kind","entity_id","version","expected_version","jpeg","updated_by","updated_at") VALUES(NULL,NULL,'clients','second',2,1,NULL,'user','date');`;
  const triggers = `CREATE TRIGGER track_note AFTER UPDATE ON "clients" BEGIN
  INSERT INTO audit_log(note) SELECT CASE WHEN new.note='' THEN 'empty; note' ELSE new.note END;
  /* preserve this; comment */
  INSERT INTO audit_log(note) VALUES('audit');
  END;`;
  const original = [
    schema,
    clients,
    "-- Exported portrait; remains a comment",
    portrait,
    tombstone,
    triggers,
    "",
  ].join("\r\n");
  await writeFile(input, original);
  assert.deepEqual(await prepareBackup(input, output), {
    statements: 7,
    portraitMarkers: 2,
    portraitsOmitted: 1,
  });
  const prepared = await readFile(output, "utf8");
  assert.equal(await readFile(input, "utf8"), original);
  assert.equal(
    prepared,
    original.replace(/x'(?:17)+',512,512/u, "NULL,NULL,NULL"),
  );
  assert.equal((await stat(output)).mode & 0o777, 0o600);

  const restored = new DatabaseSync(":memory:");
  try {
    restored.exec(prepared);
    assert.deepEqual(
      {
        ...restored
          .prepare(
            "SELECT version,expected_version,jpeg,width,height,updated_by FROM profile_photos WHERE entity_id='first'",
          )
          .get(),
      },
      {
        version: 4,
        expected_version: 3,
        jpeg: null,
        width: null,
        height: null,
        updated_by: "user,name",
      },
    );
    assert.match(
      restored.prepare("SELECT note FROM clients WHERE id='first'").get().note,
      /\r\nINSERT INTO "profile_photos"/u,
    );
    restored.exec("UPDATE clients SET note='changed' WHERE id='first'");
    assert.deepEqual(
      restored
        .prepare("SELECT note FROM audit_log")
        .all()
        .map(({ note }) => note),
      ["changed", "audit"],
    );
    assert.deepEqual(restored.prepare("PRAGMA foreign_key_check").all(), []);
  } finally {
    restored.close();
  }
});

test("refuses oversized business rows rather than producing an incomplete restore", async (t) => {
  const { directory, input, output } = await files(t);
  await writeFile(
    input,
    `CREATE TABLE roster (note TEXT);\nINSERT INTO roster VALUES('${"😀".repeat(25_000)}');`,
  );
  await assert.rejects(
    prepareBackup(input, output),
    /SQL statement 2 exceeds the D1 100 KB limit/u,
  );
  assert.deepEqual(await readdir(directory), ["original.sql"]);
});

test("rejects unsupported portrait SQL and never overwrites the destination", async (t) => {
  const { directory, input, output } = await files(t);
  await writeFile(
    input,
    `INSERT INTO "profile_photos" VALUES('clients','one',1,0,x'00',1,1,'owner','date');`,
  );
  await assert.rejects(
    prepareBackup(input, output),
    /Unsupported portrait insert format/u,
  );
  await writeFile(input, "CREATE TABLE roster (name TEXT);\n");
  await writeFile(output, "private previous backup");
  await assert.rejects(prepareBackup(input, output), { code: "EEXIST" });
  await assert.rejects(prepareBackup(input, input), /separate output/u);
  assert.equal(await readFile(output, "utf8"), "private previous backup");
  assert.deepEqual((await readdir(directory)).sort(), [
    "original.sql",
    "restore.sql",
  ]);
});

test("rejects corrupt UTF-8 and malformed portrait hex without publishing output", async (t) => {
  const { directory, input, output } = await files(t);
  await writeFile(
    input,
    Buffer.concat([
      Buffer.from("INSERT INTO clients VALUES('"),
      Buffer.from([0xff]),
      Buffer.from("');"),
    ]),
  );
  await assert.rejects(prepareBackup(input, output), /not valid UTF-8/u);
  await writeFile(
    input,
    `INSERT /* export */ INTO "profile_photos" (kind,entity_id,version,expected_version,jpeg,width,height,updated_by,updated_at) VALUES('clients','one',1,0,x'1',1,1,'owner','date');`,
  );
  await assert.rejects(
    prepareBackup(input, output),
    /Unsupported portrait data format/u,
  );
  assert.deepEqual(await readdir(directory), ["original.sql"]);
});
