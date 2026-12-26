import test from "node:test";
import assert from "node:assert/strict";
import {
  SCALE,
  setCalendarScale,
  calendarScaleFor,
  calendarTop,
  calendarHeight,
  calendarStartAtY,
  calendarSlotAtPoint,
} from "../public/calendar-geometry.js";

const rect = { top: 83, left: 44, width: 204 };
const scales = [0.8, 1, 1.2, 1.4, 1.6, 1.8, 2];

test("every calendar density preserves every 15-minute slot and independent room beds", () => {
  try {
    for (const scale of scales) {
      setCalendarScale(scale);
      assert.equal(SCALE, scale);
      assert.equal(calendarHeight(1440), 1440 * scale);
      for (let minute = 0; minute < 1440; minute += 15) {
        for (const offset of [0, 7, 14.99]) {
          for (const bed of [0, 1]) {
            assert.deepEqual(
              calendarSlotAtPoint(
                rect,
                {
                  x: rect.left + 51 + bed * 102,
                  y: rect.top + (minute + offset) * scale,
                },
                2,
              ),
              { start: minute, bandStart: minute, bed },
            );
          }
        }
      }
    }
  } finally {
    setCalendarScale(2);
  }
});

test("dense and desktop movement snap to five minutes without changing duration or grab offset", () => {
  try {
    for (const scale of scales) {
      setCalendarScale(scale);
      for (let minute = 0; minute <= 1350; minute += 5) {
        const grabOffset = 27;
        assert.equal(
          calendarStartAtY(
            rect,
            rect.top + (minute + grabOffset) * scale,
            90,
            grabOffset,
          ),
          minute,
        );
      }
      assert.equal(calendarStartAtY(rect, rect.top + 602 * scale, 90), 600);
      assert.equal(calendarStartAtY(rect, rect.top + 603 * scale, 90), 605);
      assert.equal(calendarStartAtY(rect, rect.top - 100, 90), 0);
      assert.equal(calendarStartAtY(rect, rect.top + 1500 * scale, 90), 1350);
      assert.equal(calendarTop(1435), 1435 * scale);
      assert.equal(calendarHeight(90, 2), 90 * scale - 2);
      assert.equal(
        calendarSlotAtPoint(rect, { x: rect.left, y: rect.top + 1440 * scale })
          .start,
        1425,
      );
    }
  } finally {
    setCalendarScale(2);
  }
});

test("invalid calendar density cannot corrupt shared geometry", () => {
  try {
    setCalendarScale(1);
    for (const value of [
      0,
      -1,
      0.5,
      0.9,
      3,
      NaN,
      Infinity,
      "1",
      undefined,
      null,
    ]) {
      assert.throws(() => setCalendarScale(value), RangeError);
      assert.equal(SCALE, 1);
    }
  } finally {
    setCalendarScale(2);
  }
});

test("the hours grow with the screen, as long as the whole working day fits", () => {
  // 10:00 to 22:00 with ten minutes on either side.
  for (const [height, scale] of [
    [320, 0.8],
    [600, 0.8],
    [739, 0.8],
    [740, 1],
    [900, 1.2],
    [1240, 1.6],
    [1480, 2],
    [4000, 2],
  ])
    assert.equal(calendarScaleFor(height), scale, `${height} pixels`);
  assert.equal(
    calendarScaleFor(400, 1),
    1,
    "A finger needs taller hours than a mouse",
  );
  assert.equal(calendarScaleFor(900, 1), 1.2);
  for (const scale of scales)
    assert.ok(
      Number.isInteger(Number((5 * scale).toFixed(6))),
      "Five minutes stay on whole pixels",
    );
});
