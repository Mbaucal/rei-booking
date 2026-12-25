const START = "2000-01-01"; // the server's date for "from the start"
const STANDARD = { mode: "hourly", regularRate: 10000, requestedRate: 50000 };
const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const dateLabel = (date) => dateFormat.format(new Date(`${date}T12:00:00Z`));
const periodLabel = (date, from = "From") =>
  date === START ? `${from} the start` : `${from} ${dateLabel(date)}`;
const units = {
  hourly: { label: "RSD per hour", max: 1000000, empty: STANDARD },
  percent: {
    label: "% of full price",
    max: 100,
    empty: { regularRate: 0, requestedRate: 0 },
  },
};

export function bonusRateText({ mode, regularRate, requestedRate }, money) {
  return mode === "percent"
    ? `${regularRate / 100}% of the full price · requested ${requestedRate / 100}%`
    : `${money(regularRate)} per hour · requested ${money(requestedRate)}`;
}

export function bonusFieldsHTML(bonus = STANDARD) {
  const { label, max } = units[bonus.mode];
  const rate = (name, title, value) =>
    `<label><span>${title} · <small data-bonus-unit>${label}</small></span><input name="${name}" type="number" min="0" max="${max}" step="0.01" value="${value / 100}" required></label>`;
  return `<label><span>Calculation</span><select name="bonusMode"><option value="hourly" ${bonus.mode === "hourly" ? "selected" : ""}>Fixed amount per hour</option><option value="percent" ${bonus.mode === "percent" ? "selected" : ""}>Percentage of full price</option></select></label>
    <div class="fields">${rate("bonusRegular", "Regular", bonus.regularRate)}${rate("bonusRequested", "Requested", bonus.requestedRate)}</div>`;
}
export function mountBonusFields(form, bonus = STANDARD) {
  const { bonusMode, bonusRegular, bonusRequested } = form.elements;
  bonusMode.onchange = () => {
    const { label, max, empty } = units[bonusMode.value];
    const rates = bonus.mode === bonusMode.value ? bonus : empty;
    bonusRegular.max = bonusRequested.max = max;
    bonusRegular.value = rates.regularRate / 100;
    bonusRequested.value = rates.requestedRate / 100;
    form.querySelectorAll("[data-bonus-unit]").forEach((unit) => {
      unit.textContent = label;
    });
  };
}
export const readBonusFields = (data) => ({
  mode: data.get("bonusMode"),
  regularRate: Math.round(Number(data.get("bonusRegular")) * 100),
  requestedRate: Math.round(Number(data.get("bonusRequested")) * 100),
});

