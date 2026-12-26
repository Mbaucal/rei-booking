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

/** Name and definition of everything the database holds, read once per server. */
export function databaseObjects(db) {
  let pending = known.get(db);
  if (!pending) {
    pending = db
      .batch([
        db.prepare("SELECT name,sql FROM sqlite_schema WHERE sql IS NOT NULL"),
      ])
      .then(([{ results }]) => new Map(results.map((o) => [o.name, o.sql])))
      .catch((error) => {
        known.delete(db);
        throw error;
      });
    known.set(db, pending);
  }
  return pending;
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
