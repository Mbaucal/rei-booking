import { applySchema } from "./database-setup.mjs";
// Additive only. Keep synchronized with migrations/0019_tags.sql.
export const MAX_TAGS_PER_TARGET = 20;
export const MAX_TAG_LENGTH = 40;

export const TAG_SCHEMA = [
  ["client", "clients"],
  ["appointment", "appointments"],
].flatMap(([scope, parent]) => {
  const table = `${scope}_tags`,
    id = `${scope}_id`;
  return [
    `CREATE TABLE IF NOT EXISTS ${table} (
 ${id} TEXT NOT NULL REFERENCES ${parent}(id) ON DELETE CASCADE,
 tag_key TEXT NOT NULL CHECK(length(tag_key)>0),
 name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND ${MAX_TAG_LENGTH}),
 added_by TEXT NOT NULL REFERENCES users(id), added_at TEXT NOT NULL,
 PRIMARY KEY(${id},tag_key)
)`,
    `CREATE INDEX IF NOT EXISTS ${table}_key ON ${table}(tag_key)`,
    `CREATE TRIGGER IF NOT EXISTS ${table}_limit BEFORE INSERT ON ${table}
WHEN NOT EXISTS (SELECT 1 FROM ${table} WHERE ${id}=NEW.${id} AND tag_key=NEW.tag_key)
AND (SELECT COUNT(*) FROM ${table} WHERE ${id}=NEW.${id})>=${MAX_TAGS_PER_TARGET} BEGIN
 SELECT RAISE(ABORT,'target_tag_limit');
END`,
    `CREATE TRIGGER IF NOT EXISTS ${table}_audit_add AFTER INSERT ON ${table} BEGIN
 INSERT INTO audit_log(actor_id,action,entity,entity_id,after_json,created_at)
 VALUES(NEW.added_by,'add_tag','${scope}',NEW.${id},json_object('tag',NEW.name),NEW.added_at);
END`,
  ];
});

const initialized = new WeakMap();
export async function ensureTagSchema(db) {
  let pending = initialized.get(db);
  if (!pending) {
    pending = applySchema(db, TAG_SCHEMA).catch((error) => {
      initialized.delete(db);
      throw error;
    });
    initialized.set(db, pending);
  }
  await pending;
}
