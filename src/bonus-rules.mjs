// A therapist's bonus applies from a date until the next one. Every treatment
// uses the rule for its own date and the therapist who is on it now.
import { BONUS_START } from "./report-schema.mjs";
import { isoDate } from "./domain.mjs";
import { belgradeToday, bonusInput } from "./reports.mjs";
import { fail, readJSON, requireRole } from "./security.mjs";

const RATES = "mode,regular_rate,requested_rate";
const DEFAULT_RULE = {
  mode: "hourly",
  regular_rate: 10000,
  requested_rate: 50000,
};
const stmt = (db, sql, ...args) => db.prepare(sql).bind(...args);
const view = (rule) => ({
  mode: rule.mode,
  regularRate: rule.regular_rate,
  requestedRate: rule.requested_rate,
});
const sameRule = (a, b) =>
  a.mode === b.mode &&
  a.regular_rate === b.regular_rate &&
  a.requested_rate === b.requested_rate;

export async function therapistBonuses(db, therapistId = null) {
  const { results } = await stmt(
    db,
    `SELECT therapist_id,valid_from,${RATES} FROM therapist_bonus_periods
     WHERE ? IS NULL OR therapist_id=? ORDER BY therapist_id,valid_from DESC`,
    therapistId,
    therapistId,
  ).all();
  const byTherapist = Map.groupBy(results, (row) => row.therapist_id);
  return (id) => {
    const rules = byTherapist.get(id) ?? [];
    const today = belgradeToday();
    return {
      // Before the first dated rule, new bookings already use that first rule.
      bonus: view(
        rules.find((rule) => rule.valid_from <= today) ??
          rules.at(-1) ??
          DEFAULT_RULE,
      ),
      bonusPeriods: rules.map((rule) => ({
        validFrom: rule.valid_from,
        ...view(rule),
      })),
    };
  };
}

// Reports use the dated rule. This copy only covers dates before the first one:
// a treatment keeps the rate it had, and another therapist brings their own.
export async function appointmentBonusRule(db, old, { therapistId, date }) {
  if (old?.therapist_id === therapistId)
    return (
      (await stmt(
        db,
        `SELECT ${RATES} FROM appointment_bonus_rules WHERE appointment_id=?`,
        old.id,
      ).first()) ?? {
        mode: "hourly",
        regular_rate: old.bonus_regular_cents_hour,
        requested_rate: old.bonus_requested_cents_hour,
      }
    );
  return (
    (await stmt(
      db,
      `SELECT ${RATES} FROM therapist_bonus_periods WHERE therapist_id=?
       ORDER BY CASE WHEN valid_from<=? THEN valid_from END DESC,valid_from LIMIT 1`,
      therapistId,
      date,
    ).first()) ?? DEFAULT_RULE
  );
}

const upsert = (db, therapistId, validFrom, rule, time, condition) =>
  stmt(
    db,
    `INSERT INTO therapist_bonus_periods(therapist_id,valid_from,${RATES},updated_at)
SELECT ?,?,?,?,?,? WHERE ${condition}
ON CONFLICT(therapist_id,valid_from) DO UPDATE SET mode=excluded.mode,regular_rate=excluded.regular_rate,requested_rate=excluded.requested_rate,updated_at=excluded.updated_at`,
    therapistId,
    validFrom,
    rule.mode,
    rule.regular_rate,
    rule.requested_rate,
    time,
  );

// The rule saved together with a team profile: a new profile starts with it, and
// a changed rate on an existing one applies from today.
export async function profileBonusStatement(
  db,
  { therapistId, created, rule, time },
) {
  const today = belgradeToday();
  if (!created) {
    const { bonus } = (await therapistBonuses(db, therapistId))(therapistId);
    if (
      sameRule(rule, {
        mode: bonus.mode,
        regular_rate: bonus.regularRate,
        requested_rate: bonus.requestedRate,
      })
    )
      return null;
  }
  return upsert(
    db,
    therapistId,
    created ? BONUS_START : today,
    rule,
    time,
    "changes()=1",
  );
}

