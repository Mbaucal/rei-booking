// Safari gives no focus to a button that is touched or clicked. It then takes every
// button that a page itself moves to for one chosen with a key and frames it: × in a
// form that opens, "View" in the calendar, the title of a gift. So the page notes what
// was used last, and the styles draw the frame only when that was not a finger or a
// mouse.
for (const [event, input] of [
  ["pointerdown", "pointer"],
  ["keydown", "keyboard"],
])
  addEventListener(
    event,
    () => (document.documentElement.dataset.input = input),
    { capture: true, passive: true },
  );
