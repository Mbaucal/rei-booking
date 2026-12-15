import { ensureMassagePackageSchema } from "./massage-package-schema.mjs";
import { belgradeToday, shiftDate } from "./reports.mjs";
import { fail, requireRole } from "./security.mjs";
import { ensureVoucherChangeSchema } from "./voucher-change-schema.mjs";

const timeZone = "Europe/Belgrade";
const timeZoneOffset = new Intl.DateTimeFormat("en-GB", {
  timeZone,
  timeZoneName: "longOffset",
});

function belgradeMidnight(date) {
  // Belgrade's seasonal clock changes occur after midnight local time.
  const offset = timeZoneOffset
    .formatToParts(new Date(`${date}T00:00:00Z`))
    .find(({ type }) => type === "timeZoneName")
    .value.slice(3);
  return new Date(`${date}T00:00:00${offset || "Z"}`).toISOString();
}

export async function receptionToday(request, db, user, now = new Date()) {
  requireRole(user, "owner", "reception");
  if (new URL(request.url).searchParams.size)
    fail(400, "This report always uses today's date in Belgrade.");
  const date = belgradeToday(now);
  const start = belgradeMidnight(date);
  const end = belgradeMidnight(shiftDate(date, 1));
  await ensureMassagePackageSchema(db);
  await ensureVoucherChangeSchema(db);

  // Use the voucher register's sale-date accounting. Prepaid voucher and package
  // amounts belong to their sales, so only the uncovered treatment amount is included.
  const { salesCents, treatmentCents } = await db
    .prepare(
      `SELECT COALESCE((
        SELECT SUM(v.net_sale_cents) FROM sales s
        JOIN voucher_register v ON v.sale_id=s.id
        WHERE s.created_at>=? AND s.created_at<?
      ), 0) + COALESCE((
        SELECT SUM(amount_cents) FROM massage_package_sales WHERE sold_on=?
      ), 0) AS salesCents,
      COALESCE((
        SELECT SUM(MAX(a.net_cents-COALESCE((
          SELECT SUM(r.applied_cents) FROM active_voucher_redemptions r
          WHERE r.appointment_id=a.id
        ), 0), 0)) FROM appointments a WHERE a.date=? AND a.status='done'
        AND NOT EXISTS (
          SELECT 1 FROM appointment_package_payments p
          WHERE p.appointment_id=a.id AND p.units=1
        )
      ), 0) AS treatmentCents`,
    )
    .bind(start, end, date, date)
    .first();
  if (
    !Number.isSafeInteger(salesCents) ||
    !Number.isSafeInteger(treatmentCents)
  )
    fail(422, "Today's amounts exceed the report limit.");
  return Response.json(
    { date, timeZone, salesCents, treatmentCents },
    { headers: { "Cache-Control": "no-store" } },
  );
}
