import { fail, HttpError } from "./security.mjs";
import { clientPhoneKey } from "./domain.mjs";
import { applySchema } from "./database-setup.mjs";
import { seen } from "./stars.mjs";
export const CLIENT_CONTACT_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS client_instagram (client_id TEXT PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE, instagram TEXT UNIQUE CHECK(instagram IS NULL OR length(instagram) BETWEEN 1 AND 30))`,
];
const initialized = new WeakMap();
export async function ensureClientContacts(db) {
  let p = initialized.get(db);
  if (!p) {
    p = applySchema(db, CLIENT_CONTACT_SCHEMA).catch((e) => {
      initialized.delete(db);
      throw e;
    });
    initialized.set(db, p);
  }
  await p;
}
export function instagramHandle(value = "") {
  if (typeof value !== "string" || value.length > 250)
    fail(400, "Enter a valid Instagram username or profile URL.");
  let handle = value.trim();
  if (!handle) return "";
  if (/^(https?:\/\/)?(www\.)?instagram\.com\//i.test(handle)) {
    let url;
    try {
      url = new URL(/^https?:/i.test(handle) ? handle : "https://" + handle);
    } catch {
      fail(400, "Enter a valid Instagram profile URL.");
    }
    if (
      !["instagram.com", "www.instagram.com"].includes(
        url.hostname.toLowerCase(),
      ) ||
      url.username ||
      url.password ||
      url.port
    )
      fail(400, "Enter an Instagram profile URL.");
    const parts = url.pathname.split("/").filter(Boolean);
    if (
      parts.length !== 1 ||
      [
        "p",
        "reel",
        "reels",
        "stories",
        "explore",
        "direct",
        "accounts",
      ].includes(parts[0].toLowerCase())
    )
      fail(400, "Use an Instagram profile, not a post or reel.");
    handle = parts[0];
  } else handle = handle.replace(/^@/, "");
  if (
    !/^[a-zA-Z0-9_](?:[a-zA-Z0-9_.]{0,28}[a-zA-Z0-9_])?$/.test(handle) ||
    handle.includes("..")
  )
    fail(
      400,
      "Instagram usernames use 1–30 letters, numbers, underscores or dots.",
    );
  return handle.toLowerCase();
}
export function instagramStatement(
  db,
  id,
  handle,
  write = true,
  guarded = false,
) {
  if (!write) return [];
  return [
    db
      .prepare(
        `INSERT INTO client_instagram(client_id,instagram) SELECT ?,? ${guarded ? "WHERE changes()=1" : ""} ON CONFLICT(client_id) DO UPDATE SET instagram=excluded.instagram`,
      )
      .bind(id, handle || null),
  ];
}
/**
 * Clients with the same phone, email or Instagram. One that the account may not
 * see yet comes with the name and only the contact that was typed, so the client
 * can be recognised and used instead of added twice.
 */
export async function clientMatches(db, user, input, excludeId = "") {
  const phone = Object.hasOwn(input, "phone_key")
      ? input.phone_key
      : clientPhoneKey(input.phone ?? ""),
    mail = (input.email_key ?? input.email ?? "").trim().toLowerCase(),
    instagram = instagramHandle(input.instagram ?? "");
  if (!phone && !mail && !instagram) return [];
  const rows = (
    await db
      .prepare(
        `SELECT c.id,c.name,c.phone,c.phone_key,c.email_key,COALESCE(i.instagram,'') AS instagram,${seen(user, "client", "c.id")} AS open FROM clients c LEFT JOIN client_instagram i ON i.client_id=c.id WHERE c.id!=? AND (c.id IN(SELECT id FROM clients WHERE phone_key=? UNION SELECT id FROM clients WHERE email_key=? UNION SELECT client_id FROM client_instagram WHERE instagram=?)) ORDER BY c.name`,
      )
      .bind(excludeId, phone, mail, instagram)
      .all()
  ).results;
  return rows.map((r) => {
    const matchedOn = [
      ...(phone && phone === r.phone_key ? ["phone"] : []),
      ...(mail && mail === r.email_key ? ["email"] : []),
      ...(instagram && instagram === r.instagram ? ["instagram"] : []),
    ];
    const show = (key) => (r.open || matchedOn.includes(key) ? r[key] : "");
    return {
      id: r.id,
      name: r.name,
      phone: show("phone"),
      instagram: show("instagram"),
      matchedOn,
      ...(r.open ? {} : { closed: true }),
    };
  });
}
export async function assertClientUnique(db, user, input, excludeId = "") {
  const matches = await clientMatches(db, user, input, excludeId);
  if (matches.length) {
    const e = new HttpError(
      409,
      "Client already exists: " +
        matches.map((c) => c.name).join(", ") +
        ". Open the existing profile or choose that client.",
    );
    e.matches = matches;
    throw e;
  }
}
export async function contactWrite(db, user, input, excludeId, operation) {
  await assertClientUnique(db, user, input, excludeId);
  try {
    return await operation();
  } catch (e) {
    if (String(e.message).includes("UNIQUE constraint failed"))
      await assertClientUnique(db, user, input, excludeId);
    throw e;
  }
}
