const MONTHS = [1, 2, 3, 6, 12];
const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
export const validityDate = (date) =>
  dateFormat.format(new Date(`${date}T12:00:00Z`));

/** The same day number some months later, or the last day of that month. */
export function addMonths(date, months) {
  const [year, month, day] = date.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(day, lastDay)))
    .toISOString()
    .slice(0, 10);
}

/**
 * Validity is counted from the issue date. `expiresOn` is undefined until staff
 * choose, null for no expiry, or the last valid day.
 */
export function validityFieldsHTML(expiresOn, issuedOn, today) {
  const preset = MONTHS.find((n) => addMonths(issuedOn, n) === expiresOn);
  const chosen =
    expiresOn === null ? "none" : (preset ?? (expiresOn ? "date" : ""));
  const option = (value, label, disabled = false) =>
    `<option value="${value}" ${value === chosen ? "selected" : ""} ${disabled ? "disabled" : ""}>${label}</option>`;
  return `<div class="form-grid"><label>Validity<select name="validity" id="voucher-validity" required>${option("", "Choose validity")}${MONTHS.map(
    (n) =>
      option(
        n,
        n === 1 ? "1 month" : n === 12 ? "1 year" : `${n} months`,
        n !== preset && addMonths(issuedOn, n) < today,
      ),
  ).join(
    "",
  )}${option("none", "No expiry date")}${option("date", "Choose another date")}</select></label><label>Valid through<input type="date" name="expiresOn" id="voucher-expiry" value="${expiresOn ?? ""}" min="${expiresOn && expiresOn < today ? expiresOn : today}" ${chosen === "date" ? "required" : "disabled"}></label></div>
<p class="hint" id="voucher-validity-hint" role="status"></p>`;
}

export function mountValidityFields(form, issuedOn) {
  const { validity, expiresOn } = form.elements;
  const hint = form.querySelector("#voucher-validity-hint");
  const describe = () => {
    hint.textContent = !expiresOn.value
      ? ""
      : Number(validity.value)
        ? `Valid through ${validityDate(expiresOn.value)}, counted from ${validityDate(issuedOn)}.`
        : `Valid through ${validityDate(expiresOn.value)}.`;
  };
  validity.onchange = () => {
    const months = Number(validity.value);
    if (months) expiresOn.value = addMonths(issuedOn, months);
    else if (validity.value !== "date") expiresOn.value = "";
    expiresOn.disabled = validity.value !== "date";
    expiresOn.required = !expiresOn.disabled;
    describe();
  };
  expiresOn.oninput = describe;
  describe();
}
export const readValidity = ({ elements }) =>
  elements.validity.value === "none" ? null : elements.expiresOn.value;
