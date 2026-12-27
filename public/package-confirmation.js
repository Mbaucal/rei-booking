const dateFormat = new Intl.DateTimeFormat("sr-Latn-RS", {
  dateStyle: "long",
  timeZone: "UTC",
});
const priceFormat = new Intl.NumberFormat("sr-Latn-RS", {
  style: "currency",
  currency: "RSD",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});
const oneLine = (value) =>
  String(value ?? "")
    .replace(/\s+/gu, " ")
    .trim();
const encode = (value) => encodeURIComponent(value.toWellFormed());

export function packageConfirmation(item) {
  const name = oneLine(item.name) || "Paket masaža";
  const sale = item.sale;
  const heading = sale ? "Potvrda kupovine paketa" : "Podaci o paketu";
  const lines = [
    "Rei Thailand Massage",
    heading,
    "",
    `${name} · ${item.total} masaža`,
    `ID paketa ${oneLine(item.code)}`,
  ];
  if (sale) {
    const date = dateFormat.format(new Date(sale.date + "T12:00:00Z"));
    lines.push(`Datum kupovine · ${date}`);
    lines.push(`Plaćeno ${priceFormat.format(sale.amountCents / 100)}`);
  }
  lines.push("", "Sačuvajte ID paketa za zakazivanje.");
  return { subject: `${heading} · ${name}`, message: lines.join("\n") };
}

export function packageEmailDraft(recipient, { subject, message }) {
  const address = encode(recipient.trim()).replace("%40", "@");
  return `mailto:${address}?subject=${encode(subject)}&body=${encode(message.replaceAll("\n", "\r\n"))}`;
}

export function mountPackageConfirmation({
  root,
  api,
  isCurrent,
  findBuyer = true,
}) {
  const browser = root.ownerDocument.defaultView;
  root.hidden = true;
  root.innerHTML = `<details class="package-confirmation">
  <summary>Purchase confirmation</summary>
  <div class="package-confirmation-content">
    <label>Confirmation text<textarea id="package-confirmation-message" rows="9" readonly></textarea></label>
    <label>Recipient email<input id="package-confirmation-email" type="email" autocomplete="off" maxlength="254" placeholder="Choose in email app"></label>
    <div class="sales-actions">
      <a class="btn" id="package-confirmation-mail">Open email draft</a>
      <button class="btn" id="package-confirmation-copy" type="button">Copy message</button>
      <button class="btn" id="package-confirmation-share" type="button" hidden>Share message</button>
    </div>
    <p id="package-confirmation-status" class="hint" role="status"></p>
  </div>
</details>`;
  const details = root.querySelector("details"),
    message = root.querySelector("#package-confirmation-message"),
    recipient = root.querySelector("#package-confirmation-email"),
    mail = root.querySelector("#package-confirmation-mail"),
    copy = root.querySelector("#package-confirmation-copy"),
    share = root.querySelector("#package-confirmation-share"),
    status = root.querySelector("#package-confirmation-status");
  let draft, buyerId, lookedUpBuyer;
  let recipientEdited = false;

  function updateMail() {
    if (draft && recipient.validity.valid) {
      mail.href = packageEmailDraft(recipient.value, draft);
      mail.removeAttribute("aria-disabled");
    } else {
      mail.removeAttribute("href");
      mail.setAttribute("aria-disabled", "true");
    }
  }
  async function fillRecipient() {
    if (!findBuyer || !details.open || !buyerId || lookedUpBuyer === buyerId)
      return;
    const id = buyerId;
    lookedUpBuyer = id;
    try {
      const { client } = await api(`/clients/${encodeURIComponent(id)}`);
      if (!isCurrent() || buyerId !== id || recipientEdited) return;
      recipient.value = client?.email || "";
      updateMail();
    } catch {
      // The recipient can also be chosen in the email app.
    }
  }

  details.addEventListener("toggle", () => {
    if (isCurrent()) void fillRecipient();
  });
  recipient.addEventListener("input", () => {
    recipientEdited = true;
    status.textContent = recipient.validity.valid
      ? ""
      : "Enter one email address.";
    updateMail();
  });
  copy.addEventListener("click", async () => {
    if (!draft || !isCurrent()) return;
    try {
      await browser.navigator.clipboard.writeText(draft.message);
      if (isCurrent()) status.textContent = "Message copied.";
    } catch {
      if (!isCurrent()) return;
      message.focus();
      message.select();
      status.textContent = "Copy the selected text.";
    }
  });
  if (typeof browser.navigator.share === "function") {
    share.hidden = false;
    share.addEventListener("click", async () => {
      if (!draft || !isCurrent()) return;
      try {
        await browser.navigator.share({ text: draft.message });
      } catch (error) {
        if (isCurrent() && error.name !== "AbortError")
          status.textContent = "Copy the message to share it.";
      }
    });
  }

  return {
    update(item) {
      if (!isCurrent()) return;
      if (buyerId !== item.buyerClientId) {
        buyerId = item.buyerClientId;
        recipientEdited = false;
        recipient.value = "";
      }
      draft = packageConfirmation(item);
      message.value = draft.message;
      // A purchase entered by mistake must not be confirmed to the client.
      root.hidden = item.voided === true;
      updateMail();
      void fillRecipient();
    },
  };
}
