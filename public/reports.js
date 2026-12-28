import { fitAmounts } from "./display-text.js";
import { moreFiltersButton, mountMoreFilters } from "./more-filters.js";
import { renderRecentSales } from "./recent-sales.js";
import { dateRange, loadedReportQuery } from "./report-dates.js";

// While new figures load the page keeps its height, so nothing jumps.
const holdHeight = (element) => {
  element.style.minHeight = `${element.offsetHeight}px`;
};
const releaseHeight = (element) => {
  element.style.minHeight = "";
};

const groups = {
  therapist: "Therapist",
  month: "Month",
  day: "Day",
  treatment: "Treatment",
  therapist_month: "Therapist + month",
  therapist_day: "Therapist + day",
  therapist_treatment: "Therapist + treatment",
  therapist_month_treatment: "Therapist + month + treatment",
  therapist_day_treatment: "Therapist + day + treatment",
};
const standard = {
  preset: "last30",
  source: "all",
  therapist: "",
  service: "",
  status: "all",
  requested: "all",
  group: "therapist",
  dayBasis: "active",
  view: "summary",
  bonuses: true,
};
// The filters stay as chosen while the app is open. After a refresh, or behind a
// saved link, the address names those that differ from the standard ones.
let saved = { ...standard };
const dashboardStandard = { preset: "last30", source: "all" };
let dashboardSaved = dashboardStandard;
const hours = (n) =>
  (n / 60).toLocaleString("en-GB", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }) + " h";
