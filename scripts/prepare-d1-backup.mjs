import { createReadStream, createWriteStream } from "node:fs";
import { link, mkdtemp, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";

const d1StatementBytes = 100_000;
const inputStatementBytes = 8 * 1024 * 1024;
const photoColumns = [
  "kind",
  "entity_id",
  "version",
  "expected_version",
  "jpeg",
  "width",
  "height",
  "updated_by",
  "updated_at",
];
const trivia = /^(?:\s+|--[^\r\n]*(?:\r?\n|$)|\/\*[\s\S]*?\*\/)*/u;
const tokenGap = String.raw`(?:\s|--[^\r\n]*(?:\r?\n|$)|/\*[\s\S]*?\*/)+`;
const photoTable =
  /(?:(?:main|"main")\s*\.\s*)?(?:profile_photos|"profile_photos"|`profile_photos`|\[profile_photos\])(?=\s|\(|--|\/\*)/u
    .source;
const photoInsert = new RegExp(
  `^(?:INSERT(?:${tokenGap}OR${tokenGap}\\w+)?|REPLACE)${tokenGap}INTO${tokenGap}${photoTable}`,
  "iu",
);

async function* lines(source) {
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  const decode = (chunk, stream) => {
    try {
      return decoder.decode(chunk, { stream });
    } catch {
      throw new Error("The SQL export is not valid UTF-8.");
    }
  };
  let pending = "";
  for await (const chunk of source) {
    pending += decode(chunk, true);
    let start = 0;
    for (let end; (end = pending.indexOf("\n", start)) !== -1;) {
      yield pending.slice(start, end + 1);
      start = end + 1;
    }
    pending = pending.slice(start);
    if (pending.length > inputStatementBytes)
      throw new Error("Input contains an unexpectedly long SQL line.");
  }
  pending += decode();
  if (pending) yield pending;
}

// Wrangler dumps quote string and identifier values, and emit multi-statement
// trigger bodies. Split at SQL statement endings without changing their text.
async function* sqlStatements(source) {
  let statement = "",
    quote = "",
    comment = false,
    prefix = [],
    trigger = false,
    afterBodyStatement = false,
    triggerEnd = false;
  for await (const line of lines(source)) {
    let start = 0;
    for (let i = 0; i < line.length; i++) {
      const token = line[i],
        next = line[i + 1];
      if (comment) {
        if (token === "*" && next === "/") {
          comment = false;
          i++;
        }
        continue;
      }
      if (quote) {
        if (token === quote) {
          if (quote !== "]" && next === quote) i++;
          else quote = "";
        }
        continue;
      }
      if (token === "-" && next === "-") break;
      if (token === "/" && next === "*") {
        comment = true;
        i++;
        continue;
      }
      if (/\s/u.test(token)) continue;
      if (token === ";") {
        if (!trigger || triggerEnd) {
          yield statement + line.slice(start, i + 1);
          statement = "";
          start = i + 1;
          prefix = [];
          trigger = false;
          afterBodyStatement = false;
        } else afterBodyStatement = true;
        triggerEnd = false;
        continue;
      }
      let word = "";
      if (/[a-z_]/iu.test(token)) {
        const begin = i;
        while (/[\w$]/u.test(line[i + 1] ?? "")) i++;
        word = line.slice(begin, i + 1).toUpperCase();
      } else if (["'", '"', "`", "["].includes(token)) {
        quote = token === "[" ? "]" : token;
      }
      if (prefix.length < 3) {
        prefix.push(word);
        trigger ||=
          prefix[0] === "CREATE" &&
          (prefix[1] === "TRIGGER" ||
            (["TEMP", "TEMPORARY"].includes(prefix[1]) &&
              prefix[2] === "TRIGGER"));
      }
      triggerEnd = afterBodyStatement && word === "END";
      afterBodyStatement = false;
    }
    statement += line.slice(start);
    if (statement.length > inputStatementBytes)
      throw new Error("Input contains an unexpectedly long SQL statement.");
  }
  if (quote || comment || statement.replace(trivia, ""))
    throw new Error("Input ends with an incomplete SQL statement.");
  if (statement) yield statement;
}

function photoValues(sql) {
  const values = [];
  let quoted = false,
    start = 0;
  for (let i = 0; i < sql.length; i++) {
    if (sql[i] === "'") {
      if (quoted && sql[i + 1] === "'") i++;
      else quoted = !quoted;
    } else if (!quoted && sql[i] === ",") {
      values.push(sql.slice(start, i));
      start = i + 1;
    } else if (!quoted && /[();]/u.test(sql[i])) {
      throw new Error("Unsupported portrait insert format in D1 export.");
    }
  }
  if (quoted)
    throw new Error("Unsupported portrait insert format in D1 export.");
  values.push(sql.slice(start));
  return values;
}

function withoutPortrait(statement, stats) {
  const before = statement.match(trivia)[0];
  const content = statement.slice(before.length);
  const insert = content.match(photoInsert);
  if (!insert) return statement;
  const header = content.slice(0, insert[0].length);
  const row = content
    .slice(header.length)
    .match(/^(\s*\(([^()]*)\)\s*VALUES\s*\()([\s\S]*)(\)\s*;)$/iu);
  if (!row) throw new Error("Unsupported portrait insert format in D1 export.");
  const columns = row[2].split(",").map((column) =>
    column
      .trim()
      .replace(/^["`\[]|["`\]]$/gu, "")
      .toLowerCase(),
  );
  const values = photoValues(row[3]);
  if (
    columns.length !== photoColumns.length ||
    values.length !== columns.length ||
    photoColumns.some((name) => !columns.includes(name))
  )
    throw new Error("Unexpected portrait columns in D1 export.");
  stats.portraitMarkers++;
  const jpeg = columns.indexOf("jpeg");
  if (/^NULL$/iu.test(values[jpeg].trim())) return statement;
  if (!/^x'(?:[a-f0-9]{2})+'$/iu.test(values[jpeg].trim()))
    throw new Error("Unsupported portrait data format in D1 export.");
  stats.portraitsOmitted++;
  for (const column of ["jpeg", "width", "height"])
    values[columns.indexOf(column)] = "NULL";
  return before + header + row[1] + values.join(",") + row[4];
}

export async function prepareBackup(input, output) {
  const source = resolve(input),
    destination = resolve(output);
  if (source === destination) throw new Error("Use a separate output file.");
  const directory = await mkdtemp(
    join(dirname(destination), ".rei-d1-backup-"),
  );
  const temporary = join(directory, "restore.sql");
  const stats = { statements: 0, portraitMarkers: 0, portraitsOmitted: 0 };
  try {
    await pipeline(
      createReadStream(source),
      async function* prepare(stream) {
        for await (const statement of sqlStatements(stream)) {
          const content = statement.replace(trivia, "");
          if (!content) {
            yield statement;
            continue;
          }
          stats.statements++;
          const safe = withoutPortrait(statement, stats);
          if (Buffer.byteLength(safe) > d1StatementBytes)
            throw new Error(
              `SQL statement ${stats.statements} exceeds the D1 100 KB limit. No restore file was published.`,
            );
          yield safe;
        }
        if (!stats.statements)
          throw new Error("Input does not contain a D1 SQL export.");
      },
      createWriteStream(temporary, { mode: 0o600, flags: "wx" }),
    );
    // Publish only the completed file. An existing path is never overwritten.
    await link(temporary, destination);
    return stats;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const [input, output, ...extra] = process.argv.slice(2);
  if (!input || !output || extra.length) {
    console.error(
      "Usage: node scripts/prepare-d1-backup.mjs INPUT.sql RESTORE.sql",
    );
    process.exitCode = 1;
  } else {
    try {
      const result = await prepareBackup(input, output);
      console.log(
        `Prepared ${result.statements} SQL statements. Preserved ${result.portraitMarkers} portrait records and omitted ${result.portraitsOmitted} images.`,
      );
    } catch (error) {
      // Filesystem diagnostics can include private paths. SQL errors above
      // deliberately report only a format or an ordinal, never row contents.
      console.error(
        error.code
          ? `Could not prepare the backup (${error.code}).`
          : error.message,
      );
      process.exitCode = 1;
    }
  }
}
