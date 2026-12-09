const shortDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const dayDate = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const saleCurrency = new Intl.NumberFormat("en-GB", {
  style: "currency",
  currency: "RSD",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});
export const formatRecentSaleAmount = (cents) =>
  saleCurrency.format(cents / 100);
const dateText = (date, format = shortDate) => {
  const day = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(day.valueOf()) ? format.format(day) : "";
};
const roundedBound = (value) => {
  if (value === 0) return 0;
  const unit = 10 ** Math.floor(Math.log10(value));
  return Math.ceil(value / unit) * unit;
};
const unknownNet = (voucher) =>
  voucher.unknownNetRows > 0 && voucher.knownNetRows === 0;
const netAmount = (voucher, money) =>
  unknownNet(voucher) ? "Unavailable" : money(voucher.netCents);
const netLabel = (voucher) =>
  voucher.unknownNetRows && !unknownNet(voucher)
    ? "Known net gift voucher sales"
    : "Net gift voucher sales";

function drawTreatmentLine(canvas, days, position) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const width = canvas.clientWidth,
    height = canvas.clientHeight;
  if (!width || !height) return;
  const ratio = window.devicePixelRatio;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  ctx.scale(ratio, ratio);
  const points = days.map((day, index) =>
    day.appointmentsCents == null
      ? null
      : [
          ((index + 0.5) * width) / days.length,
          height * (1 - position(day.appointmentsCents)),
        ],
  );
  ctx.strokeStyle = "#986421";
  ctx.fillStyle = ctx.strokeStyle;
  ctx.lineWidth = 2;
  ctx.lineJoin = "round";
  ctx.beginPath();
  for (const [index, point] of points.entries()) {
    if (!point) continue;
    if (points[index - 1]) ctx.lineTo(...point);
    else ctx.moveTo(...point);
  }
  ctx.stroke();
  for (const point of points) {
    if (!point) continue;
    ctx.beginPath();
    ctx.arc(point[0], point[1], 2.4, 0, 2 * Math.PI);
    ctx.fill();
  }
}