const appliesToday = (rules) =>
  rules.some(({ validFrom }) => validFrom <= belgradeToday());

function ruleDate(value) {
  const date = isoDate(value);
  if (date < BONUS_START) fail(400, "Choose the date this bonus applies from.");
  return date;
}

export async function bonusRuleRoutes(request, db, user) {
  const url = new URL(request.url);
  const match = url.pathname.match(/^\/api\/therapists\/([^/]+)\/bonus$/);
  if (!match) return null;
  requireRole(user, "owner");
  if (!["PUT", "DELETE"].includes(request.method))
    fail(405, "Method not allowed.");
  const id = decodeURIComponent(match[1]);
  if (!(await stmt(db, "SELECT id FROM therapists WHERE id=?", id).first()))
    fail(404, "Team member not found.");
  const time = new Date().toISOString();
  const { bonusPeriods } = (await therapistBonuses(db, id))(id);
  const saved = (date) =>
    bonusPeriods.find(({ validFrom }) => validFrom === date) ?? null;
  const audit = (action, before, after) =>
    stmt(
      db,
      "INSERT INTO audit_log(actor_id,action,entity,entity_id,before_json,after_json,created_at) VALUES(?,?,?,?,?,?,?)",
      user.id,
      action,
      "therapists",
      id,
      before && JSON.stringify(before),
      after && JSON.stringify(after),
      time,
    );
  const remove = (date) =>
    stmt(
      db,
      "DELETE FROM therapist_bonus_periods WHERE therapist_id=? AND valid_from=?",
      id,
      date,
    );
  const gone =
    "This bonus was changed in another window. Refresh and review it.";
  if (request.method === "DELETE") {
    const date = ruleDate(url.searchParams.get("from"));
    const before = saved(date);
    if (!before) fail(409, gone);
    if (!appliesToday(bonusPeriods.filter((rule) => rule !== before)))
      fail(409, "A team member needs a bonus today. Change this one instead.");
    await db.batch([remove(date), audit("remove_bonus", before, null)]);
  } else {
    const body = await readJSON(request);
    const date = ruleDate(body.validFrom),
      rule = bonusInput(body),
      replaces = body.replaces == null ? null : ruleDate(body.replaces);
    if (replaces && !saved(replaces)) fail(409, gone);
    if (replaces && replaces !== date && saved(date))
      fail(
        409,
        "Another bonus already applies from this date. Choose another date or edit that one.",
      );
    const today = belgradeToday(),
      others = bonusPeriods.filter(({ validFrom }) => validFrom !== replaces),
      current = [];
    if (date > today && !appliesToday(others)) {
      // Until a planned bonus starts, the one in use has to stay saved.
      if (replaces && replaces !== date)
        fail(
          409,
          "This bonus is in use today and cannot start later. Use Change bonus to plan a new one.",
        );
      if (!bonusPeriods.length)
        current.push(
          upsert(db, id, today, DEFAULT_RULE, time, "1"),
          audit("save_bonus", null, {
            validFrom: today,
            ...view(DEFAULT_RULE),
          }),
        );
    } else if (date <= today && !replaces && !appliesToday(bonusPeriods)) {
      // On the day of the update the bonus in use can start tomorrow (0035), so
      // that today's earned bonus stays. A new one from today takes its place.
      const next = bonusPeriods.at(-1);
      if (next)
        current.push(remove(next.validFrom), audit("remove_bonus", next, null));
    }
    await db.batch([
      ...current,
      ...(replaces && replaces !== date ? [remove(replaces)] : []),
      upsert(db, id, date, rule, time, "1"),
      audit("save_bonus", saved(replaces ?? date), {
        validFrom: date,
        ...view(rule),
      }),
    ]);
  }
  return Response.json((await therapistBonuses(db, id))(id), {
    headers: { "Cache-Control": "no-store" },
  });
}
