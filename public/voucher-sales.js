import {
  HISTORY_PREVIEW_LIMITS,
  parseHistoryCSV,
} from "./history-preview-helpers.js";
import { dateRange, loadedReportQuery } from "./report-dates.js";

const periods = {
  last30: "Last 30 days",
  last7: "Last 7 days",
  last_month: "Last month",
  custom: "Custom dates",
};
const sources = {
  all: "All voucher sales",
  native: "Rei voucher sales",
  history: "Imported voucher sales",
};
const sourceRows = { native: "Rei sales", history: "Imported sales" };
const importFields = {
  reference: [
    "Sale reference",
    "reference",
    "sale reference",
    "sale id",
    "voucher code",
    "gift card code",
    "code",
  ],
  soldOn: [
    "Sale date",
    "date",
    "sale date",
    "sold on",
    "date sold",
    "purchase date",
    "issue date",
  ],
  originalCents: [
    "Amount paid",
    "amount paid",
    "paid amount",
    "purchase amount",
    "sale amount",
    "total sales",
  ],
  refundCents: ["Refund amount (optional)", "refund amount", "refunded amount"],
  voidCents: ["Void amount (optional)", "void amount", "voided amount"],
};
const monthNames = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec"
  .toLowerCase()
  .split(" ");
const importRowLimit = 1000;
const countText = new Intl.NumberFormat("en-GB");
const displayDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const selected = (left, right) => (left === right ? " selected" : "");

const select = (name, label, choices, value) =>
  `<label><span>${label}</span><select name="${name}">${Object.entries(choices)
    .map(
      ([key, text]) =>
        `<option value="${key}"${selected(key, value)}>${text}</option>`,
    )
    .join("")}</select></label>`;

function table(title, columns, rows) {
  return `<div class="table-wrap voucher-sales-table" tabindex="0" role="region" aria-label="${title}"><table><thead><tr>${columns.map((column) => `<th scope="col">${column}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></div>`;
}

function voucherView(root, esc, money) {
  const $ = (id) => root.querySelector(`#${id}`);
  const safe = (value) => esc(String(value ?? ""));
  return {
    $,
    safe,
    amount: (value) => safe(money(value)),
    count: (value) => safe(countText.format(value)),
    dateText: (value) =>
      safe(displayDate.format(new Date(value + "T12:00:00Z"))),
    show(id, text) {
      const element = $(id);
      element.textContent = text;
      element.hidden = !text;
    },
  };
}

function parseSaleDate(value, format) {
  const raw = value.trim();
  let year, month, day;
  if (format === "iso") {
    [, year, month, day] = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw) ?? [];
  } else if (format === "month-name") {
    let monthName;
    [, day, monthName, year] =
      /^(\d{1,2}) ([a-z]{3}) (\d{4})(?:, (?:(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?|(?:0?[1-9]|1[0-2]):[0-5]\d(?::[0-5]\d)?\s?(?:AM|PM)))?$/i.exec(
        raw,
      ) ?? [];
    month = monthNames.indexOf(monthName?.toLowerCase()) + 1;
  } else {
    const parts = /^(\d{1,2})([/.])(\d{1,2})\2(\d{4})\.?$/.exec(raw) ?? [];
    [, day, , month, year] = parts;
    if (format === "mdy") [day, month] = [month, day];
  }
  if (!year || !month || !day) return null;
  const iso = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const date = new Date(iso + "T00:00:00Z");
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso
    ? null
    : iso;
}

function parseSaleAmount(value, format) {
  const raw = value.trim();
  if (!raw) return null;
  const amount = raw
    .replace(/^RSD\s*|\s*RSD$/gi, "")
    .replace(/[\u00a0\u202f]/g, " ")
    .trim();
  const pattern =
    format === "comma"
      ? /^((?:\d{1,3}(?:\.\d{3})+)|(?:\d{1,3}(?: \d{3})+)|\d+)(?:,(\d{1,2}))?$/
      : /^((?:\d{1,3}(?:,\d{3})+)|(?:\d{1,3}(?: \d{3})+)|\d+)(?:\.(\d{1,2}))?$/;
  const parts = pattern.exec(amount);
  if (!parts) return null;
  const [, whole, fraction = ""] = parts;
  const cents =
    Number(whole.replace(/[, .]/g, "")) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(cents) ? cents : null;
}

