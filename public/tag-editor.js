const scopes = ["client", "appointment"];
const titles = { client: "Client", appointment: "Appointment" };
const normalize = (value) =>
  value.trim().replace(/\s+/gu, " ").normalize("NFC");
const key = (label) => normalize(label).toLowerCase().normalize("NFC");
const tagMap = (labels) => new Map(labels.map((label) => [key(label), label]));
const inlineClient = Symbol("inline client");

function tagsFor(data, scope) {
  const tags = data[`${scope}Tags`];
  if (!Array.isArray(tags) || tags.some((label) => typeof label !== "string"))
    throw new Error("Tags could not be loaded. Try again.");
  return tags;
}

function chips(list, labels, remove) {
  const doc = list.ownerDocument;
  list.replaceChildren();
  for (const label of labels) {
    const chip = doc.createElement("li");
    chip.className = "tag-chip";
    const text = doc.createElement("span");
    text.textContent = label;
    chip.append(text);
    if (remove) {
      const button = doc.createElement("button");
      button.type = "button";
      button.textContent = "×";
      button.dataset.removeTag = label;
      button.setAttribute("aria-label", `Remove ${label} tag`);
      button.onclick = () => remove(label);
      chip.append(button);
    }
    list.append(chip);
  }
}

export function loadAppointmentTags(api, appointmentId, clientId) {
  const params = new URLSearchParams({ appointmentId });
  if (clientId) params.set("clientId", clientId);
  return api("/tags?" + params);
}

export function renderTagSummary(root, data, prefix) {
  const groups = scopes.map((scope) => [scope, tagsFor(data, scope)]);
  root.replaceChildren();
  for (const [scope, labels] of groups) {
    if (!labels.length) continue;
    const group = root.ownerDocument.createElement("div");
    group.className = "tag-group";
    if (prefix) group.id = `${prefix}-${scope}-tags`;
    group.innerHTML = `<h4>${titles[scope]} tags</h4><ul class="tag-list tag-list-${scope}"></ul>`;
    chips(group.querySelector("ul"), labels);
    root.append(group);
  }
}

export function mountTagSummary({
  root,
  api,
  clientId,
  appointmentId,
  isCurrent,
}) {
  root.className = "tag-groups tag-summary";
  let version = 0;
  const current = (request) =>
    request === version && root.isConnected && isCurrent();
  async function load() {
    const request = ++version;
    root.innerHTML = '<p class="hint" role="status">Loading tags…</p>';
    try {
      const data = await loadAppointmentTags(api, appointmentId, clientId);
      if (!current(request)) return;
      renderTagSummary(root, data, "summary");
    } catch {
      if (!current(request)) return;
      root.innerHTML =
        '<p class="hint" role="status">Tags could not be loaded.</p><button class="btn" type="button" id="summary-tags-retry">Retry tags</button>';
      root.querySelector("button").onclick = () => void load();
    }
  }
  void load();
}

