// For the owner: who changed an earlier day, and when. A reason was asked for
// until release 0.23.
export const calendarCorrectionText = ({ actorName, reason }, when) =>
  reason
    ? `Corrected by ${actorName}, ${when}: ${reason}`
    : `Earlier day corrected by ${actorName}, ${when}.`;

const amount = new Intl.NumberFormat("en-GB", {
  style: "currency",
  currency: "RSD",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});
export const priceLabel = ({ grossCents, netCents }) =>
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
