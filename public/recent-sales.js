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
const voucherLabel = "Voucher sales before adjustments";
const packageLabel = "Package sales before adjustments";
function netSalesStatus(voucher) {
  if (voucher.unknownNetRows > 0 && voucher.knownNetRows === 0)
    return "Net sales unavailable";
  const label = voucher.unknownNetRows
    ? "Known net voucher sales"
    : "Net voucher sales";
  return `${label} · ${formatRecentSaleAmount(voucher.netCents)}`;
}

function chartScale(values) {
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  const target = Math.max(1, (high - low || 10000) / 4);
  const magnitude = 10 ** Math.floor(Math.log10(target));
  const step = [1, 2, 2.5, 3, 4, 5, 10]
    .map((factor) => Math.max(1, Math.round(factor * magnitude)))
    .find((candidate) => candidate >= target);
  const min = Math.floor(low / step) * step;
  const max = Math.max(min + step, Math.ceil(high / step) * step);
  const position = (value) => (max - value) / (max - min);
  const ticks = Array.from(
    { length: Math.round((max - min) / step) + 1 },
    (_, index) => max - index * step,
  );
  return { position, ticks };
}

function drawSeries(ctx, points, color) {
  const tangents = points.map((point, index) => {
    const before = points[index - 1];
    const after = points[index + 1];
    if (!before || !point || !after) return 0;
    const left = (point.y - before.y) / (point.x - before.x);
    const right = (after.y - point.y) / (after.x - point.x);
    return left * right > 0 ? (2 * left * right) / (left + right) : 0;
  });
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  for (const [index, point] of points.entries()) {
    if (!point) continue;
    const before = points[index - 1];
    if (!before) {
      ctx.moveTo(point.x, point.y);
      continue;
    }
    // Monotone segments pass through the recorded points without overshooting
    // a local high or low. Missing days break the path.
    const span = (point.x - before.x) / 3;
    ctx.bezierCurveTo(
      before.x + span,
      before.y + span * tangents[index - 1],
      point.x - span,
      point.y - span * tangents[index],
      point.x,
      point.y,
    );
  }
  ctx.stroke();
  for (const point of points) {
    if (!point) continue;
    ctx.beginPath();
    ctx.arc(point.x, point.y, 3.2, 0, 2 * Math.PI);
    ctx.fill();
  }
}

function watchPlot(canvas, valuesByColor, position) {
  const styles = getComputedStyle(canvas);
  const series = Object.entries(valuesByColor).map(([color, values]) => ({
    values,
    color: styles.getPropertyValue(color).trim(),
  }));
  function paint() {
    if (!canvas.isConnected) {
      observer.disconnect();
      return;
    }
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width || !height) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    ctx.scale(ratio, ratio);
    const inset = parseFloat(styles.getPropertyValue("--sales-inset"));
    for (const { values, color } of series) {
      const points = values.map((value, index) =>
        value === null
          ? null
          : {
              x: ((index + 0.5) * width) / values.length,
              y: inset + (height - 2 * inset) * position(value),
            },
      );
      drawSeries(ctx, points, color);
    }
  }
  const observer = new ResizeObserver(paint);
  observer.observe(canvas);
  paint();
}

