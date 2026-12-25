const part = (options) =>
  new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" });
const day = part({ day: "numeric" }),
  dayMonth = part({ day: "numeric", month: "short" }),
  full = part({ day: "numeric", month: "short", year: "numeric" });
const at = (date) => new Date(`${date}T00:00:00Z`);
// "25 Nov – 24 Dec 2026", "1 – 24 Dec 2026" or one date for a single day.
export function dateRange(from, to) {
  if (from === to) return full.format(at(to));
  const start =
    from.slice(0, 4) !== to.slice(0, 4)
      ? full
      : from.slice(0, 7) !== to.slice(0, 7)
        ? dayMonth
        : day;
  return `${start.format(at(from))} – ${full.format(at(to))}`;
}
// "2026-11" is November 2026.
export const monthName = (period) =>
  part({ month: "long", year: "numeric" }).format(at(period + "-01"));
// An export covers the days already on screen, even when midnight has passed
// and "Last 30 days" would now mean other dates.
export function loadedReportQuery(query, { from, to }) {
  const params = new URLSearchParams(query);
  params.set("preset", "custom");
  params.set("from", from);
  params.set("to", to);
  return params.toString();
}
