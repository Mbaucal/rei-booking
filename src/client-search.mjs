import { clientPhoneKey, contains } from "./domain.mjs";

// Names are typed as often without the Serbian letters as with them, and for
// the database only the English alphabet has small and capital letters.
const SERBIAN = { č: "c", ć: "c", š: "s", ž: "z", đ: "dj" };
const plain = (sql) =>
  Object.entries(SERBIAN).reduce(
    (text, [letter, typed]) =>
      `replace(replace(${text},'${letter}','${typed}'),'${letter.toUpperCase()}','${typed}')`,
    `lower(${sql})`,
  );
// Nobody types more, and a statement takes only so many values.
const MAX_WORDS = 8;
const INSTAGRAM_LINK = /^(?:https?:\/\/)?(?:www\.)?instagram\.com\/([^/?#]+)/iu;

/**
 * The conditions and the order of a client search, for clients as c and their
 * Instagram names as i. Every typed word has to be found, so "jelena 234" is the
 * Jelena with these digits in her number. Clients whose name begins with the
 * text come first, then those with a later word that does, each by the alphabet:
 * Šana stands beside Sana, and a name in small letters beside the same name.
 */
export function clientSearch(q) {
  const values = [q],
    bind = (value) => `?${values.push(value)}`,
    order = `CASE instr(' '||${plain("c.name")},' '||${plain("?1")}) WHEN 0 THEN 2 WHEN 1 THEN 0 ELSE 1 END,${plain("c.name")},c.name`,
    profile = q.match(INSTAGRAM_LINK)?.[1];
  if (profile)
    return { where: contains("i.instagram", bind(profile)), order, values };
  // A phone number may be written with spaces.
  const words = clientPhoneKey(q, { partial: true })
      ? [q]
      : q.split(/\s+/u).filter(Boolean).slice(0, MAX_WORDS),
    conditions = words.map((word) => {
      const text = bind(word),
        key = clientPhoneKey(word, { partial: true }),
        found = [
          `instr(${plain("c.name")},${plain(text)})>0`,
          contains("c.phone", text),
          contains("c.email", text),
          contains("i.instagram", bind(word.replace(/^@/u, ""))),
        ];
      // Both as the beginning of a number, 063 for +381 63, and as a part of it.
      if (key)
        for (const digits of new Set([key, word.replace(/\D/gu, "")]))
          found.push(`instr(c.phone_key,${bind(digits)})>0`);
      return `(${found.join(" OR ")})`;
    });
  return { where: conditions.join(" AND ") || "1", order, values };
}
