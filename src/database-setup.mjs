// The app adds missing tables, indexes and triggers when a screen first needs
// them. Each newly started server used to repeat all those steps, one trip to the
// database after another, before its first answer. Now one read of what is there
// answers them all; a step runs only when something it creates is missing.
const CREATED =
  /^\s*CREATE\s+(?:UNIQUE\s+)?(?:TABLE|INDEX|TRIGGER|VIEW)\s+(IF\s+NOT\s+EXISTS\s+)?(\w+)/i;
const compact = (sql) =>
  sql
    .replace(/\bIF\s+NOT\s+EXISTS\s+/i, "")
    .replace(/\s+/g, " ")
    .trim();
const known = new WeakMap();

/**
 * Name and definition of everything the database holds, read once per server. Only
 * a finished answer is shared: one that is still on its way belongs to the request
 * that asked, and cannot be waited for by another.
 */
export async function databaseObjects(db) {
  if (!known.has(db)) {
    const [{ results }] = await db.batch([
      db.prepare("SELECT name,sql FROM sqlite_schema WHERE sql IS NOT NULL"),
    ]);
    known.set(db, new Map(results.map((o) => [o.name, o.sql])));
  }
  return known.get(db);
}

/** Runs set-up statements. The next step reads again what is there. */
export async function changeSchema(db, statements) {
  await db.batch(statements.map((sql) => db.prepare(sql)));
  known.delete(db);
}

/**
 * The same as running the statements, without the trip when they would change
 * nothing: everything named exists, and what is always replaced is already equal.
 * Rows that belong to a table are added together with it, in the same batch.
 */
export async function applySchema(db, statements) {
  const objects = await databaseObjects(db);
  const complete = statements.every((sql) => {
    const [, keeps, name] = CREATED.exec(sql) || [];
    return (
      !name ||
      (objects.has(name) &&
        (!!keeps || compact(objects.get(name)) === compact(sql)))
    );
  });
  if (!complete) await changeSchema(db, statements);
}

/**
 * A step that each newly started server takes once, before its first use. Only a
 * finished one is remembered. One that is still on its way belongs to the request
 * that took it: when the page behind it is closed or opened again, that request is
 * dropped and the step never ends, so no other request may wait for it. Two can
 * therefore take the same step at the same time, which every step has to allow.
 */
export function prepareOnce(step) {
  const done = new WeakSet();
  return async (db, ...rest) => {
    if (done.has(db)) return;
    const result = await step(db, ...rest);
    done.add(db);
    return result;
  };
}
