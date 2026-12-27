import { can } from "./permissions.js";

const reportPages = new Set([
  "monthly",
  "report-access",
  "voucher-reports",
  "report-imports",
  "client-transfer",
  "history-preview",
  "voucher-import",
  "history-salon",
  "history-links",
]);
const pages = new Set([
  "dashboard",
  "calendar",
  "clients",
  "team",
  "services",
  "users",
  "reports",
  "sales",
  ...reportPages,
]);
const modes = new Set(["all", "therapists", "rooms"]);

export function mainNavigationPage(page) {
  return reportPages.has(page) ? "reports" : page;
}

// The pages of reception. Some need any one of the permissions beside them.
const receptionPages = new Map([
  ["calendar", null],
  ["clients", null],
  ["services", null],
  ["sales", ["vouchers", "packages"]],
  ["team", ["teamHours"]],
  ["reports", ["reports"]],
  ["voucher-reports", ["reports"]],
]);

export function canOpenPage(page, user) {
  if (!pages.has(page)) return false;
  if (user?.role === "owner") return true;
  if (user?.role === "therapist") return page === "calendar";
  if (user?.role !== "reception" || !receptionPages.has(page)) return false;
  const permissions = receptionPages.get(page);
  return !permissions || permissions.some((key) => can(user, key));
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "") || value.startsWith("0000"))
    return false;
  const date = new Date(value + "T12:00:00Z");
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

// Persist only navigation, never client data or unfinished forms.
export function readPageLocation(hash, { user, compact, date, mode }) {
  const isOwner = user.role === "owner",
    fallback = isOwner && !compact ? "dashboard" : "calendar";
  if (isOwner && /^#report=[a-f0-9]{64}$/.test(hash))
    return { page: "monthly", reportId: hash.slice(8), date, mode };
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const page = canOpenPage(params.get("page"), user)
    ? params.get("page")
    : fallback;
  return {
    page,
    reportId: null,
    // Reception without access to earlier days starts on today.
    date:
      page === "calendar" &&
      validDate(params.get("date")) &&
      !(
        user.role === "reception" &&
        !can(user, "earlierDays") &&
        params.get("date") < date
      )
        ? params.get("date")
        : date,
    mode:
      page === "calendar" && modes.has(params.get("mode"))
        ? params.get("mode")
        : mode,
  };
}

export function writePageLocation(
  { page, date, mode, reportId },
  replace = false,
) {
  const params = new URLSearchParams({ page });
  if (page === "calendar") {
    params.set("date", date);
    params.set("mode", mode);
  }
  const hash =
    page === "monthly" && /^[a-f0-9]{64}$/.test(reportId || "")
      ? "#report=" + reportId
      : "#" + params.toString();
  if (location.hash !== hash)
    history[replace ? "replaceState" : "pushState"](
      null,
      "",
      location.pathname + location.search + hash,
    );
}
