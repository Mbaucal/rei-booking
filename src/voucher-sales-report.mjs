import { fail } from "./security.mjs";
import { requirePermission } from "./permissions.mjs";
import {
  belgradeToday,
  csvFile,
  ONLY_STARRED,
  reportOptions,
  shiftDate,
  STARRED_COLUMN,
} from "./reports.mjs";
import { ensureSalesSchema } from "./sales-schema.mjs";
import { ensureRedemptionSchema } from "./redemption-schema.mjs";
import { ensureVoucherChangeSchema } from "./voucher-change-schema.mjs";
import { ensureMassagePackageSchema } from "./massage-package-schema.mjs";
import { ensureHistoricalVoucherSalesSchema } from "./voucher-sales-import.mjs";
import { loadHistoricalReportRows } from "./history-reports.mjs";
import { seen } from "./stars.mjs";

const blank = () => ({
  count: 0,
  originalCents: 0,
  refundCents: 0,
  voidCents: 0,
  netCents: 0,
  knownNetRows: 0,
  unknownNetRows: 0,
});
const blankPackages = () => ({
  count: 0,
  originalCents: 0,
  refundCents: 0,
  voidCents: 0,
  netCents: 0,
});
const stmt = (db, sql, ...args) => db.prepare(sql).bind(...args);
const headers = { "Cache-Control": "no-store" };
const sourceNames = { native: "Rei", history: "Fresha" };

function sum(target, value) {
  for (const key of Object.keys(target)) {
    target[key] += value[key];
    if (!Number.isSafeInteger(target[key]))
      fail(422, "The selected sales amounts exceed the report limit.");
  }
}

async function voucherRows(db, user, { from, to, source }) {
  await ensureHistoricalVoucherSalesSchema(db);
  if (source !== "history") {
    await ensureSalesSchema(db);
    await ensureRedemptionSchema(db);
    await ensureVoucherChangeSchema(db);
  }
  const empty = stmt(db, "SELECT 1 WHERE 0");
  const nativeFrom = shiftDate(from, -1);
  const nativeTo = shiftDate(to, 2);
  const [native, history] = await db.batch([
    source === "history"
      ? empty
      : stmt(
          db,
          `SELECT s.created_at AS soldAt,v.price_cents AS price,v.net_sale_cents AS net,
                  v.closure_kind AS closure,v.closure_amount_cents AS adjustment
           FROM sales s JOIN voucher_register v ON v.sale_id=s.id
           WHERE s.created_at>=? AND s.created_at<=? AND v.closure_kind IS NOT 'replaced'
             AND ${seen(user, "voucher", "v.id")}
           LIMIT 10001`,
          nativeFrom.startsWith("-") ? "" : nativeFrom,
          nativeTo.startsWith("+") ? "9999-12-31T23:59:59.999Z" : nativeTo,
        ),
    // An imported sale cannot have a star.
    source === "native" || user.starredOnly
      ? empty
      : stmt(
          db,
          `SELECT sold_on AS date,
             SUM(CASE WHEN COALESCE(voided_cents,0)<original_cents THEN 1 ELSE 0 END) AS count,
             SUM(original_cents) AS originalCents,SUM(COALESCE(refunded_cents,0)) AS refundCents,
             SUM(COALESCE(voided_cents,0)) AS voidCents,
             SUM(CASE WHEN refunded_cents IS NULL OR voided_cents IS NULL THEN 0
               ELSE original_cents-refunded_cents-voided_cents END) AS netCents,
             SUM(original_cents>0 AND refunded_cents IS NOT NULL AND voided_cents IS NOT NULL) AS knownNetRows,
             SUM(refunded_cents IS NULL OR voided_cents IS NULL) AS unknownNetRows
           FROM historical_voucher_sales WHERE sold_on BETWEEN ? AND ? GROUP BY sold_on`,
          from,
          to,
        ),
  ]);
  if (native.results.length > 10000)
    fail(422, "Choose a shorter period (maximum 10,000 Rei vouchers).");
  const days = { native: new Map(), history: new Map() };
  for (const row of native.results) {
    const date = belgradeToday(new Date(row.soldAt));
    if (date < from || date > to) continue;
    if (!days.native.has(date)) days.native.set(date, blank());
    sum(days.native.get(date), {
      count: row.closure === "void" ? 0 : 1,
      originalCents: row.price,
      refundCents: row.closure === "refund" ? row.adjustment : 0,
      voidCents: row.closure === "void" ? row.adjustment : 0,
      netCents: row.net,
      knownNetRows: 1,
      unknownNetRows: 0,
    });
  }
  for (const { date, ...row } of history.results) days.history.set(date, row);
  return days;
}

// Packages are sold in Rei only, so imported history has none.
async function packageDays(db, user, { from, to, source }) {
  if (source === "history") return new Map();
  await ensureMassagePackageSchema(db);
  const { results } = await stmt(
    db,
    `SELECT sold_on AS date,SUM(void_cents=0) AS count,SUM(original_cents) AS originalCents,
       SUM(refund_cents) AS refundCents,SUM(void_cents) AS voidCents,SUM(net_cents) AS netCents
     FROM massage_package_sale_totals p WHERE p.sold_on BETWEEN ? AND ? AND ${seen(user, "package", "p.package_id")}
     GROUP BY sold_on`,
    from,
    to,
  ).all();
  return new Map(results.map(({ date, ...row }) => [date, row]));
}

