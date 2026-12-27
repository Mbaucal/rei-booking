import { mountClientMatches } from "./client-matches.js";
import { renderMassagePackages } from "./massage-packages.js";
import { moreFiltersButton, mountMoreFilters } from "./more-filters.js";
import { starMark, starPlace, updateStarMarks } from "./stars.js";
import {
  deliveryEndpoint,
  openVoucherRedemption,
  redemptionHistoryHTML,
  voucherEndpoint,
  voucherUsable,
  wireRedemptionHistory,
} from "./voucher-redemption.js";
import {
  mountValidityFields,
  readValidity,
  validityDate,
  validityFieldsHTML,
} from "./voucher-validity.js";
const issueDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Belgrade",
});
// Per-visit state stays inside this view and is discarded on navigation/sign-out.
export async function renderSales(ctx) {
  if (!ctx.can("vouchers")) {
    renderMassagePackages(ctx);
    return;
  }
  const {
    root,
    api,
    esc: e,
    money,
    stamp,
    today,
    isCurrent,
    showDrawer,
    showStar,
    closeDrawer,
    toast,
  } = ctx;
  // Without the earlier sales a voucher of an earlier day opens by its code.
  const history = ctx.can("salesHistory"),
    codeOf = ({ code }) => (history ? null : code);
  const $ = (id) => document.getElementById(id);
  let settings = await api("/sales/settings"),
    catalogue = [],
    cart = [],
    page = 0,
    filters = { q: "", from: "", to: "", view: "net" },
    buyerMode = "walkin",
    buyer = null,
    newBuyer = { name: "", phone: "", email: "", instagram: "", note: "" },
    paymentMethod = "cash",
    paymentReference = "",
    requestId = crypto.randomUUID(),
    checkoutPayload = null,
    buyerMatches = null,
    busy = false,
    view = 0,
    drawerVersion = 0;
  if (!isCurrent()) return;
  const err = (error) => {
    if (isCurrent()) {
      const box =
        ($("drawer").open &&
          $("drawer-content").querySelector(".sales-error")) ||
        root.querySelector(".sales-error");
      if (box) {
        box.textContent = error.message;
        box.hidden = false;
        box.scrollIntoView({ block: "nearest" });
      } else toast(error.message);
    }
  };
  const field = (name, label, value = "", type = "text", extra = "") =>
    `<label>${label}<input name="${name}" type="${type}" value="${e(value)}" ${extra}></label>`;
  const codeField = (value = "") =>
    `${field("code", "Voucher code (optional)", value, "text", 'minlength="3" maxlength="24" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="e.g. REI-GIFT" aria-describedby="voucher-code-hint"')}
<p id="voucher-code-hint" class="hint">Leave blank for an automatic code. Use 3–24 characters with letters A–Z, digits or hyphens.</p>`;
  const button = (id, label, primary = false) =>
    `<button class="btn${primary ? " primary" : ""}" id="${id}" type="button">${label}</button>`;
  const errorHTML = '<p class="error sales-error" role="alert" hidden></p>';
  const choice = (value, wanted) => (value === wanted ? " selected" : "");
  const labelStatus = (value) =>
    ({
      prepared: "Ready to send",
      sending: "Sending · confirmation pending",
      retry: "Retry available",
      accepted: "Accepted by email service",
      delayed: "Delivery delayed",
      delivered: "Delivered",
      bounced: "Bounced",
      complained: "Complaint received",
      suppressed: "Recipient blocked",
      uncertain: "Check in Resend",
      failed: "Failed",
      issued: "Issued",
      expired: "Expired",
      partially_redeemed: "Partly used",
      redeemed: "Fully used",
      voided: "Voided",
      refunded: "Refunded",
      replaced: "Replaced",
    })[value] || value;
  const paymentLabel = (value) =>
    ({
      cash: "Cash",
      card: "Card",
      bank_transfer: "Bank transfer",
      other: "Other",
    })[value] || value;
  function previewFrame(html) {
    const frame = $("voucher-preview");
    if (!frame) return;
    // The card sets the height: no empty space under a short gift and no
    // second scrollbar for a long one. What follows appears once the height is
    // known, so that no button moves away from under a finger.
    const ready = () => frame.classList.remove("is-loading");
    const late = setTimeout(ready, 1500);
    frame.classList.add("is-loading");
    frame.onload = () => {
      const card = frame.contentDocument?.body;
      if (card) {
        const fit = () => {
          frame.style.height = `${card.offsetHeight + 2}px`;
        };
        fit();
        new ResizeObserver(fit).observe(card);
      }
      clearTimeout(late);
      ready();
    };
    frame.srcdoc = html;
  }
  function drawer(title, kicker, html) {
    drawerVersion++;
    showDrawer(title, kicker, html);
    return drawerVersion;
  }
  function stillDrawer(n) {
    return isCurrent() && n === drawerVersion && $("drawer").open;
  }
  function designFields(d) {
    return `<div class="form-grid">${field("title", "Voucher title", d.title, "text", 'required maxlength="100"')}
<label>Colour theme<select name="theme"><option value="ivory"${choice(d.theme, "ivory")}>Ivory & gold</option><option value="forest"${choice(d.theme, "forest")}>Forest & gold</option></select></label>
<label>Layout<select name="layout"><option value="classic"${choice(d.layout, "classic")}>Centred</option><option value="letter"${choice(d.layout, "letter")}>Personal letter</option></select></label>
<label>Price on treatment voucher<select name="showPrice"><option value="no"${choice(d.showPrice, false)}>Hide price</option><option value="yes"${choice(d.showPrice, true)}>Show price</option></select></label></div>
<label>Booking instructions / terms<textarea name="terms" maxlength="1000" rows="3">${e(d.terms)}</textarea></label>`;
  }
  function readDesign(data) {
    return {
      title: data.get("title"),
      theme: data.get("theme"),
      layout: data.get("layout"),
      showPrice: data.get("showPrice") === "yes",
      terms: data.get("terms"),
    };
  }
  async function editDesign() {
    const n = drawer(
      "Voucher design",
      "Default for future vouchers",
      `<form id="design-form" class="sales-form">${designFields(settings.design)}<p class="hint">Issued vouchers keep their original design and wording.</p>${errorHTML}</form>`,
    );
    $("drawer-footer").innerHTML =
      '<button class="btn primary" form="design-form" type="submit">Save default design</button>';
    $("design-form").onsubmit = async (event) => {
      event.preventDefault();
      const save = $("drawer-footer").querySelector("button");
      save.disabled = true;
      try {
        await api("/sales/settings", {
          method: "PUT",
          body: {
            version: settings.version,
            design: readDesign(new FormData(event.currentTarget)),
          },
        });
        settings = await api("/sales/settings");
        if (stillDrawer(n)) {
          closeDrawer();
          toast("Default voucher design saved.");
        }
      } catch (error) {
        err(error);
      } finally {
        if (save.isConnected) save.disabled = false;
      }
    };
  }
  // Without the earlier sales the list shows today's, and the search finds every
  // voucher that can still be used. There are no dates, totals or export.
  async function list() {
    const n = ++view;
    closeDrawer();
    root.innerHTML = `<div class="sales-heading"><div><p class="eyebrow">Sales</p><h2>Gift vouchers</h2><p class="hint">Find an issued gift, view its sale or send it to the recipient.</p></div><div class="sales-actions">${ctx.can("packages") ? button("sales-massage-packages", "Massage packages") : ""}${ctx.can("bookings") ? button("redeem-voucher", "Use voucher") : ""}${button("voucher-design", "Voucher design")}${button("new-sale", "New sale", true)}</div></div>
<form id="voucher-filters" class="sales-filters${history ? "" : " is-search"}">${field("q", "Search code, buyer or recipient", filters.q, "search", 'maxlength="100"')}${history ? `<div class="more-filters" id="voucher-more">${field("from", "Sold from", filters.from, "date")}${field("to", "Sold through", filters.to, "date")}<label>Show<select name="view"><option value="net"${choice(filters.view, "net")}>Net sales</option><option value="all"${choice(filters.view, "all")}>All records</option></select></label></div>` : ""}<button class="btn primary" type="submit">Search</button>${history ? `${moreFiltersButton("voucher-more-toggle", "voucher-more")}${button("voucher-export", "Export CSV")}` : filters.q ? button("voucher-search-clear", "Today’s sales") : ""}</form>
${history ? '<p class="hint">Dates select the original sale period. Totals include all later adjustments to those sales. Net sales hides vouchers with zero net value.</p>' : `<h3 class="sales-today-heading">${filters.q ? "Vouchers found" : "Today’s voucher sales"}</h3>`}${errorHTML}<p class="hint" id="voucher-count" role="status">Loading vouchers…</p><div class="table-wrap" id="voucher-register"></div><div class="sales-actions" id="voucher-pages"></div>`;
    if ($("redeem-voucher")) $("redeem-voucher").onclick = () => useVoucher();
    $("new-sale").onclick = () => startSale().catch(err);
    if ($("sales-massage-packages"))
      $("sales-massage-packages").onclick = () => {
        const packageView = ++view;
        drawerVersion++;
        closeDrawer();
        renderMassagePackages({
          ...ctx,
          isCurrent: () => isCurrent() && packageView === view,
          openVouchers: () => list().catch(err),
        });
      };
    $("voucher-design").onclick = () => editDesign().catch(err);
    const search = (values) => {
      filters = { ...filters, ...values, q: values.q.trim() };
      page = 0;
      return list();
    };
    $("voucher-filters").onsubmit = (event) => {
      event.preventDefault();
      search(Object.fromEntries(new FormData(event.currentTarget)))
        .then((found) => {
          // At the desk a complete code opens its voucher at once.
          const exact =
            ctx.role === "reception" &&
            found?.find((v) => v.code === filters.q.toUpperCase());
          return exact && openVoucher(exact.id, exact.code);
        })
        .catch(err);
    };
    if ($("voucher-search-clear"))
      $("voucher-search-clear").onclick = () => search({ q: "" }).catch(err);
    if (history) {
      mountMoreFilters($("voucher-more-toggle"), () => {
        const { from, to, view: shown } = $("voucher-filters").elements;
        return [from.value, to.value, shown.value !== "net"].filter(Boolean)
          .length;
      });
      $("voucher-export").onclick = () =>
        ctx.download(new URLSearchParams({ ...filters })).catch(err);
    }
    const query = new URLSearchParams({
      ...(history ? filters : { q: filters.q }),
      page,
    });
    const result = await api("/sales/vouchers?" + query);
    if (!isCurrent() || n !== view) return;
    $("voucher-count").textContent =
      `${result.count} ${result.count === 1 ? "voucher" : "vouchers"}` +
      (history ? ` · Net sales ${money(result.totalCents)}` : "") +
      (result.voidedCents || result.refundedCents
        ? ` · Before adjustments ${money(result.originalCents)} · Voided ${money(result.voidedCents)} · Refunded ${money(result.refundedCents)}`
        : "");
    $("voucher-register").innerHTML = result.vouchers.length
      ? `<table class="data-table voucher-register-table"><thead><tr><th>Voucher</th><th>Gift</th><th>Buyer / recipient</th><th>Sold</th><th>Face value</th>${history ? "<th>Net sale</th>" : ""}<th>Remaining</th><th>Status</th></tr></thead><tbody>${result.vouchers.map((v) => `<tr><td><button type="button" class="btn link" data-voucher="${e(v.id)}">${e(v.code)}</button>${starPlace(v, e)}<small>${e(v.reference)}</small></td><td>${e(v.serviceName || "Custom amount")}${v.duration ? `<small>${v.duration} min</small>` : ""}</td><td>${e(v.buyerName || "Walk-in buyer")}<small>For ${e(v.recipientName || "Gift recipient")}</small></td><td>${e(stamp(v.soldAt))}</td><td data-label="Face value">${money(v.priceCents)}</td>${history ? `<td data-label="Net sale">${money(v.netSaleCents)}</td>` : ""}<td data-label="Remaining">${v.closure ? "Unavailable" : v.kind === "treatment" ? (v.remainingCents > 0 ? "1 treatment" : "Used") : money(v.remainingCents)}</td><td><span class="status${v.closure ? " is-closed" : ""}">${labelStatus(v.status)}</span></td></tr>`).join("")}</tbody></table>`
      : history
        ? '<div class="empty"><h3>No vouchers in this selection</h3><p>Use All records to include voided, fully refunded and replaced vouchers, or start a New sale.</p></div>'
        : filters.q
          ? '<div class="empty"><h3>No vouchers found</h3><p>The search finds vouchers that can still be used. One used or closed on an earlier day opens by its complete code.</p></div>'
          : '<div class="empty"><h3>No voucher sales today</h3></div>';
    root.querySelectorAll("[data-voucher]").forEach((b) => {
      const v = result.vouchers.find(({ id }) => id === b.dataset.voucher);
      b.onclick = () => openVoucher(v.id, v.code).catch(err);
    });
    $("voucher-pages").hidden = !page && result.count <= 50;
    $("voucher-pages").innerHTML =
      `${button("previous-vouchers", "Previous")}<span>Page ${page + 1} of ${Math.max(1, Math.ceil(result.count / 50))}</span>${button("next-vouchers", "Next")}`;
    $("previous-vouchers").disabled = page === 0;
    $("next-vouchers").disabled = (page + 1) * 50 >= result.count;
    $("previous-vouchers").onclick = () => {
      page--;
      list().catch(err);
    };
    $("next-vouchers").onclick = () => {
      page++;
      list().catch(err);
    };
    return result.vouchers;
  }
  async function startSale() {
    const n = ++view;
    const data = await api("/catalogue");
    if (!isCurrent() || n !== view) return;
    catalogue = data.services.filter((s) => s.active && s.priceCents > 0);
    cart = [];
    buyerMode = "walkin";
    buyer = null;
    newBuyer = { name: "", phone: "", email: "", instagram: "", note: "" };
    requestId = crypto.randomUUID();
    checkoutPayload = null;
    paymentMethod = "cash";
    paymentReference = "";
    renderCart();
  }
  function renderCart() {
    buyerMatches = null;
    root.innerHTML = `<div class="sales-heading"><div><p class="eyebrow">Sales / New sale</p><h2>A thoughtful gift</h2></div>${button("back-to-sales", "Back to vouchers")}</div>
<div class="sale-layout"><section class="sale-panel"><h3>Choose a gift</h3><p class="hint">Treatment prices come from your current menu.</p>${field("catalogueSearch", "Find a massage", "", "search", 'id="catalogue-search"')}
<div class="voucher-catalogue" id="voucher-catalogue">${catalogue.map((s) => `<button class="voucher-option" type="button" data-service="${e(s.id)}"><span class="eyebrow">Massage voucher</span><strong>${e(s.name)}</strong><span>${s.duration} min · ${money(s.priceCents)}</span></button>`).join("")}<button type="button" class="voucher-option custom" id="custom-voucher"><span class="eyebrow">Any amount</span><strong>Custom gift value</strong><span>Choose an amount in RSD</span></button></div>${catalogue.length ? "" : '<p class="hint">Add priced treatments in Treatments to sell massage vouchers.</p>'}</section>
<section class="sale-panel cart-panel"><h3>Your cart <span class="badge">${cart.length}</span></h3>
<div class="cart-items">${cart.length ? cart.map((v, i) => `<article><div><strong>${e(v.serviceName)}${starMark(v)}</strong><small>${v.duration ? `${v.duration} min · ` : ""}${money(v.priceCents)}</small><small>For ${e(v.recipientName || "Gift recipient")}</small>${v.code ? `<small>Code ${e(v.code)}</small>` : ""}</div><div>${button("edit-cart-" + i, "Edit")}${button("remove-cart-" + i, "Remove")}</div></article>`).join("") : '<p class="hint">Select a massage or a custom amount to begin.</p>'}</div>
<label>Buyer<select id="buyer-mode"><option value="walkin"${choice(buyerMode, "walkin")}>Walk-in / no client linked</option><option value="existing"${choice(buyerMode, "existing")}>Existing client</option><option value="new"${choice(buyerMode, "new")}>Add new client</option></select></label>
<div id="buyer-fields">${buyerMode === "existing" ? `${field("buyerSearch", "Search name, phone, email or Instagram", "", "search", 'id="buyer-search"')}<div id="buyer-results"></div><p class="hint" id="buyer-selected">${buyer ? `Selected: ${e(buyer.name)}` : "Choose a client from the results."}</p>` : buyerMode === "new" ? `<div class="sales-form">${field("buyerName", "Buyer name", newBuyer.name, "text", 'id="buyer-name" maxlength="100"')}${field("buyerPhone", "Phone", newBuyer.phone, "tel", 'id="buyer-phone" maxlength="30"')}${field("buyerEmail", "Buyer email (optional)", newBuyer.email, "email", 'id="buyer-email" maxlength="254"')}${field("buyerInstagram", "Instagram (optional)", newBuyer.instagram, "text", 'id="buyer-instagram" maxlength="250" placeholder="@username or profile URL"')}<label>Client note<textarea name="buyerNote" id="buyer-note" maxlength="2000">${e(newBuyer.note)}</textarea></label></div><div id="buyer-matches" class="client-matches" hidden></div>` : ""}</div>
<p class="hint">The buyer is recorded on the sale. Choose a delivery email separately after issuing the voucher.</p>
<label>Payment received by<select id="sale-payment"><option value="cash"${choice(paymentMethod, "cash")}>Cash</option><option value="card"${choice(paymentMethod, "card")}>Card</option><option value="bank_transfer"${choice(paymentMethod, "bank_transfer")}>Bank transfer</option><option value="other"${choice(paymentMethod, "other")}>Other</option></select></label>
${field("reference", "Payment reference (optional)", paymentReference, "text", 'id="sale-reference" maxlength="120"')}
<div class="sale-total"><span>Total</span><strong>${money(cart.reduce((sum, v) => sum + v.priceCents, 0))}</strong></div>
<label class="sales-check"><input type="checkbox" id="payment-confirmed">Payment has been received</label>
<p class="hint">This records an existing payment. No card is charged by this application.</p>
${errorHTML}${button("complete-sale", "Complete sale & issue vouchers", true)}</section></div>`;
    $("back-to-sales").onclick = () => {
      if (cart.length && !window.confirm("Leave this unsaved cart?")) return;
      list().catch(err);
    };
    root.querySelectorAll("[data-service]").forEach(
      (b) =>
        (b.onclick = () => {
          const s = catalogue.find((v) => v.id === b.dataset.service);
          editItem({
            kind: "treatment",
            serviceId: s.id,
            serviceVersion: s.version,
            serviceName: s.name,
            duration: s.duration,
            priceCents: s.priceCents,
            design: { ...settings.design },
            recipientName: "",
            senderName: "",
            message: "",
            expiresOn: undefined,
          });
        }),
    );
    $("custom-voucher").onclick = () =>
      editItem({
        kind: "amount",
        serviceName: "Custom amount",
        priceCents: 0,
        design: { ...settings.design },
        recipientName: "",
        senderName: "",
        message: "",
        expiresOn: undefined,
      });
    $("catalogue-search").oninput = (event) =>
      root
        .querySelectorAll("[data-service]")
        .forEach(
          (b) =>
            (b.hidden = !b.textContent
              .toLowerCase()
              .includes(event.target.value.toLowerCase())),
        );
    cart.forEach((v, i) => {
      $("edit-cart-" + i).onclick = () => editItem(v, i);
      $("remove-cart-" + i).onclick = () => {
        cart.splice(i, 1);
        renderCart();
      };
    });
    $("buyer-mode").onchange = (event) => {
      buyerMode = event.target.value;
      buyer = null;
      renderCart();
    };
    if (buyerMode === "new") {
      for (const key of ["name", "phone", "email", "instagram", "note"])
        $("buyer-" + key).oninput = (event) =>
          (newBuyer[key] = event.target.value);
      buyerMatches = mountClientMatches({
        form: $("buyer-fields"),
        container: $("buyer-matches"),
        api,
        esc: e,
        phone: "buyerPhone",
        email: "buyerEmail",
        instagram: "buyerInstagram",
        current: isCurrent,
        onOpen: ctx.openProfile,
        onUse: (client) => {
          buyer = client;
          buyerMode = "existing";
          renderCart();
        },
      });
    }
    if (buyerMode === "existing") {
      let seq = 0;
      $("buyer-search").oninput = async (event) => {
        const own = ++seq,
          element = event.target,
          q = element.value;
        if (!q.trim()) {
          $("buyer-results").textContent = "";
          return;
        }
        try {
          const results = await api("/clients?q=" + encodeURIComponent(q));
          if (!isCurrent() || own !== seq || !element.isConnected) return;
          $("buyer-results").innerHTML =
            results.clients
              .map(
                (c) =>
                  `<button class="btn" type="button" data-buyer="${e(c.id)}">${e(c.name)}${c.phone ? ` · ${e(c.phone)}` : ""}</button>`,
              )
              .join("") || '<p class="hint">No matching clients.</p>';
          root.querySelectorAll("[data-buyer]").forEach(
            (b) =>
              (b.onclick = () => {
                buyer = results.clients.find((c) => c.id === b.dataset.buyer);
                $("buyer-selected").textContent = "Selected: " + buyer.name;
                $("buyer-results").textContent = "";
              }),
          );
        } catch (error) {
          err(error);
        }
      };
    }
    $("sale-payment").onchange = (event) =>
      (paymentMethod = event.target.value);
    $("sale-reference").oninput = (event) =>
      (paymentReference = event.target.value);
    $("complete-sale").disabled = !cart.length;
    $("complete-sale").onclick = () => complete().catch(err);
  }
  function editItem(original, index = null) {
    if (cart.length >= 20 && index === null) {
      toast("A sale can contain up to 20 vouchers.");
      return;
    }
    const v = structuredClone(original);
    const n = drawer(
      index === null ? "Personalise your gift" : "Edit gift voucher",
      v.serviceName,
      `<form id="voucher-form" class="sales-form">
${v.kind === "amount" ? field("amount", "Gift value (RSD)", v.priceCents ? v.priceCents / 100 : "", "number", 'required min="0.01" max="1000000" step="0.01"') : `<p class="hint">${v.duration} min · ${money(v.priceCents)}</p>`}
<div class="form-grid">${field("recipientName", "For (optional)", v.recipientName, "text", 'maxlength="100"')}${field("senderName", "Gift from (optional)", v.senderName, "text", 'maxlength="100"')}</div>
<label>Personal message<textarea name="message" maxlength="1000" rows="3">${e(v.message)}</textarea></label>
${validityFieldsHTML(v.expiresOn, today(), today())}
${codeField(v.code)}
<h3>Design</h3>${designFields(v.design)}${errorHTML}</form>`,
    );
    const star = () =>
      showStar({
        starred: v.starred,
        onChange: (starred) => (v.starred = starred),
      });
    star();
    mountValidityFields($("voucher-form"), today());
    $("drawer-footer").innerHTML =
      '<button class="btn primary" type="submit" form="voucher-form">Preview gift</button>';
    $("voucher-form").onsubmit = async (event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget),
        save = $("drawer-footer").querySelector("button");
      save.disabled = true;
      Object.assign(v, {
        recipientName: data.get("recipientName"),
        senderName: data.get("senderName"),
        message: data.get("message"),
        code: data.get("code").trim(),
        expiresOn: readValidity(event.currentTarget),
        design: readDesign(data),
      });
      if (v.kind === "amount")
        v.priceCents = Math.round(Number(data.get("amount")) * 100);
      try {
        const preview = await api("/sales/preview", {
          method: "POST",
          body: v,
        });
        if (!stillDrawer(n)) return;
        v.code = v.code.toUpperCase();
        drawer(
          "Review gift voucher",
          "Preview before adding to cart",
          '<iframe class="voucher-preview" id="voucher-preview" title="Gift voucher preview" sandbox="allow-same-origin"></iframe>',
        );
        star();
        previewFrame(preview.html);
        $("drawer-footer").innerHTML =
          button("back-to-design", "Edit design") +
          button(
            "save-cart-item",
            index === null ? "Add to cart" : "Update cart",
            true,
          );
        $("back-to-design").onclick = () => editItem(v, index);
        $("save-cart-item").onclick = () => {
          if (index === null) cart.push(v);
          else cart[index] = v;
          closeDrawer();
          renderCart();
          // On a phone the cart is below every treatment.
          const panel = root.querySelector(".cart-panel");
          if (panel.getBoundingClientRect().top > innerHeight / 2)
            panel.scrollIntoView();
        };
      } catch (error) {
        err(error);
      } finally {
        if (save.isConnected) save.disabled = false;
      }
    };
  }
  async function complete() {
    if (busy) return;
    if (!checkoutPayload) {
      if (!$("payment-confirmed").checked)
        throw new Error("Confirm that payment has been received.");
      if (buyerMode === "existing" && !buyer)
        throw new Error("Select the buyer from the search results.");
      checkoutPayload = {
        requestId,
        items: structuredClone(cart),
        buyerId: buyerMode === "existing" ? buyer.id : null,
        newBuyer: buyerMode === "new" ? { ...newBuyer } : null,
        paymentMethod,
        paymentReference,
        paymentConfirmed: true,
      };
    }
    busy = true;
    root
      .querySelectorAll("button,input,select,textarea")
      .forEach((el) => (el.disabled = true));
    try {
      const result = await api("/sales/checkout", {
        method: "POST",
        body: checkoutPayload,
      });
      if (!isCurrent()) return;
      checkoutPayload = null;
      cart = [];
      await showSale(result.sale);
      const issued = result.sale.vouchers.length;
      toast(
        issued === 1
          ? "Sale saved. The voucher is issued."
          : `Sale saved. ${issued} vouchers are issued.`,
      );
    } catch (error) {
      if (!isCurrent()) return;
      if (error.status && error.status < 500) {
        checkoutPayload = null;
        renderCart();
        if (error.matches) buyerMatches?.show(error.matches);
      } else {
        $("complete-sale").disabled = false;
        $("complete-sale").textContent = "Retry same checkout";
        error.message =
          "Confirmation was interrupted. Retry this checkout to retrieve its result without issuing duplicates.";
      }
      err(error);
    } finally {
      busy = false;
    }
  }
  async function showSale(sale) {
    ++view;
    closeDrawer();
    root.innerHTML = `<div class="sales-heading"><div><p class="eyebrow">Sale details</p><h2>${e(sale.reference)}</h2><p class="hint">${e(stamp(sale.createdAt))} · ${e(sale.buyerName || "Walk-in buyer")}</p></div>${button("back-to-sales", "Gift vouchers")}</div>
<section class="sale-panel"><div class="sale-total"><span>${e(paymentLabel(sale.paymentMethod))}${sale.paymentReference ? ` · ${e(sale.paymentReference)}` : ""}</span><strong>${money(sale.totalCents)}</strong></div>
${sale.voidedCents || sale.refundedCents ? `<p class="hint">Original payment ${money(sale.totalCents)} · Voided ${money(sale.voidedCents)} · Refunded ${money(sale.refundedCents)} · Net sale ${money(sale.netCents)}.</p>` : ""}${sale.vouchers.some((v) => v.status === "issued") ? '<p class="hint">Open a voucher to print it or copy its gift link.</p>' : ""}<div class="voucher-catalogue">${sale.vouchers.map((v) => `<button class="voucher-option" data-voucher="${e(v.id)}"><span class="eyebrow">${e(v.code)}</span><strong>${e(v.serviceName)}${starPlace(v, e)}</strong><span>${v.duration ? `${v.duration} min · ` : ""}${money(v.priceCents)}</span><span>For ${e(v.recipientName || "Gift recipient")}</span><span>${e(labelStatus(v.status))}</span></button>`).join("")}</div></section>${errorHTML}`;
    $("back-to-sales").onclick = () => list().catch(err);
    root
      .querySelectorAll("[data-voucher]")
      .forEach(
        (b) => (b.onclick = () => openVoucher(b.dataset.voucher).catch(err)),
      );
  }
  async function changedVoucher(id, code) {
    if (!isCurrent()) return;
    await list();
    if (id && isCurrent()) await openVoucher(id, code);
  }
  function useVoucher(code) {
    drawerVersion++;
    return openVoucherRedemption(ctx, {
      voucherCode: code,
      onSaved: changedVoucher,
    }).catch(err);
  }
  async function openVoucher(id, code) {
    const n = drawer(
      "Gift voucher",
      "Loading…",
      '<p class="hint">Loading voucher…</p>' + errorHTML,
    );
    const data = await api(voucherEndpoint(id, codeOf({ code })));
    if (!stillDrawer(n)) return;
    const v = data.voucher;
    const closure = v.closure;
    const canOpenRelated = history || Boolean(data.sale),
      canClose = ctx.can("refunds");
    const adjustments = closure
      ? ""
      : (v.usedCents === 0
          ? button("correct-voucher", "Correct details") +
            (canClose ? button("void-voucher", "Void erroneous voucher") : "")
          : "") +
        (canClose && v.remainingCents > 0
          ? button("refund-voucher", "Record refund")
          : "");
    const actions =
      adjustments +
      (v.replacesId && canOpenRelated
        ? button("open-original", "View original voucher")
        : "");
    const shareable = ["issued", "partially_redeemed"].includes(v.status);
    const details = drawer(
      v.serviceName,
      v.code,
      `<div class="voucher-detail">
<div class="voucher-detail-overview">
<p class="hint">${labelStatus(v.status)} · ${e(stamp(v.issuedAt))}</p>
<iframe class="voucher-preview" id="voucher-preview" title="Issued voucher preview" sandbox="allow-same-origin"></iframe>
<div class="sales-actions">${ctx.can("bookings") && voucherUsable(v) ? button("use-this-voucher", "Use voucher", true) : ""}${shareable ? button("copy-gift-link", "Copy gift link") : ""}<a class="btn" target="_blank" rel="noopener" href="/api${e(voucherEndpoint(id, codeOf(v), "/print"))}">Print / Save as PDF</a>${data.sale ? button("open-voucher-sale", "View sale") : ""}</div>
${shareable ? '<p id="gift-link-status" class="hint" role="status" hidden></p><label id="gift-link-field" class="field" hidden>Gift link<input id="gift-link-value" type="url" readonly></label>' : ""}
<p>Remaining: ${closure ? "Unavailable" : v.kind === "treatment" ? (v.remainingCents > 0 ? "1 matching treatment" : "Used") : money(v.remainingCents)}${v.expiresOn ? ` · Valid through ${e(validityDate(v.expiresOn))}` : ""}</p>
${v.status === "expired" ? '<p class="hint">Expired. It still covers a treatment done by its last valid day.</p>' : ""}
</div>
<div id="voucher-use-history" class="voucher-detail-section">${redemptionHistoryHTML(ctx, data.redemptions)}</div>
${closure ? `<section class="sale-panel voucher-detail-section"><h3>${e(labelStatus(v.status))}</h3><p>${e(closure.reason)}</p><p class="hint">${e(stamp(closure.createdAt))}${closure.createdBy ? ` · ${e(closure.createdBy)}` : ""}</p>${closure.kind === "refund" ? `<p>Refund recorded: ${money(closure.amountCents)} · ${e(paymentLabel(closure.paymentMethod))}${closure.paymentReference ? ` · ${e(closure.paymentReference)}` : ""}</p>` : ""}${closure.replacementId && canOpenRelated ? `<div class="sales-actions">${button("open-replacement", "Open corrected voucher")}</div>` : ""}</section>` : ""}
${actions ? `<div class="sales-actions">${actions}</div>` : ""}
${
  v.status === "issued"
    ? `<section class="voucher-detail-section" aria-labelledby="voucher-email-heading">
<h3 id="voucher-email-heading">Email this gift</h3><p class="hint">From: info@reithailandmassage.com</p>
${settings.emailReady ? "" : '<p class="hint">Email sending awaits sender verification and setup. You can prepare a preview now.</p>'}
<form id="voucher-email-form" class="sales-form">${field("recipientEmail", "Recipient email", "", "email", 'required maxlength="254" autocomplete="off"')}${data.sale?.buyerEmail ? button("use-buyer-email", "Use buyer’s email: " + e(data.sale.buyerEmail)) : ""}
${field("subject", "Subject", "A gift for you from Rei Thailand Massage", "text", 'required maxlength="160"')}
<button class="btn primary" type="submit">Review email</button></form>
</section>`
    : ""
}
<section class="voucher-detail-section" aria-labelledby="voucher-delivery-heading">
<h3 id="voucher-delivery-heading">Delivery history</h3>
<div id="delivery-history">${data.deliveries.length ? data.deliveries.map((d) => `<article class="delivery-row"><strong>${e(d.recipient)}</strong><span>${e(labelStatus(d.status))}</span><small>${e(stamp(d.updatedAt))}</small>${button("delivery-" + d.id, "Open email")}</article>`).join("") : '<p class="hint">No emails prepared or sent.</p>'}</div>
</section>${errorHTML}</div>`,
    );
    showStar({
      starred: v.starred,
      path: voucherEndpoint(id, codeOf(v), "/star"),
      onChange: (starred) => updateStarMarks(root, id, starred),
    });
    previewFrame(data.preview.html);
    if (shareable)
      $("copy-gift-link").onclick = (event) =>
        copyGiftLink(id, codeOf(v), details, event.currentTarget);
    if ($("correct-voucher"))
      $("correct-voucher").onclick = () => correctVoucher(v);
    if ($("void-voucher"))
      $("void-voucher").onclick = () => closeVoucher(v, "void");
    if ($("refund-voucher"))
      $("refund-voucher").onclick = () => closeVoucher(v, "refund");
    if ($("open-replacement"))
      $("open-replacement").onclick = () =>
        openVoucher(closure.replacementId).catch(err);
    if ($("open-original"))
      $("open-original").onclick = () => openVoucher(v.replacesId).catch(err);
    if ($("use-this-voucher"))
      $("use-this-voucher").onclick = () => useVoucher(v.code);
    if (closure)
      $("voucher-use-history")
        .querySelectorAll("[data-reverse-use]")
        .forEach((b) => b.remove());
    wireRedemptionHistory(ctx, $("voucher-use-history"), data.redemptions, () =>
      changedVoucher(id, v.code),
    );
    if ($("open-voucher-sale"))
      $("open-voucher-sale").onclick = () => showSale(data.sale).catch(err);
    if ($("use-buyer-email"))
      $("use-buyer-email").onclick = () =>
        ($("voucher-email-form").elements.recipientEmail.value =
          data.sale.buyerEmail);
    for (const d of data.deliveries)
      $("delivery-" + d.id).onclick = () =>
        reviewEmail(v, d.recipient, d.subject, d.id).catch(err);
    if (v.status !== "issued") return;
    $("voucher-email-form").onsubmit = async (event) => {
      event.preventDefault();
      const form = event.currentTarget,
        submit = form.querySelector('[type="submit"]');
      submit.disabled = true;
      try {
        await reviewEmail(
          v,
          form.elements.recipientEmail.value,
          form.elements.subject.value,
        );
      } catch (error) {
        err(error);
      } finally {
        if (submit.isConnected) submit.disabled = false;
      }
    };
  }
  async function copyGiftLink(id, code, details, submit) {
    submit.disabled = true;
    const status = $("gift-link-status");
    const field = $("gift-link-field");
    const value = $("gift-link-value");
    status.hidden = true;
    field.hidden = true;
    value.value = "";
    $("drawer-content").querySelector(".sales-error").hidden = true;
    try {
      const link = api(voucherEndpoint(id, code, "/gift-link"), {
        method: "POST",
      }).then(({ url }) => {
        if (!stillDrawer(details)) throw new Error("Voucher details closed.");
        return url;
      });
      let copied = false;
      if (navigator.clipboard?.write && typeof ClipboardItem === "function") {
        // Use the original click activation while the server prepares the link.
        const clipboardText = link.then(
          (url) => new Blob([url], { type: "text/plain" }),
        );
        try {
          await navigator.clipboard.write([
            new ClipboardItem({ "text/plain": clipboardText }),
          ]);
          copied = true;
        } catch {
          await clipboardText.catch(() => {});
        }
      }
      const url = await link;
      if (!stillDrawer(details)) return;
      if (!copied && navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(url);
          copied = true;
        } catch {
          // A selectable link remains available when clipboard access is denied.
        }
      }
      if (!stillDrawer(details)) return;
      if (!copied) {
        field.hidden = false;
        value.value = url;
        value.focus();
        value.select();
      }
      status.textContent = copied
        ? "Gift link copied."
        : "Copy the gift link below.";
      status.hidden = false;
    } catch (error) {
      if (stillDrawer(details)) err(error);
    } finally {
      if (submit.isConnected) submit.disabled = false;
    }
  }
  function changeSubmit(v, form, buildPayload, successText) {
    const submit = $("drawer-footer").querySelector('[type="submit"]');
    let payload = null,
      pending = false;
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (pending) return;
      if (!payload)
        payload = {
          ...buildPayload(new FormData(form)),
          requestId: crypto.randomUUID(),
          expectedRemainingCents: v.remainingCents,
          confirmed: true,
        };
      pending = true;
      form
        .querySelectorAll("input,select,textarea,button")
        .forEach((el) => (el.disabled = true));
      submit.disabled = true;
      try {
        const result = await api(voucherEndpoint(v.id, codeOf(v), "/change"), {
          method: "POST",
          body: payload,
        });
        if (!submit.isConnected || !isCurrent()) return;
        await changedVoucher(
          result.replacementId || v.id,
          result.replacementId ? result.replacementCode : v.code,
        );
        toast(successText);
      } catch (error) {
        if (!submit.isConnected) return;
        if (error.status && error.status < 500) {
          payload = null;
          form
            .querySelectorAll("input,select,textarea,button")
            .forEach((el) => (el.disabled = false));
          if (error.status === 409) {
            submit.textContent = "Refresh voucher";
            submit.type = "button";
            submit.onclick = () => openVoucher(v.id, v.code).catch(err);
          }
        } else {
          submit.textContent = "Retry same action";
          error.message =
            "Confirmation was interrupted. Retry the same action to retrieve its result without duplicating it.";
        }
        err(error);
        submit.disabled = false;
      } finally {
        pending = false;
      }
    };
  }
  function closeVoucher(v, kind) {
    const refund = kind === "refund";
    drawer(
      refund ? "Record refund" : "Void erroneous voucher",
      v.code,
      `<form id="voucher-change-form" class="sales-form"><p><strong>${e(v.serviceName)}</strong></p><p>${refund ? "Refund the full unused balance" : "Remove this erroneous sale from net sales"}: ${money(v.remainingCents)}</p>
<p class="hint">${refund ? "Return the money outside this application first, then record it here. This does not send a payment. Any used value stays in net sales." : "Use this for an erroneous or duplicate entry with no separate payment to return. If money was received and returned, choose Record refund."} This code will stop working.</p>
${refund ? `<label>Refund paid by<select name="paymentMethod"><option value="cash">Cash</option><option value="card">Card</option><option value="bank_transfer">Bank transfer</option><option value="other">Other</option></select></label>${field("paymentReference", "Refund reference (optional)", "", "text", 'maxlength="120"')}` : ""}
<label>Reason<textarea name="reason" required minlength="3" maxlength="500" rows="3"></textarea></label>
<label class="sales-check"><input name="acknowledged" type="checkbox" required>${refund ? "I have returned this amount to the customer." : "This is an incorrect entry with no separate payment to refund."}</label>${errorHTML}</form>`,
    );
    $("drawer-footer").innerHTML =
      button("cancel-voucher-change", "Back") +
      `<button class="btn primary" type="submit" form="voucher-change-form">${refund ? "Record refund & close voucher" : "Void voucher"}</button>`;
    $("cancel-voucher-change").onclick = () =>
      openVoucher(v.id, v.code).catch(err);
    changeSubmit(
      v,
      $("voucher-change-form"),
      (d) => ({
        kind,
        reason: d.get("reason"),
        noPaymentConfirmed: !refund && d.has("acknowledged"),
        refundPaidConfirmed: refund && d.has("acknowledged"),
        paymentMethod: d.get("paymentMethod"),
        paymentReference: d.get("paymentReference"),
      }),
      refund
        ? "Refund recorded. The unused balance is closed."
        : "Voucher voided and excluded from net sales.",
    );
  }
  function correctVoucher(v, values = null, reason = "") {
    const d = values || v,
      issuedOn = issueDate.format(new Date(v.issuedAt));
    const n = drawer(
      "Correct voucher details",
      v.code,
      `<form id="voucher-correction-form" class="sales-form"><p><strong>${e(v.serviceName)}</strong> · ${v.duration ? v.duration + " min · " : ""}${money(v.priceCents)}</p>
<p class="hint">A new code replaces this one, with the same treatment and value. No additional payment is recorded. To change the treatment or value, ${ctx.can("refunds") ? "void an erroneous sale or record a refund, then create a new sale" : "ask the owner"}.</p>
${field("recipientName", "Recipient name", d.recipientName, "text", 'maxlength="100"')}${field("senderName", "From", d.senderName, "text", 'maxlength="100"')}
<label>Gift message<textarea name="message" maxlength="1000" rows="3">${e(d.message)}</textarea></label>
${validityFieldsHTML(d.expiresOn, issuedOn, today())}
${codeField(values?.code)}
${designFields(d.design)}<label>Reason for correction<textarea name="reason" required minlength="3" maxlength="500" rows="3">${e(reason)}</textarea></label>${errorHTML}</form>`,
    );
    $("drawer-footer").innerHTML =
      `<button class="btn primary" type="submit" form="voucher-correction-form">Preview correction</button>`;
    mountValidityFields($("voucher-correction-form"), issuedOn);
    $("voucher-correction-form").onsubmit = async (event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget),
        submit = $("drawer-footer").querySelector("button");
      const details = {
        recipientName: data.get("recipientName"),
        senderName: data.get("senderName"),
        message: data.get("message"),
        code: data.get("code").trim(),
        expiresOn: readValidity(event.currentTarget),
        design: readDesign(data),
      };
      const reason = data.get("reason");
      submit.disabled = true;
      try {
        const preview = await api(
          voucherEndpoint(v.id, codeOf(v), "/correction-preview"),
          { method: "POST", body: { details } },
        );
        if (!stillDrawer(n)) return;
        drawer(
          "Review corrected voucher",
          "New code · same sale",
          `<form id="confirm-correction" class="sales-form"><iframe class="voucher-preview" id="voucher-preview" title="Corrected voucher preview" sandbox="allow-same-origin"></iframe><p>${e(reason)}</p><label class="sales-check"><input type="checkbox" required>I confirm the old code will be invalid. I will send the corrected voucher separately.</label>${errorHTML}</form>`,
        );
        previewFrame(preview.html);
        $("drawer-footer").innerHTML =
          button("edit-correction", "Edit") +
          '<button class="btn primary" type="submit" form="confirm-correction">Issue corrected voucher</button>';
        $("edit-correction").onclick = () => correctVoucher(v, details, reason);
        changeSubmit(
          v,
          $("confirm-correction"),
          () => ({ kind: "replaced", reason, details }),
          "Corrected voucher issued. Send its new code to the recipient.",
        );
      } catch (error) {
        err(error);
      } finally {
        if (submit.isConnected) submit.disabled = false;
      }
    };
  }
  async function reviewEmail(v, recipientEmail, subject, deliveryId = null) {
    const n = drawerVersion,
      code = codeOf(v);
    const result = deliveryId
      ? await api(deliveryEndpoint(deliveryId, code))
      : await api(voucherEndpoint(v.id, code, "/email-preview"), {
          method: "POST",
          body: { recipientEmail, subject },
        });
    if (!stillDrawer(n)) return;
    const d = result.delivery;
    drawer(
      "Review email",
      "Gift voucher delivery",
      `<div class="email-envelope"><p><strong>From:</strong> ${e(result.from)}</p><p><strong>To:</strong> ${e(d.recipient)}</p><p><strong>Subject:</strong> ${e(d.subject)}</p></div>
<iframe class="voucher-preview" id="voucher-preview" title="Email content preview" sandbox="allow-same-origin"></iframe><p class="hint" id="delivery-status" role="status">${e(labelStatus(d.status))}</p>
${settings.emailReady ? "" : '<p class="hint">Sending will be available once email setup is complete.</p>'}${errorHTML}`,
    );
    previewFrame(result.preview.html);
    $("drawer-footer").innerHTML =
      button("back-to-voucher", "Back") +
      button(
        "send-voucher-email",
        d.status === "prepared" ? "Send email" : "Retry delivery",
        true,
      );
    $("back-to-voucher").onclick = () => openVoucher(v.id, v.code).catch(err);
    const send = $("send-voucher-email");
    send.disabled = !settings.emailReady || !d.canSend;
    if (!d.canSend) send.textContent = "Delivery recorded";
    send.onclick = async () => {
      send.disabled = true;
      try {
        const result = await api(deliveryEndpoint(d.id, code, "/send"), {
          method: "POST",
          body: {},
        });
        if (!send.isConnected) return;
        $("delivery-status").textContent =
          labelStatus(result.delivery.status) +
          (result.delivery.status === "retry"
            ? ". Reopen this email after a minute to retry safely."
            : "");
        send.textContent = "Delivery recorded";
      } catch (error) {
        if (send.isConnected) {
          err(error);
          send.disabled = false;
          send.textContent = "Retry delivery";
        }
      }
    };
  }
  await list();
}