export async function renderReports(ctx, dashboard = false, snapshot = null) {
  const named = !snapshot && Object.keys(ctx.view || {}).length > 0;
  if (named && dashboard)
    dashboardSaved = { ...dashboardStandard, ...ctx.view };
  else if (named)
    saved = { ...standard, ...ctx.view, bonuses: ctx.view.bonuses !== "no" };
  if (!dashboard && !snapshot && ctx.initialFilters)
    saved = { ...saved, ...ctx.initialFilters, view: "summary" };
  const viewState = snapshot
    ? { ...saved, bonuses: snapshot.includeBonuses !== false }
    : saved;
  const {
    root,
    api,
    esc,
    money,
    stamp,
    clock,
    statusName,
    catalogue,
    isCurrent,
    download,
    openReports,
  } = ctx;
  const choose = (name, label, list, selected) =>
    `<label><span>${label}</span><select name="${name}">${Object.entries(list)
      .map(
        ([v, text]) =>
          `<option value="${esc(v)}" ${v === selected ? "selected" : ""}>${esc(text)}</option>`,
      )
      .join("")}</select></label>`;
  const form = dashboard
    ? {
        ...dashboardSaved,
        group: "therapist",
        dayBasis: "active",
      }
    : { ...viewState };
  const voucherNavigation =
    !snapshot && typeof ctx.openVoucherReports === "function";
  // An imported therapist or treatment is known only once a report names it.
  const withChosen = (list, chosen) =>
    chosen && !Object.hasOwn(list, chosen)
      ? { ...list, [chosen]: "Loading…" }
      : list;
  let report = null,
    sequence = 0,
    loadedQuery = "";
  root.innerHTML = `<form id="report-filter"><div class="report-controls">${choose("preset", "Period", { last7: "Last 7 days", last30: "Last 30 days", last_month: "Last month", ...(!dashboard ? { custom: "Custom dates" } : {}) }, form.preset)}${choose("source", "Data source", { all: "All data", native: "Rei bookings", history: "Imported history" }, form.source || "all")}${!dashboard ? `<label data-custom-date><span>From</span><input type="date" name="from" min="2000-01-01" value="${esc(form.from || "")}"></label><label data-custom-date><span>To</span><input type="date" name="to" min="2000-01-01" value="${esc(form.to || "")}"></label><div class="more-filters" id="report-more">${choose("therapist", "Therapist", withChosen(Object.fromEntries([["", "All therapists"], ...catalogue.therapists.map((t) => [t.id, t.name])]), form.therapist), form.therapist)}${choose("service", "Treatment", withChosen(Object.fromEntries([["", "All treatments"], ...catalogue.services.map((s) => [s.id, `${s.name} · ${s.duration} min`])]), form.service), form.service)}${choose("status", "Status", { all: "All statuses", booked: "Booked", confirmed: "Confirmed", done: "Completed", cancelled: "Cancelled", no_show: "No-show" }, form.status)}${choose("requested", "Client request", { all: "All appointments", yes: "Requested", no: "Not requested" }, form.requested)}${choose("group", "Group by", groups, form.group)}${choose("dayBasis", "Average hours per day", { active: "Days with included treatments", calendar: "All calendar days in period" }, form.dayBasis)}</div>${moreFiltersButton("report-more-toggle", "report-more")}` : ""}<button class="btn" type="submit">Refresh</button></div></form><p class="hint report-period" id="report-period"></p><div id="report-history-dates" class="toolbar" hidden></div><p class="error" id="report-error" role="alert" hidden></p><div id="report-metrics" class="report-metrics"></div>${dashboard && voucherNavigation ? '<div id="report-recent-sales"></div>' : ""}${dashboard ? '<div class="toolbar"><button class="btn" id="open-reports">Open detailed reports</button></div>' : `<div class="toolbar report-view">${choose("view", "View", { summary: "Summary", details: "Appointment list" }, form.view)}<label class="check"><input id="report-bonuses" type="checkbox" ${form.bonuses ? "checked" : ""}>Bonus columns</label>${!snapshot && ctx.openMonthly ? '<button class="btn" type="button" data-schedule>Save as monthly schedule</button>' : ""}<button class="btn" id="report-export" disabled>Export CSV</button></div><div id="report-table"></div><p class="hint report-note" id="report-note"></p>`}`;
  const $ = (id) => root.querySelector("#" + id);
  const filter = $("report-filter");
  const vouchers = $("report-recent-sales");
  function voucherOptions({ preset, source, from, to }) {
    return {
      preset,
      source,
      ...(preset === "custom" ? { from, to } : {}),
    };
  }
  function openVoucherReport(options) {
    if (isCurrent()) ctx.openVoucherReports(options);
  }
  async function loadRecentSales(values, seq) {
    if (!vouchers) return;
    const options = voucherOptions(values);
    const openReport = () => openVoucherReport(options);
    holdHeight(vouchers);
    vouchers.innerHTML =
      '<section class="recent-sales is-loading"><h2>Recent sales</h2><p class="hint" role="status">Loading sales…</p></section>';
    try {
      const query = new URLSearchParams({ ...options, appointments: "1" });
      const data = await api("/reports/vouchers?" + query);
      if (!isCurrent() || seq !== sequence) return;
      renderRecentSales(vouchers, {
        data,
        esc,
        openReport: () =>
          openVoucherReport({ ...options, from: data.from, to: data.to }),
      });
    } catch {
      if (!isCurrent() || seq !== sequence) return;
      vouchers.innerHTML =
        '<section class="recent-sales"><h2>Recent sales</h2><p class="hint" role="alert">Sales could not be loaded.</p><div class="toolbar"><button class="btn" type="button" id="report-sales-retry">Try again</button><button class="btn" type="button" id="report-sales-open">Voucher and package sales</button></div></section>';
      $("report-sales-retry").onclick = () => loadRecentSales(values, seq);
      $("report-sales-open").onclick = openReport;
    }
    releaseHeight(vouchers);
  }
  // A saved monthly report has no filters of its own to come back to.
  function keepFilters() {
    if (snapshot) return;
    if (dashboard) ctx.keepView(dashboardSaved);
    else
      ctx.keepView({ ...viewState, bonuses: viewState.bonuses ? "yes" : "no" });
  }
  function datesVisibility() {
    root.querySelectorAll("[data-custom-date]").forEach((el) => {
      el.hidden = filter.elements.preset.value !== "custom";
      el.querySelector("input").required = !el.hidden;
    });
  }
  const labelMoreFilters = $("report-more-toggle")
    ? mountMoreFilters(
        $("report-more-toggle"),
        () =>
          ["therapist", "service", "status", "requested"].filter(
            (name) => !["", "all"].includes(filter.elements[name].value),
          ).length,
      )
    : () => {};
  function showError(error) {
    $("report-error").textContent = error.message;
    $("report-error").hidden = false;
  }
  function openDashboardDetails(range = {}) {
    if (!dashboard || !report || !isCurrent()) return;
    openReports({
      preset: report.options.preset,
      from: report.options.from,
      to: report.options.to,
      source: report.options.source,
      group: report.options.group,
      dayBasis: report.options.dayBasis,
      therapist: "",
      service: "",
      status: "all",
      requested: "all",
      ...range,
    });
  }
  function metric(label, value, change, format, { cost, parts = [] } = {}) {
    let note = "";
    if (change) {
      const sign =
        change.difference > 0 ? "+" : change.difference < 0 ? "−" : "";
      // No percentage when the previous value is zero; "Previous" below shows it.
      const percent =
        change.percent == null
          ? ""
          : ` · ${Math.abs(change.percent).toFixed(1)}%`;
      note = `<p class="report-change ${cost ? "neutral" : change.difference < 0 ? "down" : change.difference > 0 ? "up" : "neutral"}">${sign}${esc(format(Math.abs(change.difference)))}${esc(percent)}</p><small>Previous: ${esc(format(change.previous))}</small>`;
    }
    const split = parts.length
      ? `<dl class="report-metric-parts">${parts.map(([name, amount]) => `<div><dt>${esc(name)}</dt><dd>${esc(money(amount))}</dd></div>`).join("")}</dl>`
      : "";
    return `<article class="report-metric"><span>${label}</span><strong>${esc(value)}</strong>${split}${note}</article>`;
  }
  function paidWith(r) {
    if (r.rowSource === "history") return "Unknown";
    if (r.packageCents) return "Package";
    if (r.status !== "done") return "—";
    if (!r.voucherCents) return "Paid directly";
    return r.directCents
      ? `Voucher ${money(r.voucherCents)}, directly ${money(r.directCents)}`
      : "Voucher";
  }
  const optionalMoney = (n) => (n == null ? "Unavailable" : money(n));
  const yesNo = (v) => (v == null ? "Unknown" : v ? "Yes" : "No");
  const sourceValue = (amount, currency, digits) =>
    amount == null || !currency || digits == null
      ? "Unavailable"
      : `${currency} ${(amount / 10 ** digits).toLocaleString("en-GB", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
  const sourceTotals = (r) => {
    const amounts = (r.sourceNetSales || []).map((a) =>
      sourceValue(a.amountMinor, a.currency, a.minorUnitDigits),
    );
    if (r.unavailableMoneyRows)
      amounts.push(`${r.unavailableMoneyRows} unavailable`);
    return (
      amounts.join(" · ") || (r.historicalTreatments ? "Unavailable" : "—")
    );
  };
  function refreshCatalogues() {
    if (dashboard || !report.filters) return;
    for (const [field, list, label] of [
      ["therapist", report.filters.therapists, "All therapists"],
      ["service", report.filters.services, "All treatments"],
    ]) {
      if (!Array.isArray(list)) continue;
      const select = filter.elements[field],
        selected = select.value;
      // A saved link can name someone the reports no longer list.
      if (selected && !list.some(({ id }) => id === selected))
        list.push({ id: selected, name: "No longer listed", duration: 0 });
      select.innerHTML =
        `<option value="">${label}</option>` +
        list
          .map(
            (item) =>
              `<option value="${esc(item.id)}">${esc(item.name)}${item.duration ? ` · ${esc(item.duration)} min` : ""}</option>`,
          )
          .join("");
      select.value = selected;
    }
  }
  function renderData() {
    if (!report) return;
    const t = report.totals,
      c = report.comparison;
    const { from, to, previousFrom, previousTo } = report.options;
    $("report-period").textContent =
      `${dateRange(from, to)}. ${c ? `Compared with ${dateRange(previousFrom, previousTo)}.${["last7", "last30"].includes(report.options.preset) ? " Today is not included." : ""}` : "Full-day comparison is unavailable for periods including today or future dates."}`;
    const imported = (t.historicalRows || 0) > 0;
    const combined = imported || report.options.source === "history";
    const history = report.history;
    if (history?.totalRows && !imported && report.options.source !== "native")
      $("report-period").textContent +=
        ` No imported records match this selection. Imported history covers ${dateRange(history.minDate, history.maxDate)}; check the dates and filters.`;
    const datesAction = $("report-history-dates");
    datesAction.hidden = !(
      history?.totalRows &&
      !imported &&
      report.options.source !== "native" &&
      !snapshot
    );
    datesAction.innerHTML = "";
    if (!datesAction.hidden) {
      const earliest = new Date(
        Date.parse(history.maxDate + "T12:00:00Z") - 365 * 86400000,
      )
        .toISOString()
        .slice(0, 10);
      const clipped = history.minDate < earliest;
      const selectedRange = {
        preset: "custom",
        from: clipped ? earliest : history.minDate,
        to: history.maxDate,
      };
      datesAction.innerHTML = `<button class="btn" type="button" id="report-show-history-dates">Show imported dates${clipped ? " (latest 366 days)" : ""}</button>`;
      $("report-show-history-dates").onclick = () => {
        if (!isCurrent()) return;
        if (dashboard) {
          openDashboardDetails(selectedRange);
        } else {
          for (const [key, value] of Object.entries(selectedRange))
            filter.elements[key].value = value;
          datesVisibility();
          load();
        }
      };
    }
    if (t.nativeOverlapRows)
      $("report-period").textContent +=
        ` ${t.nativeOverlapRows} imported records overlap a Rei booking and are excluded from totals. Review the appointment list.`;
    // Reports saved before packages were added have no payment split.
    const split = t.directCents != null && report.options.source !== "history";
    const { sales } = report;
    const sold = (label, { count }) => `${label} · ${count} sold`;
    $("report-metrics").innerHTML =
      (sales
        ? metric(
            imported ? "Rei money received" : "Money received",
            money(t.receivedCents),
            c?.receivedCents,
            money,
            {
              parts: [
                ["Treatments paid directly", t.directCents],
                [sold("Packages", sales.package), t.packageSalesCents],
                [sold("Gift vouchers", sales.voucher), t.voucherSalesCents],
              ],
            },
          )
        : "") +
      (report.options.source === "history"
        ? ""
        : metric(
            imported ? "Rei treatment revenue" : "Treatment revenue",
            money(t.revenueCents),
            c?.revenueCents,
            money,
            {
              parts: split
                ? [
                    ["Paid directly", t.directCents],
                    ["Prepaid with packages", t.packageCents],
                    ["Prepaid with vouchers", t.voucherCents],
                  ]
                : [],
            },
          )) +
      metric(
        combined ? "Included treatments" : "Completed massages",
        String(t.includedTreatments ?? t.completed),
        c?.includedTreatments || c?.completed,
        String,
      ) +
      metric(
        combined ? "Included treatment hours" : "Completed massage hours",
        hours(t.totalMinutes),
        c?.totalMinutes,
        hours,
      ) +
      (!dashboard && viewState.bonuses && report.options.source !== "history"
        ? metric(
            imported ? "Rei earned bonuses" : "Earned bonuses",
            money(t.totalBonusCents),
            c?.totalBonusCents,
            money,
            { cost: true },
          )
        : "") +
      (imported
        ? metric("Imported source net sales", sourceTotals(t), null, String) +
          metric(
            "Imported visits",
            String(t.historicalVisits),
            c?.historicalVisits,
            String,
          )
        : "");
    fitAmounts($("report-metrics"));
    if (imported)
      $("report-period").textContent +=
        ` ${t.unknownRequested || 0} imported requests and ${t.unknownCompletion || 0} source completion states are unknown. Imported dates remain the dates recorded by the source.`;
    if (dashboard) return;
    $("report-note").textContent = imported
      ? "Rei hours, revenue and bonuses count completed bookings. Imported treatments and hours include every supplied status except No Show, Canceled and Cancelled; the original status and completion evidence stay unchanged. Imported visits count each source appointment once within a group, so visit counts across groups may not add up. Source net sales are separate from Rei revenue and never converted between currencies. Missing or ambiguous source amounts, full prices, requests and bonuses stay unavailable. Current bonus rates are never applied to imported history."
      : "Hours, treatment revenue and bonuses count completed Rei bookings. Revenue is the treatment value after discount, before bonuses and other costs. Requested bonus hours count fulfilled requests; a replacement therapist earns the regular rate. Percentage bonuses use the full price. Bonus cents are reconciled per therapist and category within this filtered period.";
    if (split)
      $("report-note").textContent += sales
        ? " Money received adds treatments paid directly to packages and gift vouchers sold in this period, after refunds and voids. A treatment paid with a package or voucher is not counted as received again."
        : ` Money received covers ${ctx.starredOnly ? "everything with a star" : "the whole salon"}, so it is hidden while a therapist, treatment, status or request filter is used.`;
    const bonus = viewState.bonuses,
      details = viewState.view === "details";
    let heads,
      rows,
      footer = "";
    // In the list of appointments only these columns hold figures; in the
    // summary all but the first do.
    const figures = new Set();
    const cells = (values) =>
      values
        .map(
          (v, index) =>
            `<td${figures.has(index) ? ' class="figure"' : ""}>${esc(v)}</td>`,
        )
        .join("");
    const summary = (r) => [
      r.label,
      r.appointments,
      r.includedTreatments ?? r.completed,
      r.cancelled,
      r.noShow,
      r.pending,
      hours(r.totalMinutes),
      hours(r.regularMinutes),
      hours(r.requestedMinutes),
      money(r.revenueCents),
      ...(split
        ? [r.directCents, r.packageCents, r.voucherCents].map(money)
        : []),
      money(r.averageRevenueCents),
      r.dayCount,
      hours(r.averageMinutesPerDay),
      ...(imported
        ? [
            r.historicalTreatments,
            r.historicalVisits,
            hours(r.historicalMinutes),
            sourceTotals(r),
            r.nativeOverlapRows,
          ]
        : []),
      ...(bonus
        ? [
            money(r.regularBonusCents),
            money(r.requestedBonusCents),
            money(r.totalBonusCents),
          ]
        : []),
    ];
    if (details) {
      heads = [
        "Source",
        "Therapist",
        "Treatment date",
        "Time",
        "Treatment",
        "Minutes",
        "Full price",
        "After discount",
        ...(split ? ["Paid with"] : []),
        "Booked on",
        "Status",
        "Cancelled on",
        "Requested",
        "Requested therapist",
        "Request fulfilled",
        ...(imported
          ? [
              "Source net sales",
              "Source completion",
              "Source time zone",
              "Included",
              "Review note",
            ]
          : []),
        ...(bonus ? ["Bonus rule", "Earned bonus"] : []),
      ];
      for (const [index, head] of heads.entries())
        if (
          [
            "Minutes",
            "Full price",
            "After discount",
            "Source net sales",
            "Earned bonus",
          ].includes(head)
        )
          figures.add(index);
      rows = report.details.map((r) =>
        cells([
          r.rowSource === "history" ? "Imported history" : "Rei booking",
          r.therapist,
          r.date,
          clock(r.start),
          r.treatment,
          r.duration,
          optionalMoney(r.grossCents),
          optionalMoney(r.netCents),
          ...(split ? [paidWith(r)] : []),
          r.rowSource === "history"
            ? r.sourceCreatedAt?.raw || "Unknown"
            : r.createdAt
              ? stamp(r.createdAt)
              : "Unknown",
          r.rowSource === "history"
            ? (Object.hasOwn(r, "statusLabel")
                ? r.statusLabel
                : r.sourceStatus) || "Unknown"
            : statusName(r.status),
          r.rowSource === "history"
            ? r.sourceCancelledAt?.raw || "Unknown"
            : r.cancelledAt
              ? stamp(r.cancelledAt)
              : "—",
          yesNo(r.requested),
          r.requestedTherapist || "—",
          yesNo(r.requestFulfilled),
          ...(imported
            ? [
                r.rowSource === "history"
                  ? sourceValue(
                      r.sourceNetSalesMinor,
                      r.currency,
                      r.minorUnitDigits,
                    )
                  : "—",
                (r.sourceCompletionState ?? r.completionState) ===
                "not_completed"
                  ? "Not completed"
                  : (r.sourceCompletionState ?? r.completionState) ===
                      "completed"
                    ? "Completed"
                    : r.rowSource === "history"
                      ? "Unknown"
                      : "—",
                r.rowSource === "history"
                  ? r.sourceTimeZone || "Unknown"
                  : "Europe/Belgrade",
                yesNo(r.included ?? r.status === "done"),
                r.nativeOverlap
                  ? "Overlaps a Rei booking; excluded from totals"
                  : r.moneyIssue || "—",
              ]
            : []),
          ...(bonus
            ? [
                r.bonusMode == null
                  ? "Unavailable"
                  : r.bonusMode === "hourly"
                    ? `${money(r.bonusRate)}/h`
                    : `${(r.bonusRate / 100).toFixed(2)}% of full price`,
                optionalMoney(r.bonusCents),
              ]
            : []),
        ]),
      );
    } else {
      heads = [
        groups[report.options.group],
        "Appointments",
        combined ? "Included treatments" : "Completed",
        "Cancelled",
        "No-show",
        "Pending",
        "Total hours",
        combined ? "Rei regular hours" : "Regular hours",
        combined ? "Rei requested hours" : "Requested hours",
        combined ? "Rei treatment revenue" : "Treatment revenue",
        ...(split
          ? ["Paid directly", "Prepaid with packages", "Prepaid with vouchers"]
          : []),
        combined
          ? "Avg. Rei revenue / completed booking"
          : "Avg. revenue / massage",
        report.options.dayBasis === "active"
          ? "Days with massages"
          : "Calendar days",
        "Avg. hours / day",
        ...(imported
          ? [
              "Imported treatments",
              "Imported visits",
              "Imported hours",
              "Imported source net sales",
              "Overlapping history excluded",
            ]
          : []),
        ...(bonus
          ? combined
            ? ["Rei regular bonus", "Rei requested bonus", "Rei total bonus"]
            : ["Regular bonus", "Requested bonus", "Total bonus"]
          : []),
      ];
      rows = report.groups.map((r) => cells(summary(r)));
      footer = `<tfoot><tr>${cells(summary({ ...t, label: "TOTAL" }))}</tr></tfoot>`;
    }
    $("report-table").innerHTML =
      `<p class="hint">${report.details.length} records in this report. Scroll the table sideways to see every column.</p><div class="table-wrap report-table" tabindex="0" role="region" aria-label="${details ? "Appointment list" : "Summary report"}"><table${details ? "" : ' class="is-figures"'}><thead><tr>${heads.map((h, index) => `<th scope="col"${figures.has(index) ? ' class="figure"' : ""}>${esc(h).replace(/\w+-\w+/g, "<span>$&</span>")}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r}</tr>`).join("") || `<tr><td colspan="${heads.length}">No appointments match this period and filters.</td></tr>`}</tbody>${footer}</table></div>`;
    $("report-export").disabled = false;
  }
  // Stale results go as soon as the filters change, so an export never uses
  // other filters than those shown.
  const results = dashboard
    ? [$("report-metrics")]
    : [$("report-metrics"), $("report-table")];
  function clearReport(message) {
    const seq = ++sequence;
    report = null;
    $(dashboard ? "open-reports" : "report-export").disabled = true;
    $("report-error").hidden = true;
    $("report-history-dates").hidden = true;
    $("report-period").textContent = message;
    for (const element of results) {
      holdHeight(element);
      element.replaceChildren();
    }
    return seq;
  }
  async function load() {
    const seq = clearReport("Loading report…");
    const values = Object.fromEntries(new FormData(filter));
    if (dashboard)
      dashboardSaved = { preset: values.preset, source: values.source };
    else Object.assign(viewState, values);
    keepFilters();
    const query = new URLSearchParams(values).toString();
    void loadRecentSales(values, seq);
    try {
      const next = snapshot || (await api("/reports/appointments?" + query));
      if (!isCurrent() || seq !== sequence) return;
      report = next;
      loadedQuery = loadedReportQuery(query, next.options);
      if (!dashboard) {
        for (const key of ["from", "to"])
          if (!filter.elements[key].value)
            filter.elements[key].value = next.options[key];
      }
      refreshCatalogues();
      renderData();
      if (dashboard) $("open-reports").disabled = false;
    } catch (error) {
      if (isCurrent() && seq === sequence) {
        $("report-period").textContent = "";
        showError(error);
      }
    }
    if (seq === sequence) results.forEach(releaseHeight);
  }
  filter.onsubmit = (e) => {
    e.preventDefault();
    load();
  };
  filter.onchange = (event) => {
    // Custom dates start from the period on screen.
    if (event.target.name === "preset" && !dashboard && report)
      for (const key of ["from", "to"])
        filter.elements[key].value = report.options[key];
    datesVisibility();
    if (filter.checkValidity()) void load();
    else {
      clearReport("Choose both dates.");
      results.forEach(releaseHeight);
    }
  };
  datesVisibility();
  if (dashboard) $("open-reports").onclick = () => openDashboardDetails();
  else {
    root.querySelector('[name="view"]').onchange = (e) => {
      viewState.view = e.target.value;
      keepFilters();
      renderData();
    };
    $("report-bonuses").onchange = (e) => {
      viewState.bonuses = e.target.checked;
      keepFilters();
      renderData();
    };
    $("report-export").onclick = async () => {
      if (!report) return;
      const button = $("report-export");
      button.disabled = true;
      try {
        await download(
          loadedQuery +
            `&view=${viewState.view}&bonuses=${viewState.bonuses ? "1" : "0"}`,
        );
      } catch (error) {
        if (isCurrent()) showError(error);
      } finally {
        if (isCurrent() && report) button.disabled = false;
      }
    };
  }
  if (snapshot) {
    filter.hidden = true;
    $("report-bonuses").disabled = true;
  } else if (!dashboard && ctx.openMonthly)
    root.querySelector("[data-schedule]").onclick = () =>
      ctx.openMonthly({
        ...Object.fromEntries(new FormData(filter)),
        bonuses: viewState.bonuses,
      });
  // The first load measures these empty cards before it removes them, so what
  // stands below them is in place before the numbers arrive.
  if (!snapshot) {
    const none = { difference: 0, percent: 0, previous: 0 },
      card = (label, parts = []) =>
        metric(label, "0", none, String, { parts: parts.map((n) => [n, 0]) });
    $("report-metrics").innerHTML = [
      ...(form.source === "history"
        ? []
        : [
            card("Money received", ["Direct", "Packages", "Vouchers"]),
            card("Treatment revenue", ["Direct", "Packages", "Vouchers"]),
          ]),
      card("Completed massages"),
      card("Completed massage hours"),
      ...(!dashboard && form.bonuses && form.source !== "history"
        ? [card("Earned bonuses")]
        : []),
    ].join("");
  }
  await load();
}
