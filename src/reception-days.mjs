import { belgradeToday } from "./reports.mjs";
import { can, refusePermission } from "./permissions.mjs";

// Reception works with today and the days ahead. The visits, notes and prices
// of earlier days are open to it only when the owner allows them.
export const firstOpenDay = (user) =>
  user.role === "reception" && !can(user, "earlierDays")
    ? belgradeToday()
    : null;

export function requireOpenDays(user, ...dates) {
  const first = firstOpenDay(user);
  if (first && dates.some((date) => date && date < first))
    refusePermission("earlierDays");
}
