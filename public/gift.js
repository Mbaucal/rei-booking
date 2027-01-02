import "./last-input.js";
import { downloadGiftPDF } from "./gift-pdf.js";
import {
  DEFAULT_GIFT_LANGUAGE,
  formatGiftAmount,
  formatGiftDate,
  giftCopy,
  giftDesignText,
} from "./gift-locales.js";

const $ = (id) => document.getElementById(id),
  envelope = $("gift-envelope-panel"),
  reveal = $("gift-reveal-panel"),
  open = $("gift-open"),
  close = $("gift-close"),
  download = $("gift-download"),
  languageSelect = $("gift-language"),
  booking = $("gift-book"),
  title = $("gift-title"),
  openingStatus = $("gift-opening-status"),
  actionStatus = $("gift-action-status"),
  secret = /^\/gift\/([A-Za-z0-9_-]{43})$/.exec(location.pathname)?.[1],
  reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

let controller;
let language = DEFAULT_GIFT_LANGUAGE;
let activeGift;

class GiftUnavailable extends Error {}

function newRequest() {
  controller?.abort();
  controller = new AbortController();
  return controller;
}

async function readGift(request) {
  if (!secret) throw new GiftUnavailable();
  const timer = setTimeout(() => request.abort(), 15000);
  try {
    const response = await fetch("/api/gift/" + secret, {
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: request.signal,
    });
    if (response.status === 404 || response.status === 410)
      throw new GiftUnavailable();
    if (!response.ok) throw new Error("Gift request failed.");
    const { gift } = await response.json();
    if (
      !gift ||
      !["amount", "treatment"].includes(gift.kind) ||
      typeof gift.code !== "string" ||
      !gift.code ||
      (gift.kind === "amount" && !validPrice(gift.priceCents))
    )
      throw new Error("Gift response is incomplete.");
    return gift;
  } finally {
    clearTimeout(timer);
  }
}

const validPrice = (amount) => Number.isSafeInteger(amount) && amount >= 0;
const string = (value) => (typeof value === "string" ? value : "");

function optionalText(id, value, lineId = id) {
  $(id).textContent = value;
  $(lineId).hidden = !value;
}

function setStatus(element, key = "") {
  element.dataset.giftStatus = key;
  element.textContent = giftCopy(language)[key] || "";
}

function applyLanguage() {
  const copy = giftCopy(language);
  document.documentElement.lang = language;
  document.title = `${copy.kicker} · Rei Thailand Massage`;
  document.querySelector('meta[property="og:title"]').content = document.title;
  document.querySelector('meta[property="og:description"]').content =
    copy.description;
  languageSelect.setAttribute("aria-label", copy.language);
  for (const element of document.querySelectorAll("[data-gift-copy]"))
    element.textContent = copy[element.dataset.giftCopy];
  booking.title = copy.whatsappTitle;
  booking.href =
    "https://wa.me/381628555638?text=" +
    encodeURIComponent(copy.whatsappMessage);
  for (const element of [openingStatus, actionStatus])
    setStatus(element, element.dataset.giftStatus);
  if (activeGift) paintGift(activeGift);
}

