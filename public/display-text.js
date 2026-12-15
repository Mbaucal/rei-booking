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
