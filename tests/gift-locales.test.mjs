import assert from "node:assert/strict";
import test from "node:test";
import {
  formatGiftAmount,
  formatGiftDate,
  giftCopy,
  giftDesignText,
} from "../public/gift-locales.js";
import { DEFAULT_DESIGN } from "../src/voucher-render.mjs";

test("gift translations track the issued default design and keep custom text", () => {
  for (const language of ["sr-Latn", "en", "ru"]) {
    const copy = giftCopy(language);
    assert.deepEqual(giftDesignText(DEFAULT_DESIGN, language), {
      title: copy.defaultTitle,
      terms: copy.defaultTerms,
    });
    assert.deepEqual(
      giftDesignText(
        { title: "Poklon za Анну", terms: "Ponesi svoj kod." },
        language,
      ),
      { title: "Poklon za Анну", terms: "Ponesi svoj kod." },
    );
  }
  assert.equal(giftCopy("unknown"), giftCopy("sr-Latn"));
});

test("gift locales preserve fractional amounts and calendar dates", () => {
  const examples = [
    ["sr-Latn", /,50/, /8\. decembar 2026/],
    ["en", /\.50/, /8 December 2026/],
    ["ru", /,50/, /8 декабря 2026/],
  ];
  for (const [language, amount, date] of examples) {
    assert.match(formatGiftAmount(159950, language), amount);
    assert.doesNotMatch(formatGiftAmount(159900, language), amount);
    assert.match(formatGiftDate("2026-12-08", language), date);
    assert.equal(formatGiftDate("2026-02-30", language), "");
    assert.equal(formatGiftDate(null, language), "");
  }
});