/** Dated bonus history of one team member; saved separately from the profile. */
export function mountTeamBonus({
  root,
  api,
  esc,
  money,
  profile,
  today,
  isCurrent,
  onSaved,
}) {
  const path = `/therapists/${encodeURIComponent(profile.id)}/bonus`;
  const $ = (selector) => root.querySelector(selector);
  let busy = false,
    initial = "";
  const rules = () => profile.bonusPeriods ?? [];
  // The one in use can only be removed or postponed when an earlier one remains.
  const isOnlyCurrent = (rule) =>
    !!rule &&
    !rules().some((other) => other !== rule && other.validFrom <= today());
  const values = () => JSON.stringify([...new FormData($("form"))]);
  const hasUnsavedChanges = () => !!$("form") && values() !== initial;

  function effect(date) {
    if (!date) return "";
    if (date > today())
      return `Planned. Treatments before ${dateLabel(date)} keep the bonus they have now.`;
    return date === today()
      ? "Treatments from today use this bonus. Earlier ones keep theirs."
      : `Reports recalculate the treatments since ${date === START ? "the start" : dateLabel(date)}. Saved monthly reports stay as they are.`;
  }
  function render(message = "", undo = null) {
    const now = rules().find((rule) => rule.validFrom <= today());
    const first = rules().at(-1);
    root.innerHTML = `<section class="team-bonus" aria-label="Bonus">
      <header><h3 class="form-section">Bonus</h3><button class="btn" type="button" data-bonus-new>Change bonus</button></header>
      <p class="hint">Each treatment uses the bonus that applies on its date, for the therapist who did it. The requested bonus replaces the regular one when the client asked for that therapist.</p>
      <p class="hint" role="status" data-bonus-status>${esc(message)}</p>
      <ol>${
        rules()
          .map(
            (rule) =>
              `<li ${rule === now ? 'class="is-current"' : ""}><div><strong>${periodLabel(rule.validFrom)}</strong>${rule === now ? '<span class="status">Now</span>' : rule.validFrom > today() ? '<span class="badge">Planned</span>' : ""}<p>${esc(bonusRateText(rule, money))}</p></div><button class="btn" type="button" data-bonus-edit="${esc(rule.validFrom)}" aria-label="Edit the bonus ${periodLabel(rule.validFrom, "from")}">Edit</button></li>`,
          )
          .join("") ||
        `<li class="is-current"><div><strong>Standard bonus</strong><span class="status">Now</span><p>${esc(bonusRateText(profile.bonus ?? STANDARD, money))}</p></div></li>`
      }</ol>
      ${first && first.validFrom !== START ? `<p class="hint">Treatments before ${dateLabel(first.validFrom)} keep the bonus saved with each booking.</p>` : ""}
    </section>`;
    $("[data-bonus-new]").onclick = () => edit();
    root.querySelectorAll("[data-bonus-edit]").forEach((button) => {
      button.onclick = () =>
        edit(rules().find((r) => r.validFrom === button.dataset.bonusEdit));
    });
    if (!undo) return;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn";
    button.textContent = "Undo";
    button.onclick = () =>
      send("PUT", { ...undo }, "Bonus restored.", (error) =>
        render(error.message),
      );
    $("[data-bonus-status]").append(" ", button);
    button.focus();
  }
  function edit(rule = null) {
    const start = rule?.validFrom === START;
    const bonus = rule ?? profile.bonus ?? STANDARD;
    root.innerHTML = `<section class="team-bonus" aria-label="Bonus"><form>
      <h3 class="form-section" tabindex="-1">${rule ? `Bonus ${periodLabel(rule.validFrom, "from")}` : "New bonus"}</h3>
      ${start ? "" : `<label><span>Applies from</span><input name="validFrom" type="date" min="2000-01-02" value="${esc(rule?.validFrom ?? today())}" required></label>`}
      ${bonusFieldsHTML(bonus)}
      <p class="hint" data-bonus-effect></p>
      <p class="error" role="alert" hidden></p>
      <div class="team-bonus-actions"><button class="btn primary" type="submit">Save bonus</button><button class="btn" type="button" data-bonus-cancel>Cancel</button>${rule && !isOnlyCurrent(rule) ? '<button class="btn danger" type="button" data-bonus-remove>Remove</button>' : ""}</div>
    </form></section>`;
    const form = $("form"),
      date = form.elements.validFrom;
    const describe = () => {
      $("[data-bonus-effect]").textContent =
        date?.value > today() &&
        date.value !== rule?.validFrom &&
        isOnlyCurrent(rule)
          ? "This bonus is in use today and cannot start later. Use Change bonus to plan a new one."
          : effect(date ? date.value : START);
    };
    mountBonusFields(form, bonus);
    describe();
    if (date) date.oninput = describe;
    initial = values();
    form.querySelector("h3").focus();
    $("[data-bonus-cancel]").onclick = () => {
      render();
      $("[data-bonus-new]").focus();
    };
    form.onsubmit = (event) => {
      event.preventDefault();
      const data = new FormData(form);
      void send(
        "PUT",
        {
          ...readBonusFields(data),
          validFrom: data.get("validFrom") ?? START,
          ...(rule ? { replaces: rule.validFrom } : {}),
        },
        "Bonus saved.",
      );
    };
    if ($("[data-bonus-remove]"))
      $("[data-bonus-remove]").onclick = () =>
        send("DELETE", null, "Bonus removed.", formError, rule);
  }
  function formError(error) {
    const box = $("form .error");
    box.textContent = error.message;
    box.hidden = false;
    box.scrollIntoView({ block: "nearest" });
  }
  async function send(method, body, message, fail = formError, removed = null) {
    if (busy) return;
    busy = true;
    const controls = [...root.querySelectorAll("input,select,button")];
    controls.forEach((control) => (control.disabled = true));
    try {
      const result = await api(
        removed ? `${path}?from=${removed.validFrom}` : path,
        { method, ...(body ? { body } : {}) },
      );
      Object.assign(profile, {
        bonus: result.bonus,
        bonusPeriods: result.bonusPeriods,
      });
      if (!isCurrent()) return;
      onSaved();
      render(message, removed);
      if (!removed) $("[data-bonus-new]").focus();
    } catch (error) {
      if (!isCurrent()) return;
      controls.forEach((control) => (control.disabled = false));
      fail(error);
    } finally {
      busy = false;
    }
  }
  render();
  return { hasUnsavedChanges, isBusy: () => busy };
}
