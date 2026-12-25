// On a phone the less common filters open on request, so the results come
// first. The button says how many of the hidden filters narrow them.
export const moreFiltersButton = (id, controls) =>
  `<button class="btn more-filters-toggle" type="button" id="${id}" aria-expanded="false" aria-controls="${controls}"></button>`;

export function mountMoreFilters(button, countUsed) {
  const open = () => button.getAttribute("aria-expanded") === "true";
  function label() {
    const used = countUsed();
    button.textContent = open()
      ? "Fewer filters"
      : `More filters${used ? ` (${used})` : ""}`;
  }
  button.onclick = () => {
    button.setAttribute("aria-expanded", String(!open()));
    label();
  };
  label();
  return label;
}
