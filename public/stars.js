// A star shows a booking, a package, a voucher or blocked time, with everything
// that belongs to it, to the accounts with “Starred only”.
export const starIcon =
  '<svg viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m12 3.2 2.7 5.6 6.1.8-4.5 4.2 1.1 6.1-5.4-3-5.4 3 1.1-6.1-4.5-4.2 6.1-.8Z"/></svg>';

export const starMark = (item) =>
  item.starred
    ? `<span class="star-mark" role="img" aria-label="Starred" title="Starred">${starIcon}</span>`
    : "";

/** The mark in a list, where `updateStarMarks` finds it again. */
export const starPlace = (item, esc) =>
  `<span data-star-of="${esc(item.id)}">${starMark(item)}</span>`;
export function updateStarMarks(root, id, starred) {
  for (const place of root.querySelectorAll(
    `[data-star-of="${CSS.escape(id)}"]`,
  ))
    place.innerHTML = starMark({ starred });
}

/**
 * The star at the top of a drawer. `path` saves it at once. Without it the star
 * waits in the form for what is being made, and `onChange` keeps it there.
 */
export function mountStar(button, { starred, path, api, isCurrent, onChange }) {
  let saving = false,
    touched = false;
  const draw = () => button.setAttribute("aria-pressed", String(starred));
  button.innerHTML = starIcon;
  button.title = "Star: show this to a “Starred only” account";
  button.hidden = button.disabled = false;
  draw();
  button.onclick = async () => {
    if (saving) return;
    const next = !starred;
    saving = touched = true;
    try {
      if (path) await api(path, { method: "PUT", body: { starred: next } });
      starred = next;
      if (isCurrent()) draw();
      onChange(next);
    } catch (error) {
      onChange(starred, error);
    } finally {
      saving = false;
    }
  };
  return {
    /** A newer answer of the server, unless someone was faster. */
    set(value) {
      if (touched || !isCurrent()) return;
      starred = value;
      draw();
    },
  };
}
