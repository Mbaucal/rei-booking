// A page stays open for days, also on a phone that brings back its tabs, while a
// release replaces its files. Every answer of the server names the version there,
// so a page from before the release notices and opens itself again. Whether it
// would lose anything is for the page to say.
export const version = "0.30.2";

const note = "rei-booking:opened-again",
  pause = 10 * 60_000,
  moves = ["pointerdown", "pointermove", "touchstart", "wheel", "keydown"];
let other = null,
  since = 0,
  shown = Date.now(),
  used = 0;

export function noteVersion(response) {
  const named = response.headers.get("X-App-Version");
  if (!named || named === other) return;
  other = named === version ? null : named;
  since = Date.now();
}

/**
 * Nobody has touched the page since it came into view a moment ago. Or nobody has
 * for a while, and the release had time to reach every server.
 */
export const goodMoment = ({ now, since, shown, used }) =>
  (used < shown && now - shown < 10_000) ||
  (now - used >= 20_000 && now - since >= 60_000);

/** Opens the page again if it is from another version. Says whether it does. */
export function openNewVersion({ atOnce = false } = {}) {
  const now = Date.now();
  if (!other || !(atOnce || goodMoment({ now, since, shown, used })))
    return false;
  try {
    // Should the old files come back all the same, the page tries again later and
    // not over and over.
    const [tried, at] = (sessionStorage.getItem(note) || "").split(" ");
    if (tried === other && now - at < pause) return false;
    sessionStorage.setItem(note, `${other} ${now}`);
  } catch {
    return false;
  }
  location.reload();
  return true;
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) shown = Date.now();
  });
  for (const move of moves)
    window.addEventListener(move, () => (used = Date.now()), {
      capture: true,
      passive: true,
    });
}
