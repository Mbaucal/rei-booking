// Idempotent additive migration. Keep synchronized with 0002_report_bonuses.sql.
// Authenticated app requests may install these empty tables, so a deployment
// never requires the owner to repeat terminal setup. Wrangler may apply the
// same migration later and record it in d1_migrations without changing data.
export const REPORT_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS therapist_bonus_rules (
 therapist_id TEXT PRIMARY KEY REFERENCES therapists(id),
 mode TEXT NOT NULL CHECK(mode IN ('hourly','percent')),
 regular_rate INTEGER NOT NULL CHECK(regular_rate>=0 AND regular_rate<=100000000),
 requested_rate INTEGER NOT NULL CHECK(requested_rate>=0 AND requested_rate<=100000000),
 updated_at TEXT NOT NULL,
 CHECK(mode!='percent' OR (regular_rate<=10000 AND requested_rate<=10000))
)`,
  `CREATE TABLE IF NOT EXISTS appointment_bonus_rules (
 appointment_id TEXT PRIMARY KEY REFERENCES appointments(id),
 mode TEXT NOT NULL CHECK(mode IN ('hourly','percent')),
 regular_rate INTEGER NOT NULL CHECK(regular_rate>=0 AND regular_rate<=100000000),
 requested_rate INTEGER NOT NULL CHECK(requested_rate>=0 AND requested_rate<=100000000),
 captured_at TEXT NOT NULL,
 CHECK(mode!='percent' OR (regular_rate<=10000 AND requested_rate<=10000))
)`,
];
// A bonus applies from its date until the therapist's next one. Keep synchronized
// with 0035_therapist_bonus_periods.sql. The first dated rule is the one saved in
// Team so far. It starts after the last treatment done at another rate, so earned
// bonuses do not change: those treatments keep the rate saved with them.
export const BONUS_START = "2000-01-01";
export const BONUS_PERIOD_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS therapist_bonus_periods (
 therapist_id TEXT NOT NULL REFERENCES therapists(id),
 valid_from TEXT NOT NULL CHECK(date(valid_from) IS valid_from),
 mode TEXT NOT NULL CHECK(mode IN ('hourly','percent')),
 regular_rate INTEGER NOT NULL CHECK(regular_rate>=0 AND regular_rate<=100000000),
 requested_rate INTEGER NOT NULL CHECK(requested_rate>=0 AND requested_rate<=100000000),
 updated_at TEXT NOT NULL,
 PRIMARY KEY(therapist_id,valid_from),
 CHECK(mode!='percent' OR (regular_rate<=10000 AND requested_rate<=10000))
)`,
  `INSERT INTO therapist_bonus_periods(therapist_id,valid_from,mode,regular_rate,requested_rate,updated_at)
SELECT r.therapist_id,COALESCE((
 SELECT date(MAX(a.date),'+1 day') FROM appointments a
 LEFT JOIN appointment_bonus_rules b ON b.appointment_id=a.id
 WHERE a.therapist_id=r.therapist_id AND a.status!='cancelled' AND (a.date<date('now') OR a.date=date('now') AND a.status='done') AND (
  COALESCE(b.mode,'hourly')!=r.mode
  OR COALESCE(b.regular_rate,a.bonus_regular_cents_hour)!=r.regular_rate
  OR COALESCE(b.requested_rate,a.bonus_requested_cents_hour)!=r.requested_rate
 )
),'${BONUS_START}'),r.mode,r.regular_rate,r.requested_rate,r.updated_at
FROM therapist_bonus_rules r
WHERE NOT EXISTS(SELECT 1 FROM therapist_bonus_periods p WHERE p.therapist_id=r.therapist_id)`,
];
// Joined to an appointment `a` and its saved rule `b`.
export const BONUS_RULE_COLUMNS = `COALESCE(bp.mode,b.mode) AS bonus_mode,COALESCE(bp.regular_rate,b.regular_rate) AS regular_rate,COALESCE(bp.requested_rate,b.requested_rate) AS requested_rate`;
export const BONUS_RULE_JOIN = `LEFT JOIN appointment_bonus_rules b ON b.appointment_id=a.id
LEFT JOIN therapist_bonus_periods bp ON bp.therapist_id=a.therapist_id AND bp.valid_from=(
 SELECT MAX(valid_from) FROM therapist_bonus_periods WHERE therapist_id=a.therapist_id AND valid_from<=a.date
)`;
const initialized = new WeakMap();
export async function ensureReportSchema(db) {
  let pending = initialized.get(db);
  if (!pending) {
    pending = db
      .batch(
        [...REPORT_SCHEMA, ...BONUS_PERIOD_SCHEMA].map((sql) =>
          db.prepare(sql),
        ),
      )
      .catch((error) => {
        initialized.delete(db);
        throw error;
      });
    initialized.set(db, pending);
  }
  await pending;
}
