import { writeStep } from "./keep-place.js";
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
  "starred",
  ...reportPages,
]);
const modes = new Set(["all", "therapists", "rooms"]);

export function mainNavigationPage(page) {
  return reportPages.has(page) ? "reports" : page;
}

// The pages of reception, each with the permissions of which one is enough. The
// first page open to an account is the one it starts on.
const receptionPages = new Map([
  ["calendar", ["calendar"]],
  ["sales", ["vouchers", "packages"]],
  ["clients", ["clients"]],
  ["reports", ["reports"]],
  ["voucher-reports", ["reports"]],
  ["team", ["teamHours"]],
  ["services", null],
]);

export function canOpenPage(page, user) {
  if (!pages.has(page)) return false;
  // An account with “Starred only” has the pages of reception, a list of what has
  // a star, and a dashboard of it.
  if (page === "starred") return user?.starredOnly === true;
  if (page === "dashboard" && user?.starredOnly) return can(user, "reports");
  if (user?.role === "owner") return true;
  if (user?.role === "therapist") return page === "calendar";
  if (user?.role !== "reception" || !receptionPages.has(page)) return false;
  const permissions = receptionPages.get(page);
  return !permissions || permissions.some((key) => can(user, key));
}
/** Where an account starts, and where it goes from a page it may not open. */
export function homePage(user, compact) {
  if (user.role === "owner" && !compact) return "dashboard";
  return [...receptionPages.keys()].find((page) => canOpenPage(page, user));
}

function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "") || value.startsWith("0000"))
    return false;
  const date = new Date(value + "T12:00:00Z");
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

// What a page shows besides its name: the open tab, the period and what is chosen
// from its lists. The first choice of a list is left out of the address.
const oneOf =
    (...values) =>
    (value) =>
      values.includes(value),
  listed = (value) => /^[\w:-]{1,100}$/.test(value || ""),
  period = {
    preset: oneOf("last7", "last_month", "custom"),
    source: oneOf("native", "history"),
    from: validDate,
    to: validDate,
  };
const pageViews = {
  sales: {
    tab: oneOf("packages", "new-sale"),
    from: validDate,
    to: validDate,
    view: oneOf("all"),
  },
  starred: { tab: oneOf("packages", "vouchers") },
  dashboard: { preset: oneOf("last7", "last_month"), source: period.source },
  "voucher-reports": period,
  reports: {
    ...period,
    therapist: listed,
    service: listed,
    status: oneOf("booked", "confirmed", "done", "cancelled", "no_show"),
    requested: oneOf("yes", "no"),
    group: oneOf(
      "month",
      "day",
      "treatment",
      "therapist_month",
      "therapist_day",
      "therapist_treatment",
      "therapist_month_treatment",
      "therapist_day_treatment",
    ),
    dayBasis: oneOf("calendar"),
    view: oneOf("details"),
    bonuses: oneOf("no"),
  },
};
const tabNeeds = { packages: "packages", "new-sale": "vouchers" };
function knownView(page, values) {
  const view = {};
  for (const [key, valid] of Object.entries(pageViews[page] || {}))
    if (valid(values[key])) view[key] = values[key];
  // The two dates of a report belong to “Custom dates”, which needs them both.
  if (page !== "sales" && !(view.preset === "custom" && view.from && view.to)) {
    delete view.from;
    delete view.to;
    if (view.preset === "custom") delete view.preset;
  }
  return view;
}

// Rooms or therapists, if someone chose between them. Before 0.30.1 every address
// had a mode. What the calendar used to start with is not anybody's choice.
function chosenMode(params, compact) {
  const earlier = params.get("mode"),
    start = compact ? "therapists" : "all",
    mode = params.get("show") || (earlier === start ? null : earlier);
  return modes.has(mode) ? mode : null;
}

// Persist only navigation, never client data, a search or unfinished forms.
export function readPageLocation(hash, { user, compact, date }) {
  if (user.role === "owner" && /^#report=[a-f0-9]{64}$/.test(hash))
    return {
      page: "monthly",
      reportId: hash.slice(8),
      date,
      mode: null,
      view: {},
    };
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const known = canOpenPage(params.get("page"), user),
    page = known ? params.get("page") : homePage(user, compact),
    view = known ? knownView(page, Object.fromEntries(params)) : {};
  if (page === "sales" && view.tab && !can(user, tabNeeds[view.tab]))
    delete view.tab;
  return {
    page,
    reportId: null,
    view,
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
    mode: page === "calendar" ? chosenMode(params, compact) : null,
  };
}

/**
 * The address of a page, for a link to it and for the page that is open. Its mode
 * is the one somebody chose, so that the calendar may start with another later.
 */
export function pageAddress({ page, date, mode, reportId, view = {} }) {
  if (page === "monthly" && /^[a-f0-9]{64}$/.test(reportId || ""))
    return "#report=" + reportId;
  return (
    "#" +
    new URLSearchParams({
      page,
      ...(page === "calendar"
        ? { date, ...(mode ? { show: mode } : {}) }
        : knownView(page, view)),
    })
  );
}

export function writePageLocation(place, replace = false) {
  const hash = pageAddress(place);
  if (location.hash !== hash) writeStep(hash, replace);
}