export function renderRecentSales(root, { data, esc, openReport }) {
  const money = formatRecentSaleAmount;
  const { from, to, totals, days = [] } = data;
  const count = Number(totals.count).toLocaleString("en-GB");
  const hasTreatments = days.some((day) => day.appointmentCount > 0);
  const hasVoucherActivity = days.some(
    (day) =>
      day.voucher.count ||
      day.voucher.netCents ||
      day.voucher.knownNetRows ||
      day.voucher.unknownNetRows,
  );
  const amounts = days.flatMap(({ voucher, appointmentsCents }) => [
    voucher.netCents,
    appointmentsCents ?? 0,
  ]);
  const max =
    roundedBound(Math.max(0, ...amounts)) ||
    (amounts.some((value) => value < 0) ? 0 : 100);
  const min = -roundedBound(-Math.min(0, ...amounts));
  const position = (value) => (value - min) / (max - min);
  const ticks = [max, Math.round((max + min) / 2), min];
  const chart = hasVoucherActivity || hasTreatments;
  root.innerHTML = `<section class="recent-sales" aria-labelledby="recent-sales-heading">
    <header class="recent-sales-header">
      <div><h2 id="recent-sales-heading">Recent sales</h2><p class="hint">${esc(dateText(from))} – ${esc(dateText(to))}</p></div>
      ${openReport ? '<button class="btn" type="button" id="recent-sales-report">Gift voucher sales report</button>' : ""}
    </header>
    <div class="recent-sales-summary">
      <div class="recent-sales-net"><span>${netLabel(totals)}</span><strong>${esc(netAmount(totals, money))}</strong>${totals.unknownNetRows ? `<small>${Number(totals.unknownNetRows).toLocaleString("en-GB")} ${totals.unknownNetRows === 1 ? "voucher has an unavailable adjustment" : "vouchers have unavailable adjustments"}</small>` : ""}</div>
      <dl class="recent-sales-totals"><div><dt>Vouchers sold</dt><dd>${count}</dd></div><div><dt>${totals.unknownNetRows ? "Recorded refunds" : "Refunds"}</dt><dd>${esc(money(totals.refundCents))}</dd></div><div><dt>${totals.unknownNetRows ? "Recorded voids" : "Voids"}</dt><dd>${esc(money(totals.voidCents))}</dd></div></dl>
    </div>
    ${
      chart
        ? `<div class="recent-sales-chart">
      <div class="recent-sales-chart-head"><h3>Daily totals</h3><ul class="recent-sales-legend"><li><span></span>Net gift voucher sales</li>${hasTreatments ? "<li><span></span>Recorded treatment value</li>" : ""}${totals.unknownNetRows ? '<li class="recent-sales-unknown-key"><span></span>Amount unavailable</li>' : ""}</ul></div>
      <div class="recent-sales-chart-body">
        <div class="recent-sales-ticks" aria-hidden="true">${ticks.map((tick) => `<span>${esc(money(tick))}</span>`).join("")}</div>
        <div class="recent-sales-series" style="--sales-zero:${position(0) * 100}%">
          ${hasTreatments ? '<canvas class="recent-sales-line" width="1200" height="180" aria-hidden="true"></canvas>' : ""}
          <div class="recent-sales-days" role="group" aria-label="Daily sales. Use the arrow keys to select a day.">${days
            .map((day, index) => {
              const net = day.voucher.netCents;
              const length = Math.abs(position(net) - position(0)) * 100;
              const start = Math.min(position(net), position(0)) * 100;
              const amount = hasTreatments
                ? `, recorded treatment value ${day.appointmentsCents == null ? "unavailable" : money(day.appointmentsCents)}`
                : "";
              return `<button class="recent-sales-day" type="button" data-day="${index}" aria-pressed="false" tabindex="-1" aria-label="${esc(`${dateText(day.date, dayDate)}, ${netLabel(day.voucher)} ${netAmount(day.voucher, money)}${amount}`)}"><span aria-hidden="true" class="recent-sales-bar"${day.voucher.unknownNetRows ? ' data-unknown="true"' : ""} style="--bar-start:${start}%;--bar-length:${length}%"></span></button>`;
            })
            .join("")}</div>
        </div>
        <div class="recent-sales-x-labels" aria-hidden="true"><span>${esc(dateText(days[0].date))}</span>${days.length > 6 ? `<span>${esc(dateText(days[Math.floor((days.length - 1) / 2)].date))}</span>` : ""}${days.length > 1 ? `<span>${esc(dateText(days.at(-1).date))}</span>` : ""}</div>
      </div>
      <div class="recent-sales-selection"><div class="recent-sales-step"><button class="btn" type="button" id="recent-sales-prev" aria-label="Previous day">‹</button><time id="recent-sales-date"></time><button class="btn" type="button" id="recent-sales-next" aria-label="Next day">›</button></div><div class="recent-sales-readout" aria-live="polite"></div></div>
    </div>`
        : '<p class="recent-sales-empty hint">No gift voucher sales in this period.</p>'
    }
  </section>`;

  const find = (selector) => root.querySelector(selector);
  if (openReport) find("#recent-sales-report").onclick = openReport;
  if (!chart) return;
  if (hasTreatments)
    drawTreatmentLine(find(".recent-sales-line"), days, position);

  const buttons = [...root.querySelectorAll(".recent-sales-day")];
  const prev = find("#recent-sales-prev"),
    next = find("#recent-sales-next"),
    date = find("#recent-sales-date"),
    readout = find(".recent-sales-readout");
  let selected = -1;
  function select(index, focus = false) {
    if (index < 0 || index >= days.length) return;
    if (selected >= 0 && index !== selected) {
      buttons[selected].tabIndex = -1;
      buttons[selected].setAttribute("aria-pressed", "false");
    }
    selected = index;
    const day = days[index];
    buttons[index].tabIndex = 0;
    buttons[index].setAttribute("aria-pressed", "true");
    if (focus) buttons[index].focus({ preventScroll: true });
    prev.setAttribute("aria-disabled", String(index === 0));
    next.setAttribute("aria-disabled", String(index === days.length - 1));
    date.dateTime = day.date;
    date.textContent = dateText(day.date, dayDate);
    readout.innerHTML = `<div><span>${netLabel(day.voucher)}</span><strong>${esc(netAmount(day.voucher, money))}</strong></div>${hasTreatments ? `<div><span>Recorded treatment value</span><strong>${day.appointmentsCents == null ? "Unavailable" : esc(money(day.appointmentsCents))}</strong></div>` : ""}`;
  }
  prev.onclick = () => select(selected - 1);
  next.onclick = () => select(selected + 1);
  const controls = find(".recent-sales-days");
  controls.onclick = (event) => {
    const point = event.target.closest("[data-day]");
    if (point) select(Number(point.dataset.day));
  };
  controls.onkeydown = (event) => {
    const targets = {
      ArrowLeft: selected - 1,
      ArrowRight: selected + 1,
      Home: 0,
      End: days.length - 1,
    };
    if (!Object.hasOwn(targets, event.key)) return;
    event.preventDefault();
    select(targets[event.key], true);
  };
  const lastActivity = days.findLastIndex(
    (day) =>
      day.voucher.count ||
      day.voucher.netCents ||
      day.appointmentsCents ||
      day.appointmentCount ||
      day.voucher.unknownNetRows,
  );
  select(lastActivity < 0 ? days.length - 1 : lastActivity);
}
