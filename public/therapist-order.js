import { avatar } from "./photos.js";

/**
 * The team as a list in the order of the calendar. The number in front of a name
 * is the place from the left: choosing another one moves the person there, and
 * the others make room. Returns who stands where at the moment.
 */
export function mountTherapistOrder(root, people, esc) {
  const places = people.map((_, index) => `<option>${index + 1}</option>`);
  root.innerHTML = `<ol class="therapist-order">${people
    .map(
      (person) =>
        `<li data-therapist="${esc(person.id)}"><select aria-label="Place of ${esc(person.name)}">${places.join("")}</select>${avatar("therapists", person, esc)}<strong>${esc(person.name)}</strong></li>`,
    )
    .join("")}</ol>`;
  const list = root.firstElementChild,
    number = () =>
      [...list.children].forEach(
        (row, index) => (row.querySelector("select").selectedIndex = index),
      );
  number();
  list.onchange = ({ target }) => {
    const moved = target.closest("li"),
      rows = [...list.children],
      from = rows.indexOf(moved),
      to = target.selectedIndex,
      tops = rows.map((row) => row.getBoundingClientRect().top);
    // The others go around the chosen one, so the cursor stays in its number.
    if (to > from) moved.before(...rows.slice(from + 1, to + 1));
    else moved.after(...rows.slice(to, from));
    number();
    moved.scrollIntoView({ block: "nearest" });
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    rows.forEach((row, index) => {
      const way = tops[index] - row.getBoundingClientRect().top;
      if (way)
        row.animate(
          [{ transform: `translateY(${way}px)` }, { transform: "none" }],
          { duration: 220, easing: "ease-out" },
        );
    });
  };
  return () => [...list.children].map(({ dataset }) => dataset.therapist);
}