function mapSales(parsed, form) {
  const indices = Object.fromEntries(
    Object.keys(importFields).map((field) => {
      const value = form.elements[field].value;
      return [field, value === "" ? null : Number(value)];
    }),
  );
  const used = Object.values(indices).filter((index) => index !== null);
  if (new Set(used).size !== used.length)
    throw new Error("Choose a different CSV column for each field.");
  return parsed.rows.map((source, index) => {
    const row = {};
    for (const [field, column] of Object.entries(indices)) {
      const value = column === null ? "" : source[column];
      const normalized =
        field === "reference"
          ? value.trim() || null
          : field === "soldOn"
            ? parseSaleDate(value, form.elements.dateFormat.value)
            : parseSaleAmount(value, form.elements.amountFormat.value);
      const optionalAmount = field === "refundCents" || field === "voidCents";
      if (normalized === null && !(optionalAmount && !value.trim()))
        throw new Error(
          `Data row ${index + 1}: check ${importFields[field][0].replace(" (optional)", "").toLowerCase()} and the selected format.`,
        );
      row[field] = normalized;
    }
    if (row.originalCents === 0) {
      row.refundCents ??= 0;
      row.voidCents ??= 0;
    }
    return row;
  });
}

export async function renderVoucherSales({
  root,
  api,
  esc,
  money,
  isCurrent,
  download,
  initialFilters = {},
  openReports,
  openImports,
}) {
  const { $, safe, amount, count, dateText, show } = voucherView(
    root,
    esc,
    money,
  );
  const requestedPreset = initialFilters?.preset;
  const preset =
    Object.hasOwn(periods, requestedPreset) &&
    (requestedPreset !== "custom" || (initialFilters.from && initialFilters.to))
      ? requestedPreset
      : "last30";
  const requestedSource = initialFilters?.source;
  const source = Object.hasOwn(sources, requestedSource)
    ? requestedSource
    : "all";
  root.innerHTML = `<div class="voucher-sales-view">
    <div class="toolbar"><button class="btn" id="voucher-report-back" type="button">Back to Reports</button>${openImports ? '<button class="btn" id="voucher-report-imports" type="button">Imports</button>' : ""}</div>
    <form id="voucher-report-filter" class="report-controls">
      ${select("preset", "Period", periods, preset)}
      ${select("source", "Voucher sales source", sources, source)}
      <label data-voucher-custom hidden><span>From</span><input type="date" name="from" min="2000-01-01" value="${safe(initialFilters?.from)}"></label>
      <label data-voucher-custom hidden><span>To</span><input type="date" name="to" min="2000-01-01" value="${safe(initialFilters?.to)}"></label>
      <button class="btn" type="submit">Refresh</button>
    </form>
    <p class="hint report-period" id="voucher-report-status" role="status"></p>
    <p class="error" id="voucher-report-error" role="alert" hidden></p>
    <div class="report-metrics" id="voucher-report-metrics"></div>
    <div id="voucher-report-results"></div>
    <div class="toolbar"><button class="btn" id="voucher-report-export" type="button" disabled>Export CSV</button></div>
  </div>`;
  const filter = $("voucher-report-filter"),
    exportButton = $("voucher-report-export");
  let reportSequence = 0,
    loadedQuery = "",
    downloading = false;

  function dateControls() {
    const custom = filter.elements.preset.value === "custom";
    root.querySelectorAll("[data-voucher-custom]").forEach((label) => {
      label.hidden = !custom;
      const input = label.querySelector("input");
      input.required = custom;
      input.disabled = !custom;
    });
  }
  function resetReport(message, busy = false) {
    loadedQuery = "";
    exportButton.disabled = true;
    show("voucher-report-status", message);
    show("voucher-report-error", "");
    $("voucher-report-metrics").replaceChildren();
    $("voucher-report-results").replaceChildren();
    $("voucher-report-results").setAttribute("aria-busy", busy);
  }
  function netValue(row) {
    if (!row.unknownNetRows) return amount(row.netCents);
    if (row.knownNetRows === 0) return "Unavailable";
    return `${amount(row.netCents)} <small class="hint">known only</small>`;
  }
  function saleCells(row) {
    return `<td>${count(row.count)}</td><td>${amount(row.originalCents)}</td><td>${amount(row.refundCents)}</td><td>${amount(row.voidCents)}</td><td>${netValue(row)}</td>`;
  }
  function renderData(report, selectedSource) {
    const { totals, days, bySource } = report;
    show("voucher-report-status", dateRange(report.from, report.to));
    $("voucher-report-metrics").innerHTML = [
      ["Net voucher sales", netValue(totals)],
      ["Vouchers sold", count(totals.count)],
      ["Voucher amount paid", amount(totals.originalCents)],
      ["Recorded refunds", amount(totals.refundCents)],
      ["Recorded voids", amount(totals.voidCents)],
    ]
      .map(
        ([label, value]) =>
          `<article class="report-metric"><span>${label}</span><strong>${value}</strong></article>`,
      )
      .join("");
    const voucherColumns = [
      "Vouchers sold",
      "Amount paid",
      "Recorded refunds",
      "Recorded voids",
      "Net voucher sales",
    ];
    const selectedSources =
      selectedSource === "all" ? Object.keys(sourceRows) : [selectedSource];
    const sourceTable = table(
      "Voucher sales by source",
      ["Sales source", ...voucherColumns],
      selectedSources
        .map(
          (key) =>
            `<tr><th scope="row">${sourceRows[key]}</th>${saleCells(bySource[key])}</tr>`,
        )
        .join(""),
    );
    const dailyTable = table(
      "Daily voucher sales",
      ["Date", ...voucherColumns],
      days
        // A day whose sales were all voided still belongs here.
        .filter((day) => day.voucher.originalCents)
        .map(
          (day) =>
            `<tr><th scope="row"><time datetime="${safe(day.date)}">${dateText(day.date)}</time></th>${saleCells(day.voucher)}</tr>`,
        )
        .join("") ||
        '<tr><td colspan="6">No voucher sales match this period.</td></tr>',
    );
    // Packages are sold in Rei only; imported history has no package sales.
    const { packages } = report;
    const packageCells = (row) =>
      `<td>${count(row.count)}</td><td>${amount(row.originalCents)}</td><td>${amount(row.refundCents)}</td><td>${amount(row.voidCents)}</td><td>${amount(row.netCents)}</td>`;
    const packageSection = packages
      ? `<section aria-labelledby="package-report-title"><h3 id="package-report-title">Package sales</h3>
      <div class="report-metrics" id="package-report-metrics">${[
        ["Net package sales", amount(packages.netCents)],
        ["Packages sold", count(packages.count)],
        ["Package amount paid", amount(packages.originalCents)],
        ["Package refunds", amount(packages.refundCents)],
        ["Package voids", amount(packages.voidCents)],
      ]
        .map(
          ([label, value]) =>
            `<article class="report-metric"><span>${label}</span><strong>${value}</strong></article>`,
        )
        .join("")}</div>${table(
        "Daily package sales",
        [
          "Date",
          "Packages sold",
          "Amount paid",
          "Refunds",
          "Voids",
          "Net package sales",
        ],
        days
          .filter((day) => day.package.originalCents)
          .map(
            (day) =>
              `<tr><th scope="row"><time datetime="${safe(day.date)}">${dateText(day.date)}</time></th>${packageCells(day.package)}</tr>`,
          )
          .join("") ||
          '<tr><td colspan="6">No packages sold in this period.</td></tr>',
      )}</section>`
      : "";
    const unknown = totals.unknownNetRows
      ? `<p class="hint">${count(totals.unknownNetRows)} ${totals.unknownNetRows === 1 ? "sale has" : "sales have"} unknown refunds or voids. Recorded amounts paid are included. Net sales include only rows with both adjustments known.</p>`
      : "";
    $("voucher-report-results").innerHTML =
      `${unknown}<section aria-label="Voucher sales by source">${sourceTable}</section><section aria-labelledby="voucher-report-days-title"><h3 id="voucher-report-days-title">Daily voucher sales</h3>${dailyTable}</section>${packageSection}`;
  }
  async function loadReport() {
    if (!isCurrent() || !filter.reportValidity()) return;
    const sequence = ++reportSequence;
    resetReport("Loading sales…", true);
    const values = new FormData(filter);
    const query = new URLSearchParams(values).toString();
    try {
      const report = await api(`/reports/vouchers?${query}`);
      if (!isCurrent() || sequence !== reportSequence) return;
      renderData(report, values.get("source"));
      loadedQuery = loadedReportQuery(query, report);
      exportButton.disabled = downloading;
      for (const field of ["from", "to"])
        if (!filter.elements[field].value)
          filter.elements[field].value = report[field];
    } catch (error) {
      if (!isCurrent() || sequence !== reportSequence) return;
      show("voucher-report-status", "");
      show("voucher-report-error", error.message);
    }
    $("voucher-report-results").setAttribute("aria-busy", false);
  }

  $("voucher-report-back").onclick = () => openReports();
  if (openImports) $("voucher-report-imports").onclick = () => openImports();
  filter.onchange = () => {
    reportSequence++;
    dateControls();
    if (filter.checkValidity()) void loadReport();
    else resetReport("Choose both dates.");
  };
  filter.onsubmit = (event) => {
    event.preventDefault();
    void loadReport();
  };
  exportButton.onclick = async () => {
    if (!loadedQuery || downloading || !isCurrent()) return;
    const sequence = reportSequence;
    downloading = true;
    exportButton.disabled = true;
    show("voucher-report-error", "");
    try {
      await download(loadedQuery);
    } catch (error) {
      if (isCurrent() && sequence === reportSequence)
        show("voucher-report-error", error.message);
    } finally {
      downloading = false;
      if (isCurrent()) exportButton.disabled = !loadedQuery;
    }
  };
  dateControls();
  await loadReport();
}

