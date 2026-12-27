// Days off are picked from a calendar, one day or several in a row, and read as
// “28–30 Dec 2026”. The form still sends every single date.
const label = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const noon = (date) => new Date(`${date}T12:00:00Z`);
const longest = 366;

export function daysLater(date, days) {
  const day = noon(date);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}
/** Every day from the first to the last one. */
export function daysBetween(from, to) {
  const days = [from];
  while (days.at(-1) < to && days.length < longest)
    days.push(daysLater(days.at(-1), 1));
  return days;
}
/** Days in a row belong together: [["2026-12-28", "2026-12-30"], …]. */
export function dayRanges(dates) {
  const ranges = [];
  for (const day of [...new Set(dates)].sort()) {
    const last = ranges.at(-1);
    if (last && daysLater(last[1], 1) === day) last[1] = day;
    else ranges.push([day, day]);
  }
  return ranges;
}
export const rangeLabel = ([from, to]) =>
  from === to
    ? label.format(noon(from))
    : label.formatRange(noon(from), noon(to));

/** What the team page says about the days off from today on. */
export function nextTimeOff(dates, today) {
  const [first, ...later] = dayRanges(dates.filter((date) => date >= today));
  if (!first) return "";
  return `Time off: ${rangeLabel(first)}${later.length ? ` and ${later.length} more` : ""}`;
}

export function mountTimeOff(root, saved = [], { today }) {
  let dates = [...saved];
  root.className = "time-off";
  root.innerHTML = `<input type="hidden" name="timeOff">
    <div class="time-off-add"><label><span>First day off</span><input type="date" data-from min="2000-01-01"></label><label><span>Last day (optional)</span><input type="date" data-to></label><button class="btn" type="button" data-add>Add</button></div>
    <p class="error" role="alert" hidden></p>
    <ul aria-label="Days off" aria-live="polite" data-days></ul>
    <details hidden><summary></summary><ul aria-label="Earlier days off" data-earlier></ul></details>`;
  const $ = (selector) => root.querySelector(selector),
    from = $("[data-from]"),
    to = $("[data-to]"),
    earlier = $("details"),
    chosen = () =>
      from.value ? daysBetween(from.value, to.value || from.value) : [];
  // What is picked and not yet added is saved too, so that nobody loses it.
  const keep = () =>
    ($("[name=timeOff]").value = [...new Set([...dates, ...chosen()])]
      .sort()
      .join("\n"));
  const show = () => {
    const past = dates.filter((date) => date < today);
    for (const [list, days] of [
      [$("[data-days]"), dates.filter((date) => date >= today)],
      [$("[data-earlier]"), past],
    ])
      list.replaceChildren(
        ...dayRanges(days).map((range) => {
          const item = document.createElement("li"),
            remove = document.createElement("button");
          item.className = "tag-chip";
          Object.assign(remove, {
            type: "button",
            textContent: "×",
            ariaLabel: `Remove ${rangeLabel(range)}`,
            onclick: () => {
              dates = dates.filter(
                (date) => date < range[0] || date > range[1],
              );
              show();
              from.focus();
            },
          });
          item.append(rangeLabel(range), remove);
          return item;
        }),
      );
    earlier.hidden = !past.length;
    earlier.querySelector("summary").textContent =
      `Earlier days off (${past.length})`;
    keep();
  };
  const problem = (text = "") => {
    $(".error").textContent = text;
    $(".error").hidden = !text;
  };
  from.oninput = () => {
    to.min = from.value;
    to.max = from.value ? daysLater(from.value, longest - 1) : "";
    if (to.value && to.value < from.value) to.value = "";
    problem();
    keep();
  };
  to.oninput = () => {
    problem();
    keep();
  };
  $("[data-add]").onclick = () => {
    if (!from.value) {
      problem("Choose the first day off.");
      return from.focus();
    }
    if (!to.checkValidity()) return to.reportValidity();
    dates = [...new Set([...dates, ...chosen()])].sort();
    from.value = to.value = "";
    from.oninput();
    show();
    from.focus();
  };
  show();
}
