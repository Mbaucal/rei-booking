// The salon's own date and time, wherever the device is.
export const dateParts = () =>
  Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Belgrade",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date())
      .map((p) => [p.type, p.value]),
  );
export const today = () => {
  const p = dateParts();
  return `${p.year}-${p.month}-${p.day}`;
};
// Earlier days keep the staff and treatments they had.
export const isPastDay = (date) => !!date && date < today();
export const nowMinute = () => {
  const { hour, minute } = dateParts();
  return Number(hour) * 60 + Number(minute);
};
