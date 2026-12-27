import { leadingGraphemes } from "./display-text.js";
import { starredPath } from "./first-answers.js";
import {
  balanceLabel,
  packageName,
  paymentMethods,
  saleAmount,
  useStates,
} from "./massage-packages.js";
import {
  redemptionHistoryHTML,
  voucherStatusLabel,
} from "./voucher-redemption.js";
import { validityDate } from "./voucher-validity.js";

// What an account with “Starred only” has beside the calendar: the lists of the
// bookings, packages and vouchers that have a star, each with everything that
// belongs to it. It looks and changes nothing.
const sections = {
  bookings: ["Bookings", "booking", "Client, phone, treatment or therapist"],
  packages: ["Packages", "package", "Client, phone, package name or ID"],
  vouchers: ["Vouchers", "voucher", "Code, buyer, recipient or treatment"],
};
const instantDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Belgrade",
});
const dayOf = (instant) => instantDay.format(new Date(instant));
const isClosed = (voucher) =>
  ["voided", "refunded", "replaced", "expired"].includes(voucher.status);

export function starredView({ esc, clock, prettyDate, stamp, statusName }) {
  const hours = ({ start, duration }) =>
    `${clock(start)}–${clock(start + duration)}`;
  const joined = (...parts) => parts.filter(Boolean).join(" · ");
  const badge = (label, kind = "") =>
    `<span class="status ${esc(kind)}">${esc(label)}</span>`;
  const row = (id, day, time, name, text, state, amount) =>
    `<li><button type="button" class="starred-row" data-starred-id="${esc(id)}"><span class="starred-when"><strong>${esc(day)}</strong>${time ? `<span>${esc(time)}</span>` : ""}</span><span class="starred-what"><strong>${esc(name)}</strong><span>${esc(text)}</span></span><span class="starred-state">${state}${amount === null ? "" : `<span>${esc(saleAmount(amount))}</span>`}</span></button></li>`;
  const packageState = (item, open = "") => {
    const [balance, note] = balanceLabel(item);
    return item.remaining && !item.voided
      ? badge(open || note)
      : badge(item.voided || item.refundedCents ? balance : note, "is-closed");
  };
  const voucherState = (voucher) =>
    badge(
      voucherStatusLabel(voucher),
      isClosed(voucher) || voucher.status === "redeemed" ? "is-closed" : "",
    );

  const rows = {
    bookings: (a) =>
      row(
        a.id,
        prettyDate(a.date),
        hours(a),
        a.clientName || "Walk-in",
        joined(a.serviceName, a.therapistName, a.roomName),
        badge(statusName(a.status), a.status),
        a.netCents,
      ),
    packages: (item) =>
      row(
        item.id,
        item.sale ? prettyDate(item.sale.date) : "Sale not recorded",
        "",
        item.buyerName,
        joined(packageName(item), item.code),
        packageState(item, `${item.remaining} of ${item.total} left`),
        item.sale?.amountCents ?? null,
      ),
    vouchers: (v) =>
      row(
        v.id,
        prettyDate(dayOf(v.soldAt)),
        "",
        v.code,
        joined(
          v.serviceName,
          v.recipientName && `for ${v.recipientName}`,
          `bought by ${v.buyerName}`,
        ),
        voucherState(v),
        v.priceCents,
      ),
  };

  const heading = (title, state) =>
    `<header class="appointment-summary-heading"><div><h2>${title}</h2>${state}</div></header>`;
  const person = (label, client, fallback) =>
    `<section class="appointment-summary-client"><span class="appointment-client-symbol" aria-hidden="true">${client ? esc(leadingGraphemes(client.name.trim(), 1).toUpperCase()) : "◇"}</span><div><span class="appointment-detail-label">${label}</span><h3>${esc(client?.name || fallback)}</h3>${[
      client?.phone,
      client?.email,
      client?.instagram && `@${client.instagram}`,
    ]
      .filter(Boolean)
      .map((value) => `<p class="starred-contact">${esc(value)}</p>`)
      .join("")}</div></section>`;
  const treatment = (label, names, below = "") =>
    `<section class="appointment-summary-treatment"><span class="appointment-detail-label">${label}</span>${names.map((name) => `<h3>${esc(name)}</h3>`).join("")}${below && `<div class="appointment-treatment-meta">${below}</div>`}</section>`;
  // Only what is known has a place.
  const facts = (entries) => {
    const known = entries.filter(([, value]) => value);
    return known.length
      ? `<dl class="appointment-summary-resources">${known.map(([name, value]) => `<div><dt>${name}</dt><dd>${esc(value)}</dd></div>`).join("")}</dl>`
      : "";
  };
  const words = (label, text) =>
    text
      ? `<section class="appointment-summary-note"><span class="appointment-detail-label">${label}</span><p>${esc(text)}</p></section>`
      : "";
  const records = (title, entries, empty) =>
    `<section class="starred-records"><h3>${title}</h3>${
      entries.length
        ? `<div class="history">${entries
            .map(
              ([name, ...lines]) =>
                `<article><strong>${esc(name)}</strong>${lines
                  .filter(Boolean)
                  .map((line) => `<p>${esc(line)}</p>`)
                  .join("")}</article>`,
            )
            .join("")}</div>`
        : `<p class="hint">${empty}</p>`
    }</section>`;
  const page = (...parts) =>
    `<article class="appointment-summary">${parts.join("")}</article>`;

  const details = {
    bookings: (a) =>
      page(
        heading(
          `${clock(a.start)}<span>–</span>${clock(a.start + a.duration)}`,
          badge(statusName(a.status), a.status),
        ),
        person("Client", a.client, "Walk-in"),
        treatment(
          "Treatment",
          [a.serviceName || "Treatment not recorded"],
          `<span>${esc(a.duration)} minutes</span>${a.netCents === null ? "" : `<span class="appointment-treatment-price">${esc(saleAmount(a.netCents))}${a.grossCents > a.netCents ? `<small>Full price ${esc(saleAmount(a.grossCents))}</small>` : ""}</span>`}`,
        ),
        facts([
          ["Therapist", a.therapistName],
          [
            "Room",
            a.roomName &&
              joined(a.roomName, a.bed !== null && `Table ${a.bed + 1}`),
          ],
          [
            "Requested",
            a.requestedTherapistName &&
              `${a.requestedTherapistName} was requested`,
          ],
          [
            "Payment",
            a.payment?.method === "package"
              ? joined("Package", a.payment.name, a.payment.code)
              : a.payment && paymentMethods[a.payment.method],
          ],
          [
            "Voucher",
            a.vouchers
              .map(({ code, appliedCents }) =>
                joined(code, saleAmount(appliedCents)),
              )
              .join(", "),
          ],
          ["Tags", a.tags.join(", ")],
        ]),
        words("Appointment note", a.note),
        a.createdAt
          ? `<p class="appointment-created">Booked on ${esc(stamp(a.createdAt))}</p>`
          : "",
      ),
    packages: (item) =>
      page(
        heading(
          `${item.remaining}<span>of</span>${item.total}`,
          packageState(item),
        ),
        person("Package owner", item.buyer, item.buyerName),
        treatment(
          "Treatments",
          item.treatments.map(({ name, duration }) =>
            joined(name, `${duration} min`),
          ),
        ),
        facts([
          [
            "Paid",
            item.sale &&
              joined(
                saleAmount(item.sale.amountCents),
                paymentMethods[item.sale.paymentMethod],
              ),
          ],
          [
            "Sold",
            item.sale ? prettyDate(item.sale.date) : stamp(item.createdAt),
          ],
          [
            "Shared with",
            item.shared
              .map(({ name, limit }) => `${name} (up to ${limit})`)
              .join(", "),
          ],
        ]),
        records(
          "Visits",
          item.uses.map((use) => [
            use.clientName,
            joined(prettyDate(use.date), useStates[use.status] || use.status),
          ]),
          "No massage is used or booked yet.",
        ),
        item.changes.length
          ? records(
              "Corrections",
              item.changes.map((change) => [
                change.kind === "void"
                  ? "Voided"
                  : joined(
                      `Refunded ${saleAmount(change.amountCents)}`,
                      paymentMethods[change.paymentMethod],
                    ),
                change.reason,
                joined(change.actorName, stamp(change.createdAt)),
              ]),
            )
          : "",
      ),
    vouchers: (v) =>
      page(
        heading(esc(saleAmount(v.priceCents)), voucherState(v)),
        treatment(
          v.kind === "treatment" ? "Treatment" : "Voucher",
          [v.serviceName],
          v.duration ? `<span>${esc(v.duration)} minutes</span>` : "",
        ),
        facts([
          ["For", v.recipientName],
          ["From", v.senderName],
          ["Left to use", saleAmount(isClosed(v) ? 0 : v.remainingCents)],
          [
            "Valid through",
            v.expiresOn ? validityDate(v.expiresOn) : "No expiry date",
          ],
          ["Bought by", v.buyerName],
          ["Email", v.buyerEmail],
          [
            "Payment",
            joined(
              paymentMethods[v.paymentMethod] || v.paymentMethod,
              v.paymentReference,
            ),
          ],
          ["Sold", joined(stamp(v.soldAt), v.saleReference)],
        ]),
        words("Message", v.message),
        `<section class="starred-records">${redemptionHistoryHTML({ can: () => false, esc, money: saleAmount, stamp }, v.uses)}</section>`,
        v.closure
          ? records("Correction", [
              [
                voucherStatusLabel(v),
                v.closure.kind === "refund" &&
                  joined(
                    saleAmount(v.closure.amountCents),
                    paymentMethods[v.closure.paymentMethod],
                    v.closure.paymentReference,
                  ),
                v.closure.reason,
                joined(v.closure.createdBy, stamp(v.closure.createdAt)),
              ],
            ])
          : "",
      ),
  };
  const sale = (section, kind, { id }, name, ...facts) =>
    `<button type="button" data-section="${section}" data-sold="${esc(id)}"><span>${kind}</span><strong>${esc(name)}</strong>${facts
      .filter(Boolean)
      .map((fact) => `<span>${esc(fact)}</span>`)
      .join("")}</button>`;
  return {
    row: (section, item) => rows[section](item),
    details: (section, item) => details[section](item),
    /** One button for each package and voucher sold on a day. */
    sold: ({ packages, vouchers }) =>
      [
        ...packages.map((item) =>
          sale(
            "packages",
            "Package",
            item,
            item.buyerName,
            item.sale && saleAmount(item.sale.amountCents),
            (item.voided || (item.refundedCents && !item.remaining)) &&
              balanceLabel(item)[0],
          ),
        ),
        ...vouchers.map((v) =>
          sale(
            "vouchers",
            "Voucher",
            v,
            v.code,
            saleAmount(v.priceCents),
            isClosed(v) && voucherStatusLabel(v),
          ),
        ),
      ].join(""),
    /** The heading of the drawer and the line above it. */
    title: (section, item) =>
      ({
        bookings: () => ["Booking", prettyDate(item.date)],
        packages: () => [packageName(item), `Package ID · ${item.code}`],
        vouchers: () => [item.code, "Gift voucher"],
      })[section](),
  };
}