export function mountTagEditor({
  root,
  addButton,
  prefix,
  api,
  isCurrent,
  isBusy = () => false,
  clientId = null,
  appointmentId = null,
  booking = false,
  open = false,
  onProfileChange = () => {},
}) {
  root.className = "tag-groups";
  const names = booking ? scopes : ["client"],
    doc = root.ownerDocument;
  root.innerHTML = `${names.map((scope) => `<div class="tag-group" id="${prefix}-${scope}-tags"><h4>${titles[scope]} tags</h4><ul class="tag-list tag-list-${scope}"></ul><p class="hint" role="status"></p><button class="btn tag-retry" type="button" id="${prefix}-${scope}-tags-retry" hidden>Retry ${scope} tags</button></div>`).join("")}
    ${booking ? `<p class="hint" id="${prefix}-tag-client-change" role="status" hidden></p>` : ""}
    ${
      addButton
        ? `<div class="tag-picker" id="${prefix}-tag-picker" hidden>
      <div class="tag-picker-fields">${booking ? `<label>Tag scope<select id="${prefix}-tag-scope"><option value="client">Client</option><option value="appointment">Appointment</option></select></label>` : ""}<label>Tag name<input type="text" id="${prefix}-tag-name" maxlength="80" autocomplete="off"></label></div>
      <p class="hint" id="${prefix}-tag-suggestion-status" role="status" hidden></p><div class="tag-suggestions" id="${prefix}-tag-suggestions"></div>
      <div class="tag-picker-actions"><button class="btn primary" id="${prefix}-tag-submit" type="button">Add</button><button class="btn" id="${prefix}-tag-cancel" type="button">Cancel</button></div>
    </div><p class="error" id="${prefix}-tag-error" role="alert" hidden></p>`
        : ""
    }`;

  const $ = (id) => doc.getElementById(`${prefix}-${id}`),
    current = () => root.isConnected && isCurrent();
  const groups = Object.fromEntries(
    names.map((scope) => [
      scope,
      {
        root: $(`${scope}-tags`),
        target: null,
        state: "disabled",
        version: 0,
        base: new Map(),
        labels: new Map(),
      },
    ]),
  );
  const picker = $("tag-picker"),
    selector = $("tag-scope"),
    input = $("tag-name"),
    submit = $("tag-submit"),
    error = $("tag-error"),
    notice = $("tag-client-change"),
    suggestions = $("tag-suggestions"),
    suggestionStatus = $("tag-suggestion-status");
  let suggestionVersion = 0,
    suggestionTimer,
    focusWhenReady = false,
    writing = false;
  const scopeSelected = () => selector?.value || "client";

  function differences(group) {
    const add = [...group.labels]
        .filter(([value]) => !group.base.has(value))
        .map(([, label]) => label),
      remove = [...group.base]
        .filter(([value]) => !group.labels.has(value))
        .map(([, label]) => label);
    return add.length || remove.length ? { add, remove } : null;
  }

  function draw(scope) {
    const group = groups[scope],
      status = group.root.querySelector("p"),
      retry = group.root.querySelector("button.tag-retry"),
      list = group.root.querySelector("ul");
    group.root.hidden = group.state === "disabled";
    status.textContent =
      group.state === "failed"
        ? "Tags could not be loaded."
        : group.state === "loading"
          ? "Loading tags…"
          : group.labels.size
            ? ""
            : "No tags yet.";
    status.hidden = group.root.hidden || !status.textContent;
    retry.hidden = group.state !== "failed";
    retry.onclick = () => void load(scope);
    chips(
      list,
      group.labels.values(),
      addButton && !writing && group.state === "ready"
        ? (label) => void update(scope, null, label)
        : null,
    );
    if (!picker) return;
    if (selector) {
      selector.options[0].disabled = groups.client.state === "disabled";
      if (selector.selectedOptions[0]?.disabled) selector.value = "appointment";
    }
    const available = groups[scopeSelected()].state === "ready";
    submit.disabled = writing || !available;
    input.disabled = writing || !available;
    addButton.disabled = writing;
  }

  async function load(scope) {
    const group = groups[scope],
      version = ++group.version;
    const target = group.target;
    group.state = "loading";
    draw(scope);
    try {
      const data = await api(
        "/tags?" + new URLSearchParams({ [`${scope}Id`]: target }),
      );
      if (!current() || version !== group.version) return;
      group.base = tagMap(tagsFor(data, scope));
      group.labels = new Map(group.base);
      group.state = "ready";
    } catch {
      if (!current() || version !== group.version) return;
      group.state = "failed";
    }
    draw(scope);
    if (picker && !picker.hidden && scopeSelected() === scope) {
      scheduleSuggestions(false);
      if (
        focusWhenReady &&
        !input.disabled &&
        doc.activeElement === (selector || addButton)
      )
        input.focus();
      focusWhenReady = false;
    }
  }

  function setClient({ id = null, newClient = false } = {}) {
    const group = groups.client,
      target = id || (newClient ? inlineClient : null);
    if (target === group.target) {
      draw("client");
      return;
    }
    if (notice && differences(group)) {
      notice.textContent =
        "Unsaved client tags were cleared when the client changed.";
      notice.hidden = false;
    }
    const editingClient =
      picker && !picker.hidden && scopeSelected() === "client";
    group.version++;
    group.target = target;
    group.base = new Map();
    group.labels = new Map();
    group.state = target ? "ready" : "disabled";
    if (editingClient) {
      input.value = "";
      error.hidden = true;
    }
    if (id) void load("client");
    else draw("client");
    if (editingClient) scheduleSuggestions(false);
  }

  function showError(message) {
    error.textContent = message;
    error.hidden = false;
  }

  function closePicker() {
    if (!picker) return;
    picker.hidden = true;
    addButton.setAttribute("aria-expanded", "false");
    clearTimeout(suggestionTimer);
    suggestionVersion++;
    focusWhenReady = false;
    error.hidden = true;
    if (current()) addButton.focus({ preventScroll: true });
  }

  function openPicker() {
    if (!current() || !picker || writing || isBusy()) return;
    picker.hidden = false;
    addButton.setAttribute("aria-expanded", "true");
    if (selector)
      selector.value =
        groups.client.state === "disabled" ? "appointment" : "client";
    for (const scope of names) draw(scope);
    input.value = "";
    error.hidden = true;
    scheduleSuggestions(false);
    focusWhenReady = input.disabled;
    (input.disabled ? selector || addButton : input).focus();
  }

  function scheduleSuggestions(debounce = true) {
    clearTimeout(suggestionTimer);
    const request = ++suggestionVersion,
      scope = scopeSelected();
    suggestions.replaceChildren();
    suggestionStatus.hidden = true;
    if (picker.hidden || groups[scope].state !== "ready") return;
    const q = normalize(input.value);
    if ([...q].length > 40 || /\p{Cc}/u.test(q)) return;
    const valid = () =>
      current() &&
      !picker.hidden &&
      request === suggestionVersion &&
      scope === scopeSelected();
    async function search() {
      if (!valid()) return;
      try {
        const { tags } = await api(
          "/tags/suggestions?" + new URLSearchParams({ scope, q }),
        );
        if (!valid()) return;
        const matches = tags
          .filter((label) => !groups[scope].labels.has(key(label)))
          .slice(0, 8);
        if (!matches.length) return;
        suggestionStatus.textContent = "Existing tags";
        suggestionStatus.hidden = false;
        for (const label of matches) {
          const button = doc.createElement("button");
          button.type = "button";
          button.className = "btn";
          button.dataset.tagSuggestion = label;
          button.textContent = label;
          button.onclick = () => {
            input.value = label;
            input.focus();
          };
          suggestions.append(button);
        }
      } catch {
        if (!valid()) return;
        suggestionStatus.textContent = "Tag suggestions could not be loaded.";
        suggestionStatus.hidden = false;
        const retry = doc.createElement("button");
        retry.type = "button";
        retry.className = "btn";
        retry.textContent = "Retry suggestions";
        retry.onclick = () => scheduleSuggestions(false);
        suggestions.append(retry);
      }
    }
    if (debounce) suggestionTimer = setTimeout(search, 180);
    else void search();
  }

  async function update(scope, add, remove) {
    const group = groups[scope];
    if (
      !current() ||
      !addButton ||
      writing ||
      isBusy() ||
      group.state !== "ready"
    )
      return;
    error.hidden = true;
    if (add !== null) {
      add = normalize(add);
      if (!add || [...add].length > 40 || /\p{Cc}/u.test(add)) {
        showError("Enter a tag between 1 and 40 characters.");
        return;
      }
      if (group.labels.has(key(add))) {
        showError("This tag is already added here.");
        return;
      }
      if (group.labels.size >= 20) {
        showError("Remove a tag before adding another. The limit is 20 tags.");
        return;
      }
    }
    if (booking) {
      if (add !== null)
        group.labels.set(key(add), group.base.get(key(add)) || add);
      else group.labels.delete(key(remove));
      draw(scope);
      if (add !== null) closePicker();
      else addButton.focus({ preventScroll: true });
      return;
    }
    writing = true;
    draw(scope);
    try {
      const { tags } = await api(
        "/tags/clients/" + encodeURIComponent(group.target),
        {
          method: "PATCH",
          body: {
            add: add === null ? [] : [add],
            remove: remove === null ? [] : [remove],
          },
        },
      );
      onProfileChange();
      if (!current()) return;
      group.base = tagMap(tags);
      group.labels = new Map(group.base);
    } catch (failure) {
      if (current()) showError(failure.message);
      return;
    } finally {
      writing = false;
      if (current()) draw(scope);
    }
    if (add !== null) closePicker();
    else addButton.focus({ preventScroll: true });
  }

  if (picker) {
    addButton.setAttribute("aria-controls", picker.id);
    addButton.setAttribute("aria-expanded", "false");
    addButton.onclick = () => (picker.hidden ? openPicker() : closePicker());
    $("tag-cancel").onclick = closePicker;
    submit.onclick = () => void update(scopeSelected(), input.value, null);
    input.oninput = () => {
      error.hidden = true;
      scheduleSuggestions();
    };
    picker.onkeydown = (event) => {
      if (
        event.key !== "Escape" &&
        (event.key !== "Enter" || event.target !== input)
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") closePicker();
      else if (!submit.disabled) submit.click();
    };
    if (selector)
      selector.onchange = () => {
        focusWhenReady = false;
        error.hidden = true;
        draw(scopeSelected());
        scheduleSuggestions(false);
      };
  }

  setClient({ id: clientId });
  if (booking) {
    root.closest("form")?.addEventListener("formrestored", () => {
      // Retry interrupted reads without clearing either group's staged tags.
      for (const scope of names) {
        if (groups[scope].state === "loading") void load(scope);
      }
      if (picker && !picker.hidden) scheduleSuggestions(false);
    });
    groups.appointment.target = appointmentId;
    if (appointmentId) void load("appointment");
    else {
      groups.appointment.state = "ready";
      draw("appointment");
    }
  }
  if (open) openPicker();
  return {
    setClient,
    changesFor({ id = null, newClient = false } = {}) {
      const client = id || (newClient ? inlineClient : null);
      const changes = {};
      for (const scope of names) {
        if (scope === "client" && (!client || groups.client.target !== client))
          continue;
        const diff = differences(groups[scope]);
        if (diff) changes[scope] = diff;
      }
      return Object.keys(changes).length ? changes : null;
    },
  };
}