export function renderVoucherImport({
  root,
  api,
  esc,
  money,
  isCurrent,
  openImports,
  openVoucherReports,
}) {
  const { $, safe, amount, count, dateText, show } = voucherView(
    root,
    esc,
    money,
  );
  root.innerHTML = `<div class="toolbar"><button class="btn" id="voucher-import-back" type="button">Back to Imports</button></div>
    <section class="report-access-panel voucher-import" id="voucher-import" aria-label="Import historical voucher sales">
      <p class="hint">Use a UTF-8 CSV in RSD with one row per sold voucher. Map a stable sale reference, sale date, and the amount actually paid. For refunds and voids, use 0 when none was recorded and leave unknown amounts blank. Imported rows appear in reports only.</p>
      <form id="voucher-import-file-form" class="report-controls">
        <label><span>Voucher sales CSV</span><input id="voucher-import-file" type="file" accept=".csv,text/csv" required></label>
        ${select("separator", "Separator", { auto: "Detect automatically", comma: "Comma", semicolon: "Semicolon", tab: "Tab" }, "auto")}
        <button class="btn" id="voucher-import-read" type="submit">Read columns</button>
      </form>
      <p class="error" id="voucher-import-error" role="alert" hidden></p>
      <p class="hint" id="voucher-import-status" role="status" hidden></p>
      ${openVoucherReports ? '<div class="toolbar" id="voucher-import-receipt-actions" hidden><button class="btn" id="voucher-import-open-report" type="button">Open gift voucher sales report</button></div>' : ""}
      <form id="voucher-import-map" hidden></form>
      <section id="voucher-import-review" aria-label="Voucher import review" hidden></section>
    </section>`;
  const fileForm = $("voucher-import-file-form"),
    mapping = $("voucher-import-map"),
    review = $("voucher-import-review"),
    receiptActions = $("voucher-import-receipt-actions"),
    reportButton = $("voucher-import-open-report");
  let parsed = null,
    importBusy = false;

  function clearReview() {
    review.hidden = true;
    review.replaceChildren();
  }
  function setBusy(value) {
    importBusy = value;
    for (const form of [fileForm, mapping, review])
      form.querySelectorAll("button, input, select").forEach((element) => {
        element.disabled =
          value ||
          (element.id === "voucher-import-confirm" &&
            !$("voucher-import-ack")?.checked);
      });
  }
  function renderMapping() {
    const headerNames = parsed.headers.map((header) => header.trim());
    const matchColumns = (aliases) =>
      headerNames.flatMap((header, column) =>
        aliases.includes(header.toLowerCase()) ? [column] : [],
      );
    const dateColumns = matchColumns(importFields.soldOn.slice(1));
    const dateFormat =
      dateColumns.length === 1 &&
      parsed.rows.every((row) =>
        parseSaleDate(row[dateColumns[0]], "month-name"),
      )
        ? "month-name"
        : "iso";
    const fields = Object.entries(importFields)
      .map(([name, [label, ...aliases]], index) => {
        const matching = matchColumns(aliases);
        const options = headerNames
          .map(
            (header, column) =>
              `<option value="${column}"${selected(column, matching.length === 1 ? matching[0] : null)}>${safe(header)} · column ${column + 1}</option>`,
          )
          .join("");
        return `<label><span>${label}</span><select name="${name}"${index < 3 ? " required" : ""}><option value="">${index < 3 ? "Choose column" : "No column"}</option>${options}</select></label>`;
      })
      .join("");
    mapping.innerHTML = `<div class="report-controls">${fields}${select("dateFormat", "Date format", { iso: "YYYY-MM-DD", dmy: "DD/MM/YYYY or DD.MM.YYYY", mdy: "MM/DD/YYYY", "month-name": "D Mon YYYY (optional time)" }, dateFormat)}${select("amountFormat", "Amount format", { dot: "1,234.56", comma: "1.234,56" }, "dot")}</div><label class="check voucher-import-ack"><input id="voucher-import-currency" type="checkbox" required>The amounts in this CSV are in RSD.</label><button class="btn primary" id="voucher-import-preview" type="submit">Preview import</button>`;
    mapping.hidden = false;
  }
  function renderReview(result, rows) {
    const adjustment = (cents) => (cents === null ? "Unknown" : amount(cents));
    const previewRows = rows
      .slice(0, 10)
      .map(
        (row) =>
          `<tr><th scope="row">${safe(row.reference)}</th><td>${dateText(row.soldOn)}</td><td>${amount(row.originalCents)}</td><td>${adjustment(row.refundCents)}</td><td>${adjustment(row.voidCents)}</td></tr>`,
      )
      .join("");
    const issues = result.issues ?? [];
    const { counts, totals } = result;
    review.innerHTML = `<h3 tabindex="-1" id="voucher-import-review-title">Review historical voucher sales</h3>
      <p>${count(rows.length)} voucher sales reviewed.</p>
      <ul class="voucher-import-counts"><li>New <strong>${count(counts.new)}</strong></li><li>Duplicates <strong>${count(counts.duplicates)}</strong></li><li>Conflicts <strong>${count(counts.conflicts)}</strong></li>${totals.unknownNetRows ? `<li>Unknown net <strong>${count(totals.unknownNetRows)}</strong></li>` : ""}</ul>
      <p class="hint">Reviewed amount paid ${amount(totals.originalCents)} · Recorded refunds ${amount(totals.refundCents)} · Recorded voids ${amount(totals.voidCents)}</p>
      ${totals.unknownNetRows ? '<p class="hint">For an exact net total, include the refund and void amounts before confirming. Confirmed rows are kept as the original import evidence.</p>' : ""}
      ${issues.length ? `<ul class="voucher-import-issues">${issues.map((issue) => `<li>Data row ${safe(issue.row)} · ${safe(issue.message)}</li>`).join("")}</ul>` : ""}
      ${rows.length > 10 ? '<p class="hint">First 10 rows from the reviewed file.</p>' : ""}
      ${table("Mapped voucher sales", ["Sale reference", "Sale date", "Amount paid", "Refunds", "Voids"], previewRows)}
      ${result.canConfirm ? '<label class="check voucher-import-ack"><input id="voucher-import-ack" type="checkbox">I reviewed the dates and amounts in RSD. Add these sales to reporting history.</label><button class="btn primary" id="voucher-import-confirm" type="button" disabled>Confirm historical import</button>' : '<p class="hint">Resolve conflicts and preview the file again before importing.</p>'}`;
    review.hidden = false;
    $("voucher-import-review-title").focus({ preventScroll: true });
    if (!result.canConfirm) return;
    $("voucher-import-ack").onchange = (event) => {
      $("voucher-import-confirm").disabled =
        importBusy || !event.target.checked;
    };
    $("voucher-import-confirm").onclick = async () => {
      if (!isCurrent() || importBusy || !$("voucher-import-ack").checked)
        return;
      setBusy(true);
      show("voucher-import-error", "");
      show("voucher-import-status", "Saving historical voucher sales…");
      try {
        const saved = await api("/reports/voucher-import/confirm", {
          method: "POST",
          body: { rows, reviewToken: result.reviewToken },
        });
        if (!isCurrent()) return;
        clearReview();
        parsed = null;
        mapping.hidden = true;
        mapping.replaceChildren();
        $("voucher-import-file").value = "";
        show(
          "voucher-import-status",
          `Historical voucher sales saved · ${count(saved.created)} added · ${count(saved.duplicates)} skipped as duplicates.`,
        );
        setBusy(false);
        if (receiptActions) receiptActions.hidden = false;
        (reportButton || $("voucher-import-file")).focus({
          preventScroll: true,
        });
      } catch (error) {
        if (!isCurrent()) return;
        show("voucher-import-status", "");
        show("voucher-import-error", error.message);
      } finally {
        if (isCurrent()) setBusy(false);
      }
    };
  }

  $("voucher-import-back").onclick = () => openImports();
  if (reportButton)
    reportButton.onclick = () => openVoucherReports({ source: "history" });
  fileForm.onchange = () => {
    parsed = null;
    mapping.hidden = true;
    mapping.replaceChildren();
    clearReview();
    if (receiptActions) receiptActions.hidden = true;
    show("voucher-import-error", "");
    show("voucher-import-status", "");
  };
  fileForm.onsubmit = async (event) => {
    event.preventDefault();
    if (!isCurrent() || importBusy) return;
    clearReview();
    parsed = null;
    mapping.hidden = true;
    show("voucher-import-error", "");
    show("voucher-import-status", "Reading CSV…");
    setBusy(true);
    try {
      const file = $("voucher-import-file").files[0];
      if (file.size > HISTORY_PREVIEW_LIMITS.bytes)
        throw new Error("Choose a CSV file of 25 MiB or smaller.");
      const separator = { comma: ",", semicolon: ";", tab: "\t", auto: "auto" }[
        fileForm.elements.separator.value
      ];
      const bytes = await file.arrayBuffer();
      if (!isCurrent()) return;
      let text;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        throw new Error(
          "Save the file as UTF-8 CSV and read the columns again.",
        );
      }
      parsed = parseHistoryCSV(text, separator);
      if (parsed.rows.length > importRowLimit)
        throw new Error(
          "Use a CSV with at most 1,000 voucher sales per import. Keep the original sale references in each file.",
        );
      show(
        "voucher-import-status",
        `${count(parsed.rows.length)} rows. Match the source columns below.`,
      );
      renderMapping();
    } catch (error) {
      if (!isCurrent()) return;
      show("voucher-import-status", "");
      show("voucher-import-error", error.message);
    } finally {
      if (isCurrent()) setBusy(false);
    }
  };
  mapping.onchange = () => {
    clearReview();
    show("voucher-import-error", "");
    show("voucher-import-status", "");
  };
  mapping.onsubmit = async (event) => {
    event.preventDefault();
    if (!parsed || importBusy || !isCurrent()) return;
    clearReview();
    show("voucher-import-error", "");
    show("voucher-import-status", "Reviewing historical voucher sales…");
    setBusy(true);
    try {
      const rows = mapSales(parsed, mapping);
      const result = await api("/reports/voucher-import/preview", {
        method: "POST",
        body: { rows },
      });
      if (!isCurrent()) return;
      show("voucher-import-status", "");
      renderReview(result, rows);
    } catch (error) {
      if (!isCurrent()) return;
      show("voucher-import-status", "");
      show("voucher-import-error", error.message);
    } finally {
      if (isCurrent()) setBusy(false);
    }
  };
}
