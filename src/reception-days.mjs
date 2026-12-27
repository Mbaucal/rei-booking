import { belgradeToday } from "./reports.mjs";
import { fail } from "./security.mjs";

// Reception works with today and the days ahead. The visits, notes and prices
// of earlier days are open only to the owner.
export const firstOpenDay = (user) =>
  user.role === "reception" ? belgradeToday() : null;

export function requireOpenDays(user, ...dates) {
  const first = firstOpenDay(user);
  if (first && dates.some((date) => date && date < first))
    fail(403, "Earlier days are open only to the owner.");
}
