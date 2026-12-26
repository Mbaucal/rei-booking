export const START = 0;
export const END = 1440;
export let SCALE = 2;
export const STEP = 5;
export const BAND = 15;

// Pixels per minute. Each choice keeps a five-minute step on whole pixels.
const SCALES = [0.8, 1, 1.2, 1.4, 1.6, 1.8, 2];
// The working day, 10:00 to 22:00, and ten minutes on either side of it.
const DAY_ON_SCREEN = 740;

// Live ESM binding keeps rendering, hit testing and dragging on the same scale.
// Density changes pixels, never the 15-minute creation / 5-minute move rules.
export function setCalendarScale(value) {
  if (!SCALES.includes(value)) {
    throw new RangeError(
      `Calendar scale must be one of ${SCALES.join(", ")} pixels per minute.`,
    );
  }
  SCALE = value;
}
// The largest scale that still shows the whole working day at once.
export function calendarScaleFor(height, least = SCALES[0]) {
  return Math.max(
    least,
    SCALES.findLast((scale) => scale * DAY_ON_SCREEN <= height) ?? least,
  );
}

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export const calendarTop = (minute) => (minute - START) * SCALE;
export const calendarHeight = (duration, gap = 0) => duration * SCALE - gap;
// Dividing by a scale such as 0.8 can land a hair before the exact quarter.
export const calendarBandStart = (minute) =>
  START + Math.floor((minute - START) / BAND + 1e-6) * BAND;
export const calendarTime = (minute) =>
  `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;

export function calendarStartAtY(rect, y, duration = STEP, offset = 0) {
  return clamp(
    Math.round(((y - rect.top) / SCALE + START - offset) / STEP) * STEP,
    START,
    END - duration,
  );
}

export function calendarBedAtX(rect, x, capacity = 1) {
  return clamp(
    Math.floor(((x - rect.left) / rect.width) * capacity),
    0,
    capacity - 1,
  );
}

export function calendarSlotAtPoint(rect, point, capacity = 1) {
  // Empty-slot hover stays inside the physical quarter under the pointer.
  // Dragging uses nearest-five-minute snapping separately.
  const start = clamp(
    calendarBandStart((point.y - rect.top) / SCALE + START),
    START,
    END - BAND,
  );
  return {
    start,
    bandStart: calendarBandStart(start),
    bed: calendarBedAtX(rect, point.x, capacity),
  };
}