export function renderRecentSales(root, { data, esc, openReport }) {
  const money = formatRecentSaleAmount;
  const { from, to, totals, days = [] } = data;
  const count = Number(totals.count).toLocaleString("en-GB");
  const hasTreatments = days.some((day) => day.appointmentCount > 0);
  const hasVoucherActivity = days.some(
    (day) =>
      day.voucher.count ||
      day.voucher.originalCents ||
      day.voucher.knownNetRows ||
      day.voucher.unknownNetRows,
  );
  const { packages } = data;
  const hasPackageActivity = days.some(
    (day) => day.package?.count || day.package?.originalCents,
  );
  const packageSales = hasPackageActivity
    ? days.map((day) => day.package.originalCents)
    : [];
  const vouchers = days.map(({ voucher }) => voucher.originalCents);
  const treatments = hasTreatments
    ? days.map(({ appointmentsCents }) => appointmentsCents)
    : [];
  const { position, ticks } = chartScale([
    ...vouchers,
    ...packageSales,
    ...treatments,
  ]);
  const chart = hasVoucherActivity || hasPackageActivity || hasTreatments;
  const netPackages = ({ netCents }) =>
    `Net package sales · ${money(netCents)}`;
  const details = (day) =>
    `<div class="recent-sales-voucher-detail"><span>${voucherLabel}</span><strong>${esc(money(day.voucher.originalCents))}</strong><small>${esc(netSalesStatus(day.voucher))}</small></div>${hasPackageActivity ? `<div class="recent-sales-package-detail"><span>${packageLabel}</span><strong>${esc(money(day.package.originalCents))}</strong><small>${esc(netPackages(day.package))}</small></div>` : ""}${hasTreatments ? `<div class="recent-sales-treatment-detail"><span>Recorded treatment value</span><strong>${day.appointmentsCents == null ? "Unavailable" : esc(money(day.appointmentsCents))}</strong></div>` : ""}`;
  root.innerHTML = `<section class="recent-sales" aria-labelledby="recent-sales-heading">
    <header class="recent-sales-header">
      <div><h2 id="recent-sales-heading">Recent sales</h2><p class="hint">${esc(dateText(from))} – ${esc(dateText(to))}</p></div>
      ${openReport ? '<button class="btn recent-sales-report-link" type="button" id="recent-sales-report">Voucher and package sales</button>' : ""}
    </header>
    <div class="recent-sales-summaries"><div class="recent-sales-summary">
      <div class="recent-sales-net"><span>${voucherLabel}</span><strong>${esc(money(totals.originalCents))}</strong><small>${esc(netSalesStatus(totals))}</small>${totals.unknownNetRows ? `<small>${Number(totals.unknownNetRows).toLocaleString("en-GB")} ${totals.unknownNetRows === 1 ? "voucher has an unavailable adjustment" : "vouchers have unavailable adjustments"}</small>` : ""}</div>
      <dl class="recent-sales-totals"><div><dt>Vouchers sold</dt><dd>${count}</dd></div><div><dt>${totals.unknownNetRows ? "Recorded refunds" : "Refunds"}</dt><dd>${esc(money(totals.refundCents))}</dd></div><div><dt>${totals.unknownNetRows ? "Recorded voids" : "Voids"}</dt><dd>${esc(money(totals.voidCents))}</dd></div></dl>
    </div>${
      packages
        ? `<div class="recent-sales-summary recent-sales-packages">
      <div class="recent-sales-net"><span>${packageLabel}</span><strong>${esc(money(packages.originalCents))}</strong><small>${esc(netPackages(packages))}</small></div>
      <dl class="recent-sales-totals"><div><dt>Packages sold</dt><dd>${Number(packages.count).toLocaleString("en-GB")}</dd></div><div><dt>Refunds</dt><dd>${esc(money(packages.refundCents))}</dd></div><div><dt>Voids</dt><dd>${esc(money(packages.voidCents))}</dd></div></dl>
    </div>`
        : ""
    }</div>
    ${
      chart
        ? `<div class="recent-sales-chart">
      <div class="recent-sales-chart-head"><h3>Daily totals</h3><ul class="recent-sales-legend"><li class="recent-sales-voucher-key"><span></span>${voucherLabel}</li>${hasPackageActivity ? `<li class="recent-sales-package-key"><span></span>${packageLabel}</li>` : ""}${hasTreatments ? '<li class="recent-sales-treatment-key"><span></span>Recorded treatment value</li>' : ""}${treatments.includes(null) ? '<li class="recent-sales-unknown-key"><span></span>Incomplete data</li>' : ""}</ul></div>
      <div class="recent-sales-chart-body">
        <div class="recent-sales-axis" aria-hidden="true"><div class="recent-sales-ticks">${ticks.map((tick) => `<span style="top:${position(tick) * 100}%">${esc(money(tick))}</span>`).join("")}</div></div>
        <div class="recent-sales-scroll">
          <div class="recent-sales-plot" style="--sales-days:${days.length}">
            <div class="recent-sales-series">
              <div class="recent-sales-grid" aria-hidden="true">${ticks.map((tick) => `<i ${tick === 0 ? 'class="recent-sales-zero"' : ""} style="top:${position(tick) * 100}%"></i>`).join("")}</div>
              <canvas class="recent-sales-line" aria-hidden="true"></canvas>
              <div class="recent-sales-days" role="group" aria-label="Daily sales. Use the arrow keys to select a day.">${days
                .map((day, index) => {
                  const amount =
                    (hasPackageActivity
                      ? `, ${packageLabel} ${money(day.package.originalCents)}, ${netPackages(day.package)}`
                      : "") +
                    (hasTreatments
                      ? `, recorded treatment value ${day.appointmentsCents == null ? "unavailable" : money(day.appointmentsCents)}`
                      : "");
                  return `<button class="recent-sales-day" type="button" data-day="${index}"${treatments[index] === null ? ' data-missing="true"' : ""} aria-pressed="false" tabindex="-1" aria-label="${esc(`${dateText(day.date, dayDate)}, ${voucherLabel} ${money(day.voucher.originalCents)}, ${netSalesStatus(day.voucher)}${amount}`)}"></button>`;
                })
                .join("")}</div>
            </div>
            <div class="recent-sales-x-labels" aria-hidden="true">${days
              .map((day) => {
                const [number, month] = dateText(day.date).split(" ");
                return `<time datetime="${esc(day.date)}"><span>${esc(number)}</span><small>${esc(month ?? "")}</small></time>`;
              })
              .join("")}</div>
          </div>
        </div>
        <div class="recent-sales-tooltip" hidden aria-hidden="true"></div>
      </div>
      <div class="recent-sales-selection"><div class="recent-sales-step"><button class="btn" type="button" id="recent-sales-prev" aria-label="Previous day">‹</button><time id="recent-sales-date"></time><button class="btn" type="button" id="recent-sales-next" aria-label="Next day">›</button></div><div class="recent-sales-readout" aria-live="polite"></div></div>
    </div>`
        : '<p class="recent-sales-empty hint">No gift voucher or package sales in this period.</p>'
    }
  </section>`;

  const find = (selector) => root.querySelector(selector);
  if (openReport) find("#recent-sales-report").onclick = openReport;
  if (!chart) return;
  watchPlot(
    find("canvas"),
    {
      "--sales-voucher": vouchers,
      ...(hasPackageActivity ? { "--sales-package": packageSales } : {}),
      ...(hasTreatments ? { "--sales-treatment": treatments } : {}),
    },
    position,
  );

  const buttons = [...root.querySelectorAll(".recent-sales-day")];
  const labels = [...root.querySelectorAll(".recent-sales-x-labels time")];
  const prev = find("#recent-sales-prev"),
    next = find("#recent-sales-next"),
    date = find("#recent-sales-date"),
    readout = find(".recent-sales-readout"),
    scroller = find(".recent-sales-scroll"),
    chartBody = find(".recent-sales-chart-body"),
    tooltip = find(".recent-sales-tooltip");
  let selected = -1;
  function select(index, focus = false) {
    if (index < 0 || index >= days.length) return;
    if (selected >= 0 && index !== selected) {
      buttons[selected].tabIndex = -1;
      buttons[selected].setAttribute("aria-pressed", "false");
      labels[selected].classList.remove("selected");
    }
    selected = index;
    const day = days[index];
    const button = buttons[index];
    button.tabIndex = 0;
    button.setAttribute("aria-pressed", "true");
    labels[index].classList.add("selected");
    if (focus) button.focus({ preventScroll: true });
    const view = scroller.getBoundingClientRect();
    const point = button.getBoundingClientRect();
    if (point.left < view.left) scroller.scrollLeft += point.left - view.left;
    else if (point.right > view.right)
      scroller.scrollLeft += point.right - view.right;
    prev.setAttribute("aria-disabled", String(index === 0));
    next.setAttribute("aria-disabled", String(index === days.length - 1));
    date.dateTime = day.date;
    date.textContent = dateText(day.date, dayDate);
    readout.innerHTML = details(day);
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
  function hideTooltip() {
    tooltip.hidden = true;
    document.removeEventListener("keydown", dismissTooltip);
  }
  function dismissTooltip(event) {
    if (event.key === "Escape" || !tooltip.isConnected) hideTooltip();
  }
  controls.onpointerover = (event) => {
    const point = event.target.closest("[data-day]");
    if (!point || event.pointerType !== "mouse") return;
    const day = days[Number(point.dataset.day)];
    tooltip.innerHTML = `<time datetime="${esc(day.date)}">${esc(dateText(day.date, dayDate))}</time>${details(day)}`;
    tooltip.hidden = false;
    const box = chartBody.getBoundingClientRect();
    const bounds = point.getBoundingClientRect();
    const width = tooltip.offsetWidth;
    const anchor = bounds.left - box.left + bounds.width / 2;
    const left =
      anchor + 12 + width < box.width ? anchor + 12 : anchor - width - 12;
    tooltip.style.left = `${Math.max(0, left)}px`;
    document.addEventListener("keydown", dismissTooltip);
  };
  controls.onpointerleave = hideTooltip;
  scroller.onscroll = hideTooltip;
  const lastActivity = days.findLastIndex(
    (day) =>
      day.voucher.count ||
      day.voucher.originalCents ||
      day.package?.originalCents ||
      day.appointmentsCents ||
      day.appointmentCount ||
      day.voucher.unknownNetRows,
  );
  select(lastActivity < 0 ? days.length - 1 : lastActivity);
}