function paintGift(gift) {
  const copy = giftCopy(language),
    design = gift.design || {},
    designText = giftDesignText(design, language);
  title.textContent = designText.title;
  optionalText(
    "gift-recipient",
    string(gift.recipientName),
    "gift-recipient-line",
  );
  optionalText("gift-sender", string(gift.senderName), "gift-sender-line");
  optionalText("gift-message", string(gift.message));
  optionalText("gift-terms", designText.terms);
  $("gift-code").textContent = gift.code;

  const treatment = gift.kind === "treatment",
    partial =
      !treatment &&
      validPrice(gift.remainingCents) &&
      gift.remainingCents < gift.priceCents,
    details = [];
  $("gift-benefit").textContent = treatment
    ? string(gift.serviceName) || copy.treatmentFallback
    : formatGiftAmount(
        partial ? gift.remainingCents : gift.priceCents,
        language,
      );
  optionalText("gift-benefit-label", partial ? copy.remaining : "");
  if (partial)
    details.push(
      `${copy.original} ${formatGiftAmount(gift.priceCents, language)}`,
    );
  if (treatment && Number.isSafeInteger(gift.duration) && gift.duration > 0)
    details.push(copy.duration(gift.duration));
  if (treatment && design.showPrice === true && validPrice(gift.priceCents))
    details.push(formatGiftAmount(gift.priceCents, language));
  optionalText("gift-benefit-details", details.join(" · "));

  const expiresOn = string(gift.expiresOn),
    expiry = formatGiftDate(expiresOn, language);
  if (expiry) {
    $("gift-expiry").dateTime = expiresOn;
    optionalText("gift-expiry", expiry, "gift-expiry-line");
  } else {
    $("gift-expiry").removeAttribute("datetime");
    optionalText("gift-expiry", "", "gift-expiry-line");
  }
}

function clearGift() {
  activeGift = undefined;
  for (const id of [
    "gift-title",
    "gift-recipient",
    "gift-sender",
    "gift-message",
    "gift-terms",
    "gift-code",
    "gift-benefit-label",
    "gift-benefit",
    "gift-benefit-details",
    "gift-expiry",
  ])
    $(id).textContent = "";
  $("gift-expiry").removeAttribute("datetime");
}

function showEnvelope() {
  controller?.abort();
  controller = undefined;
  reveal.hidden = true;
  clearGift();
  envelope.hidden = false;
  envelope.classList.remove("is-opening");
  envelope.removeAttribute("aria-busy");
  open.disabled = !secret;
  download.disabled = false;
  setStatus(openingStatus, secret ? "" : "unavailable");
  setStatus(actionStatus);
}

languageSelect.addEventListener("change", () => {
  language = languageSelect.value;
  applyLanguage();
});

open.addEventListener("click", async () => {
  const request = newRequest();
  envelope.classList.add("is-opening");
  envelope.setAttribute("aria-busy", "true");
  open.disabled = true;
  setStatus(openingStatus, "opening");
  try {
    const [gift] = await Promise.all([
      readGift(request),
      reducedMotion.matches
        ? Promise.resolve()
        : new Promise((resolve) => setTimeout(resolve, 660)),
    ]);
    if (controller !== request) return;
    activeGift = gift;
    paintGift(activeGift);
    setStatus(openingStatus);
    envelope.hidden = true;
    reveal.hidden = false;
    title.focus();
  } catch (error) {
    if (controller !== request) return;
    envelope.classList.remove("is-opening");
    if (error instanceof GiftUnavailable) {
      setStatus(openingStatus, "unavailable");
    } else {
      setStatus(openingStatus, "openError");
      open.disabled = false;
    }
  } finally {
    if (controller === request) envelope.removeAttribute("aria-busy");
  }
});

download.addEventListener("click", async () => {
  const request = newRequest();
  download.disabled = true;
  setStatus(actionStatus, "downloading");
  try {
    const gift = await readGift(request);
    if (controller !== request) return;
    await downloadGiftPDF(gift, language);
    if (controller === request) setStatus(actionStatus);
  } catch (error) {
    if (controller !== request) return;
    if (error instanceof GiftUnavailable) {
      showEnvelope();
      open.disabled = true;
      setStatus(openingStatus, "unavailable");
      $("gift-envelope-title").focus();
    } else {
      setStatus(actionStatus, "downloadError");
    }
  } finally {
    if (controller === request) download.disabled = false;
  }
});

close.addEventListener("click", () => {
  showEnvelope();
  open.focus();
});

window.addEventListener("pagehide", showEnvelope);
window.addEventListener("pageshow", (event) => {
  if (event.persisted) showEnvelope();
});

languageSelect.value = language;
applyLanguage();
showEnvelope();
