import { canOpenPage, pageAddress } from "./navigation.js";
import { can } from "./permissions.js";

// The parts of Sales and of Reports stand side by side next to the page title.
// Each has an address of its own, so a refresh, Back and a saved link open it.
const sales = [
  ["sales-gift-vouchers", "Gift vouchers", "vouchers", ""],
  ["sales-massage-packages", "Massage packages", "packages", "packages"],
];
const reports = [
  ["report-overview", "Overview", "reports"],
  ["report-vouchers", "Voucher and package sales", "voucher-reports"],
  ["report-monthly", "Monthly reports", "monthly"],
  ["report-access-open", "Google Sheets / API", "report-access"],
  ["report-imports", "Imports", "report-imports"],
];

/** The voucher report opens with the days and the source chosen in the overview. */
export const voucherReportAddress = ({ preset, source, from, to } = {}) =>
  pageAddress({ page: "voucher-reports", view: { preset, source, from, to } });

export function pageTabs({ page, view = {}, user }) {
  let list = [];
  if (page === "sales") {
    const parts = sales.filter(([, , permission]) => can(user, permission)),
      open =
        parts.find(([, , , tab]) => tab && tab === view.tab) || parts[0] || [];
    list = parts.map(([id, name, , tab]) => ({
      id,
      name,
      href: pageAddress({ page, view: { tab } }),
      current: id === open[0],
    }));
  } else if (reports.some(([, , part]) => part === page))
    list = reports
      .filter(([, , part]) => canOpenPage(part, user))
      .map(([id, name, part]) => ({
        id,
        name,
        href:
          part === "voucher-reports" && page === "reports"
            ? voucherReportAddress(view)
            : pageAddress({ page: part }),
        current: part === page,
      }));
  // One part alone needs no choice.
  return list.length > 1 ? list : [];
}