/**
 * Everything that belongs to one of them. `refresh` reads it again, and says to
 * `onChange` what is new, or nothing when the star is gone.
 */
export function mountStarredDetails({
  root,
  view,
  api,
  esc,
  section,
  id,
  isCurrent,
  onChange,
}) {
  let drawn = null,
    gone = false;
  const current = () => !gone && root.isConnected && isCurrent();
  async function read(quiet = false) {
    if (!current()) return;
    try {
      const { item } = await api(
        `/starred/${section}/${encodeURIComponent(id)}`,
      );
      const html = view.details(section, item);
      if (!current() || html === drawn) return;
      drawn = html;
      root.innerHTML = html;
      onChange(item);
    } catch (error) {
      const closed = error.status === 404;
      // A quiet refresh tries again by itself.
      if (!current() || (quiet && !closed)) return;
      drawn = null;
      gone = closed;
      root.innerHTML = `<p class="error" role="alert">${esc(error.message)}</p>`;
      if (gone) onChange(null);
    }
  }
  return { ready: read(), refresh: () => read(true) };
}

export function renderStarred({
  root,
  view,
  api,
  esc,
  today,
  section = "bookings",
  keepView,
  isCurrent,
  onOpen,
}) {
  const $ = (id) => document.getElementById(id);
  let search = "",
    page = 0,
    // The answer on the screen, so that a quiet refresh changes nothing without
    // a reason.
    shown = null,
    version = 0,
    loading = false,
    typing;

  root.innerHTML = `<div class="toolbar starred-toolbar"><div class="segments" role="group" aria-label="What has a star">${Object.entries(
    sections,
  )
    .map(
      ([key, [label]]) =>
        `<button type="button" data-starred-section="${key}">${label}<span data-starred-count></span></button>`,
    )
    .join(
      "",
    )}</div><input type="search" id="starred-search" maxlength="100" autocomplete="off" aria-controls="starred-list"></div>
<p class="hint" id="starred-status" role="status"></p><div id="starred-list"></div>`;
  const list = $("starred-list"),
    status = $("starred-status"),
    field = $("starred-search"),
    buttons = [...root.querySelectorAll("[data-starred-section]")];
  for (const button of buttons)
    button.onclick = () => {
      choose(button.dataset.starredSection);
      keepView({ tab: section });
    };
  field.oninput = () => {
    clearTimeout(typing);
    typing = setTimeout(() => {
      if (!isCurrent() || field.value.trim() === search) return;
      search = field.value.trim();
      page = 0;
      void load();
    }, 250);
  };

  function choose(next) {
    const [, one, hint] = sections[next];
    section = next;
    page = 0;
    for (const button of buttons) {
      const active = button.dataset.starredSection === next;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    }
    field.placeholder = hint;
    field.setAttribute("aria-label", `Search a ${one}: ${hint}`);
    return load();
  }

  function draw({ items, count, pageSize, counts }) {
    const [, one] = sections[section],
      pages = Math.max(1, Math.ceil(count / pageSize)),
      focused = document.activeElement?.dataset?.starredId;
    for (const button of buttons)
      button.querySelector("[data-starred-count]").textContent =
        counts[button.dataset.starredSection];
    status.textContent = count
      ? `${count} ${one}${count === 1 ? "" : "s"}${search ? " found" : ""}`
      : "";
    const group = (label, rows) =>
      rows.length
        ? `${label ? `<h3>${label}</h3>` : ""}<ul class="starred-rows">${rows.map((item) => view.row(section, item)).join("")}</ul>`
        : "";
    const first = today();
    list.innerHTML = !count
      ? `<div class="empty"><h3>${search ? `No ${one} matches this search` : `No ${one} has a star`}</h3>${search ? "" : "<p>What the salon marks with a star appears here by itself.</p>"}</div>`
      : `${
          section === "bookings"
            ? group(
                "Today and later",
                items.filter(({ date }) => date >= first),
              ) +
              group(
                "Earlier",
                items.filter(({ date }) => date < first),
              )
            : group("", items)
        }${pages > 1 ? `<div class="sales-actions starred-pages"><button class="btn" type="button" id="starred-prev"${page ? "" : " disabled"}>Previous</button><span>Page ${page + 1} of ${pages}</span><button class="btn" type="button" id="starred-next"${page + 1 < pages ? "" : " disabled"}>Next</button></div>` : ""}`;
    for (const button of list.querySelectorAll("[data-starred-id]")) {
      const item = items.find(({ id }) => id === button.dataset.starredId);
      button.onclick = () => onOpen(section, item);
      if (item.id === focused) button.focus({ preventScroll: true });
    }
    if (pages > 1) {
      const turn = (step) => async () => {
        page += step;
        await load();
        if (isCurrent()) root.scrollIntoView({ block: "start" });
      };
      $("starred-prev").onclick = turn(-1);
      $("starred-next").onclick = turn(1);
    }
  }

  async function load(quiet = false) {
    const own = ++version,
      current = () => own === version && isCurrent();
    if (!quiet) {
      loading = true;
      status.textContent = "Loading…";
    }
    try {
      const data = await api(starredPath(section, { search, page }));
      if (!current()) return;
      // The last page can become empty when stars are taken away.
      if (page && !data.items.length) {
        page = Math.max(0, Math.ceil(data.count / data.pageSize) - 1);
        return await load(quiet);
      }
      const answer = JSON.stringify(data);
      if (quiet && answer === shown) return;
      shown = answer;
      draw(data);
    } catch (error) {
      // A quiet refresh tries again by itself.
      if (!current() || quiet) return;
      shown = null;
      status.textContent = "";
      list.innerHTML = `<p class="error" role="alert">${esc(error.message)}</p><button class="btn" type="button" id="starred-retry">Try again</button>`;
      $("starred-retry").onclick = () => void load();
    } finally {
      if (own === version) loading = false;
    }
  }

  return {
    ready: choose(section),
    refresh: () => (loading ? null : load(true)),
  };
}
