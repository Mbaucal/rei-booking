CREATE TABLE IF NOT EXISTS therapist_bonus_periods (
 therapist_id TEXT NOT NULL REFERENCES therapists(id),
 valid_from TEXT NOT NULL CHECK(date(valid_from) IS valid_from),
 mode TEXT NOT NULL CHECK(mode IN ('hourly','percent')),
 regular_rate INTEGER NOT NULL CHECK(regular_rate>=0 AND regular_rate<=100000000),
 requested_rate INTEGER NOT NULL CHECK(requested_rate>=0 AND requested_rate<=100000000),
 updated_at TEXT NOT NULL,
 PRIMARY KEY(therapist_id,valid_from),
 CHECK(mode!='percent' OR (regular_rate<=10000 AND requested_rate<=10000))
);

INSERT INTO therapist_bonus_periods(therapist_id,valid_from,mode,regular_rate,requested_rate,updated_at)
SELECT r.therapist_id,COALESCE((
 SELECT date(MAX(a.date),'+1 day') FROM appointments a
 LEFT JOIN appointment_bonus_rules b ON b.appointment_id=a.id
 WHERE a.therapist_id=r.therapist_id AND a.status!='cancelled' AND (a.date<date('now') OR a.date=date('now') AND a.status='done') AND (
  COALESCE(b.mode,'hourly')!=r.mode
  OR COALESCE(b.regular_rate,a.bonus_regular_cents_hour)!=r.regular_rate
  OR COALESCE(b.requested_rate,a.bonus_requested_cents_hour)!=r.requested_rate
 )
),'2000-01-01'),r.mode,r.regular_rate,r.requested_rate,r.updated_at
FROM therapist_bonus_rules r
WHERE NOT EXISTS(SELECT 1 FROM therapist_bonus_periods p WHERE p.therapist_id=r.therapist_id);
