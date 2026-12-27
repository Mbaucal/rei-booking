// A refresh, and Back, open a page where it was left, not at its top. Each step
// of the browser's history remembers how far down its page was, nothing else.
const moves = ["wheel", "touchstart", "pointerdown", "keydown"];
let shown = "",
  stopWaiting = null;

function notePlace() {
  // Right after Back the address already belongs to the page that opens.
  if (stopWaiting || location.hash !== shown) return;
  history.replaceState({ top: Math.round(scrollY) }, "");
}

/** Writes the address of what is shown. The step that is left keeps its place. */
export function writeStep(hash, replace) {
  const address = location.pathname + location.search + hash;
  if (replace) history.replaceState(history.state, "", address);
  else {
    notePlace();
    history.pushState(null, "", address);
  }
  shown = location.hash;
}

/** A page opens: a new step at its top, an earlier one where it was left. */
export function openPlace() {
  stopWaiting?.();
  shown = location.hash;
  const top = history.state?.top;
  if (!(top > 0)) return window.scrollTo({ top: 0, behavior: "instant" });
  // The last page may stay on the screen until the next one is ready, and lists
  // arrive later still. The page returns to its place as soon as it is drawn and
  // long enough, unless the person moves it first.
  let drawn = false;
  const look = () => {
    const room = document.documentElement.scrollHeight - innerHeight;
    if (!drawn || room < top - 40) return;
    stopWaiting();
    window.scrollTo({ top, behavior: "instant" });
  };
  const size = new ResizeObserver(look),
    contents = new MutationObserver(() => {
      drawn = true;
      look();
    }),
    limit = setTimeout(() => stopWaiting(), 8000);
  stopWaiting = () => {
    size.disconnect();
    contents.disconnect();
    clearTimeout(limit);
    for (const move of moves)
      window.removeEventListener(move, stopWaiting, true);
    stopWaiting = null;
  };
  for (const move of moves) window.addEventListener(move, stopWaiting, true);
  size.observe(document.body);
  contents.observe(document.getElementById("page-content"), {
    childList: true,
  });
}

export function keepPlace() {
  history.scrollRestoration = "manual";
  let pause;
  window.addEventListener(
    "scroll",
    () => {
      clearTimeout(pause);
      pause = setTimeout(notePlace, 150);
    },
    { passive: true },
  );
  // A refresh may follow at once. Later than this the browser keeps no note.
  window.addEventListener("beforeunload", notePlace);
}
