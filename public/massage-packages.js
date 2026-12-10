import { mountPackageConfirmation } from "./package-confirmation.js";

const TOTAL = 10;
const DEFAULT_NAME = "10-massage package";
const packageName = (item) => item.name || DEFAULT_NAME;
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
const paymentMethods = {
  cash: "Cash",
  card: "Card",
  bank_transfer: "Bank transfer",
  other: "Other",
};
const useStates = {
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
const saleAmount = (cents) =>
  (cents % 100 ? minorRsd : rsd).format(cents / 100);
const grantsFor = (people) =>
  Array.from(people, ({ clientId, limit }) => ({ clientId, limit }));
const grantsFingerprint = (people) =>
  JSON.stringify(
    grantsFor(people).sort((a, b) => a.clientId.localeCompare(b.clientId)),
  );
const uncertain = (error) => !error.status || error.status >= 500;

export function renderMassagePackages({
  root,
  api,
  esc,
  today,
  isCurrent,
  showDrawer,
  closeDrawer,
  toast,
  openVouchers,
  packageRequests = { issue: null, visits: new Map() },
}) {
  const $ = (id) => document.getElementById(id);
  let packages = [],
    services = [],
    loadVersion = 0;
  const pendingVisits = packageRequests.visits;

  root.innerHTML = `<div class="sales-heading"><div><p class="eyebrow">Sales</p><h2>Massage packages</h2></div><div class="sales-actions"><button class="btn" type="button" id="package-back-vouchers">Gift vouchers</button><button class="btn primary" type="button" id="package-issue" disabled>Issue package</button></div></div>
<div class="toolbar package-register-toolbar"><label>Find package<input type="search" id="package-filter" placeholder="Client, package name or ID" maxlength="100"></label><button type="button" class="btn" id="package-refresh">Refresh</button></div>
<p class="hint" role="status" id="package-count"></p><p class="hint" id="package-sales-total" hidden></p><p class="error" role="alert" id="package-list-error" hidden></p><div id="package-register"></div>`;
  $("package-back-vouchers").onclick = openVouchers;
  $("package-issue").onclick = () => openForm();
  $("package-filter").oninput = drawRegister;
  $("package-refresh").onclick = () => void load();
  issueLabel();
  void load();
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
    const sales = found.filter((item) => item.sale),
      salesTotal = $("package-sales-total");
    salesTotal.hidden = !found.length;
    salesTotal.textContent = sales.length
      ? `Recorded package sales: ${saleAmount(sales.reduce((sum, item) => sum + item.sale.amountCents, 0))} across ${sales.length} of ${found.length} shown.`
      : "No sale amounts recorded for the packages shown.";
    $("package-register").innerHTML = found.length
      ? `<ul class="package-register-list" aria-label="Massage packages">${found
          .map(
            (item) =>
              `<li><button class="package-register-row" type="button" data-package-id="${esc(item.id)}" aria-label="Manage package ${esc(item.code)} for ${esc(item.buyerName)} · ${esc(packageName(item))} · ${esc(item.remaining)} of ${esc(item.total)} massages remaining">
                <span class="package-row-identity"><strong>${esc(item.buyerName)}</strong><span data-package-title>${esc(packageName(item))}</span><span class="package-row-id">ID <span>${esc(item.code)}</span></span></span>
                <span class="package-row-details"><span>${servicesFor(item).map(esc).join(" · ")}</span>${item.shared.length ? `<span>Shared with ${item.shared.map((person) => `${esc(person.name)} · up to ${esc(person.limit)}`).join(", ")}</span>` : ""}<span class="package-row-payment">${item.sale ? `${esc(saleAmount(item.sale.amountCents))} · ${esc(paymentMethods[item.sale.paymentMethod])}` : "Sale —"}</span></span>
                <span class="package-row-balance${item.remaining === 0 ? " is-depleted" : ""}"><strong>${esc(item.remaining)} of ${esc(item.total)}</strong><span>${item.remaining === 0 ? "Depleted" : "Remaining"}</span></span><span class="package-row-chevron" aria-hidden="true"></span>
              </button></li>`,
          )
          .join("")}</ul>`
      : `<div class="empty"><h3>${search ? "No matching packages" : "No packages issued"}</h3></div>`;
    $("package-register")
      .querySelectorAll("[data-package-id]")
      .forEach((button) => {
        button.onclick = () =>
          openForm(
            packages.find((item) => item.id === button.dataset.packageId),
          );
      });
  }

  function rememberPackage({ uses, ...item }) {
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
      <p class="hint">Linked bookings appear automatically. Use a manual entry for a visit outside those bookings.</p>
      <p class="error" id="package-usage-error" role="alert" hidden></p>
      <p class="hint" id="package-usage-status" role="status"></p>
      <form class="sales-form package-manual-form" id="package-use-form" hidden>
        <fieldset id="package-use-fields"><legend>Record manual visit</legend><div class="form-grid">
        <label>Client who used the massage<select name="clientId" required></select></label>
        <label>Visit date<input type="date" name="date" max="${esc(today())}" required></label></div></fieldset>
        <div class="sales-actions"><button class="btn primary" type="submit" id="package-use-submit">Check off visit</button><button class="btn" type="button" id="package-use-cancel">Cancel entry</button></div>
      </form>
      <ol class="package-use-list" id="package-checklist-rows"></ol>
      <details id="package-released" hidden><summary>Released entries</summary><ul class="package-use-list" id="package-released-rows"></ul></details>
    </section>`;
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
      visitOpen = false;
    const endpoint = existing
      ? "/packages/" + encodeURIComponent(existing.id)
      : "/packages";

    showDrawer(
      existing ? packageName(existing) : "Issue massage package",
      existing ? `Package ID · ${existing.code}` : `${TOTAL} massages`,
      `${existing ? `<section class="package-overview" aria-label="Package information"><span class="hint">Package owner</span><strong>${esc(existing.buyerName)}</strong><p class="hint">${servicesFor(existing).map(esc).join(", ")}</p><p id="package-sale-info"></p><label>Package name<input id="package-manage-name" name="name" form="package-form" maxlength="100" value="${esc(packageName(existing))}" required disabled></label><div id="package-sharing-conflict" hidden><p class="hint" role="status">Package details changed in another view. Load the current values for the conflicting fields before saving.</p><button class="btn" id="package-sharing-reload" type="button">Load current package details</button></div></section><section data-package-confirmation></section>${checklistHTML()}` : ""}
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
</fieldset>${existing ? "" : '<p class="hint" id="package-issue-status" role="status" hidden></p>'}<p id="package-form-error" class="error" role="alert" hidden></p></form>`,
    );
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
      fields.disabled = !detail || operation === "sharing";
      nameInput.disabled = fields.disabled;
      save.disabled =
        !detail ||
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
      if (!detail) return;

      const uses = item.uses || [];
      const reserved = (use) =>
        use.status === "booked" || use.status === "confirmed";
      const activeUses = uses.filter((use) => use.consumesUse);
      const releasedUses = uses.filter((use) => !use.consumesUse);
      const remaining = item.remaining > 0;
      const list = $("package-checklist-rows");
      const useDetails = (use) =>
        `<span class="package-use-person"><strong>${esc(use.clientName)}</strong><time datetime="${esc(use.date)}">${esc(dateLabel(use.date))}</time></span><span class="package-use-state">${esc(useStates[use.status] || use.status)}</span>`;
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
        const label = use
          ? `${manual ? "Uncheck manual visit" : useStates[use.status] || "Linked appointment"} for ${use.clientName} on ${dateLabel(use.date)}`
          : actionable
            ? "Record manual visit"
            : `Massage ${number} available`;
        return `<li class="package-use-slot" data-package-use-slot="${number}" data-state="${use ? (reserved(use) ? "reserved" : "used") : "available"}"><span class="package-use-number" aria-hidden="true">${number}</span><label class="package-usage-check"><input type="checkbox" aria-label="${esc(label)}"${actionable ? ' id="package-record-use"' : ""}${manual ? ` data-package-reverse-use="${esc(use.id)}"` : ""}${use && !reserved(use) ? " checked" : ""}${busy || (!actionable && (!manual || pending)) ? " disabled" : ""}></label>${use ? useDetails(use) : `<span class="package-use-person">${actionable ? '<label for="package-record-use">Record manual visit</label>' : "Available"}</span>`}</li>`;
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
      visit.elements.date.max = today();
      if (pending) visit.elements.date.value = pending.body.date;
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
            : "No matching clients to select.";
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
        const { clientId, date } = visit.elements;
        if (!clientId.value || !date.value || date.value > today()) {
          showUsageError(
            "Choose the client and a visit date today or earlier.",
          );
          return;
        }
        void writeVisit({
          body: {
            requestId: crypto.randomUUID(),
            clientId: clientId.value,
            date: date.value,
          },
          clientName: clientId.selectedOptions[0].textContent,
        });
      };
      void loadDetails();
    }

    if (!existing) {
      const status = $("package-issue-status");
      function issueControls() {
        fields.disabled = Boolean(pendingIssue);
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
