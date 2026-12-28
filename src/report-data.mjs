import { fail } from "./security.mjs";
import {
  BONUS_RULE_COLUMNS,
  BONUS_RULE_JOIN,
  ensureReportSchema,
} from "./report-schema.mjs";
import { loadHistoricalReportRows } from "./history-reports.mjs";
import { ensureMassagePackageSchema } from "./massage-package-schema.mjs";
import { seen } from "./stars.mjs";
import { ensureVoucherChangeSchema } from "./voucher-change-schema.mjs";
import {
  belgradeMidnight,
  buildReport,
  comparison,
  shiftDate,
  withSales,
} from "./reports.mjs";

const stmt = (db, sql, ...args) => db.prepare(sql).bind(...args);

// How a treatment was paid: a package use covers it, a voucher covers what was applied.
export const PAYMENT_COLUMNS = `EXISTS(SELECT 1 FROM appointment_package_payments p WHERE p.appointment_id=a.id AND p.units=1) AS package_used,
 COALESCE((SELECT SUM(r.applied_cents) FROM active_voucher_redemptions r WHERE r.appointment_id=a.id),0) AS voucher_cents`;

export async function ensurePaymentSchema(db) {
  await ensureMassagePackageSchema(db);
  await ensureVoucherChangeSchema(db);
}

// Sales have no therapist, treatment or appointment status to filter by.
export const includesSales = (options) =>
  options.source !== "history" &&
  !options.therapist &&
  !options.service &&
  options.requested === "all" &&
  ["all", "done"].includes(options.status);

export function salesStatements(db, from, to, user = {}) {
  const next = shiftDate(to, 1);
  return [
    stmt(
      db,
      `SELECT COUNT(CASE WHEN void_cents=0 THEN 1 END) AS count,COALESCE(SUM(original_cents),0) AS originalCents,
 COALESCE(SUM(refund_cents),0) AS refundCents,COALESCE(SUM(void_cents),0) AS voidCents,COALESCE(SUM(net_cents),0) AS netCents
FROM massage_package_sale_totals p WHERE p.sold_on BETWEEN ? AND ? AND ${seen(user, "package", "p.package_id")}`,
      from,
      to,
    ),
    stmt(
      db,
      `SELECT COUNT(CASE WHEN v.closure_kind IS NOT 'void' THEN 1 END) AS count,COALESCE(SUM(v.price_cents),0) AS originalCents,
 COALESCE(SUM(CASE WHEN v.closure_kind='refund' THEN v.closure_amount_cents END),0) AS refundCents,
 COALESCE(SUM(CASE WHEN v.closure_kind='void' THEN v.closure_amount_cents END),0) AS voidCents,
 COALESCE(SUM(v.net_sale_cents),0) AS netCents
FROM sales s JOIN voucher_register v ON v.sale_id=s.id
WHERE s.created_at>=? AND s.created_at<? AND v.closure_kind IS NOT 'replaced' AND ${seen(user, "voucher", "v.id")}`,
      belgradeMidnight(from),
      next.startsWith("+")
        ? "9999-12-31T23:59:59.999Z"
        : belgradeMidnight(next),
    ),
  ];
}
export function salesTotals([packages, vouchers]) {
  const sales = { package: packages.results[0], voucher: vouchers.results[0] };
  for (const totals of Object.values(sales))
    if (!Object.values(totals).every(Number.isSafeInteger))
      fail(422, "The selected sales amounts exceed the report limit.");
  return sales;
}

// Shared by the signed-in report/CSV and the narrowly scoped integration API.
// Historical and native projections must retain the same revision watermark.
// With `user` the report is for that account, which may see only what has a star.
export async function loadPerformanceReport(db, options, user = {}) {
  await ensureReportSchema(db);
  await ensurePaymentSchema(db);
  const historical = await loadHistoricalReportRows(
    db,
    {
      from: options.compare ? options.previousFrom : options.from,
      to: options.to,
    },
    user,
  );
  const withSalesRows = includesSales(options);
  const inputs = await db.batch([
    stmt(
      db,
      `SELECT a.*,t.name AS therapist_name,rt.name AS requested_name,${BONUS_RULE_COLUMNS},
 ${PAYMENT_COLUMNS}
FROM appointments a JOIN therapists t ON t.id=a.therapist_id LEFT JOIN therapists rt ON rt.id=a.requested_therapist_id
${BONUS_RULE_JOIN}
WHERE a.date BETWEEN ? AND ? AND ${seen(user, "appointment", "a.id")} ORDER BY a.date,a.start_minute,a.id LIMIT 20001`,
      options.compare ? options.previousFrom : options.from,
      options.to,
    ),
    stmt(db, "SELECT id,name FROM therapists ORDER BY name"),
    stmt(db, "SELECT id,name,duration FROM services ORDER BY name,duration"),
    stmt(
      db,
      "SELECT (SELECT revision FROM history_archive_state WHERE id=1) AS archiveRevision,(SELECT revision FROM history_salon_state WHERE id=1) AS catalogueRevision,COALESCE(MAX(id),0) AS nativeAuditId,strftime('%Y-%m-%dT%H:%M:%fZ','now') AS generatedAt FROM audit_log",
    ),
    ...(withSalesRows
      ? salesStatements(db, options.from, options.to, user)
      : []),
    ...(withSalesRows && options.compare
      ? salesStatements(db, options.previousFrom, options.previousTo, user)
      : []),
  ]);
  const clocks = inputs[3].results[0];
  if (
    ["archiveRevision", "catalogueRevision", "nativeAuditId"].some(
      (key) => clocks[key] !== historical.metadata[key],
    )
  )
    fail(
      409,
      "Report data changed while it was being prepared. Run the report again.",
    );
  if (inputs[0].results.length > 20000)
    fail(
      400,
      "Choose a shorter report period (maximum 20,000 Rei appointments).",
    );
  const rows = [...inputs[0].results, ...historical.rows];
  const mergeById = (items) => [
    ...new Map(items.map((v) => [v.id, v])).values(),
  ];
  const therapists = mergeById([
    ...historical.therapists,
    ...inputs[1].results,
  ]);
  const services = mergeById([...historical.services, ...inputs[2].results]);
  const report = buildReport(rows, options, therapists);
  const {
    archiveRevision,
    catalogueRevision,
    nativeAuditId,
    ...historySummary
  } = historical.metadata;
  report.history = historySummary;
  report.filters = { therapists, services };
  report.sales = withSalesRows ? salesTotals(inputs.slice(4, 6)) : null;
  report.totals = withSales(report.totals, report.sales);
  const previous = options.compare
    ? withSales(
        buildReport(
          rows,
          { ...options, from: options.previousFrom, to: options.previousTo },
          therapists,
        ).totals,
        withSalesRows ? salesTotals(inputs.slice(6, 8)) : null,
      )
    : null;
  return {
    report: {
      ...report,
      previous,
      comparison: previous ? comparison(report.totals, previous) : null,
    },
    watermark: clocks,
    loadedNative: inputs[0].results.length,
    loadedHistory: historical.rows.length,
  };
}
