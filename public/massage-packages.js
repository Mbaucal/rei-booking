import { closedClientsHintBeside } from "./client-matches.js";
import { mountPackageConfirmation } from "./package-confirmation.js";
import { starMark } from "./stars.js";

const TOTAL = 10;
const DEFAULT_NAME = "10-massage package";
export const packageName = (item) => item.name || DEFAULT_NAME;
const searchKey = (value) =>
  String(value ?? "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("sr-Latn")
    .trim()
    .replace(/\s+/gu, " ");
function matchesSearch(value, query) {
  const label = searchKey(value);
  return ["đ", "dj", "d"].some((letter) =>
    label.replaceAll("đ", letter).includes(query.replaceAll("đ", letter)),
  );
}
export const paymentMethods = {
  cash: "Cash",
  card: "Card",
  bank_transfer: "Bank transfer",
  other: "Other",
};
export const useStates = {
  booked: "Booked · reserved",
  confirmed: "Confirmed · reserved",
  done: "Used",
  no_show: "No-show · used",
  recorded: "Used · manual",
  reversed: "Unchecked · manual",
  cancelled: "Cancelled · released",
};
const dateFormat = new Intl.DateTimeFormat("en-GB", {
  year: "numeric",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const dateLabel = (date) => dateFormat.format(new Date(`${date}T12:00:00Z`));
const currencyFormat = (digits) =>
  new Intl.NumberFormat("en-GB", {
    style: "currency",
    currency: "RSD",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
const rsd = currencyFormat(0),
  minorRsd = currencyFormat(2);
export const saleAmount = (cents) =>
  (cents % 100 ? minorRsd : rsd).format(cents / 100);
const grantsFor = (people) =>
  Array.from(people, ({ clientId, limit }) => ({ clientId, limit }));
const grantsFingerprint = (people) =>
  JSON.stringify(
    grantsFor(people).sort((a, b) => a.clientId.localeCompare(b.clientId)),
  );
const uncertain = (error) => !error.status || error.status >= 500;
// A void removes the whole sale; a refund lowers it.
const netSale = ({ sale, voided, refundedCents = 0 }) =>
  sale && !voided ? sale.amountCents - refundedCents : 0;
const massages = (count) => `${count} ${count === 1 ? "massage" : "massages"}`;
export function balanceLabel({ remaining, total, voided, refundedCents }) {
  if (voided) return ["Voided", "Not in sales"];
  if (!remaining && refundedCents)
    return ["Refunded", saleAmount(refundedCents)];
  return [`${remaining} of ${total}`, remaining ? "Remaining" : "Depleted"];
}

export function renderMassagePackages({
  root,
  can,
  api,
  esc,
  stamp,
  today,
  isCurrent,
  showDrawer,
  showStar,
  closeDrawer,
  toast,
  starredOnly = false,
  openItem = null,
  packageRequests = { issue: null, visits: new Map() },
}) {
  const $ = (id) => document.getElementById(id);
  // Without the earlier sales the list holds the packages in use, and no totals.
  // Without the earlier days only today's visits are recorded.
  const history = can("salesHistory"),
    anyDay = can("earlierDays"),
    visitLabel = anyDay ? "Record manual visit" : "Record today’s visit";
  let packages = [],
    services = [],
    loadVersion = 0;
  const pendingVisits = packageRequests.visits;

  root.innerHTML = `<div class="toolbar package-register-toolbar"><input type="search" id="package-filter" aria-label="Find package" placeholder="Search client, package name or ID" maxlength="100"><button type="button" class="btn" id="package-refresh">Refresh</button><button class="btn primary" type="button" id="package-issue" disabled>Issue package</button></div>
<p class="hint" role="status" id="package-count"></p><p class="hint" id="package-sales-total" hidden></p><p class="error" role="alert" id="package-list-error" hidden></p><div id="package-register"></div>`;
  $("package-issue").onclick = () => openForm();
  $("package-filter").oninput = drawRegister;
  $("package-refresh").onclick = () => void load();
  issueLabel();
  void load().then(() => {
    const item = packages.find(({ id }) => id === openItem?.id);
    if (item && isCurrent()) openForm(item);
  });
  packageRequests.issue?.action?.then(() => {
    if (isCurrent()) void load();
  }, issueLabel);

  function issueLabel() {
    if (isCurrent())
      $("package-issue").textContent = packageRequests.issue
        ? "Resume issuance"
        : "Issue package";
  }

  function servicesFor(item) {
    return item.serviceIds.map((id) => {
      const service = services.find((item) => item.id === id);
      const duration =
        item.services?.find((variant) => variant.id === id)?.duration ??
        service?.duration;
      return `${service?.name || "Treatment variant"}${duration ? ` · ${duration} min` : ""}${service?.active ? "" : " (archived)"}`;
    });
  }

  function drawRegister() {
    issueLabel();
    const search = searchKey($("package-filter").value);
    const found = packages.filter((item) =>
      [
        item.code,
        item.buyerName,
        packageName(item),
        ...item.shared.map((person) => person.name),
      ].some((value) => matchesSearch(value, search)),
    );
    $("package-count").textContent =
      `${found.length} ${found.length === 1 ? "package" : "packages"}`;
    const sales = found.filter((item) => item.sale && !item.voided),
      corrected = found.some((item) => item.voided || item.refundedCents),
      salesTotal = $("package-sales-total");
    salesTotal.hidden = !history || !found.length;
    salesTotal.textContent = sales.length
      ? `Recorded package sales: ${saleAmount(sales.reduce((sum, item) => sum + netSale(item), 0))} across ${sales.length} of ${found.length} shown${corrected ? ", after refunds and voids" : ""}.`
      : "No sale amounts recorded for the packages shown.";
    $("package-register").innerHTML = found.length
      ? `<ul class="package-register-list" aria-label="Massage packages">${found
          .map((item) => {
            const [balance, note] = balanceLabel(item);
            const closed = item.voided
              ? " · voided"
              : item.refundedCents
                ? ` · refunded ${saleAmount(item.refundedCents)}`
                : "";
            return `<li><button class="package-register-row${item.voided ? " is-voided" : ""}" type="button" data-package-id="${esc(item.id)}" aria-label="Manage package ${esc(item.code)} for ${esc(item.buyerName)} · ${esc(packageName(item))} · ${esc(item.remaining)} of ${esc(item.total)} massages remaining${esc(closed)}${item.starred ? " · starred" : ""}">
                <span class="package-row-identity"><strong>${esc(item.buyerName)}${starMark(item)}</strong><span data-package-title>${esc(packageName(item))}</span><span class="package-row-id">ID <span>${esc(item.code)}</span></span></span>
                <span class="package-row-details"><span>${servicesFor(item)
                  .map(
                    (name) =>
                      `<span class="package-row-treatment">${esc(name)}</span>`,
                  )
                  .join(
                    " · ",
                  )}</span>${item.shared.length ? `<span>Shared with ${item.shared.map((person) => `${esc(person.name)} · up to ${esc(person.limit)}`).join(", ")}</span>` : ""}<span class="package-row-payment">${item.sale ? `<span class="package-row-amount">${esc(saleAmount(item.sale.amountCents))}</span> · ${esc(paymentMethods[item.sale.paymentMethod])}` : "Sale —"}${esc(closed)}</span></span>
                <span class="package-row-balance${item.remaining === 0 ? " is-depleted" : ""}"><strong>${esc(balance)}</strong><span>${esc(note)}</span></span><span class="package-row-chevron" aria-hidden="true"></span>
              </button></li>`;
          })
          .join("")}</ul>`
      : `<div class="empty"><h3>${search ? "No matching packages" : history ? "No packages issued" : "No packages in use"}</h3>${history ? "" : "<p>Finished packages are not open to your account.</p>"}</div>`;
    $("package-register")
      .querySelectorAll("[data-package-id]")
      .forEach((button) => {
        button.onclick = () =>
          openForm(
            packages.find((item) => item.id === button.dataset.packageId),
          );
      });
  }

  function rememberPackage({ uses, earlierUses, changes, ...item }) {
    const previous = packages.find(({ id }) => id === item.id);
    if (previous && JSON.stringify(previous) === JSON.stringify(item)) return;
    loadVersion++;
    packages = previous
      ? packages.map((saved) => (saved.id === item.id ? item : saved))
      : [item, ...packages];
    $("package-list-error").hidden = true;
    drawRegister();
  }

  async function load() {
    const version = ++loadVersion;
    const error = $("package-list-error");
    error.hidden = true;
    $("package-count").textContent = "Loading packages…";
    try {
      const [register, catalogue] = await Promise.all([
        api("/packages"),
        api("/catalogue"),
      ]);
      if (!isCurrent() || version !== loadVersion) return;
      packages = register.packages;
      services = catalogue.services;
      $("package-issue").disabled = false;
      drawRegister();
    } catch (failure) {
      if (!isCurrent() || version !== loadVersion) return;
      $("package-count").textContent = "";
      error.textContent = failure.message;
      error.hidden = false;
    }
  }

  function searchHTML(kind, label) {
    return `<label>${label}<input id="package-${kind}-search" type="search" maxlength="100" autocomplete="off" aria-controls="package-${kind}-results"></label><p class="hint" id="package-${kind}-status" role="status"></p><div class="sales-actions" id="package-${kind}-results"></div>`;
  }

  function checklistHTML() {
    return `<section class="package-checklist" id="package-checklist" aria-labelledby="package-use-heading">
      <div class="package-checklist-heading"><div><h3 id="package-use-heading" tabindex="-1">Massage checklist</h3><p class="hint" id="package-balance" role="status"></p></div><button class="btn" type="button" id="package-usage-refresh">Refresh</button></div>
      <p class="hint">Linked bookings appear automatically. Use a manual entry for a visit${anyDay ? "" : " today"} outside those bookings.${anyDay ? "" : " Dates of earlier visits are not open to your account."}</p>
      <p class="error" id="package-usage-error" role="alert" hidden></p>
      <p class="hint" id="package-usage-status" role="status"></p>
      <form class="sales-form package-manual-form" id="package-use-form" hidden>
        <fieldset id="package-use-fields"><legend>${visitLabel}</legend><div class="form-grid">
        <label>Client who used the massage<select name="clientId" required></select></label>
        ${anyDay ? `<label>Visit date<input type="date" name="date" max="${esc(today())}" required></label>` : ""}</div></fieldset>
        <div class="sales-actions"><button class="btn primary" type="submit" id="package-use-submit">Check off visit</button><button class="btn" type="button" id="package-use-cancel">Cancel entry</button></div>
      </form>
      <ol class="package-use-list" id="package-checklist-rows"></ol>
      <details id="package-released" hidden><summary>Released entries</summary><ul class="package-use-list" id="package-released-rows"></ul></details>
    </section>`;
  }

  function correctionsHTML() {
    return `<section class="package-corrections" id="package-corrections" aria-labelledby="package-corrections-heading" hidden>
      <h3 id="package-corrections-heading">Wrong entry or refund</h3>
      <ul class="package-change-list" id="package-change-list" hidden></ul>
      <p class="hint" id="package-correction-hint"></p>
      <div class="sales-actions"><button class="btn" type="button" id="package-void">Void wrong entry</button><button class="btn" type="button" id="package-refund">Record refund</button></div>
    </section>`;
  }

  function drawCorrections(item, busy) {
    const { changes = [], remaining, total, sale } = item,
      canClose = can("refunds");
    $("package-corrections").hidden = !canClose && !changes.length;
    const list = $("package-change-list");
    list.hidden = !changes.length;
    list.innerHTML = changes
      .map(
        (change) =>
          `<li><strong>${change.kind === "void" ? "Voided" : `Refunded ${esc(saleAmount(change.amountCents))} · ${esc(paymentMethods[change.paymentMethod])}`}</strong><span>${esc(change.reason)}</span><small>${change.actorName ? `${esc(change.actorName)} · ` : ""}${esc(stamp(change.createdAt))} · ${esc(massages(change.units))} closed</small></li>`,
      )
      .join("");
    const canVoid =
        canClose && (remaining === total || (!sale && remaining > 0)),
      canRefund =
        canClose && Boolean(sale) && remaining > 0 && netSale(item) > 0;
    $("package-void").hidden = !canVoid;
    $("package-refund").hidden = !canRefund;
    $("package-void").disabled = $("package-refund").disabled = busy;
    const hint = $("package-correction-hint");
    hint.hidden = !canClose && !item.voided;
    hint.textContent = item.voided
      ? "This package is closed and stays in the register for the record."
      : canVoid && canRefund
        ? "Void a package entered by mistake. If the client paid and gets money back, record a refund."
        : canVoid
          ? "Void a package entered by mistake."
          : canRefund
            ? "Massages are already used or booked, so this package can only be refunded for the ones that are left."
            : "No massages are left to void or refund.";
  }

  // Money is returned outside the app; this records it and closes what is left.
  function openCorrection(item, kind) {
    const refund = kind === "refund",
      sold = item.sale?.amountCents ?? 0,
      left = netSale(item),
      each = Math.round(sold / item.total),
      suggested = Math.min(left, each * item.remaining);
    showDrawer(
      refund ? "Record refund" : "Void wrong entry",
      `${item.buyerName} · ${packageName(item)}`,
      `<form class="sales-form" id="package-change-form"><fieldset class="sales-form" id="package-change-fields">
      <p class="hint">Package ID · ${esc(item.code)}</p>
      ${
        refund
          ? `<p>This closes the <strong>${esc(massages(item.remaining))}</strong> left. Used and booked massages stay valid.</p>
      <label>Refund amount (RSD)<input type="number" name="amount" min="0.01" max="${left / 100}" step="0.01" inputmode="decimal" value="${suggested % 100 ? (suggested / 100).toFixed(2) : suggested / 100}" required aria-describedby="package-refund-share"></label>
      <p class="hint" id="package-refund-share">${esc(saleAmount(sold))} for ${esc(massages(item.total))} is ${esc(saleAmount(each))} each. ${esc(massages(item.remaining))} left: ${esc(saleAmount(suggested))}.</p>
      <label>Refund paid by<select name="paymentMethod" required>${Object.entries(
        paymentMethods,
      )
        .map(
          ([id, label]) =>
            `<option value="${id}"${item.sale.paymentMethod === id ? " selected" : ""}>${label}</option>`,
        )
        .join("")}</select></label>
      <p class="hint">Return the money outside this application first, then record it here. This does not send a payment.</p>`
          : `<p>${sold ? `Remove this sale of <strong>${esc(saleAmount(sold))}</strong> from sales and close all ${esc(massages(item.remaining))}.` : `Close the ${esc(massages(item.remaining))} left.`}</p>
      <p class="hint">For a package entered twice or by mistake. If the client gets money back, record a refund instead.</p>`
      }
      <label>Reason<textarea name="reason" required minlength="3" maxlength="500" rows="3"></textarea></label>
      <label class="sales-check"><input name="confirmed" type="checkbox" required>${refund ? "I have returned this amount to the client." : "This entry is a mistake and there is no payment to return."}</label>
      </fieldset><p class="error" id="package-change-error" role="alert" hidden></p></form>`,
    );
    $("drawer-footer").innerHTML =
      `<button class="btn" type="button" id="package-change-back">Back</button><button class="btn primary" type="submit" form="package-change-form" id="package-change-save">${refund ? "Record refund" : "Void package"}</button>`;
    const form = $("package-change-form"),
      fields = $("package-change-fields"),
      error = $("package-change-error"),
      save = $("package-change-save"),
      back = $("package-change-back");
    const current = () => isCurrent() && form.isConnected && $("drawer").open;
    const review = () =>
      openForm(packages.find(({ id }) => id === item.id) || item);
    let body = null;
    $("drawer-title").tabIndex = -1;
    $("drawer-title").focus({ preventScroll: true });
    back.onclick = review;
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (fields.disabled && !body) return;
      if (!body) {
        const data = new FormData(form);
        body = {
          kind,
          requestId: crypto.randomUUID(),
          expectedRemaining: item.remaining,
          reason: data.get("reason"),
          confirmed: data.has("confirmed"),
          ...(refund
            ? {
                amountCents: Math.round(Number(data.get("amount")) * 100),
                paymentMethod: data.get("paymentMethod"),
              }
            : {}),
        };
      }
      fields.disabled = save.disabled = back.disabled = true;
      error.hidden = true;
      try {
        const { package: saved } = await api(
          `/packages/${encodeURIComponent(item.id)}/changes`,
          { method: "POST", body },
        );
        if (!isCurrent()) return;
        const open = current();
        rememberPackage(saved);
        if (!open) return;
        review();
        toast(
          refund
            ? "Refund recorded. The remaining massages are closed."
            : "Package voided and removed from sales.",
        );
      } catch (failure) {
        if (!current()) return;
        const retry = uncertain(failure);
        save.disabled = back.disabled = false;
        error.textContent = retry
          ? "Confirmation was interrupted. Retry the same action to see its result without recording it twice."
          : failure.message;
        error.hidden = false;
        error.scrollIntoView({ block: "nearest" });
        if (retry) {
          save.textContent = "Retry same action";
          return;
        }
        body = null;
        if (failure.status === 409) {
          save.textContent = "Refresh package";
          save.type = "button";
          save.onclick = review;
        } else fields.disabled = false;
      }
    };
  }

  function openForm(existing) {
    let pendingIssue = existing ? null : packageRequests.issue;
    const captured = pendingIssue?.body;
    const active = services.filter(
      (service) => service.active || captured?.serviceIds.includes(service.id),
    );
    let buyer = existing
        ? { id: existing.buyerClientId, name: existing.buyerName }
        : pendingIssue?.buyer || null,
      shared = new Map(
        (existing?.shared || pendingIssue?.shared || []).map((entry) => [
          entry.clientId,
          { ...entry },
        ]),
      ),
      detail = null,
      editBase = null,
      editConflicts = {},
      operation = false,
      visitOpen = false,
      starred = captured?.starred === true;
    const endpoint = existing
      ? "/packages/" + encodeURIComponent(existing.id)
      : "/packages";

    showDrawer(
      existing ? packageName(existing) : "Issue massage package",
      existing ? `Package ID · ${existing.code}` : `${TOTAL} massages`,
      `${existing ? `<section class="package-overview" aria-label="Package information"><span class="hint">Package owner</span><strong>${esc(existing.buyerName)}</strong><p class="hint">${servicesFor(existing).map(esc).join(", ")}</p><p id="package-sale-info"></p><p class="package-closed-note" id="package-closed-note" role="status" hidden></p><label>Package name<input id="package-manage-name" name="name" form="package-form" maxlength="100" value="${esc(packageName(existing))}" required disabled></label><div id="package-sharing-conflict" hidden><p class="hint" role="status">Package details changed in another view. Load the current values for the conflicting fields before saving.</p><button class="btn" id="package-sharing-reload" type="button">Load current package details</button></div></section><section data-package-confirmation></section>${checklistHTML()}` : ""}
<form class="sales-form" id="package-form">
<fieldset class="sales-form" id="package-form-fields">
${
  existing
    ? ""
    : `${searchHTML("buyer", "Search client name")}
<p id="package-buyer-selected" aria-live="polite">${buyer ? `Selected: ${esc(buyer.name)}` : "Choose the client the package belongs to."}</p>
<label>Package name<input id="package-sale-name" type="text" name="name" value="${esc(captured?.name ?? "")}" autocomplete="off" maxlength="100" required></label>
<fieldset><legend>Eligible treatment variants</legend>${active.length ? active.map((service) => `<label class="sales-check"><input type="checkbox" name="serviceId" value="${esc(service.id)}"${captured?.serviceIds.includes(service.id) ? " checked" : ""}>${esc(service.name)} · ${esc(service.duration)} min</label>`).join("") : '<p class="hint">Add an active treatment in Treatments before issuing a package.</p>'}</fieldset>
<fieldset><legend>Sale</legend><div class="form-grid"><label>Sale amount (RSD)<input type="number" name="amount" min="0.01" max="1000000" step="0.01" inputmode="decimal" value="${captured ? (captured.amountCents / 100).toFixed(2) : ""}" required></label><label>Payment method<select name="paymentMethod" required><option value="">Choose payment method</option>${Object.entries(
        paymentMethods,
      )
        .map(
          ([id, label]) =>
            `<option value="${id}"${captured?.paymentMethod === id ? " selected" : ""}>${label}</option>`,
        )
        .join("")}</select></label></div></fieldset>`
}
<fieldset><legend>Share with other clients</legend><p class="hint">Each limit is the most that client can use from the same package balance.</p>${searchHTML("share", "Search another client by name")}
<div id="package-shared-list" class="cart-items"></div></fieldset>
</fieldset>${existing ? "" : '<p class="hint" id="package-issue-status" role="status" hidden></p>'}<p id="package-form-error" class="error" role="alert" hidden></p></form>${existing ? correctionsHTML() : ""}`,
    );
    const star = showStar({
      starred: existing ? existing.starred : starred,
      path: existing && endpoint + "/star",
      onChange: (value) => {
        starred = value;
        const saved = packages.find(({ id }) => id === existing?.id);
        if (saved) rememberPackage({ ...saved, starred });
      },
    });
    const form = $("package-form"),
      fields = $("package-form-fields"),
      error = $("package-form-error"),
      nameInput = $("package-manage-name");
    const current = () => isCurrent() && form.isConnected && $("drawer").open;
    const confirmation = existing
      ? mountPackageConfirmation({
          root: $("drawer-content").querySelector(
            "[data-package-confirmation]",
          ),
          api,
          isCurrent: current,
          findBuyer: can("clients"),
        })
      : null;
    $("drawer-footer").innerHTML =
      `<button class="btn" id="package-cancel" type="button">${existing ? "Close" : "Cancel"}</button><button class="btn primary" form="package-form" id="package-save" type="submit"${existing || !active.length ? " disabled" : ""}>${existing ? "Save changes" : "Issue package"}</button>`;
    const save = $("package-save");
    function focusPackage(id) {
      const row = root.querySelector(`[data-package-id="${CSS.escape(id)}"]`);
      (row || $("package-issue")).focus({ preventScroll: true });
    }
    $("package-cancel").onclick = () => {
      closeDrawer();
      if (existing) focusPackage(existing.id);
    };

    function showError(message) {
      error.textContent = message;
      error.hidden = false;
      error.scrollIntoView({ block: "nearest" });
    }

    function drawShared() {
      const list = $("package-shared-list");
      list.innerHTML = shared.size
        ? [...shared.values()]
            .map(
              (person) =>
                `<article><strong>${esc(person.name)}</strong><label>Massage limit for ${esc(person.name)}<select data-package-limit="${esc(person.clientId)}">${Array.from({ length: TOTAL }, (_, index) => `<option${person.limit === index + 1 ? " selected" : ""}>${index + 1}</option>`).join("")}</select></label><button class="btn" type="button" data-package-remove="${esc(person.clientId)}" aria-label="Remove ${esc(person.name)}">Remove</button></article>`,
            )
            .join("")
        : '<p class="hint">Only the package client can use it.</p>';
      list.querySelectorAll("[data-package-limit]").forEach((select) => {
        select.onchange = () => {
          shared.get(select.dataset.packageLimit).limit = Number(select.value);
        };
      });
      list.querySelectorAll("[data-package-remove]").forEach((button) => {
        button.onclick = () => {
          shared.delete(button.dataset.packageRemove);
          drawShared();
          $("package-share-search").focus();
        };
      });
    }

    function showUsageError(message = "") {
      const usageError = $("package-usage-error");
      usageError.textContent = message;
      usageError.hidden = !message;
    }

    function drawChecklist() {
      const item = detail || existing;
      const busy = Boolean(operation);
      const pending = pendingVisits.get(item.id);
      fields.disabled = !detail || detail.voided || operation === "sharing";
      nameInput.disabled = fields.disabled;
      save.disabled =
        !detail ||
        detail.voided ||
        busy ||
        editConflicts.name ||
        editConflicts.grants ||
        Boolean(pending);
      $("package-sharing-reload").disabled = busy;
      $("package-usage-refresh").disabled = busy;
      $("package-balance").textContent =
        `${item.remaining} of ${item.total} massages remaining`;
      $("package-sale-info").textContent = item.sale
        ? `${saleAmount(item.sale.amountCents)} · ${paymentMethods[item.sale.paymentMethod]} · ${dateLabel(item.sale.date)}`
        : "Sale —";
      const closedNote = $("package-closed-note");
      closedNote.hidden = !item.voided && !item.refundedCents;
      closedNote.textContent = item.voided
        ? "Voided as a wrong entry. It does not count in sales and cannot be used."
        : `Refunded ${saleAmount(item.refundedCents ?? 0)}. This sale now counts as ${saleAmount(netSale(item))}.`;
      if (!detail) return;
      drawCorrections(detail, busy || Boolean(pending));
      form.hidden =
        nameInput.parentElement.hidden =
        save.hidden =
          detail.voided === true;

      const uses = item.uses || [];
      const reserved = (use) =>
        use.status === "booked" || use.status === "confirmed";
      // Visits of days closed to the account are only counted: they come first.
      const activeUses = [
        ...Array.from({ length: item.earlierUses || 0 }, () => ({
          earlier: true,
        })),
        ...uses.filter((use) => use.consumesUse),
      ];
      $("package-checklist").hidden = detail.voided && !activeUses.length;
      const releasedUses = uses.filter((use) => !use.consumesUse);
      const remaining = item.remaining > 0;
      const open = activeUses.length + item.remaining;
      const closedLabel = item.voided ? "Voided" : "Refunded";
      const list = $("package-checklist-rows");
      const useDetails = (use) =>
        use.earlier
          ? '<span class="package-use-person">Used on an earlier day</span>'
          : `<span class="package-use-person"><strong>${esc(use.clientName)}</strong><time datetime="${esc(use.date)}">${esc(dateLabel(use.date))}</time></span><span class="package-use-state">${esc(useStates[use.status] || use.status)}</span>`;
      list.innerHTML = Array.from({ length: item.total }, (_, index) => {
        const use = activeUses[index];
        const number = index + 1;
        const actionable =
          !use &&
          index === activeUses.length &&
          remaining &&
          !pending &&
          !visitOpen;
        const manual = use?.source === "manual";
        const label = use?.earlier
          ? `Massage ${number} used on an earlier day`
          : use
            ? `${manual ? "Uncheck manual visit" : useStates[use.status] || "Linked appointment"} for ${use.clientName} on ${dateLabel(use.date)}`
            : actionable
              ? visitLabel
              : `Massage ${number} ${index < open ? "available" : closedLabel.toLowerCase()}`;
        return `<li class="package-use-slot" data-package-use-slot="${number}" data-state="${use ? (reserved(use) ? "reserved" : "used") : index < open ? "available" : "closed"}"><span class="package-use-number" aria-hidden="true">${number}</span><label class="package-usage-check"><input type="checkbox" aria-label="${esc(label)}"${actionable ? ' id="package-record-use"' : ""}${manual ? ` data-package-reverse-use="${esc(use.id)}"` : ""}${use && !reserved(use) ? " checked" : ""}${busy || (!actionable && (!manual || pending)) ? " disabled" : ""}></label>${use ? useDetails(use) : `<span class="package-use-person">${actionable ? `<label for="package-record-use">${visitLabel}</label>` : index < open ? "Available" : closedLabel}</span>`}</li>`;
      }).join("");
      $("package-released").hidden = !releasedUses.length;
      $("package-released-rows").innerHTML = releasedUses
        .map(
          (use) => `<li class="package-released-slot">${useDetails(use)}</li>`,
        )
        .join("");
      const record = $("package-record-use");
      if (record)
        record.onchange = () => {
          if (operation || !current()) return;
          visitOpen = true;
          drawChecklist();
          $("package-use-form").elements.clientId.focus();
        };
      list
        .querySelectorAll("[data-package-reverse-use]")
        .forEach((checkbox) => {
          checkbox.onchange = () => {
            checkbox.checked = true;
            void writeVisit(null, checkbox.dataset.packageReverseUse);
          };
        });

      const visit = $("package-use-form");
      visit.hidden = !visitOpen && !pending;
      const eligible = [
        { clientId: item.buyerClientId, name: item.buyerName },
        ...item.shared.filter(({ used, limit }) => (used || 0) < limit),
      ];
      if (
        pending &&
        !eligible.some((person) => person.clientId === pending.body.clientId)
      )
        eligible.push({
          clientId: pending.body.clientId,
          name: pending.clientName,
        });
      const selected =
        pending?.body.clientId ||
        visit.elements.clientId.value ||
        (eligible.length === 1 ? item.buyerClientId : "");
      visit.elements.clientId.innerHTML = `<option value="">Choose client</option>${eligible.map((person) => `<option value="${esc(person.clientId)}"${person.clientId === selected ? " selected" : ""}>${esc(person.name)}</option>`).join("")}`;
      if (anyDay) {
        visit.elements.date.max = today();
        if (pending) visit.elements.date.value = pending.body.date;
      }
      $("package-use-fields").disabled = busy || Boolean(pending);
      $("package-use-submit").disabled = busy || (!pending && !remaining);
      $("package-use-submit").textContent = pending
        ? "Retry visit"
        : "Check off visit";
      $("package-use-cancel").disabled = busy || Boolean(pending);
    }

    function applyDetails(item, useCurrent = false) {
      detail = item;
      const name = packageName(item);
      const grants = grantsFingerprint(item.shared);
      const draftName = nameInput.value;
      const draftGrants = grantsFingerprint(shared.values());
      const nameDirty =
        editBase !== null &&
        draftName !== editBase.name &&
        !(useCurrent && editConflicts.name);
      const grantsDirty =
        editBase !== null &&
        draftGrants !== editBase.grants &&
        !(useCurrent && editConflicts.grants);
      const nameConflict =
        nameDirty && name !== editBase.name && name !== draftName.trim();
      const grantsConflict =
        grantsDirty && grants !== editBase.grants && grants !== draftGrants;
      editConflicts = { name: nameConflict, grants: grantsConflict };
      $("package-sharing-conflict").hidden = !nameConflict && !grantsConflict;
      if (!nameDirty) nameInput.value = name;
      if (!grantsDirty) {
        shared = new Map(
          item.shared.map((entry) => [entry.clientId, { ...entry }]),
        );
        drawShared();
      }
      editBase = {
        version: item.version,
        name: nameConflict ? editBase.name : name,
        grants: grantsConflict ? editBase.grants : grants,
      };
      $("drawer-title").textContent = name;
      star?.set(item.starred);
      confirmation.update(item);
    }

    async function loadDetails() {
      if (!current() || operation) return;
      const status = $("package-usage-status");
      operation = "loading";
      showUsageError();
      status.textContent = "Loading checklist…";
      drawChecklist();
      try {
        const pending = pendingVisits.get(existing.id);
        if (pending?.action) await pending.action.catch(() => {});
        if (!current()) return;
        const { package: item } = await api(endpoint);
        if (!current()) return;
        applyDetails(item);
        rememberPackage(item);
        status.textContent = pendingVisits.has(existing.id)
          ? "Retry the same visit to confirm whether it was saved."
          : "";
      } catch (failure) {
        if (!current()) return;
        status.textContent = "";
        showUsageError(failure.message);
      } finally {
        if (current()) {
          operation = false;
          drawChecklist();
        }
      }
    }

    async function writeVisit(pending, reversal) {
      if (!current() || operation || !detail) return;
      const status = $("package-usage-status");
      operation = "usage";
      showUsageError();
      status.textContent = reversal ? "Unchecking visit…" : "Recording visit…";
      if (pending) pendingVisits.set(existing.id, pending);
      drawChecklist();
      let completed = false;
      try {
        const action = reversal
          ? api(`${endpoint}/uses/${encodeURIComponent(reversal)}`, {
              method: "DELETE",
            })
          : api(`${endpoint}/uses`, { method: "POST", body: pending.body });
        if (pending) pending.action = action;
        const { package: item } = await action;
        if (pending) pendingVisits.delete(existing.id);
        if (!isCurrent()) return;
        rememberPackage(item);
        if (!current()) return;
        applyDetails(item);
        if (pending) {
          visitOpen = false;
          $("package-use-form").reset();
        }
        status.textContent = reversal
          ? "Manual visit unchecked."
          : "Manual visit recorded.";
        completed = true;
      } catch (failure) {
        const retry = pending && uncertain(failure);
        if (pending && !retry) pendingVisits.delete(existing.id);
        if (!current()) return;
        status.textContent = "";
        showUsageError(
          retry
            ? `${failure.message} Retry the same visit to confirm whether it was saved.`
            : failure.message,
        );
      } finally {
        if (pending) pending.action = null;
        if (current()) {
          operation = false;
          drawChecklist();
          if (completed) {
            $("package-use-heading").focus({ preventScroll: true });
            $("package-checklist").scrollIntoView({ block: "start" });
          } else if (reversal) {
            $("package-checklist-rows")
              .querySelector(
                `[data-package-reverse-use="${CSS.escape(reversal)}"]`,
              )
              ?.focus({ preventScroll: true });
          }
        }
      }
    }

    function wireSearch(kind, allowed, select) {
      const input = $("package-" + kind + "-search"),
        results = $("package-" + kind + "-results"),
        status = $("package-" + kind + "-status");
      let sequence = 0;
      input.onkeydown = (event) => {
        if (event.key === "Enter") event.preventDefault();
      };
      input.oninput = async () => {
        const version = ++sequence,
          search = input.value.trim();
        results.replaceChildren();
        status.textContent = search ? "Searching clients…" : "";
        if (!search) return;
        try {
          const { clients } = await api(
            "/clients?q=" + encodeURIComponent(search),
          );
          if (!current() || version !== sequence || fields.disabled) return;
          const choices = clients.filter(allowed);
          status.textContent = choices.length
            ? "Choose a matching client."
            : `No matching clients to select.${starredOnly ? ` ${closedClientsHintBeside(can)}` : ""}`;
          for (const client of choices) {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "btn";
            button.dataset.packageClient = client.id;
            button.textContent =
              client.name +
              (client.phone
                ? ` · ${client.phone}`
                : client.email
                  ? ` · ${client.email}`
                  : "");
            button.onclick = () => {
              if (!allowed(client)) return;
              select(client);
              input.value = "";
              input.focus();
              results.replaceChildren();
              status.textContent = "";
              error.hidden = true;
            };
            results.append(button);
          }
        } catch (failure) {
          if (current() && version === sequence && !fields.disabled)
            status.textContent = failure.message;
        }
      };
    }

    if (!existing)
      wireSearch(
        "buyer",
        (client) => !shared.has(client.id),
        (client) => {
          buyer = client;
          $("package-buyer-selected").textContent = "Selected: " + client.name;
        },
      );
    wireSearch(
      "share",
      (client) => client.id !== buyer?.id && !shared.has(client.id),
      (client) => {
        shared.set(client.id, {
          clientId: client.id,
          name: client.name,
          limit: 1,
        });
        drawShared();
      },
    );
    drawShared();

    if (existing) {
      const visit = $("package-use-form");
      $("package-usage-refresh").onclick = () => void loadDetails();
      $("package-void").onclick = () => {
        if (current() && detail && !operation) openCorrection(detail, "void");
      };
      $("package-refund").onclick = () => {
        if (current() && detail && !operation) openCorrection(detail, "refund");
      };
      $("package-sharing-reload").onclick = () => {
        if (!current() || operation || !detail) return;
        applyDetails(detail, true);
        error.hidden = true;
        drawChecklist();
        nameInput.focus();
      };
      $("package-use-cancel").onclick = () => {
        if (operation || pendingVisits.has(existing.id)) return;
        visitOpen = false;
        visit.reset();
        showUsageError();
        drawChecklist();
        $("package-record-use")?.focus({ preventScroll: true });
      };
      visit.onsubmit = (event) => {
        event.preventDefault();
        if (!current() || operation || !detail) return;
        const pending = pendingVisits.get(existing.id);
        if (pending) {
          void writeVisit(pending);
          return;
        }
        const { clientId } = visit.elements,
          date = anyDay ? visit.elements.date.value : today();
        if (!clientId.value || !date || date > today()) {
          showUsageError(
            "Choose the client and a visit date today or earlier.",
          );
          return;
        }
        void writeVisit({
          body: {
            requestId: crypto.randomUUID(),
            clientId: clientId.value,
            date,
          },
          clientName: clientId.selectedOptions[0].textContent,
        });
      };
      void loadDetails();
    }

    if (!existing) {
      const status = $("package-issue-status");
      function issueControls() {
        fields.disabled = $("drawer-star").disabled = Boolean(pendingIssue);
        save.disabled =
          Boolean(pendingIssue?.action) ||
          (!pendingIssue && !services.some((service) => service.active));
        save.textContent = pendingIssue?.action
          ? "Issuing…"
          : pendingIssue
            ? "Retry issuance"
            : "Issue package";
        status.hidden = !pendingIssue;
        status.textContent = pendingIssue?.action
          ? "Waiting for this package sale to finish…"
          : pendingIssue
            ? "The sale result is pending. Retry with these same sale details."
            : "";
      }
      async function settleIssue(action) {
        issueLabel();
        issueControls();
        try {
          const saved = await action;
          if (!isCurrent()) return;
          const close = current();
          if (close) {
            closeDrawer();
          }
          rememberPackage(saved);
          if (close) {
            focusPackage(saved.id);
            toast("Massage package issued.");
          }
        } catch (failure) {
          issueLabel();
          if (!current()) return;
          if (!uncertain(failure)) pendingIssue = null;
          showError(failure.message);
          issueControls();
        }
      }
      form.onsubmit = (event) => {
        event.preventDefault();
        if (!current() || save.disabled || pendingIssue?.action) return;
        error.hidden = true;
        if (!pendingIssue) {
          const formData = new FormData(form),
            serviceIds = formData.getAll("serviceId"),
            name = formData.get("name").trim();
          if (!buyer || !serviceIds.length) {
            showError(
              "Choose the package client and at least one eligible treatment variant.",
            );
            return;
          }
          if (!name) {
            showError("Enter a package name.");
            $("package-sale-name").focus();
            return;
          }
          pendingIssue = packageRequests.issue = {
            body: {
              name,
              buyerClientId: buyer.id,
              serviceIds,
              shared: grantsFor(shared.values()),
              requestId: crypto.randomUUID(),
              amountCents: Math.round(Number(formData.get("amount")) * 100),
              paymentMethod: formData.get("paymentMethod"),
              ...(starred && { starred }),
            },
            buyer: { id: buyer.id, name: buyer.name },
            shared: [...shared.values()].map((client) => ({ ...client })),
            action: null,
          };
        }
        const pending = pendingIssue;
        pending.action = api(endpoint, { method: "POST", body: pending.body })
          .then(
            ({ package: item }) => {
              if (packageRequests.issue === pending)
                packageRequests.issue = null;
              return item;
            },
            (failure) => {
              if (!uncertain(failure) && packageRequests.issue === pending)
                packageRequests.issue = null;
              throw failure;
            },
          )
          .finally(() => {
            pending.action = null;
          });
        void settleIssue(pending.action);
      };
      if (pendingIssue?.action) void settleIssue(pendingIssue.action);
      else issueControls();
      return;
    }

    form.onsubmit = async (event) => {
      event.preventDefault();
      if (!current() || save.disabled) return;
      error.hidden = true;
      const name = nameInput.value.trim();
      if (!name) {
        nameInput.setCustomValidity("Enter a package name.");
        nameInput.reportValidity();
        nameInput.setCustomValidity("");
        nameInput.focus();
        return;
      }
      const grants = grantsFor(shared.values());
      const body = { version: editBase.version };
      if (name !== editBase.name) body.name = name;
      if (grantsFingerprint(grants) !== editBase.grants) body.shared = grants;
      if (!Object.hasOwn(body, "name") && !Object.hasOwn(body, "shared")) {
        closeDrawer();
        focusPackage(existing.id);
        toast("No package changes to save.");
        return;
      }
      operation = "sharing";
      drawChecklist();
      save.textContent = "Saving…";
      let stale = false;
      try {
        const { package: saved } = await api(endpoint, { method: "PUT", body });
        if (!isCurrent()) return;
        const close = current();
        if (close) closeDrawer();
        rememberPackage(saved);
        if (close) {
          focusPackage(saved.id);
          toast("Package changes saved.");
        }
      } catch (failure) {
        if (current()) {
          stale = failure.status === 409;
          showError(failure.message);
        }
      } finally {
        if (current()) {
          operation = false;
          save.textContent = "Save changes";
          drawChecklist();
          if (stale) void loadDetails();
        }
      }
    };
  }
}
