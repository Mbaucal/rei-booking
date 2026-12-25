const reportDate = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "full",
  timeZone: "UTC",
});
const reportAmount = new Intl.NumberFormat("en-GB", {
  style: "currency",
  currency: "RSD",
  minimumFractionDigits: 2,
  trailingZeroDisplay: "stripIfInteger",
});

export async function renderReceptionToday({
  root,
  api,
  isCurrent = () => true,
}) {
  root.innerHTML = `
    <div class="toolbar">
      <button class="btn" type="button" id="today-refresh">Refresh</button>
      <p class="hint report-period" id="today-date" role="status"></p>
    </div>
    <p class="error" id="today-error" role="alert" hidden></p>
    <div class="report-metrics" id="today-metrics" hidden>
      <article class="report-metric">
        <span>Voucher and package sales</span>
        <strong id="today-sales"></strong>
        <small>Sales made today, after voucher adjustments.</small>
      </article>
      <article class="report-metric">
        <span>Completed treatment revenue</span>
        <strong id="today-treatments"></strong>
        <small>Recorded prices after discounts, excluding amounts covered by vouchers or packages.</small>
      </article>
      <article class="report-metric">
        <span>Refunds paid today</span>
        <strong id="today-refunds"></strong>
        <small>Money returned today for earlier sales. Reports lower the day of the original sale.</small>
      </article>
    </div>`;
  const refresh = root.querySelector("#today-refresh");
  const date = root.querySelector("#today-date");
  const metrics = root.querySelector("#today-metrics");
  const error = root.querySelector("#today-error");
  async function load() {
    refresh.disabled = true;
    error.hidden = true;
    metrics.hidden = true;
    date.textContent = "Loading today’s report…";
    try {
      const report = await api("/reports/today");
      if (!isCurrent()) return;
      root.querySelector("#today-sales").textContent = reportAmount.format(
        report.salesCents / 100,
      );
      root.querySelector("#today-treatments").textContent = reportAmount.format(
        report.treatmentCents / 100,
      );
      root.querySelector("#today-refunds").textContent = reportAmount.format(
        report.refundsCents / 100,
      );
      date.textContent = `${reportDate.format(new Date(`${report.date}T00:00:00Z`))} · Belgrade`;
      metrics.hidden = false;
    } catch (failure) {
      if (!isCurrent()) return;
      date.textContent = "";
      error.textContent = failure.message;
      error.hidden = false;
    } finally {
      refresh.disabled = false;
    }
  }
  refresh.addEventListener("click", load);
  await load();
}
