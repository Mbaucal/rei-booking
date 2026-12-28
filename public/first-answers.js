// Asks for the opening screen while the rest of the page is still loading. The
// sign-in, the catalogue and the day in the calendar used to wait for each other.
import { readPageLocation } from "./navigation.js";
import { today } from "./salon-clock.js";

export const mobileCalendarMedia = window.matchMedia(
  "(max-width:700px), (max-height:560px) and (pointer:coarse)",
);
export const calendarDayPath = (date) =>
  `/appointments?from=${date}&to=${date}`;
export const starredPath = (section, { search = "", page = 0 } = {}) =>
  `/starred/${section}?${new URLSearchParams({ q: search, page })}`;

const roleKey = "rei-booking:last-role",
  answers = new Map();

function ask(path) {
  const answer = fetch("/api" + path, { credentials: "same-origin" });
  // Whoever takes the answer reports a failure. An unused answer has none.
  answer.catch(() => {});
  answers.set(path, answer);
}
// Every answer serves once, and only while the page opens.
export function takeFirstAnswer(path) {
  const answer = answers.get(path);
  answers.delete(path);
  return answer;
}
export function dropFirstAnswers() {
  answers.clear();
}
// Only the kind of account is remembered, so that a signed-out browser asks for
// nothing but the sign-in.
export function rememberAccount(user) {
  try {
    if (user)
      localStorage.setItem(roleKey, user.starredOnly ? "starred" : user.role);
    else localStorage.removeItem(roleKey);
  } catch {
    // Without storage the answers arrive one after another, as before.
  }
}
function lastRole() {
  try {
    return localStorage.getItem(roleKey);
  } catch {
    return null;
  }
}

ask("/session");
const role = lastRole();
if (role) {
  ask("/catalogue");
  // Without the permissions of the account an earlier day waits for the sign-in.
  // “Starred only” always has them all open.
  const starredOnly = role === "starred";
  const { page, date, view } = readPageLocation(location.hash, {
    user: starredOnly
      ? {
          role: "reception",
          starredOnly,
          permissions: { calendar: true, earlierDays: true },
        }
      : { role },
    compact: mobileCalendarMedia.matches,
    date: today(),
  });
  if (page === "calendar") ask(calendarDayPath(date));
  if (page === "starred") ask(starredPath(view.tab || "bookings"));
}
