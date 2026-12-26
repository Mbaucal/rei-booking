// How the calendar shows its people and rooms: icons, colours and column headers.
import { avatar } from "./photos.js";

const icon = (paths) =>
  `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
export const calendarModeIcons = {
  all: icon('<path d="M4 5v14M9.3 5v14M14.7 5v14M20 5v14"/>'),
  therapists: icon(
    '<circle cx="12" cy="7.5" r="3.5"/><path d="M5 20v-1a7 7 0 0 1 14 0v1"/>',
  ),
  rooms: icon(
    '<path d="M3 6v13M3 16h18v3M21 16v-2a4 4 0 0 0-4-4h-6v6"/><circle cx="7" cy="12" r="1.9"/>',
  ),
};

// A person or a room keeps one colour: around the photo in its own column, and
// beside its name on the cards in the other columns.
const PEOPLE = [
  "#d9537f",
  "#2f9fd0",
  "#d3a017",
  "#8a63c9",
  "#3fa66b",
  "#e07a3f",
  "#17a398",
  "#9a5b7f",
];
const ROOMS = ["#b0508f", "#2b86c5", "#c98a12", "#3f9a63", "#7a6fd0"];
export function calendarResourceColours({ therapists, rooms }) {
  const colours = new Map(
      rooms.map(({ id }, index) => [id, ROOMS[index % ROOMS.length]]),
    ),
    people = therapists
      .map(({ id, active, joined = 0 }) => ({ id, active, joined }))
      .sort((a, b) => a.joined - b.joined || (a.id < b.id ? -1 : 1));
  // By the order of joining, so a new name or a new colleague changes nobody
  // else's. Colleagues who work now share a colour only when all are taken.
  let free = [];
  for (const working of [true, false])
    people.forEach(({ id, active }, index) => {
      if (Boolean(active) !== working) return;
      if (!free.length) free = [...PEOPLE];
      const own = PEOPLE[index % PEOPLE.length],
        colour = !working || free.includes(own) ? own : free[0];
      free = free.filter((other) => other !== colour);
      colours.set(id, colour);
    });
  return colours;
}

function headerHTML(resource, { own, colour, detail, esc }) {
  const picture =
    resource.kind === "room"
      ? `<span class="avatar room-avatar">${calendarModeIcons.rooms}</span>`
      : avatar("therapists", resource, esc);
  return `<div data-kind="${resource.kind}" data-header="${esc(resource.id)}"${own ? ' class="is-own"' : ""}${colour ? ` style="--tone:${colour}"` : ""}>${picture}<div><span class="resource-name">${esc(resource.name)}</span><small>${esc(detail)}</small></div></div>`;
}

// The corner tells the day. On a phone it switches between rooms and people.
function cornerHTML({ date, mode }) {
  const day = new Date(date + "T12:00:00Z"),
    target = mode === "rooms" ? "therapists" : "rooms";
  return `<div class="calendar-corner"><span class="corner-date" aria-hidden="true"><small>${new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" }).format(day)}</small><strong>${day.getUTCDate()}</strong></span><button type="button" class="corner-switch" data-calendar-switch="${target}" aria-label="Show ${target === "rooms" ? "rooms only" : "therapists"}">${calendarModeIcons[target]}<span>${target === "rooms" ? "Rooms" : "Team"}</span></button></div>`;
}

// Headers keep their elements from day to day. A photo is then fetched once,
// and neither a refresh nor another date makes the row flicker.
const kept = new Map();
function keptElement(html) {
  let element = kept.get(html);
  if (!element) {
    const template = document.createElement("template");
    template.innerHTML = html;
    element = template.content.firstElementChild;
    element
      .querySelector("img")
      ?.addEventListener("error", () => kept.delete(html));
    kept.set(html, element);
  }
  return element;
}
export function drawCalendarHeaders(root, resources, { date, mode, esc }) {
  const elements = [
    cornerHTML({ date, mode }),
    ...resources.map(({ resource, ...look }) =>
      headerHTML(resource, { ...look, esc }),
    ),
  ].map(keptElement);
  if (
    root.children.length !== elements.length ||
    elements.some((element, index) => element !== root.children[index])
  )
    root.replaceChildren(...elements);
}
export const forgetCalendarHeaders = () => kept.clear();

export const calendarResourceDot = (colour) =>
  colour ? `<i class="resource-dot" style="--tone:${colour}"></i>` : "";
