const TOTAL = 10;

export function renderMassagePackages({
  root,
  api,
  esc,
  isCurrent,
  showDrawer,
  closeDrawer,
  toast,
  openVouchers,
}) {
  const $ = (id) => document.getElementById(id);
  let packages = [],
    services = [],
    loadVersion = 0;

  root.innerHTML = `<div class="sales-heading"><div><p class="eyebrow">Sales</p><h2>Massage packages</h2></div><div class="sales-actions"><button class="btn" type="button" id="package-back-vouchers">Gift vouchers</button><button class="btn primary" type="button" id="package-issue" disabled>Issue package</button></div></div>
<div class="toolbar"><label>Find package<input type="search" id="package-filter" placeholder="Code or client name" maxlength="100"></label><button type="button" class="btn" id="package-refresh">Refresh</button></div>
<p class="hint" role="status" id="package-count"></p><p class="error" role="alert" id="package-list-error" hidden></p><div class="table-wrap" id="package-register"></div>`;
  $("package-back-vouchers").onclick = openVouchers;
  $("package-issue").onclick = () => openForm();
  $("package-filter").oninput = drawRegister;
  $("package-refresh").onclick = () => void load();
  void load();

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
    const search = $("package-filter").value.trim().toLocaleLowerCase();
    const found = packages.filter((item) =>
      [
        item.code,
        item.buyerName,
        ...item.shared.map((person) => person.name),
      ].some((value) =>
        String(value || "")
          .toLocaleLowerCase()
          .includes(search),
      ),
    );
    $("package-count").textContent =
      `${found.length} ${found.length === 1 ? "package" : "packages"}`;
    $("package-register").innerHTML = found.length
      ? `<table class="data-table"><thead><tr><th scope="col">Package code</th><th scope="col">Client</th><th scope="col">Treatments</th><th scope="col">Remaining</th><th scope="col">Shared with</th></tr></thead><tbody>${found
          .map(
            (item) =>
              `<tr><td><button class="btn link" type="button" data-package-id="${esc(item.id)}" aria-label="Manage package ${esc(item.code)}">${esc(item.code)}</button></td><td>${esc(item.buyerName)}</td><td>${servicesFor(
                item,
              )
                .map((name) => `<div>${esc(name)}</div>`)
                .join(
                  "",
                )}</td><td>${esc(item.remaining)} of ${esc(item.total)}${item.remaining === 0 ? " · Depleted" : ""}</td><td>${item.shared.map((person) => `<div>${esc(person.name)} · up to ${esc(person.limit)}</div>`).join("") || "—"}</td></tr>`,
          )
          .join("")}</tbody></table>`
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

  function openForm(existing) {
    const active = services.filter((service) => service.active);
    let buyer = existing
        ? { id: existing.buyerClientId, name: existing.buyerName }
        : null,
      shared = new Map(
        existing?.shared.map((entry) => [entry.clientId, { ...entry }]),
      ),
      requestId = existing ? null : crypto.randomUUID(),
      pendingIssue = null;

    showDrawer(
      existing ? "Manage package" : "Issue massage package",
      existing ? existing.code : `${TOTAL} massages`,
      `<form class="sales-form" id="package-form">
<fieldset class="sales-form" id="package-form-fields">
${
  existing
    ? `<p><strong>${esc(buyer.name)}</strong> · ${esc(existing.remaining)} of ${esc(existing.total)} massages remaining</p><p class="hint">${servicesFor(existing).map(esc).join(", ")}</p>`
    : `${searchHTML("buyer", "Search client name")}
<p id="package-buyer-selected" aria-live="polite">Choose the client the package belongs to.</p>
<fieldset><legend>Eligible treatment variants</legend>${active.length ? active.map((service) => `<label class="sales-check"><input type="checkbox" name="serviceId" value="${esc(service.id)}">${esc(service.name)} · ${esc(service.duration)} min</label>`).join("") : '<p class="hint">Add an active treatment in Treatments before issuing a package.</p>'}</fieldset>`
}
<fieldset><legend>Share with other clients</legend><p class="hint">Each limit is the most that client can use from the same package balance.</p>${searchHTML("share", "Search another client by name")}
<div id="package-shared-list" class="cart-items"></div></fieldset>
</fieldset><p id="package-form-error" class="error" role="alert" hidden></p></form>`,
    );
    const form = $("package-form"),
      fields = $("package-form-fields"),
      error = $("package-form-error");
    const current = () => isCurrent() && form.isConnected && $("drawer").open;
    $("drawer-footer").innerHTML =
      `<button class="btn" id="package-cancel" type="button">Cancel</button><button class="btn primary" form="package-form" id="package-save" type="submit"${!existing && !active.length ? " disabled" : ""}>${existing ? "Save sharing" : "Issue package"}</button>`;
    const save = $("package-save");
    $("package-cancel").onclick = closeDrawer;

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

    form.onsubmit = async (event) => {
      event.preventDefault();
      if (!current() || save.disabled) return;
      error.hidden = true;
      const grants = [...shared.values()].map(({ clientId, limit }) => ({
        clientId,
        limit,
      }));
      const serviceIds =
        pendingIssue?.serviceIds || new FormData(form).getAll("serviceId");
      if (!existing && (!buyer || !serviceIds.length)) {
        showError(
          "Choose the package client and at least one eligible treatment variant.",
        );
        return;
      }

      const body = existing
        ? { shared: grants, version: existing.version }
        : (pendingIssue ||= {
            buyerClientId: buyer.id,
            serviceIds,
            shared: grants,
            requestId,
          });
      fields.disabled = true;
      save.disabled = true;
      save.textContent = existing ? "Saving…" : "Issuing…";
      try {
        const { package: saved } = await api(
          existing
            ? "/packages/" + encodeURIComponent(existing.id)
            : "/packages",
          { method: existing ? "PUT" : "POST", body },
        );
        if (!isCurrent()) return;
        const close = current();
        loadVersion++;
        packages = [saved, ...packages.filter((item) => item.id !== saved.id)];
        if (!existing && close) $("package-filter").value = "";
        $("package-list-error").hidden = true;
        if (close) closeDrawer();
        drawRegister();
        if (close) {
          const item = root.querySelector(
            `[data-package-id="${CSS.escape(saved.id)}"]`,
          );
          (item || $("package-issue")).focus({ preventScroll: true });
        }
        toast(existing ? "Package sharing saved." : "Massage package issued.");
      } catch (failure) {
        if (!current()) return;
        const uncertain =
          !existing && (!failure.status || failure.status >= 500);
        if (!uncertain) {
          fields.disabled = false;
          pendingIssue = null;
          if (!existing) requestId = crypto.randomUUID();
        }
        showError(
          uncertain
            ? `${failure.message} Retry this issuance with the same details.`
            : failure.message,
        );
      } finally {
        if (current()) {
          save.disabled = false;
          save.textContent = existing
            ? "Save sharing"
            : pendingIssue
              ? "Retry issuance"
              : "Issue package";
        }
      }
    };
  }
}
