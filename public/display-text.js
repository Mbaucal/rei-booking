const graphemeSegmenter =
  typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null;

export function leadingGraphemes(value, count) {
  if (!value || count < 1) return "";
  // Older browsers without Intl.Segmenter can still keep surrogate pairs intact.
  if (!graphemeSegmenter) return [...value].slice(0, count).join("");
  let prefix = "";
  let remaining = count;
  for (const { segment } of graphemeSegmenter.segment(value)) {
    prefix += segment;
    if (--remaining === 0) break;
  }
  return prefix;
}

/** Amounts side by side are equally large, and the longest one has to fit. */
export function fitAmounts(cards) {
  const longest = [...cards.querySelectorAll("strong")].map(
    ({ firstChild }) => firstChild?.textContent.trim().length ?? 0,
  );
  cards.style.setProperty("--longest", Math.max(12, ...longest));
}