async function treatmentDays(db, user, { from, to, source }) {
  const native =
    source === "history"
      ? { results: [] }
      : await stmt(
          db,
          `SELECT date,COUNT(*) AS count,SUM(net_cents) AS value
           FROM appointments a WHERE a.date BETWEEN ? AND ? AND a.status='done' AND ${seen(user, "appointment", "a.id")}
           GROUP BY date`,
          from,
          to,
        ).all();
  const days = new Map(
    native.results.map(({ date, count, value }) => [
      date,
      { nativeCount: count, visits: new Set(), value, known: true },
    ]),
  );
  if (source === "native") return days;
  const { rows } = await loadHistoricalReportRows(db, { from, to }, user);
  for (const row of rows) {
    if (!row.counts_as_visit || row.native_overlap) continue;
    if (!days.has(row.date))
      days.set(row.date, {
        nativeCount: 0,
        visits: new Set(),
        value: 0,
        known: true,
      });
    const day = days.get(row.date);
    day.visits.add(row.visit_key);
    const value =
      row.currency === "RSD" && Number.isSafeInteger(row.source_net_sales_minor)
        ? row.source_net_sales_minor * 10 ** (2 - row.minor_unit_digits)
        : null;
    if (Number.isSafeInteger(value) && Number.isSafeInteger(day.value + value))
      day.value += value;
    else day.known = false;
  }
  return days;
}

function reportCSV(daysBySource, packages, starredOnly) {
  const records = starredOnly ? [ONLY_STARRED] : [];
  const output = [
    "Date,Source,Vouchers sold,Original sales (RSD),Refunded (RSD),Voided (RSD),Net sales (RSD),Rows with unknown net,Packages sold,Original package sales (RSD),Refunded packages (RSD),Voided packages (RSD),Net package sales (RSD)" +
      (starredOnly ? `,${STARRED_COLUMN}` : ""),
  ];
  const money = (value) => (value / 100).toFixed(2);
  const dates = [
    ...new Set([
      ...daysBySource.native.keys(),
      ...daysBySource.history.keys(),
      ...packages.keys(),
    ]),
  ].sort();
  for (const date of dates)
    for (const source of ["native", "history"]) {
      const sold =
        (source === "native" && packages.get(date)) || blankPackages();
      const row =
        daysBySource[source].get(date) ??
        (source === "native" && packages.has(date) ? blank() : null);
      if (!row) continue;
      output.push(
        [
          date,
          sourceNames[source],
          row.count,
          money(row.originalCents),
          money(row.refundCents),
          money(row.voidCents),
          row.unknownNetRows ? "" : money(row.netCents),
          row.unknownNetRows,
          sold.count,
          money(sold.originalCents),
          money(sold.refundCents),
          money(sold.voidCents),
          money(sold.netCents),
          ...records,
        ].join(","),
      );
    }
  return "\uFEFF" + output.join("\r\n") + "\r\n";
}

export async function voucherSalesReport(request, db, user) {
  requirePermission(user, "reports");
  const { pathname, searchParams } = new URL(request.url);
  const options = reportOptions(searchParams, undefined, 1096);
  const { from, to, source } = options;
  const daysBySource = await voucherRows(db, user, options);
  const packages = await packageDays(db, user, options);
  if (pathname.endsWith(".csv"))
    return new Response(reportCSV(daysBySource, packages, user.starredOnly), {
      headers: {
        ...headers,
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${csvFile(user, "voucher-sales")}-${from}-${to}.csv"`,
      },
    });
  const showTreatments = searchParams.get("appointments") === "1";
  const treatments = showTreatments
    ? await treatmentDays(db, user, options)
    : new Map();
  const totals = blank(),
    bySource = { native: blank(), history: blank() },
    packageTotals = blankPackages(),
    days = [];
  for (let date = from; ; date = shiftDate(date, 1)) {
    const voucher = blank();
    for (const key of ["native", "history"]) {
      const row = daysBySource[key].get(date);
      if (!row) continue;
      sum(voucher, row);
      sum(bySource[key], row);
    }
    sum(totals, voucher);
    const sold = packages.get(date) ?? blankPackages();
    sum(packageTotals, sold);
    const treatment = treatments.get(date);
    days.push({
      date,
      voucher,
      ...(source === "history" ? {} : { package: sold }),
      appointmentsCents:
        showTreatments && treatment?.known !== false
          ? (treatment?.value ?? 0)
          : null,
      appointmentCount: treatment
        ? treatment.nativeCount + treatment.visits.size
        : 0,
    });
    if (date === to) break;
  }
  return Response.json(
    {
      from,
      to,
      source,
      totals,
      bySource,
      ...(source === "history" ? {} : { packages: packageTotals }),
      days,
    },
    { headers },
  );
}
