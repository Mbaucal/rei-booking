export function requiresCalendarCorrection(today, ...dates) {
  return dates.some((date) => date && date < today);
}

export function calendarCorrectionReason(value) {
  const reason = (value || "").trim();
  const length = [...reason].length;
  if (length < 3 || length > 500)
    throw new Error("Enter a reason for correction of 3 to 500 characters.");
  return reason;
}

export const calendarCorrectionField = (id) =>
  `<label class="calendar-correction-field" hidden><span>Reason for correction</span><textarea id="${id}" name="correctionReason" rows="2"></textarea></label>`;

export function showCalendarCorrectionField(field, required) {
  field.parentElement.hidden = !required;
  field.required = required;
}

export function mountCalendarCorrectionField(form, today, sourceDate) {
  const field = form.elements.correctionReason;
  const date = form.elements.date;
  const sync = () => {
    const required = requiresCalendarCorrection(
      today(),
      sourceDate,
      date?.value,
    );
    showCalendarCorrectionField(field, required);
    return required;
  };
  date?.addEventListener("input", sync);
  date?.addEventListener("change", sync);
  sync();
  return (data) =>
    sync()
      ? { correctionReason: calendarCorrectionReason(data.get(field.name)) }
      : {};
}

const amount = new Intl.NumberFormat("en-GB", {
  style: "currency",
  currency: "RSD",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});
const priceLabel = ({ grossCents, netCents }) =>
  grossCents === netCents
    ? amount.format(netCents / 100)
    : `${amount.format(netCents / 100)} (full price ${amount.format(grossCents / 100)})`;
const treatmentLabel = ({ serviceName, duration }) =>
  `${serviceName}, ${duration} min`;

// Plain sentences for the owner: who changed an appointment's price, when, and
// from what to what. A discount entered with a new booking has no earlier price.
export function appointmentPriceChangeText({ actorName, from, to }, when) {
  if (!from)
    return `Booked with a discount by ${actorName}, ${when}: ${priceLabel(to)}`;
  const treatment = treatmentLabel(from) !== treatmentLabel(to);
  return `${treatment ? "Treatment and price" : "Price"} changed by ${actorName}, ${when}: ${treatment ? `${treatmentLabel(from)}, ` : ""}${priceLabel(from)} → ${treatment ? `${treatmentLabel(to)}, ` : ""}${priceLabel(to)}`;
}
