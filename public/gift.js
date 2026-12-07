import {
  downloadGiftPDF,
  formatGiftAmount,
  formatGiftDate,
} from "./gift-pdf.js";

const $ = (id) => document.getElementById(id),
  envelope = $("gift-envelope-panel"),
  reveal = $("gift-reveal-panel"),
  open = $("gift-open"),
  close = $("gift-close"),
  download = $("gift-download"),
  title = $("gift-title"),
  openingStatus = $("gift-opening-status"),
  actionStatus = $("gift-action-status"),
  secret = /^\/gift\/([A-Za-z0-9_-]{43})$/.exec(location.pathname)?.[1],
  reducedMotion = matchMedia("(prefers-reduced-motion: reduce)"),
  unavailableMessage = "Ovaj link za poklon više nije dostupan.";

let controller;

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

function paintGift(gift) {
  const design = gift.design || {};
  title.textContent = string(design.title) || "Tvoj poklon";
  optionalText(
    "gift-recipient",
    string(gift.recipientName),
    "gift-recipient-line",
  );
  optionalText("gift-sender", string(gift.senderName), "gift-sender-line");
  optionalText("gift-message", string(gift.message));
  optionalText("gift-terms", string(design.terms));
  $("gift-code").textContent = gift.code;

  const treatment = gift.kind === "treatment",
    partial =
      !treatment &&
      validPrice(gift.remainingCents) &&
      gift.remainingCents < gift.priceCents,
    details = [];
  $("gift-benefit").textContent = treatment
    ? string(gift.serviceName) || "Poklon tretman"
    : formatGiftAmount(partial ? gift.remainingCents : gift.priceCents);
  optionalText("gift-benefit-label", partial ? "Preostali iznos" : "");
  if (partial)
    details.push("Prvobitni iznos " + formatGiftAmount(gift.priceCents));
  if (treatment && Number.isSafeInteger(gift.duration) && gift.duration > 0)
    details.push(`${gift.duration} min`);
  if (treatment && design.showPrice === true && validPrice(gift.priceCents))
    details.push(formatGiftAmount(gift.priceCents));
  optionalText("gift-benefit-details", details.join(" · "));

  const expiresOn = string(gift.expiresOn),
    expiry = formatGiftDate(expiresOn);
  if (expiry) {
    $("gift-expiry").dateTime = expiresOn;
    optionalText("gift-expiry", expiry, "gift-expiry-line");
  } else {
    $("gift-expiry").removeAttribute("datetime");
    optionalText("gift-expiry", "", "gift-expiry-line");
  }
}

function clearGift() {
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
  openingStatus.textContent = secret ? "" : unavailableMessage;
  actionStatus.textContent = "";
}

open.addEventListener("click", async () => {
  const request = newRequest();
  envelope.classList.add("is-opening");
  envelope.setAttribute("aria-busy", "true");
  open.disabled = true;
  openingStatus.textContent = "Otvaramo poklon…";
  try {
    const [gift] = await Promise.all([
      readGift(request),
      reducedMotion.matches
        ? Promise.resolve()
        : new Promise((resolve) => setTimeout(resolve, 660)),
    ]);
    if (controller !== request) return;
    paintGift(gift);
    openingStatus.textContent = "";
    envelope.hidden = true;
    reveal.hidden = false;
    title.focus();
  } catch (error) {
    if (controller !== request) return;
    envelope.classList.remove("is-opening");
    if (error instanceof GiftUnavailable) {
      openingStatus.textContent = unavailableMessage;
    } else {
      openingStatus.textContent =
        "Poklon trenutno ne može da se otvori. Pokušaj ponovo.";
      open.disabled = false;
    }
  } finally {
    if (controller === request) envelope.removeAttribute("aria-busy");
  }
});

download.addEventListener("click", async () => {
  const request = newRequest();
  download.disabled = true;
  actionStatus.textContent = "Pripremamo PDF…";
  try {
    const gift = await readGift(request);
    if (controller !== request) return;
    await downloadGiftPDF(gift);
    if (controller === request) actionStatus.textContent = "";
  } catch (error) {
    if (controller !== request) return;
    if (error instanceof GiftUnavailable) {
      showEnvelope();
      open.disabled = true;
      openingStatus.textContent = unavailableMessage;
      $("gift-envelope-title").focus();
    } else {
      actionStatus.textContent =
        "PDF trenutno ne može da se preuzme. Pokušaj ponovo.";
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

showEnvelope();
