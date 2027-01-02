import "./last-input.js";
import { answerTo, typingPause } from "./ask-again.js";
import { mountAccountAccess } from "./team-access.js";
import { mountTherapistOrder } from "./therapist-order.js";
import { mountTimeOff, nextTimeOff } from "./time-off.js";
import { keepPlace, openPlace } from "./keep-place.js";
import {
  bonusFieldsHTML,
  bonusRateText,
  mountBonusFields,
  mountTeamBonus,
  readBonusFields,
} from "./team-bonus.js";
import {
  closedClientsHint,
  closedClientsHintBeside,
  mountClientMatches,
} from "./client-matches.js";
import { clientContact, mountClientPicker } from "./client-picker.js";
import { mountBookingAvailability } from "./calendar-availability.js";
import {
  appointmentPaymentFields,
  mountAppointmentPayment,
} from "./appointment-package.js";
import { bookingSummaryHTML } from "./booking-presentation.js";
import { mountCalendarInteractions } from "./calendar-interactions.js";
import {
  bookingClashes,
  calendarResourceItems,
  calendarBlockHTML,
  calendarBlockDetailsHTML,
} from "./calendar-blocks.js";
import {
  START,
  END,
  SCALE,
  setCalendarScale,
  BAND,
  calendarTop,
  calendarHeight,
  calendarScaleFor,
} from "./calendar-geometry.js";
import {
  calendarModeIcons,
  calendarResourceColours,
  calendarResourceDot,
  drawCalendarHeaders,
  forgetCalendarHeaders,
} from "./calendar-resources.js";
import { mountCalendarReschedule } from "./calendar-reschedule.js";
import {
  appointmentPriceChangeText,
  calendarCorrectionText,
  priceLabel,
} from "./calendar-corrections.js";
import {
  bookingStatusMark,
  bookingStatusMarkName,
  calendarEventContent,
  calendarEventLabelAttributes,
  calendarTreatmentColour,
  calendarTreatmentKey,
  fitCalendarCards,
  requestedTherapistHeart,
} from "./calendar-event.js";
import {
  isImportedAppointment,
  calendarHistoryTherapists,
  calendarHistoryEventHTML,
  calendarHistoryDetailsHTML,
  calendarAppointmentCounts,
} from "./calendar-history.js";
import {
  appointmentTagIndicator,
  mountAppointmentPreview,
  appointmentDetailsHTML,
} from "./appointment-preview.js";
import { mountClientCalendarContext } from "./client-calendar-context.js";
import { renderClientTransfer } from "./client-transfer.js";
import { renderHistoryPreview } from "./history-preview.js";
import { renderHistorySalon } from "./history-salon.js";
import { renderHistoryLinking } from "./history-linking.js";
import { mountClientHistory } from "./client-history.js";
import { mountClientBookings } from "./client-bookings.js";
import {
  bookingStatusChange,
  bookingStatusMessage,
  isReleasedBooking,
  quickBookingStatuses,
  releasedBookings,
  releasedBookingsHTML,
  restoreBookingFormHTML,
  restoredBookingStatus,
} from "./booking-status.js";
import { renderMonthly } from "./monthly.js";
import { addPasswordEyes } from "./password-eye.js";
import { avatar, mountPhotoEditor } from "./photos.js";
import { openVoucherRedemption } from "./voucher-redemption.js";
import { renderReports } from "./reports.js";
import { renderVoucherImport, renderVoucherSales } from "./voucher-sales.js";
import { renderReportAccess } from "./report-access.js";
import { renderSales } from "./sales.js";
import { mountStarredDetails, renderStarred, starredView } from "./starred.js";
import { mountStar, starIcon, starMark } from "./stars.js";
import {
  loadAppointmentTags,
  mountTagEditor,
  mountTagSummary,
} from "./tag-editor.js";
import {
  mountPermissionForm,
  permissionFormHTML,
  permissionSetsHTML,
} from "./permission-sets.js";
import { accountRole, can as allowed } from "./permissions.js";
import {
  canOpenPage,
  homePage,
  mainNavigationPage,
  readPageLocation,
  writePageLocation,
} from "./navigation.js";
import { noteVersion, openNewVersion } from "./new-version.js";
import { pageTabs, voucherReportAddress } from "./page-tabs.js";
import {
  calendarDayPath,
  dropFirstAnswers,
  mobileCalendarMedia,
  rememberAccount,
  takeFirstAnswer,
} from "./first-answers.js";
import { dateParts, isPastDay, nowMinute, today } from "./salon-clock.js";
document.addEventListener(
  "error",
  (event) => {
    if (
      event.target instanceof HTMLImageElement &&
      event.target.closest(".avatar")
    )
      event.target.remove();
  },
  true,
);
const $ = (id) => document.getElementById(id);
const esc = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const clock = (m) =>
  String(Math.floor(m / 60)).padStart(2, "0") +
  ":" +
  String(m % 60).padStart(2, "0");
const minutes = (value) => {
  const [h, m] = value.split(":").map(Number);
  return h * 60 + m;
};
const money = (cents) =>
  new Intl.NumberFormat("en-GB", { style: "currency", currency: "RSD" }).format(
    cents / 100,
  );
const prettyDate = (value) =>
  new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(value + "T12:00:00Z"));
const stamp = (value) =>
  new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Europe/Belgrade",
  }).format(new Date(value));
const statusName = (value) =>
  ({
    booked: "Booked",
    confirmed: "Confirmed",
    done: "Completed",
    cancelled: "Cancelled",
    no_show: "No-show",
  })[value] || value;
const starredItems = starredView({ esc, clock, prettyDate, stamp, statusName });
const calendarLayout = () =>
  mobileCalendarMedia.matches ? "mobile" : "desktop";
// Rooms come before people everywhere: there are fewer of them, so a taken one is
// noticed first. A phone has space for one of the two and starts with the rooms,
// but a therapist looks there for the own bookings.
const chosenModes = new Map(),
  calendarMode = (layout) =>
    chosenModes.get(layout) ||
    (layout === "desktop"
      ? "all"
      : state.user?.role === "therapist"
        ? "therapists"
        : "rooms");
const calendarClientNamesKey = "rei-booking:calendar-show-client-names";
const calendarDarkKey = "rei-booking:calendar-dark";
function readCalendarPreference(key, defaultValue) {
  try {
    const saved = localStorage.getItem(key);
    if (saved === "true" || saved === "false") return saved === "true";
  } catch {
    // Use the default when storage is unavailable.
  }
  return defaultValue;
}
let calendarClientNames = readCalendarPreference(calendarClientNamesKey, true),
  calendarDark = readCalendarPreference(calendarDarkKey, false);
const showCalendarClientNames = () => calendarClientNames;
// A phone keeps 60 pixels to the hour. A larger screen shows the working day at
// once, with room left for the controls, column headers and key around it.
const coarsePointer = matchMedia("(pointer: coarse)");
const calendarDensity = () =>
  mobileCalendarMedia.matches
    ? 1
    : calendarScaleFor(
        innerHeight - 200 - ($("calendar-stars")?.offsetHeight || 0),
        coarsePointer.matches ? 1 : undefined,
      );
let calendarLayoutKey = calendarLayout(),
  calendarRenderedWidth = 0,
  calendarOpening = null,
  calendarLayoutPending = false,
  calendarResizeFrame = 0;
const emptyCalendar = () => ({
  catalogue: { therapists: [], rooms: [], services: [] },
  catalogueMissing: false,
  calendarDataDate: null,
  calendarLoadFailed: false,
  appointments: [],
  history: { appointments: [], therapists: [], metadata: {} },
  blocks: [],
  // Packages and vouchers with a star, for the account that sees only those.
  sold: { packages: [], vouchers: [] },
});
let state = {
    user: null,
    csrf: "",
    mustChangePassword: false,
    preview: null,
    page: "calendar",
    date: today(),
    mode: "all",
    // The open tab, the period and what is chosen from the lists of the page.
    view: {},
    ...emptyCalendar(),
    clients: [],
    version: 0,
  },
  toastTimer,
  refreshTimer,
  calendarInteractions = null,
  calendarReschedule = null,
  appointmentPreview = null,
  calendarViewEpoch = 0,
  calendarLoadEpoch = 0,
  sessionEpoch = 0,
  authRequestEpoch = 0,
  heldForm = null;
let starredPage = null,
  starredDetails = null,
  historyPreviewCleanup = null,
  reportAccessCleanup = null,
  clientHistoryCleanup = null,
  clientBookingsCleanup = null,
  accountAccess = null,
  sessionRefreshPromise = null,
  sessionRefreshController = null,
  firstPage = Promise.resolve(),
  signingOut = false;
let packageRequests = { issue: null, visits: new Map() };
const owner = () => state.user?.role === "owner",
  operator = () => ["owner", "reception"].includes(state.user?.role),
  // Everything this account opens holds only what has a star.
  starredOnly = () => state.user?.starredOnly === true,
  // What the owner may give to a reception account or take from it.
  can = (key) => allowed(state.user, key);
// Reception works with today and later days, unless the owner opens the others.
const firstOpenDate = () =>
    state.user?.role === "reception" && !can("earlierDays") ? today() : "",
  openDate = (date) => (date < firstOpenDate() ? firstOpenDate() : date);
const therapist = (id) => state.catalogue.therapists.find((t) => t.id === id),
  room = (id) => state.catalogue.rooms.find((r) => r.id === id),
  service = (id) => state.catalogue.services.find((s) => s.id === id);
const opts = (items, value, empty = "") =>
  (empty ? `<option value="">${empty}</option>` : "") +
  items
    .map(
      (i) =>
        `<option value="${esc(i.id)}" ${i.id === value ? "selected" : ""}>${esc(i.name)}</option>`,
    )
    .join("");
const input = (name, label, value = "", type = "text", extra = "") =>
  `<label><span>${label}</span><input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;
function toast(message, action = null) {
  const root = $("toast"),
    session = sessionEpoch;
  root.textContent = message;
  if (action) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "toast-action";
    button.textContent = action.label;
    button.onclick = () => {
      root.hidden = true;
      if (session === sessionEpoch) action.run();
    };
    root.append(button);
  }
  placeToast();
  root.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (root.hidden = true), action ? 10000 : 4500);
}
// An open drawer covers the page and switches off everything outside it, so a
// message shown meanwhile has to live inside the drawer.
function placeToast() {
  const drawer = $("drawer"),
    host = drawer.open ? drawer : document.body;
  if ($("toast").parentElement !== host) host.append($("toast"));
  if (drawer.open)
    $("toast").style.setProperty(
      "--drawer-footer",
      `${$("drawer-footer").offsetHeight}px`,
    );
}
// Nothing is wrong with what the person did: the server did not answer.
const unanswered = (message) =>
  Object.assign(new Error(message), { unanswered: true });
let requestsUnderWay = 0;
async function api(path, { method = "GET", body, signal } = {}) {
  if (
    state.preview &&
    method !== "GET" &&
    !(path === "/account-preview" && method === "DELETE") &&
    !(path === "/logout" && method === "POST")
  ) {
    // A refusal like the server's own, so no form offers to send it again.
    const error = new Error(
      "Preview is read-only. Return to Owner to make changes.",
    );
    error.status = 403;
    throw error;
  }
  const reading = method === "GET",
    epoch = sessionEpoch,
    requestVersion = authRequestEpoch,
    current = () =>
      epoch === sessionEpoch && requestVersion === authRequestEpoch;
  const send = async () => {
    const response = await ((reading && takeFirstAnswer(path)) ||
      fetch("/api" + path, {
        method,
        credentials: "same-origin",
        signal,
        headers: {
          ...(body ? { "Content-Type": "application/json" } : {}),
          ...(reading ? {} : { "X-CSRF-Token": state.csrf }),
        },
        body: body ? JSON.stringify(body) : undefined,
      }));
    noteVersion(response);
    return response;
  };
  let response, data;
  requestsUnderWay++;
  try {
    ({ response, data } = await answerTo(send, {
      again: reading,
      wanted: current,
    }));
  } catch (error) {
    if (error.name === "AbortError") throw error;
    throw unanswered(
      reading || path === "/login"
        ? "Rei Booking did not answer. Check the connection and try again."
        : "Rei Booking did not answer. Check whether it went through before you try again.",
    );
  } finally {
    requestsUnderWay--;
  }
  if (!current()) throw new Error("The session changed.");
  if (response.status === 401 && path !== "/login") {
    if (path === "/logout") signOutView();
    else endSession();
    const error = new Error("Your session ended. Please sign in.");
    error.status = 401;
    throw error;
  }
  if (!response.ok) {
    const error = new Error(data.error || "Something went wrong.");
    error.unanswered = reading && response.status >= 500;
    error.status = response.status;
    error.matches = data.matches;
    throw error;
  }
  return data;
}
const loadClientCalendarContext = (id) =>
  api(`/clients/${encodeURIComponent(id)}/calendar-context`);
function disposeCalendarUI() {
  calendarViewEpoch++;
  const interactions = calendarInteractions,
    reschedule = calendarReschedule,
    preview = appointmentPreview;
  calendarInteractions = null;
  calendarReschedule = null;
  appointmentPreview = null;
  interactions?.dispose();
  reschedule?.dispose();
  preview?.dispose();
}
function signOutView() {
  heldForm = null;
  reportAccessCleanup?.();
  reportAccessCleanup = null;
  historyPreviewCleanup?.();
  historyPreviewCleanup = null;
  disposeCalendarUI();
  sessionEpoch++;
  packageRequests = { issue: null, visits: new Map() };
  state = {
    ...state,
    user: null,
    csrf: "",
    preview: null,
    ...emptyCalendar(),
    clients: [],
    version: state.version + 1,
  };
  closeDrawer();
  $("page-content").textContent = "";
  $("drawer-title").textContent = "";
  $("drawer-kicker").textContent = "";
  forgetCalendarHeaders();
  rememberAccount(null);
  showSignIn();
}
function showSignIn() {
  cancelSessionRefresh();
  clearInterval(refreshTimer);
  noteMissedChecks(0);
  clearTimeout(toastTimer);
  $("toast").hidden = true;
  $("toast").textContent = "";
  $("account-preview-banner").hidden = true;
  $("preview-account-name").textContent = "";
  $("preview-account-role").textContent = "";
  $("change-password").hidden = false;
  $("signed-name").textContent = "";
  $("signed-role").textContent = "";
  $("app").hidden = true;
  $("mobile-navigation").hidden = true;
  document.title = "Rei Booking";
  delete $("app").dataset.page;
  $("login-screen").hidden = false;
}
function signInNotice(message) {
  $("login-error").textContent = message;
  $("login-error").hidden = false;
}
// Whoever was signed in still is, only the page could not find out.
function openingNotice() {
  const again = document.createElement("button");
  again.type = "button";
  again.className = "btn";
  again.textContent = "Try again";
  again.onclick = () => location.reload();
  signInNotice("Rei Booking could not be opened. ");
  $("login-error").append(again);
}
// The server no longer accepts this session. Only someone who was signed in
// gets the notice; a first visit just shows the sign-in form.
function endSession() {
  // A request that was still under way must not throw away the kept form.
  if (heldForm) return;
  const working = !!state.user;
  if (holdOpenForm()) return;
  signOutView();
  if (working) signInNotice("Your session ended. Please sign in again.");
}
function holdOpenForm() {
  const drawer = $("drawer");
  const form = drawer.querySelector("#appointment-form, #client-form");
  if (!form || !drawer.open || !operator() || state.preview) return false;

  heldForm = {
    user: state.user,
    form,
    focus: drawer.contains(document.activeElement)
      ? document.activeElement
      : null,
    contents: [
      "page-content",
      "drawer-title",
      "drawer-kicker",
      "drawer-content",
      "drawer-footer",
    ].map((id) => [$(id), [...$(id).childNodes]]),
    pageTop: window.scrollY,
    scrolled: [$("calendar-scroll"), $("drawer-content")]
      .filter(Boolean)
      .map((element) => [element, element.scrollTop, element.scrollLeft]),
  };
  // Keep the original form and its staged controls in memory, outside the
  // document until the same account, of the same kind, has authenticated again.
  drawer.close();
  appointmentPreview?.dismiss();
  for (const [root] of heldForm.contents) root.replaceChildren();
  authRequestEpoch++;
  calendarLoadEpoch++;
  state.user = null;
  state.csrf = "";
  showSignIn();
  signInNotice(
    "Your session ended. Sign in with the same account to return to your form.",
  );
  $("login-form").elements.email.focus();
  return true;
}
function restoreOpenForm(session) {
  const draft = heldForm;
  heldForm = null;
  if (
    !draft ||
    session.user.id !== draft.user.id ||
    session.user.role !== draft.user.role ||
    !!session.user.starredOnly !== !!draft.user.starredOnly ||
    session.mustChangePassword ||
    session.preview
  )
    return false;

  // New permissions wait, as for any open form, until the next check.
  state.user = { ...session.user, permissions: draft.user.permissions };
  state.csrf = session.csrf;
  showSignedAccount();
  $("mobile-navigation").hidden = false;
  $("app").dataset.page = state.page;
  $("app-error").hidden = true;
  $("login-screen").hidden = true;
  $("app").hidden = false;
  for (const [root, contents] of draft.contents)
    root.replaceChildren(...contents);
  $("drawer").showModal();
  window.scrollTo(0, draft.pageTop);
  for (const [element, top, left] of draft.scrolled)
    element.scrollTo(left, top);
  draft.focus?.focus({ preventScroll: true });
  draft.form.dispatchEvent(new Event("formrestored"));
  startSessionRefresh();
  toast("Your unsaved form was restored. Review it and save when ready.");
  return true;
}
let drawerEpoch = 0,
  drawerReturnFocus = null,
  calendarTagRefresh = null,
  // The day on which the calendar was last drawn; earlier days follow other rules.
  calendarDrawnOn = null;
const calendarScope = () => ({
  date: state.date,
  version: state.version,
  session: sessionEpoch,
});
function calendarTagScopeCurrent(scope) {
  return (
    state.page === "calendar" &&
    state.date === scope.date &&
    state.version === scope.version &&
    sessionEpoch === scope.session &&
    operator()
  );
}
function refreshCalendarAfterTagEdit() {
  const scope = calendarTagRefresh;
  calendarTagRefresh = null;
  if (!scope) return;
  queueMicrotask(() => {
    if (calendarTagScopeCurrent(scope))
      loadCalendar({ preserveEventFocus: true }).catch((error) => {
        if (calendarTagScopeCurrent(scope)) toast(error.message);
      });
  });
}
function sameCalendarCard(previous) {
  const event = previous?.closest("[data-appointment]"),
    calendar = $("calendar-body");
  if (!event || !calendar || state.page !== "calendar") return null;
  const resource = event.closest("[data-resource]");
  let firstMatch;
  for (const card of calendar.querySelectorAll("[data-appointment]")) {
    if (card.dataset.appointment !== event.dataset.appointment) continue;
    const column = card.closest("[data-resource]");
    if (
      column?.dataset.kind === resource?.dataset.kind &&
      column?.dataset.resource === resource?.dataset.resource
    )
      return card;
    firstMatch ??= card;
  }
  return firstMatch;
}
function closeDrawer() {
  accountAccess?.dispose();
  accountAccess = null;
  clientHistoryCleanup?.();
  clientHistoryCleanup = null;
  clientBookingsCleanup?.();
  clientBookingsCleanup = null;
  drawerEpoch++;
  const wasOpen = $("drawer").open;
  if (wasOpen) $("drawer").close();
  placeToast();
  $("drawer-star").hidden = true;
  $("drawer-content").textContent = "";
  $("drawer-footer").textContent = "";
  if (wasOpen) {
    const target = [
      drawerReturnFocus,
      drawerReturnFocus?.isConnected
        ? null
        : sameCalendarCard(drawerReturnFocus) ||
          sameListButton(drawerReturnFocus),
      $("required-password-open"),
      $("calendar-view-options"),
      $("mobile-more"),
      $("change-password"),
    ].find(
      (element) =>
        element?.isConnected &&
        element.getClientRects().length &&
        !element.disabled,
    );
    target?.focus({ preventScroll: true });
  }
  drawerReturnFocus = null;
  scheduleCalendarLayoutSync();
  refreshCalendarAfterTagEdit();
}
function showDrawer(title, kicker, html) {
  accountAccess?.dispose();
  accountAccess = null;
  clientHistoryCleanup?.();
  clientHistoryCleanup = null;
  clientBookingsCleanup?.();
  clientBookingsCleanup = null;
  calendarReschedule?.cancel();
  appointmentPreview?.dismiss();
  calendarInteractions?.dismiss();
  drawerEpoch++;
  // An offer to undo the last step would cover the buttons of the next one.
  if ($("toast").querySelector(".toast-action")) $("toast").hidden = true;
  $("drawer-title").textContent = title;
  $("drawer-kicker").textContent = kicker;
  $("drawer-star").hidden = true;
  $("drawer-content").innerHTML = html;
  $("drawer-footer").innerHTML = "";
  if (!$("drawer").open) {
    drawerReturnFocus = document.activeElement;
    $("drawer").showModal();
    placeToast();
  }
  $("drawer-content").scrollTop = 0;
}
function drawerButton(id, label, onclick) {
  const button = document.createElement("button");
  return Object.assign(button, {
    className: "btn",
    type: "button",
    id,
    textContent: label,
    onclick,
  });
}
// The star belongs to what the drawer shows, so every drawer asks for its own.
function showStar({ starred = false, path = null, onChange }) {
  if (!can("stars")) return;
  const epoch = drawerEpoch,
    session = sessionEpoch;
  return mountStar($("drawer-star"), {
    starred,
    path,
    api,
    isCurrent: () => epoch === drawerEpoch && session === sessionEpoch,
    onChange: (value, error) => {
      if (session !== sessionEpoch) return;
      if (error) return toast(error.message);
      onChange(value);
      if (path)
        toast(
          value
            ? "Star added. A “Starred only” account sees this now."
            : "Star removed.",
        );
    },
  });
}
// So does blocked time.
const savedBlockStar = (block) => ({
  starred: block.starred,
  path: `/calendar-blocks/${encodeURIComponent(block.id)}/star`,
  onChange: (starred) => {
    block.starred = starred;
    state.blocks = state.blocks.map((b) =>
      b.id === block.id ? { ...b, starred } : b,
    );
    if (state.page === "calendar" && state.calendarDataDate === state.date)
      renderCalendar();
  },
});
const importedId = (booking) => booking.id.slice("history:".length);
// A saved booking takes the star at once, and so does its card in the calendar.
const savedBookingStar = (booking) => ({
  starred: booking.starred,
  path: isImportedAppointment(booking)
    ? `/history/appointments/${encodeURIComponent(importedId(booking))}/star`
    : `/appointments/${encodeURIComponent(booking.id)}/star`,
  onChange: (starred) => {
    booking.starred = starred;
    const marked = (list) =>
      list.map((a) => (a.id === booking.id ? { ...a, starred } : a));
    state.appointments = marked(state.appointments);
    state.history.appointments = marked(state.history.appointments);
    if (state.page === "calendar" && state.calendarDataDate === state.date)
      renderCalendar();
  },
});
function errorBox(message) {
  return `<p class="error" id="form-error" role="alert" ${message ? "" : "hidden"}>${esc(message || "")}</p>`;
}
function formError(error) {
  if (error.matches)
    $("drawer-content")
      .querySelector("form")
      ?.clientMatches?.show(error.matches);
  if ($("form-error")) {
    $("form-error").textContent = error.message;
    $("form-error").hidden = false;
    $("form-error").scrollIntoView({ block: "nearest" });
  } else toast(error.message);
}
function showCalendarCorrectionSummary(entity, id) {
  if (!owner()) return;
  const epoch = drawerEpoch,
    session = sessionEpoch;
  const query = new URLSearchParams({ entity, id });
  void api(`/calendar-corrections?${query}`)
    .then(({ correction, priceChanges = [] }) => {
      if (
        !owner() ||
        !$("drawer").open ||
        drawerEpoch !== epoch ||
        sessionEpoch !== session
      )
        return;
      if (correction) {
        const summary = document.createElement("p");
        summary.id = "calendar-correction-summary";
        summary.className = "calendar-correction-summary";
        summary.textContent = calendarCorrectionText(
          correction,
          stamp(correction.createdAt),
        );
        $("drawer-content").append(summary);
      }
      if (!priceChanges.length) return;
      const history = document.createElement("section");
      history.id = "appointment-price-history";
      history.className = "calendar-correction-summary";
      history.innerHTML =
        '<h3 class="appointment-detail-label">Price history</h3><ul></ul>';
      for (const change of priceChanges) {
        const line = document.createElement("li");
        line.textContent = appointmentPriceChangeText(
          change,
          stamp(change.createdAt),
        );
        history.querySelector("ul").append(line);
      }
      $("drawer-content").append(history);
    })
    .catch(() => {
      // Correction history is supplemental to the drawer's primary action.
    });
}
function bindForm(id, save, label = "Save changes") {
  $("drawer-footer").innerHTML =
    `<button class="btn" id="form-cancel">Cancel</button><button class="btn primary" form="${id}" id="form-save" type="submit">${label}</button>`;
  $("form-cancel").onclick = closeDrawer;
  $(id).onsubmit = async (event) => {
    event.preventDefault();
    const form = event.currentTarget,
      button = $("form-save"),
      epoch = drawerEpoch;
    if (button.disabled) return;
    const data = new FormData(form);
    const controls = [...form.querySelectorAll("input,select,textarea,button")];
    const disabled = controls.map((el) => el.disabled);
    controls.forEach((el) => (el.disabled = true));
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    try {
      await save(
        data,
        () => form.isConnected && $("drawer").open && drawerEpoch === epoch,
      );
    } catch (error) {
      if (form.isConnected && drawerEpoch === epoch) formError(error);
    } finally {
      controls.forEach((el, i) => (el.disabled = disabled[i]));
      button.disabled = false;
      button.removeAttribute("aria-busy");
    }
  };
}
function showSignedAccount() {
  $("signed-name").textContent = state.user.name;
  $("signed-role").textContent = accountRole(state.user);
}
const firstPageOf = (user) => homePage(user, mobileCalendarMedia.matches);
async function enterApp(session, { page = null } = {}) {
  reportAccessCleanup?.();
  reportAccessCleanup = null;
  const epoch = ++sessionEpoch;
  clearInterval(refreshTimer);
  historyPreviewCleanup?.();
  historyPreviewCleanup = null;
  disposeCalendarUI();
  closeDrawer();
  clearTimeout(toastTimer);
  $("toast").hidden = true;
  $("toast").textContent = "";
  $("page-content").textContent = "";
  $("page-tabs").hidden = true;
  $("app-error").hidden = true;
  $("app-error").textContent = "";
  const another = session.user?.id !== state.user?.id;
  state = {
    ...state,
    user: session.user,
    csrf: session.csrf,
    mustChangePassword: !!session.mustChangePassword,
    preview: session.preview || null,
    ...emptyCalendar(),
    clients: [],
    version: state.version + 1,
  };
  if (another) {
    chosenModes.clear();
    calendarLayoutKey = calendarLayout();
    state.mode = calendarMode(calendarLayoutKey);
  }
  $("mobile-navigation").hidden = !!session.mustChangePassword;
  // A phone has room for two pages next to the menu, which lists all of them.
  const mobilePages = [...document.querySelectorAll("nav [data-mobile-page]")],
    shown = mobilePages
      .filter(({ dataset }) => canOpenPage(dataset.mobilePage, state.user))
      .slice(0, 2);
  for (const button of mobilePages) button.hidden = !shown.includes(button);
  $("mobile-add").hidden = !can("bookings");
  $("login-screen").hidden = true;
  $("app").hidden = false;
  if (!state.mustChangePassword && !state.preview?.unavailable) {
    // The title and the tabs belong to the page that opens, also while it loads.
    const first = page ? { page } : openRoute();
    showPageFrame(first.page, first.view);
  }
  showSignedAccount();
  $("change-password").hidden = !!state.preview;
  $("account-preview-banner").hidden = !state.preview;
  $("preview-account-name").textContent = state.preview?.targetName || "";
  $("preview-account-role").textContent = state.preview
    ? accountRole(state.user)
    : "";
  $("preview-return").disabled = false;
  document.querySelectorAll("nav [data-page]").forEach((button) => {
    button.hidden = !canOpenPage(button.dataset.page, state.user);
  });
  if (state.preview?.unavailable) {
    $("app").dataset.page = "preview";
    $("page-title").textContent = "Account preview";
    $("page-title").closest(".page-top").classList.remove("calendar-page-top");
    $("page-content").innerHTML =
      '<div class="empty"><h2>This preview is no longer available</h2><p>The account or its access changed. Return to Owner to continue.</p></div>';
    return;
  }
  if (session.mustChangePassword) {
    $("app").dataset.page = "password";
    $("page-title").textContent = "Your account";
    $("page-title").closest(".page-top").classList.remove("calendar-page-top");
    $("page-content").innerHTML =
      '<div class="empty"><h2>Choose your own password</h2><p>Replace your temporary password to continue.</p><button type="button" class="btn primary" id="required-password-open">Change password</button> <button type="button" class="btn" id="required-password-sign-out">Sign out</button></div>';
    $("required-password-open").onclick = () => passwordDialog(true);
    $("required-password-sign-out").onclick = signOut;
    passwordDialog(true);
    return;
  }
  // What opens first is asked for ahead of the sign-in, but never in vain.
  rememberAccount(canOpenPage("calendar", state.user) ? state.user : null);
  firstPage = openFirstPage(epoch, page);
  await firstPage;
  if (epoch !== sessionEpoch) return;
  startSessionRefresh();
}
async function openFirstPage(epoch, page) {
  try {
    await loadCatalogue();
    if (epoch !== sessionEpoch) return;
    if (page) await setPage(page, null, { replace: true, opening: true });
    else await restorePageLocation({ opening: true });
  } catch (error) {
    if (epoch !== sessionEpoch) return;
    state.catalogueMissing = true;
    showAppError(error);
  }
}
function startSessionRefresh() {
  clearInterval(refreshTimer);
  refreshTimer = setInterval(() => {
    if (state.user && !document.hidden && !calendarReschedule?.isActive())
      void refreshSessionContext();
  }, 30000);
}
// An open page asks by itself every half a minute, and when somebody comes back to
// it. What it shows stays, so one check without an answer is no news. After the next
// it may be out of date, and the page says so until an answer comes.
let missedChecks = 0;
function noteMissedChecks(count) {
  missedChecks = count;
  $("connection-note").textContent =
    count > 1 ? "Not connected. What you see may be out of date." : "";
}
function cancelSessionRefresh() {
  sessionRefreshController?.abort();
  sessionRefreshController = null;
  sessionRefreshPromise = null;
}
function sessionContext(session) {
  return JSON.stringify([
    session.user?.id,
    session.user?.role,
    !!session.user?.starredOnly,
    session.user?.name,
    session.csrf,
    !!session.mustChangePassword,
    session.preview?.targetId || null,
    session.preview?.role || null,
    !!session.preview?.unavailable,
  ]);
}
// The server follows a change of permissions at once. The page does so too, but
// an open form, a move in the calendar or an unfinished sale is left in peace.
const changedPermissions = (session) =>
    JSON.stringify(session.user?.permissions) !==
    JSON.stringify(state.user?.permissions),
  unfinishedWork = () =>
    $("drawer").open ||
    calendarReschedule?.isActive() ||
    Boolean($("complete-sale"));
// A page from before a release opens itself again, but only one that shows what is
// saved. Sales, imports and the other pages have steps, results or keys of which
// the server knows nothing, and a search is not in the address.
const pagesToOpenAgain = new Set([
    "calendar",
    "dashboard",
    "clients",
    "team",
    "services",
    "users",
    "reports",
    "starred",
  ]),
  nothingToLose = () =>
    pagesToOpenAgain.has(state.page) &&
    !unfinishedWork() &&
    !requestsUnderWay &&
    !packageRequests.issue &&
    !packageRequests.visits.size &&
    $("toast").hidden &&
    ![...document.querySelectorAll('#page-content input[type="search"]')].some(
      (search) => search.value,
    );
// Gifts in the cart are lost with the page, so leaving them takes a second word.
// So does a sale on its way to the server: its confirmation would be missed.
const filledCart = () => document.querySelector(".cart-items article"),
  leaveCart = () =>
    !filledCart() ||
    window.confirm(
      $("complete-sale").disabled
        ? "This sale is still being saved. Leave anyway?"
        : "Leave this unsaved cart?",
    );
async function refreshSessionContext() {
  if (!state.user || signingOut) return;
  if (sessionRefreshPromise) return sessionRefreshPromise;
  const controller = new AbortController();
  sessionRefreshController = controller;
  const refresh = (async () => {
    const before = sessionContext(state),
      previousPreview = !!state.preview;
    const session = await api("/session", { signal: controller.signal });
    if (nothingToLose() && openNewVersion()) return;
    if (sessionContext(session) !== before) {
      await enterApp(session, {
        page: session.preview
          ? firstPageOf(session.user)
          : previousPreview
            ? "team"
            : null,
      });
    } else if (state.catalogueMissing) {
      await openFirstPage(sessionEpoch);
    } else if (changedPermissions(session) && !unfinishedWork()) {
      await enterApp(session);
      toast("The owner changed what your account can do.");
    } else if (
      state.page === "calendar" &&
      !state.preview?.unavailable &&
      !calendarReschedule?.isActive()
    ) {
      await Promise.all([
        loadCalendar({ routine: true }),
        starredDetails?.refresh(),
      ]);
    } else if (state.page === "starred") {
      await Promise.all([starredPage?.refresh(), starredDetails?.refresh()]);
    }
    // The owner's name for these permissions can change without them.
    if (session.user && state.user?.id === session.user.id) {
      state.user.permissionName = session.user.permissionName;
      showSignedAccount();
    }
  })().then(
    () => noteMissedChecks(0),
    (error) => {
      if (error.unanswered) noteMissedChecks(missedChecks + 1);
      else showAppError(error);
    },
  );
  sessionRefreshPromise = refresh;
  try {
    await refresh;
  } finally {
    if (sessionRefreshController === controller) {
      sessionRefreshController = null;
      sessionRefreshPromise = null;
    }
  }
}
async function startAccountPreview(userId) {
  const session = await api("/account-preview", {
    method: "POST",
    body: { userId },
  });
  await enterApp(session, { page: firstPageOf(session.user) });
}
async function returnToOwner() {
  const button = $("preview-return");
  if (button.disabled) return;
  button.disabled = true;
  try {
    const session = await api("/account-preview", { method: "DELETE" });
    await enterApp(session, { page: "team" });
  } catch (error) {
    showAppError(error);
  } finally {
    button.disabled = false;
  }
}
let missingAnswerShown = false;
// What the page could not load a moment ago is here after all.
function answerArrived() {
  noteMissedChecks(0);
  if (missingAnswerShown) $("app-error").hidden = true;
}
function showAppError(error) {
  if (error.name === "AbortError" || error.message === "The session changed.")
    return;
  $("app-error").textContent = error.message;
  $("app-error").hidden = false;
  missingAnswerShown = !!error.unanswered;
}
async function loadCatalogue() {
  state.catalogue = await api("/catalogue");
  state.catalogueMissing = false;
}
const openRoute = () =>
  readPageLocation(location.hash, {
    user: state.user,
    compact: mobileCalendarMedia.matches,
    date: today(),
  });
const writeAddress = (replace, reportId) =>
  writePageLocation(
    { ...state, reportId, mode: chosenModes.get(calendarLayout()) },
    replace,
  );
async function restorePageLocation({ opening = false } = {}) {
  if (!state.user || state.mustChangePassword || state.preview?.unavailable)
    return;
  const layout = calendarLayout(),
    route = openRoute();
  if (route.page === "calendar") {
    state.date = route.date;
    if (route.mode) chosenModes.set(layout, route.mode);
    state.mode = calendarMode(layout);
    calendarLayoutKey = layout;
  }
  await setPage(route.page, null, {
    replace: true,
    reportId: route.reportId,
    view: route.view,
    opening,
  });
}
const pageTitles = {
  calendar: "Calendar",
  starred: "Starred",
  dashboard: "Dashboard",
  reports: "Reports",
  "report-imports": "Reports",
  "voucher-reports": "Reports",
  "voucher-import": "Import gift voucher sales",
  monthly: "Reports",
  "report-access": "Reports",
  sales: "Sales",
  clients: "Clients",
  "client-transfer": "Import clients",
  "history-preview": "Import appointment history",
  "history-salon": "Set up from history",
  "history-links": "Link imported clients",
  team: "Team",
  services: "Treatments",
  users: "Accounts",
};
const starSign = `<span class="star-mark" aria-hidden="true">${starIcon}</span>`,
  starredScope = `${starSign}Only what has a star`;
// What stands around a page: its title, its place in the menu and its tabs.
function showPageFrame(page, view) {
  const title = pageTitles[page];
  $("app").dataset.page = page;
  $("page-title")
    .closest(".page-top")
    .classList.toggle("calendar-page-top", page === "calendar");
  $("page-title").textContent = title;
  document
    .querySelectorAll("nav [data-page]")
    .forEach((b) =>
      b.classList.toggle("active", b.dataset.page === mainNavigationPage(page)),
    );
  updateMobileNavigation(page);
  // Its lists and totals are not those of the whole salon. The calendar says so
  // in a line of its own, and the team and the treatments are the same for all.
  $("page-scope").innerHTML = starredScope;
  $("page-scope").hidden =
    !starredOnly() ||
    ["calendar", "starred", "team", "services"].includes(page);
  const tab = showPageTabs(pageTabs({ page, view, user: state.user }), title);
  // Several open tabs of the browser, and its history, tell the pages apart.
  document.title = [tab, title, "Rei Booking"].filter(Boolean).join(" · ");
}
// The tabs stay in place while the page below them changes.
function showPageTabs(list, title) {
  const strip = $("page-tabs");
  strip.hidden = !list.length;
  strip.setAttribute("aria-label", title);
  strip.replaceChildren(
    ...list.map(({ id, name, href, current }) => {
      const link = document.createElement("a");
      Object.assign(link, { id, href, textContent: name });
      if (current) {
        link.className = "active";
        link.setAttribute("aria-current", "page");
      }
      return link;
    }),
  );
  // On a phone the open one can be further along the row.
  const open = strip.querySelector(".active");
  if (open)
    strip.scrollLeft =
      open.offsetLeft - (strip.clientWidth - open.offsetWidth) / 2;
  return open?.textContent;
}
async function setPage(page, initialFilters = null, navigation = {}) {
  if (
    state.mustChangePassword ||
    state.preview?.unavailable ||
    !canOpenPage(page, state.user)
  )
    return;
  reportAccessCleanup?.();
  reportAccessCleanup = null;
  historyPreviewCleanup?.();
  historyPreviewCleanup = null;
  disposeCalendarUI();
  state.page = page;
  state.view = navigation.view || {};
  writeAddress(navigation.replace, navigation.reportId);
  showPageFrame(page, state.view);
  openPlace();
  // A menu opened while the app was loading stays open over its first page.
  const menu = $("drawer-content").querySelector(
    ".mobile-menu-list, .mobile-add-menu, #password-form",
  );
  if (!(navigation.opening && menu)) closeDrawer();
  state.version++;
  $("app-error").hidden = true;
  // What the page shows now is what a refresh opens again. Back returns to the
  // tab before, not through every filter.
  const shown = state.version,
    keepView = (view) => {
      if (state.version !== shown || !state.user) return;
      const sameTab = view.tab === state.view.tab;
      state.view = view;
      writeAddress(sameTab);
      if (!sameTab) openPlace();
      const vouchers = $("report-vouchers");
      if (page === "reports" && vouchers)
        vouchers.href = voucherReportAddress(view);
    };
  try {
    // Nothing can be drawn without the team, the rooms and the treatments, and
    // the opening got no answer about them.
    if (state.catalogueMissing) {
      await loadCatalogue();
      if (state.version !== shown) return;
    }
    if (page === "calendar") {
      state.calendarDataDate = null;
      renderCalendarShell();
      await loadCalendar();
    } else if (page === "starred") {
      const version = state.version;
      starredPage = renderStarred({
        root: $("page-content"),
        view: starredItems,
        api,
        esc,
        today,
        section: state.view.tab,
        keepView,
        isCurrent: () => state.version === version && !!state.user,
        onOpen: (section, item) =>
          section === "bookings"
            ? openListedBooking(item)
            : openStarred(section, item),
      });
      await starredPage.ready;
    } else if (page === "report-access") {
      const version = state.version;
      reportAccessCleanup = renderReportAccess({
        root: $("page-content"),
        api,
        esc,
        stamp,
        isCurrent: () => state.version === version && owner(),
      });
    } else if (page === "monthly") {
      const version = state.version;
      await renderMonthly(
        {
          root: $("page-content"),
          api,
          esc,
          money,
          stamp,
          clock,
          statusName,
          catalogue: state.catalogue,
          isCurrent: () => state.version === version && owner(),
          download: downloadReport,
          tapRows,
        },
        initialFilters,
        navigation.reportId || null,
      );
    } else if (page === "reports" || page === "dashboard") {
      const version = state.version;
      await renderReports(
        {
          root: $("page-content"),
          api,
          esc,
          money,
          stamp,
          clock,
          statusName,
          catalogue: state.catalogue,
          isCurrent: () => state.version === version && can("reports"),
          starredOnly: starredOnly(),
          download: downloadReport,
          initialFilters,
          view: state.view,
          keepView,
          openReports: (filters) => setPage("reports", filters),
          openVoucherReports: (filters) => setPage("voucher-reports", filters),
          ...(owner() && {
            openMonthly: (filters) => setPage("monthly", filters),
          }),
        },
        page === "dashboard",
      );
    } else if (page === "voucher-reports") {
      const version = state.version;
      await renderVoucherSales({
        root: $("page-content"),
        api,
        esc,
        money,
        stamp,
        isCurrent: () => state.version === version && can("reports"),
        download: (query) =>
          downloadReport(query, "/api/reports/vouchers.csv?"),
        initialFilters: initialFilters || state.view,
        keepView,
      });
    } else if (page === "report-imports") {
      renderReportImports();
    } else if (page === "voucher-import") {
      const version = state.version;
      renderVoucherImport({
        root: $("page-content"),
        api,
        esc,
        money,
        isCurrent: () => state.version === version && owner(),
        openImports: () => setPage("report-imports"),
        openVoucherReports: (filters) => setPage("voucher-reports", filters),
      });
    } else if (page === "sales") {
      const version = state.version;
      await renderSales({
        root: $("page-content"),
        role: state.user.role,
        can,
        api,
        esc,
        money,
        stamp,
        today,
        packageRequests,
        view: state.view,
        keepView,
        starredOnly: starredOnly(),
        openItem: initialFilters?.item,
        isCurrent: () => state.version === version && operator(),
        showDrawer,
        showStar,
        closeDrawer,
        toast,
        openProfile: can("clients") ? clientProfile : null,
        download: (query) => downloadReport(query, "/api/sales/vouchers.csv?"),
      });
    } else if (page === "history-salon") {
      const version = state.version;
      historyPreviewCleanup = renderHistorySalon({
        root: $("page-content"),
        api,
        esc,
        isCurrent: () => state.version === version && owner(),
        back: () => setPage("history-preview"),
        openPage: async (next) => {
          await loadCatalogue();
          await setPage(next);
        },
      });
    } else if (page === "history-links") {
      const version = state.version;
      historyPreviewCleanup = renderHistoryLinking({
        root: $("page-content"),
        api,
        esc,
        isCurrent: () => state.version === version && owner(),
        back: () => setPage("history-preview"),
        openProfile: clientProfile,
      });
    } else if (page === "history-preview") {
      const version = state.version;
      historyPreviewCleanup = renderHistoryPreview({
        root: $("page-content"),
        api,
        esc,
        isCurrent: () => state.version === version && owner(),
        back: () => setPage("report-imports"),
        openProfile: clientProfile,
        openSetup: () => setPage("history-salon"),
        openLinks: () => setPage("history-links"),
      });
    } else if (page === "client-transfer") {
      const version = state.version;
      renderClientTransfer({
        root: $("page-content"),
        api,
        esc,
        isCurrent: () => state.version === version && owner(),
        back: () => setPage("report-imports"),
        viewClients: () => setPage("clients"),
        openProfile: clientProfile,
      });
    } else if (page === "clients") await renderClients();
    else if (page === "team") await renderTeam();
    else if (page === "services") await renderServices();
    else await renderUsers();
  } catch (error) {
    showAppError(error);
  }
}
function renderReportImports() {
  $("page-content").innerHTML = `<div class="cards report-import-cards">
      <section class="report-access-panel"><h2>Clients</h2><p class="hint">Bring in client profiles from a CSV.</p><a class="btn" id="client-import" href="#page=client-transfer">Import clients</a></section>
      <section class="report-access-panel"><h2>Appointment history</h2><p class="hint">Review a CSV of past appointments and match it to clients.</p><a class="btn" id="history-preview-open" href="#page=history-preview">Import appointment history</a></section>
      <section class="report-access-panel"><h2>Gift voucher sales</h2><p class="hint">Add historical voucher sales to your reports.</p><a class="btn" id="voucher-import-open" href="#page=voucher-import">Import gift voucher sales</a></section>
    </div>`;
}
async function downloadReport(
  query,
  endpoint = "/api/reports/appointments.csv?",
) {
  const epoch = sessionEpoch;
  requestsUnderWay++;
  try {
    const response = await fetch(endpoint + query, {
      credentials: "same-origin",
    });
    if (epoch !== sessionEpoch) throw new Error("The session changed.");
    if (response.status === 401) {
      endSession();
      throw new Error("Please sign in again.");
    }
    if (!response.ok)
      throw new Error((await response.json()).error || "Export failed.");
    const blob = await response.blob();
    if (epoch !== sessionEpoch) throw new Error("The session changed.");
    const url = URL.createObjectURL(blob),
      link = document.createElement("a");
    link.href = url;
    link.download =
      response.headers
        .get("content-disposition")
        ?.match(/filename="([^"]+)"/)?.[1] || "rei-report.csv";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } finally {
    // The browser takes the file a moment after the click.
    setTimeout(() => requestsUnderWay--, 1000);
  }
}
function resources(mode = state.mode) {
  return [
    ...(mode === "therapists"
      ? []
      : state.catalogue.rooms.map((r) => ({ ...r, kind: "room" }))),
    ...(mode === "rooms"
      ? []
      : calendarHistoryTherapists(
          state.catalogue.therapists,
          state.history.therapists,
        ).map((t) => ({
          ...t,
          kind: "therapist",
          capacity: 1,
        }))),
  ];
}
function updateMobileNavigation(page) {
  const activePage = mainNavigationPage(page);
  $("mobile-navigation")
    .querySelectorAll("[data-mobile-page]")
    .forEach((button) => {
      const active = button.dataset.mobilePage === activePage;
      button.classList.toggle("active", active);
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
  $("mobile-more").classList.toggle(
    "active",
    !$("mobile-navigation").querySelector(
      '[aria-current="page"]:not([hidden])',
    ),
  );
}
function mobileMenu() {
  if (!state.user) return;
  const pages = [
    ["calendar", "Calendar"],
    ["starred", "Starred"],
    ["dashboard", "Dashboard"],
    ["clients", "Clients"],
    ["team", "Team"],
    ["services", "Treatments"],
    ["sales", "Sales"],
    ["reports", "Reports"],
    ["users", "Accounts"],
  ].filter(([page]) => canOpenPage(page, state.user));
  showDrawer(
    "Menu",
    "Rei Booking",
    `<div class="mobile-menu-list">${pages.map(([page, label]) => `<button type="button" class="btn mobile-menu-route" data-mobile-page="${page}">${label}</button>`).join("")}</div><section class="mobile-account"><h3>${esc(state.user.name)}</h3><p>${esc($("signed-role").textContent)}</p>${state.preview ? "" : '<button type="button" class="btn" id="mobile-change-password">Change password</button>'}<button type="button" class="btn" id="mobile-sign-out">Sign out</button></section>${errorBox()}`,
  );
  if ($("mobile-change-password"))
    $("mobile-change-password").onclick = () => passwordDialog();
  $("mobile-sign-out").onclick = async (event) => {
    const button = event.currentTarget;
    if (button.disabled) return;
    button.disabled = true;
    await signOut();
    if (button.isConnected) button.disabled = false;
  };
}
function mobileAddMenu() {
  if (!can("bookings")) return;
  showDrawer(
    "Add to calendar",
    prettyDate(state.date),
    '<div class="mobile-add-menu"><button type="button" class="btn primary" id="mobile-add-appointment">Add appointment</button><button type="button" class="btn" id="mobile-add-block">Add blocked time or note</button></div>',
  );
  const epoch = drawerEpoch,
    session = sessionEpoch;
  const current = () =>
    can("bookings") && epoch === drawerEpoch && session === sessionEpoch;
  const open = async (button, kind) => {
    if (!current()) return;
    // Right after sign-in the team and treatments may still be loading.
    button.setAttribute("aria-busy", "true");
    await firstPage;
    if (!current()) return;
    closeDrawer();
    if (!leaveCart()) return;
    const ready =
        state.page !== "calendar" ? setPage("calendar") : Promise.resolve(),
      version = state.version,
      openingEpoch = drawerEpoch;
    await ready;
    if (
      session !== sessionEpoch ||
      version !== state.version ||
      openingEpoch !== drawerEpoch ||
      !can("bookings") ||
      state.page !== "calendar"
    )
      return;
    if (kind === "appointment") await appointmentDialog();
    else calendarBlockDialog();
  };
  for (const kind of ["appointment", "block"]) {
    const button = $("mobile-add-" + kind);
    button.onclick = () => open(button, kind).catch(showAppError);
  }
}
function calendarLegendHTML() {
  // The marks come first: a card names its treatment, but not its marks.
  return (
    `<span class="calendar-clash-key"><i class="calendar-clash-swatch" aria-hidden="true"></i>Double booked</span>${can("stars") ? `<span>${starSign}Starred</span>` : ""}<span>${requestedTherapistHeart()}Requested therapist</span><span>${bookingStatusMark("confirmed")}Confirmed</span><span>${bookingStatusMark("done")}Completed</span><span><i class="calendar-block-swatch" aria-hidden="true"></i>Blocked time</span><span><i class="calendar-note-swatch" aria-hidden="true"></i>Note only</span><span><i class="calendar-no-show-swatch" aria-hidden="true"></i>No show</span>` +
    calendarTreatmentKey(state.catalogue.services.filter((s) => s.active))
      .map(
        ({ name, colour }) =>
          `<span><i class="calendar-treatment-swatch" aria-hidden="true" style="--service:${esc(colour)}"></i>${esc(name)}</span>`,
      )
      .join("")
  );
}
const calendarShows = (mode) => ["all", mode].includes(state.mode);
function selectCalendarMode(mode) {
  if (
    !["all", "therapists", "rooms"].includes(mode) ||
    state.page !== "calendar"
  )
    return;
  chosenModes.set(calendarLayout(), mode);
  state.mode = mode;
  calendarLayoutKey = calendarLayout();
  renderCalendarShell();
  renderCalendar();
}
function calendarDisplayControls(prefix) {
  // The desktop toolbar has room for short labels only.
  const toolbar = prefix === "calendar";
  const checkbox = (id, name, short, checked) =>
    `<label class="calendar-display-option"${toolbar ? ` title="${name}"` : ""}><input type="checkbox" id="${prefix}-${id}"${toolbar ? ` aria-label="${name}"` : ""}${checked ? " checked" : ""}> ${toolbar ? short : name}</label>`;
  return (
    (operator()
      ? checkbox(
          "show-client-names",
          "Show client names",
          "Client names",
          showCalendarClientNames(),
        )
      : "") + checkbox("dark", "Dark calendar", "Dark", calendarDark)
  );
}
function saveCalendarPreference(key, control, value) {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    // The preference still applies to this page when storage is unavailable.
  }
  for (const prefix of ["calendar", "mobile-calendar"]) {
    const input = $(`${prefix}-${control}`);
    if (input) input.checked = value;
  }
}
function applyCalendarTheme() {
  $("app").dataset.calendarTheme = calendarDark ? "dark" : "light";
}
function setCalendarDark(value) {
  if (state.page !== "calendar") return;
  calendarDark = value;
  applyCalendarTheme();
  saveCalendarPreference(calendarDarkKey, "dark", value);
}
function setCalendarClientNames(value) {
  if (!operator() || state.page !== "calendar") return;
  calendarClientNames = value;
  saveCalendarPreference(calendarClientNamesKey, "show-client-names", value);
  appointmentPreview?.dismiss();
  const shell = $("calendar-scroll").closest(".calendar-card");
  shell.classList.toggle("hide-client-names", !value);
  for (const card of shell.querySelectorAll("[data-appointment-label]")) {
    card.setAttribute(
      "aria-label",
      value
        ? card.dataset.appointmentLabel
        : card.dataset.appointmentLabelWithoutClient,
    );
  }
}
function bindCalendarDisplayControls(prefix) {
  $(`${prefix}-show-client-names`)?.addEventListener("change", (event) =>
    setCalendarClientNames(event.currentTarget.checked),
  );
  $(`${prefix}-dark`).addEventListener("change", (event) =>
    setCalendarDark(event.currentTarget.checked),
  );
}
function calendarOptions() {
  if (!state.user || state.page !== "calendar") return;
  const releasedCount =
    operator() && state.calendarDataDate === state.date
      ? releasedBookings(state.appointments).length
      : 0;
  showDrawer(
    "Calendar view",
    "View and options",
    `<div class="calendar-mobile-options">${releasedCount ? `<button type="button" class="btn" id="mobile-calendar-released">${releasedBookingsLabel(releasedCount)}</button>` : ""}${calendarDisplayControls("mobile-calendar")}<div class="mobile-menu-list">${[
      ["all", "All resources"],
      ["rooms", "Rooms"],
      ["therapists", "Therapists"],
    ]
      .map(
        ([mode, label]) =>
          `<button type="button" class="btn ${state.mode === mode ? "primary" : ""}" data-mobile-mode="${mode}" aria-pressed="${state.mode === mode}">${calendarModeIcons[mode]}${label}</button>`,
      )
      .join(
        "",
      )}</div><button type="button" class="btn" id="mobile-calendar-refresh">Refresh calendar</button><h3>Treatments and calendar key</h3><div class="legend calendar-options-legend">${calendarLegendHTML()}</div></div>`,
  );
  bindCalendarDisplayControls("mobile-calendar");
  if (releasedCount)
    $("mobile-calendar-released").onclick = releasedBookingsDrawer;
  $("drawer-content")
    .querySelectorAll("[data-mobile-mode]")
    .forEach((button) => {
      button.onclick = () => {
        closeDrawer();
        selectCalendarMode(button.dataset.mobileMode);
        $("calendar-view-options")?.focus({ preventScroll: true });
      };
    });
  $("mobile-calendar-refresh").onclick = () => {
    closeDrawer();
    $("calendar-view-options")?.focus({ preventScroll: true });
    refreshCalendar($("calendar-view-options"));
  };
}
function scheduleCalendarLayoutSync() {
  if (calendarResizeFrame) return;
  calendarResizeFrame = requestAnimationFrame(() => {
    calendarResizeFrame = 0;
    if (!state.user || state.page !== "calendar" || !$("calendar-scroll"))
      return;
    if ($("drawer").open || calendarReschedule?.isActive()) {
      calendarLayoutPending = true;
      return;
    }
    const scroll = $("calendar-scroll"),
      changed =
        calendarLayoutKey !== calendarLayout() ||
        (scroll.hidden && state.calendarDataDate === state.date) ||
        (!scroll.hidden &&
          (SCALE !== calendarDensity() ||
            Math.abs(scroll.clientWidth - calendarRenderedWidth) >= 1));
    calendarLayoutPending = false;
    if (changed) renderCalendar();
  });
}
async function openTreatmentSetup() {
  if (!can("treatments")) return;
  const session = sessionEpoch,
    version = state.version + 1;
  await setPage("services");
  if (
    session !== sessionEpoch ||
    state.version !== version ||
    state.page !== "services" ||
    !can("treatments") ||
    !$("service-add")
  )
    return;
  serviceDialog();
}
function calendarTreatmentSetupHTML() {
  if (!can("bookings") || state.catalogue.services.some((s) => s.active))
    return "";
  return `<div class="calendar-setup-hint" id="calendar-treatment-setup" role="status"><p>${can("treatments") ? "Add a treatment to start booking." : "Ask the owner to add treatments."}</p>${can("treatments") ? '<button type="button" class="btn" id="calendar-treatment-add">Add treatment</button>' : ""}</div>`;
}
const ownColumn = (resource) =>
  state.user.role === "therapist" &&
  resource.kind === "therapist" &&
  resource.id === state.user.therapistId;
// On a phone a therapist would otherwise start on someone else's bookings.
function ownColumnLeft(scroll, list) {
  const column =
    scroll.querySelectorAll(".calendar-column")[list.findIndex(ownColumn)];
  if (!column || column.offsetLeft + column.offsetWidth <= scroll.clientWidth)
    return 0;
  return column.offsetLeft - scroll.querySelector(".time-axis").offsetWidth;
}
function renderCalendarShell() {
  applyCalendarTheme();
  const oldScroll = $("calendar-scroll"),
    previousScroll = oldScroll?.dataset.initialized
      ? {
          minute:
            oldScroll.dataset.restoreMinute ??
            oldScroll.scrollTop / (Number(oldScroll.dataset.scale) || SCALE),
          left: oldScroll.dataset.restoreLeft ?? oldScroll.scrollLeft,
        }
      : null;
  disposeCalendarUI();
  const layout = calendarLayout();
  if (layout !== calendarLayoutKey) {
    state.mode = calendarMode(layout);
    calendarLayoutKey = layout;
  }
  writeAddress(true);
  $("page-content").innerHTML =
    `<div class="toolbar calendar-toolbar"><div class="toolgroup calendar-primary-tools"><div class="calendar-date-controls"><button class="btn" id="calendar-today">Today</button><button class="btn" id="calendar-prev" aria-label="Previous day">‹</button><input id="calendar-date" type="date" value="${state.date}" aria-label="Calendar date"><button class="btn" id="calendar-next" aria-label="Next day">›</button><button type="button" class="btn mobile-calendar-control" id="calendar-view-options" aria-label="Calendar view and options" aria-haspopup="dialog">View</button></div><div class="calendar-resource-controls"><div class="segments" role="group" aria-label="Calendar resources">${[
      ["all", "All"],
      ["rooms", "Rooms"],
      ["therapists", "Therapists"],
    ]
      .map(
        ([value, label]) =>
          `<button data-mode="${value}" class="${state.mode === value ? "active" : ""}" aria-pressed="${state.mode === value}">${calendarModeIcons[value]}${label}</button>`,
      )
      .join(
        "",
      )}</div><button class="btn" id="calendar-refresh" aria-label="Refresh" title="Refresh"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 6.6M20 5v6h-6"/></svg></button><div class="calendar-display-options">${calendarDisplayControls("calendar")}</div></div></div>${can("bookings") ? '<div class="calendar-add-actions"><button class="btn" id="calendar-block-add">Block time</button><button class="btn primary" id="appointment-add">+ Add<span class="calendar-add-long">appointment</span></button></div>' : ""}</div><div class="calendar-card${operator() && !showCalendarClientNames() ? " hide-client-names" : ""}"><div class="calendar-meta"><span id="calendar-summary"></span>${operator() ? '<button type="button" class="btn link" id="calendar-released" aria-haspopup="dialog" hidden></button>' : ""}${starredOnly() ? `<span class="page-scope">${starredScope}</span>` : ""}${can("bookings") ? '<span class="calendar-touch-hint">Hold a booking to move it</span>' : `<span>${starredOnly() ? "" : "Full salon schedule · "}read-only</span>`}</div>${starredOnly() ? '<div class="calendar-stars" id="calendar-stars" role="group" aria-label="What has a star on this day" hidden></div>' : ""}<div class="empty" id="calendar-load-state" hidden><p id="calendar-load-message" role="status"></p><button type="button" class="btn" id="calendar-load-retry" hidden>Try again</button></div><div class="calendar-scroll" id="calendar-scroll"><div class="calendar-grid" id="calendar-grid"><div class="calendar-headers" id="calendar-headers"></div><div class="calendar-body" id="calendar-body"></div></div></div></div><button class="btn calendar-today-floating" id="calendar-today-floating" aria-label="Return to today" ${state.date === today() ? "hidden" : ""}><svg width="21" height="21" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 2v4m8-4v4M3 9h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M9 15h6m-3-3v6" fill="none" stroke="currentColor" stroke-width="1.7"/></svg><span>Today</span></button><div class="legend">${calendarLegendHTML()}</div>`;
  if (previousScroll) {
    $("calendar-scroll").dataset.initialized = "true";
    // The full grid has not been rendered yet; restore once its height exists.
    $("calendar-scroll").dataset.restoreMinute = String(previousScroll.minute);
    $("calendar-scroll").dataset.restoreLeft = String(previousScroll.left);
  }
  const change = (date) => changeCalendarDate(date).catch(showAppError);
  // A date typed by hand passes through other dates before it is complete, so
  // an earlier one is taken back only once the field is left.
  $("calendar-date").onchange = () => {
    const { value } = $("calendar-date");
    if (value && value === openDate(value)) change(value);
  };
  $("calendar-date").onblur = () => {
    const { value } = $("calendar-date");
    if (value === openDate(value)) return;
    $("calendar-date").value = state.date;
    if (value) toast("Earlier days are not open to your account.");
  };
  $("calendar-today").onclick = () => change(today());
  $("calendar-today-floating").onclick = () => change(today());
  for (const [id, delta] of [
    ["calendar-prev", -1],
    ["calendar-next", 1],
  ])
    $(id).onclick = () => {
      const d = new Date(state.date + "T12:00:00Z");
      d.setUTCDate(d.getUTCDate() + delta);
      change(d.toISOString().slice(0, 10));
    };
  $("calendar-refresh").onclick = (event) =>
    refreshCalendar(event.currentTarget);
  bindCalendarDisplayControls("calendar");
  $("calendar-load-retry").onclick = (event) => {
    if (document.activeElement === event.currentTarget)
      $("calendar-date").focus({ preventScroll: true });
    loadCalendar().catch(showAppError);
  };
  $("calendar-view-options").onclick = calendarOptions;
  if (operator()) $("calendar-released").onclick = releasedBookingsDrawer;
  if (can("bookings")) {
    $("appointment-add").onclick = () => appointmentDialog();
    $("calendar-block-add").onclick = () => calendarBlockDialog();
  }
  document
    .querySelectorAll("[data-mode]")
    .forEach((b) => (b.onclick = () => selectCalendarMode(b.dataset.mode)));
  $("calendar-headers").onclick = (event) => {
    const button = event.target.closest("[data-calendar-switch]");
    if (!button) return;
    selectCalendarMode(button.dataset.calendarSwitch);
    $("calendar-headers")
      .querySelector("[data-calendar-switch]")
      ?.focus({ preventScroll: true });
  };
  const setup = calendarTreatmentSetupHTML();
  if (setup) {
    $("page-content").insertAdjacentHTML("afterbegin", setup);
    if ($("calendar-treatment-add"))
      $("calendar-treatment-add").onclick = () =>
        openTreatmentSetup().catch(showAppError);
  }
  updateClock();
}
// The answer often comes back before the eye can see that anything happened.
async function refreshCalendar(button) {
  if (button?.getAttribute("aria-busy") === "true") return;
  button?.setAttribute("aria-busy", "true");
  const noticed = new Promise((done) => setTimeout(done, 450));
  await loadCalendar().catch(showAppError);
  await noticed;
  button?.removeAttribute("aria-busy");
}
async function changeCalendarDate(chosen) {
  const date = openDate(chosen);
  if (date !== state.date) {
    disposeCalendarUI();
    state.date = date;
    state.calendarDataDate = null;
    writeAddress(true);
  }
  $("calendar-date").value = date;
  updateClock();
  await loadCalendar();
}
async function loadCalendar({
  preserveEventFocus = false,
  routine = false,
} = {}) {
  if (calendarReschedule?.isActive()) return;
  // Reception's calendar goes on to the new day after midnight.
  if (state.date !== openDate(state.date))
    return changeCalendarDate(state.date);
  const requestEpoch = ++calendarLoadEpoch,
    date = state.date,
    version = state.version;
  const current = () =>
    requestEpoch === calendarLoadEpoch &&
    !calendarReschedule?.isActive() &&
    date === state.date &&
    state.page === "calendar" &&
    version === state.version &&
    !!state.user;
  state.calendarLoadFailed = false;
  if (state.calendarDataDate !== date) renderCalendar();
  let data;
  try {
    data = await api(calendarDayPath(date));
  } catch (error) {
    if (!current()) return;
    if (state.calendarDataDate === date) throw error;
    state.calendarLoadFailed = true;
    renderCalendar();
    return;
  }
  if (!current()) return;
  answerArrived();
  const received = {
    appointments: data.appointments,
    blocks: data.blocks || [],
    history: {
      appointments: data.history?.appointments || [],
      therapists: data.history?.therapists || [],
      metadata: data.history?.metadata || {},
    },
    sold: { packages: data.packages || [], vouchers: data.vouchers || [] },
  };
  // A routine refresh without news leaves open menus and scrolling alone.
  const { appointments, blocks, history, sold } = state;
  if (
    routine &&
    state.calendarDataDate === date &&
    calendarDrawnOn === today() &&
    JSON.stringify(received) ===
      JSON.stringify({ appointments, blocks, history, sold })
  )
    return;
  Object.assign(state, received);
  state.calendarDataDate = date;
  const focused = preserveEventFocus
    ? document.activeElement?.closest("[data-appointment]")
    : null;
  renderCalendar();
  if (focused && !focused.isConnected)
    sameCalendarCard(focused)?.focus({ preventScroll: true });
}
function renderCalendarLoadState() {
  disposeCalendarUI();
  const scroll = $("calendar-scroll");
  if (
    scroll.dataset.initialized &&
    scroll.dataset.restoreMinute === undefined
  ) {
    scroll.dataset.restoreMinute = String(
      scroll.scrollTop / (Number(scroll.dataset.scale) || SCALE),
    );
    scroll.dataset.restoreLeft = String(scroll.scrollLeft);
  }
  $("calendar-history-notice")?.remove();
  $("calendar-summary").textContent = "";
  $("calendar-summary").parentElement.hidden = true;
  renderCalendarStars();
  $("calendar-headers").replaceChildren();
  $("calendar-body").replaceChildren();
  scroll.hidden = true;
  $("calendar-load-state").hidden = false;
  const message = state.calendarLoadFailed
    ? "Calendar could not be loaded."
    : "Loading calendar…";
  if ($("calendar-load-message").textContent !== message)
    $("calendar-load-message").textContent = message;
  $("calendar-load-retry").hidden = !state.calendarLoadFailed;
}
// The first working hour or entry of the day. Time blocked since midnight does
// not count.
function firstCalendarMinute(columns) {
  const starts = [
    ...state.catalogue.therapists.map((t) => workingHours(t)?.start),
    ...columns.flatMap(({ items }) => items.map(({ record }) => record.start)),
  ];
  return Math.min(600, ...starts.filter((start) => start >= 480));
}
// A day opens where the work is: today just before the current time, any other
// day at its beginning, and never further than it takes to see the last
// bookings. Once someone scrolls, that place is kept from day to day.
function calendarScrollMinute(scrolled, visible, first) {
  const untouched =
    calendarOpening && Math.abs(scrolled - calendarOpening.minute) < 1;
  if (scrolled !== null && (!untouched || calendarOpening.date === state.date))
    return scrolled;
  const latest = Math.min(nowMinute() - 60, 1350 - visible),
    start =
      state.date === today()
        ? Math.max(first, Math.floor(latest / 30) * 30)
        : first;
  // Ten minutes more keep the label of that time clear of the headers.
  calendarOpening = { date: state.date, minute: start - 10, fresh: true };
  return calendarOpening.minute;
}
// Packages and vouchers have no hour, so those sold on the day stand above it. A
// phone shows three columns at once, so there the line also says how many
// bookings to look for.
function renderCalendarStars() {
  const line = $("calendar-stars");
  if (!line) return;
  const { appointments, history, blocks, sold } = state,
    ready = state.calendarDataDate === state.date,
    focused = line.contains(document.activeElement) && document.activeElement,
    parts = [];
  if (ready && mobileCalendarMedia.matches) {
    const bookings = calendarAppointmentCounts(
        appointments,
        history.appointments,
      ).appointments,
      cancelled = releasedBookings(appointments).length,
      nothing = ![
        appointments,
        history.appointments,
        blocks,
        ...Object.values(sold),
      ].flat().length;
    parts.push(
      `<strong>${nothing ? "Nothing has a star on this day" : `${starMark({ starred: true })}${appointmentCount(bookings)}`}</strong>`,
      cancelled
        ? `<button type="button" id="calendar-stars-released">${releasedBookingsLabel(cancelled)}</button>`
        : "",
    );
  }
  const sales = ready ? starredItems.sold(sold) : "";
  if (sales) parts.push(`<span>Sold this day</span>${sales}`);
  line.hidden = !parts.length;
  line.innerHTML = parts.join("");
  for (const button of line.querySelectorAll("[data-sold]")) {
    const section = button.dataset.section,
      item = sold[section].find(({ id }) => id === button.dataset.sold);
    button.onclick = () => openStarred(section, item);
  }
  $("calendar-stars-released")?.addEventListener(
    "click",
    releasedBookingsDrawer,
  );
  if (focused) sameListButton(focused)?.focus({ preventScroll: true });
}
function renderCalendar() {
  if (!$("calendar-grid")) return;
  if (calendarReschedule?.isActive()) return;
  if (state.calendarDataDate !== state.date) {
    renderCalendarLoadState();
    return;
  }
  // The line takes some of the height that the day is fitted to.
  renderCalendarStars();
  const mobile = mobileCalendarMedia.matches,
    desiredScale = calendarDensity(),
    previousScroll = $("calendar-scroll");
  if (
    $("drawer").open &&
    (calendarLayoutKey !== calendarLayout() ||
      (!previousScroll.hidden &&
        (SCALE !== desiredScale ||
          Math.abs(previousScroll.clientWidth - calendarRenderedWidth) >= 1)))
  ) {
    calendarLayoutPending = true;
    return;
  }
  if (calendarLayoutKey !== calendarLayout()) {
    renderCalendarShell();
    renderCalendarStars();
  }
  disposeCalendarUI();
  const scroll = $("calendar-scroll"),
    oldScale = Number(scroll.dataset.scale) || SCALE,
    scrolled =
      scroll.dataset.restoreMinute !== undefined
        ? Number(scroll.dataset.restoreMinute)
        : scroll.dataset.initialized
          ? scroll.scrollTop / oldScale
          : null,
    left =
      scroll.dataset.restoreLeft !== undefined
        ? Number(scroll.dataset.restoreLeft)
        : scroll.dataset.initialized
          ? scroll.scrollLeft
          : null;
  $("calendar-history-notice")?.remove();
  $("calendar-summary").parentElement.hidden = false;
  $("calendar-load-state").hidden = true;
  scroll.hidden = false;
  calendarLayoutPending = false;
  const displayedAppointments = [
    ...state.appointments,
    ...state.history.appointments,
  ];
  const columns = resources()
    .map((resource) => ({
      resource,
      items: calendarResourceItems(
        resource,
        displayedAppointments,
        state.blocks,
      ),
    }))
    .filter(
      ({ resource, items }) =>
        resource.kind === "room" || resource.active || items.length > 0,
    );
  const list = columns.map(({ resource }) => resource),
    colours = calendarResourceColours(state.catalogue);
  setCalendarScale(desiredScale);
  scroll.dataset.scale = String(SCALE);
  calendarRenderedWidth = scroll.clientWidth;
  delete scroll.dataset.restoreMinute;
  delete scroll.dataset.restoreLeft;
  scroll.dataset.initialized = "true";
  const counts = calendarAppointmentCounts(
    state.appointments,
    state.history.appointments,
  );
  $("calendar-summary").textContent =
    `${prettyDate(state.date)} · ${appointmentCount(counts.appointments)}${counts.imported ? ` · ${counts.imported} imported` : ""}`;
  if ($("calendar-released")) {
    const count = releasedBookings(state.appointments).length;
    $("calendar-released").hidden = !count;
    $("calendar-released").textContent = releasedBookingsLabel(count);
  }
  if (
    state.mode === "rooms" &&
    state.history.appointments.some((a) => !a.roomId)
  ) {
    $("calendar-scroll")
      .closest(".calendar-card")
      .insertAdjacentHTML(
        "beforebegin",
        '<div id="calendar-history-notice" class="calendar-history-notice" role="status"><span>Imported appointments without a room are shown by therapist.</span><button type="button" class="btn" id="calendar-history-view-therapists">View therapists</button></div>',
      );
    $("calendar-history-view-therapists").onclick = () =>
      selectCalendarMode("therapists");
  }
  // Two people can lie side by side in a room, so its column is a little wider.
  const timeAxis = mobile ? 44 : 56,
    mobileColumnWidth = Math.max(80, (scroll.clientWidth - timeAxis) / 3),
    widths = list.map(({ kind }) =>
      mobile ? mobileColumnWidth : kind === "room" ? 128 : 100,
    );
  $("calendar-grid").style.setProperty("--time-axis-width", `${timeAxis}px`);
  $("calendar-grid").style.setProperty(
    "--calendar-quarter-height",
    `${BAND * SCALE}px`,
  );
  $("calendar-body").style.height = `${calendarHeight(END - START)}px`;
  $("calendar-grid").style.setProperty(
    "--columns",
    widths.map((w) => `minmax(${w}px, ${w}fr)`).join(" "),
  );
  $("calendar-grid").style.setProperty(
    "--grid-width",
    timeAxis + widths.reduce((a, b) => a + b, 0) + "px",
  );
  drawCalendarHeaders(
    $("calendar-headers"),
    list.map((resource) => ({
      resource,
      own: ownColumn(resource),
      colour: colours.get(resource.id),
      detail: resourceDetail(resource),
    })),
    { date: state.date, mode: state.mode, esc },
  );
  let ticks = "";
  for (let m = START; m <= END; m += 30)
    ticks += `<span class="${m % 60 ? "time-half-hour" : "time-hour"}" style="top:${calendarTop(m)}px">${clock(m)}</span>`;
  $("calendar-body").innerHTML =
    '<div class="time-axis">' +
    ticks +
    "</div>" +
    columns
      .map(
        ({ resource: r, items }) =>
          `<div class="calendar-column" data-resource="${esc(r.id)}" data-kind="${r.kind}"${r.historyOnly ? ' data-history-only="true"' : ""} aria-label="${esc(r.name)}">${availability(r)}${items
            .map((item) =>
              item.kind === "block"
                ? calendarBlockHTML(item, state.user.role)
                : eventHTML(item.record, r, item, colours),
            )
            .join("")}</div>`,
      )
      .join("") +
    '<div class="now-line" id="now-line" hidden><span id="now-time"></span></div>';
  fitCalendarCards($("calendar-body"));
  scroll.scrollTop =
    calendarScrollMinute(
      scrolled,
      (scroll.clientHeight - $("calendar-headers").offsetHeight) / SCALE,
      firstCalendarMinute(columns),
    ) * SCALE;
  scroll.scrollLeft = left ?? ownColumnLeft(scroll, list);
  // Where only little has a star, a day opens on the first of it.
  if (starredOnly() && scroll.dataset.date !== state.date)
    revealCalendarCard(
      [...scroll.querySelectorAll("[data-appointment]")].sort(
        (a, b) => a.offsetTop - b.offsetTop,
      ),
    );
  scroll.dataset.date = state.date;
  // A short day can stop the grid earlier than asked.
  if (calendarOpening?.date === state.date && calendarOpening.fresh) {
    calendarOpening.minute = scroll.scrollTop / SCALE;
    calendarOpening.fresh = false;
  }
  calendarDrawnOn = today();
  updateClock();
  const date = state.date,
    version = state.version,
    session = sessionEpoch,
    view = calendarViewEpoch;
  const sameCalendar = () =>
    !!state.user &&
    state.page === "calendar" &&
    state.date === date &&
    state.version === version &&
    sessionEpoch === session;
  const current = () => sameCalendar() && calendarViewEpoch === view;
  const eligible = (a) =>
    !isImportedAppointment(a) && ["booked", "confirmed"].includes(a.status);
  if (can("bookings")) {
    const historicalCorrection = isPastDay(date);
    const refreshAfterMove = async (response, { kind, id }) => {
      if (!sameCalendar() || calendarReschedule?.isActive()) return;
      try {
        const collection = kind === "block" ? "blocks" : "appointments",
          saved = kind === "block" ? response?.block : response?.appointment,
          previous = state[collection].find((entry) => entry.id === id);
        if (
          state.calendarDataDate === date &&
          saved?.id === id &&
          saved.date === date &&
          previous &&
          saved.version > previous.version
        ) {
          state[collection] = state[collection].map((entry) =>
            entry.id === id ? saved : entry,
          );
          renderCalendar();
        }
        await loadCalendar();
      } catch (error) {
        if (sameCalendar()) toast(error.message || String(error));
      }
    };
    calendarReschedule = mountCalendarReschedule({
      root: scroll,
      getContext: () => ({
        date,
        role: state.user.role,
        historicalCorrection,
        showClientNames: showCalendarClientNames(),
        resources: resources("all").filter(
          (r) =>
            !r.historyOnly &&
            (r.kind === "room" || r.active || historicalCorrection),
        ),
        appointments: state.appointments.filter(eligible),
        blockingAppointments: state.appointments,
        blocks: state.blocks,
      }),
      isCurrent: () => current() && can("bookings"),
      onSave: async (candidate, original, { kind }) => {
        const body = { ...candidate };
        delete body.payment;
        const response = await api(
          (kind === "block" ? "/calendar-blocks/" : "/appointments/") +
            encodeURIComponent(candidate.id),
          {
            method: "PUT",
            body,
          },
        );
        // A resource-view change can replace the controller during the write.
        if (!current())
          void refreshAfterMove(response, { kind, id: candidate.id });
        return response;
      },
      onRefresh: refreshAfterMove,
      onError: (error) => {
        if (current()) toast(error.message || String(error));
      },
      onModeChange: (active) => {
        calendarInteractions?.dismiss({ blockClick: active });
        appointmentPreview?.dismiss();
        if ($("calendar-today-floating"))
          $("calendar-today-floating").hidden =
            active || state.date === today();
        if (!active && calendarLayoutPending) scheduleCalendarLayoutSync();
      },
      confirmTherapistChange: () =>
        confirm(
          "Move this requested appointment to another therapist? The original request will stay recorded.",
        ),
    });
    calendarInteractions = mountCalendarInteractions({
      root: scroll,
      resources: list,
      date,
      onAdd: (defaults) =>
        appointmentDialog(null, defaults).catch(showAppError),
      onAddBlock: (defaults) => calendarBlockDialog(null, defaults),
      isCurrent: () =>
        current() && can("bookings") && !calendarReschedule?.isActive(),
    });
  }
  appointmentPreview = mountAppointmentPreview({
    root: scroll,
    appointments: displayedAppointments,
    role: state.user.role,
    catalogue: state.catalogue,
    loadClientContext: operator() ? loadClientCalendarContext : undefined,
    loadTags: operator()
      ? ({ id, clientId }) => loadAppointmentTags(api, id, clientId)
      : undefined,
    showClientNames: showCalendarClientNames,
    clashesOf,
    isCurrent: current,
    isBusy: () =>
      !!calendarReschedule?.isActive() ||
      $("drawer").open ||
      (!!$("calendar-slot-menu") && !$("calendar-slot-menu").hidden),
  });
  scroll.querySelectorAll("[data-calendar-block]").forEach((el) => {
    el.onclick = (event) => {
      event.stopPropagation();
      if (!current() || calendarReschedule?.shouldSuppressClick(event)) return;
      const block = state.blocks.find((b) => b.id === el.dataset.calendarBlock);
      if (block) calendarBlockDetails(block);
    };
  });
  scroll.querySelectorAll("[data-appointment]").forEach((el) => {
    const a = displayedAppointments.find(
      (a) => a.id === el.dataset.appointment,
    );
    el.onclick = (event) => {
      event.stopPropagation();
      if (!current() || calendarReschedule?.shouldSuppressClick(event)) return;
      if (appointmentPreview?.handleTagClick(el, event)) return;
      appointmentDetails(a);
    };
    el.onkeydown = (event) => {
      if (["Enter", " "].includes(event.key)) {
        event.preventDefault();
        if (!current() || calendarReschedule?.isActive()) return;
        appointmentDetails(a);
      }
    };
  });
}
// A day off has no working hours.
function workingHours(r) {
  const day = r.weekly[new Date(state.date + "T12:00:00Z").getUTCDay()];
  return r.active && day.enabled && !r.timeOff.includes(state.date)
    ? day
    : null;
}
function resourceDetail(r) {
  if (r.kind === "room")
    return `${r.capacity} ${r.capacity === 1 ? "table" : "tables"}`;
  if (r.historyOnly) return "Imported history";
  if (!r.active) return "Inactive";
  const hours = workingHours(r);
  return hours ? `${clock(hours.start)}–${clock(hours.end)}` : "Day off";
}
function availability(r) {
  if (r.kind !== "therapist" || r.historyOnly) return "";
  const hours = workingHours(r);
  return (
    hours
      ? [
          [START, hours.start],
          [hours.end, END],
        ]
      : [[START, END]]
  )
    .filter(([a, b]) => b > a)
    .map(
      ([a, b]) =>
        `<div class="unavailable" style="top:${calendarTop(a)}px;height:${calendarHeight(b - a)}px"></div>`,
    )
    .join("");
}
const clashesOf = (booking) =>
  bookingClashes(booking, {
    appointments: state.appointments,
    blocks: state.blocks,
    past: isPastDay(booking.date),
  });
function eventHTML(a, r, layout, colours) {
  const showClientNames = showCalendarClientNames();
  if (isImportedAppointment(a))
    return calendarHistoryEventHTML(
      a,
      state.user.role,
      layout,
      showClientNames,
    );
  const { left, width } = layout,
    canSeeClient = operator(),
    client = canSeeClient ? a.clientName || "Walk-in" : "",
    hasTags = canSeeClient && a.hasTags === true,
    clash = clashesOf(a).length > 0,
    label = calendarEventLabelAttributes(
      [
        a.serviceName || "Treatment not recorded",
        `${clock(a.start)}–${clock(a.start + a.duration)}`,
        `${a.duration} minutes`,
        ...(clash ? ["Double booked"] : []),
        ...(a.requestedTherapistId ? ["Requested therapist"] : []),
        ...(bookingStatusMarkName(a.status)
          ? [bookingStatusMarkName(a.status)]
          : []),
        ...(hasTags ? ["Has tags"] : []),
        ...(a.starred ? ["Starred"] : []),
      ],
      client,
      showClientNames,
    ),
    [otherId, resource] =
      r.kind === "room"
        ? [a.therapistId, therapist(a.therapistId)?.name]
        : [
            a.roomId,
            room(a.roomId)?.name +
              (room(a.roomId)?.capacity > 1 ? ` · T${a.bed + 1}` : ""),
          ],
    dot = calendarResourceDot(colours.get(otherId)),
    markers = [
      starMark(a),
      hasTags ? appointmentTagIndicator({ trigger: true }) : "",
      a.requestedTherapistId ? requestedTherapistHeart() : "",
      bookingStatusMark(a.status),
      dot,
    ].join("");
  return `<div class="calendar-event is-native${width < 100 ? " is-overlapping" : ""}${clash ? " is-clash" : ""}" role="button" tabindex="0" data-appointment="${esc(a.id)}" style="top:${calendarTop(a.start)}px;height:${calendarHeight(a.duration, 3)}px;left:calc(${left}% + 3px);width:calc(${width}% - 6px);--service:${esc(calendarTreatmentColour(a.color))}" ${label}>${calendarEventContent(a, { client, markers, meta: `${dot}<span class="event-room">${esc(resource)}</span>` })}</div>`;
}
function updateClock() {
  if ($("calendar-today-floating"))
    $("calendar-today-floating").hidden =
      state.date === today() || !!calendarReschedule?.isActive();
  if ($("calendar-prev")) {
    const first = firstOpenDate();
    if ($("calendar-date").min !== first) $("calendar-date").min = first;
    $("calendar-prev").disabled = state.date === first;
  }
  if (!$("now-line")) return;
  const m = nowMinute();
  $("now-line").hidden = state.date !== today() || m < START || m >= END;
  $("now-line").style.top = calendarTop(m) + "px";
  $("now-time").textContent = clock(m);
  for (const label of $("now-line").parentElement.querySelectorAll(
    ".time-axis span",
  ))
    label.classList.toggle(
      "is-under-now",
      !$("now-line").hidden &&
        Math.abs(parseFloat(label.style.top) - calendarTop(m)) < 15,
    );
}
async function appointmentDialog(existing = null, defaults = {}) {
  if (!can("bookings")) return;
  const openingDate = existing?.date || defaults.date || state.date;
  const needsTreatment = !state.catalogue.services.some((s) => s.active);
  const therapistsForDate = (date) => {
    const historical = isPastDay(date);
    return state.catalogue.therapists.filter(
      (t) =>
        historical ||
        t.active ||
        (date === existing?.date && t.id === existing?.therapistId),
    );
  };
  const initialTherapists = therapistsForDate(openingDate);
  const needsTherapist = !initialTherapists.length;
  if (!existing && (needsTreatment || needsTherapist)) {
    const addTreatment = needsTreatment && can("treatments"),
      askOwner = needsTherapist ? !owner() : !addTreatment;
    showDrawer(
      "Set up bookings",
      "Calendar",
      `<p>${askOwner ? "Ask the owner to complete the following before adding an appointment:" : "Complete the following before adding an appointment:"}</p><ul>${needsTreatment ? "<li>Add or activate a treatment in Treatments, with its duration and price.</li>" : ""}${needsTherapist ? "<li>Add or activate a team member in Team.</li>" : ""}</ul><div class="toolgroup">${addTreatment ? '<button type="button" class="btn primary" id="booking-treatment-add">Add treatment</button>' : ""}${needsTherapist && owner() ? '<button type="button" class="btn" id="booking-team-setup">Open Team</button>' : ""}</div>`,
    );
    if ($("booking-treatment-add"))
      $("booking-treatment-add").onclick = () =>
        openTreatmentSetup().catch(showAppError);
    if ($("booking-team-setup"))
      $("booking-team-setup").onclick = () => setPage("team");
    return;
  }
  const paymentEnabled = !state.preview;
  const first = state.catalogue.services.find((s) => s.active),
    a = existing || {
      date: openingDate,
      start: 600,
      duration: first.duration,
      serviceId: first.id,
      therapistId:
        initialTherapists.find((t) => t.active)?.id || initialTherapists[0].id,
      roomId: "r1",
      bed: 0,
      status: "booked",
      clientId: null,
      requestedTherapistId: null,
      note: "",
      grossCents: first.priceCents,
      netCents: first.priceCents,
      ...defaults,
    },
    // Otherwise a booking has the price of its treatment, and a saved booking
    // keeps its own until the treatment changes.
    editPrices = can("prices");
  showDrawer(
    existing ? "Appointment details" : "New appointment",
    prettyDate(a.date),
    `<form id="appointment-form" class="booking-form">
      <aside id="booking-summary" class="booking-summary" role="status" aria-live="polite" aria-atomic="true"></aside>
      <section class="booking-form-section" aria-labelledby="booking-client-heading">
        <h3 id="booking-client-heading" class="booking-section-heading">Client</h3>
        <div class="booking-client-controls">
          <div id="booking-client-picker"></div>
          <div id="booking-client-context" class="appointment-client-context" aria-live="polite" hidden></div>
          <div class="booking-client-actions">
            ${existing ? "" : '<label class="check"><input type="checkbox" id="new-client-check">Create a new client</label>'}
            ${existing?.clientId && can("clients") ? '<button class="btn link" type="button" id="booking-open-profile">Open client profile</button>' : ""}
            ${state.preview ? "" : '<button class="btn tag-add" type="button" id="booking-tag-add">Add tag</button>'}
          </div>
          ${!existing ? '<fieldset id="new-client-fields" hidden disabled><legend>New client</legend><div class="fields booking-section-fields">' + input("newName", "Full name", "", "text", 'maxlength="100"') + input("newPhone", "Phone · optional", "", "tel") + input("newEmail", "Email · optional", "", "email") + input("newInstagram", "Instagram · optional", "", "text", 'maxlength="250" placeholder="@username or profile URL"') + '<label class="wide"><span>Client note</span><textarea name="newNote" maxlength="2000"></textarea></label><div id="booking-client-matches" class="client-matches wide" hidden></div>' + "</div></fieldset>" : ""}
          <div id="booking-tags"></div>
        </div>
      </section>
      <section class="booking-form-section" aria-labelledby="booking-treatment-heading">
        <h3 id="booking-treatment-heading" class="booking-section-heading">Treatment &amp; time</h3>
        <div class="fields booking-section-fields">
          <label class="wide"><span>Massage</span><select name="serviceId" id="booking-service">${state.catalogue.services
            .filter(
              (s) => s.active || s.id === a.serviceId || isPastDay(openingDate),
            )
            .map(
              (s) =>
                `<option value="${esc(s.id)}" ${s.id === a.serviceId ? "selected" : ""}>${esc(s.name)} · ${s.duration} min</option>`,
            )
            .join("")}</select></label>
          ${input("date", "Date", a.date, "date", `min="${firstOpenDate()}" required`)}
          ${input("start", "Start time", clock(a.start), "time", 'step="300" required')}
          ${input("duration", "Duration (minutes)", a.duration, "number", 'min="5" max="720" step="5" required')}
          <label><span>Status</span><select name="status">${["booked", "confirmed", "done", "cancelled", "no_show"].map((s) => `<option value="${s}" ${s === a.status ? "selected" : ""}>${statusName(s)}</option>`).join("")}</select></label>
          ${paymentEnabled ? appointmentPaymentFields : ""}
        </div>
      </section>
      <section class="booking-form-section" aria-labelledby="booking-resources-heading">
        <h3 id="booking-resources-heading" class="booking-section-heading">Room &amp; therapist</h3>
        <div class="fields booking-section-fields">
          <label><span>Room</span><select name="roomId" id="booking-room">${opts(state.catalogue.rooms, a.roomId)}</select></label>
          <label><span>Table</span><select name="bed" id="booking-bed"></select></label>
          <label class="wide"><span>Therapist</span><select name="therapistId" required>${opts(
            initialTherapists,
            a.therapistId,
          )}</select></label>
        </div>
      </section>
      <section class="booking-form-section" aria-labelledby="booking-pricing-heading"><h3 id="booking-pricing-heading" class="booking-section-heading">Pricing</h3>${
        editPrices
          ? `<div class="fields booking-section-fields">${input("grossCents", "Full price (RSD)", (a.grossCents / 100).toFixed(2), "number", 'min="0" step="0.01" required')}${input("netCents", "After discount (RSD)", (a.netCents / 100).toFixed(2), "number", 'min="0" step="0.01" required')}</div>`
          : `<p class="booking-price"><strong id="booking-price" role="status">${priceLabel(a)}</strong><span class="hint">The owner sets the prices.</span></p>`
      }</section>
      <section class="booking-form-section" aria-labelledby="booking-notes-heading">
        <h3 id="booking-notes-heading" class="booking-section-heading">Requests &amp; notes</h3>
        <div class="fields booking-section-fields">
          <label class="wide"><span>Requested therapist · optional</span><select name="requestedTherapistId">${opts(state.catalogue.therapists, a.requestedTherapistId, "No specific request")}</select></label>
          <label class="wide"><span>Appointment note</span><textarea name="note" rows="3" maxlength="2000">${esc(a.note)}</textarea></label>
        </div>
      </section>
      ${existing ? `<p class="hint">Booked on ${esc(stamp(a.createdAt))}</p>` : ""}${errorBox()}
    </form>`,
  );
  const form = $("appointment-form"),
    formEpoch = drawerEpoch,
    formVersion = state.version,
    formSession = sessionEpoch,
    formCurrent = () =>
      form.isConnected &&
      $("drawer").open &&
      drawerEpoch === formEpoch &&
      state.version === formVersion &&
      sessionEpoch === formSession &&
      can("bookings"),
    beds = (selected = a.bed) => {
      const capacity = room($("booking-room").value)?.capacity || 0;
      selected = Math.min(capacity - 1, Math.max(0, Number(selected)));
      $("booking-bed").innerHTML = Array.from(
        { length: capacity },
        (_, i) =>
          `<option value="${i}" ${i === selected ? "selected" : ""}>Table ${i + 1}</option>`,
      ).join("");
    };
  let starred = false;
  showStar(
    existing
      ? savedBookingStar(existing)
      : { starred, onChange: (value) => (starred = value) },
  );
  const clientPicker = mountClientPicker($("booking-client-picker"), {
    id: "booking-client",
    name: "clientId",
    hint: "Walk-in · no client selected",
    unfinished: "Choose a client from the list, or save as a walk-in.",
    none: starredOnly()
      ? `No clients found. ${existing ? closedClientsHintBeside(can) : closedClientsHint("choose “Create a new client”")}`
      : undefined,
    client: a.clientId
      ? { id: a.clientId, name: a.clientName || "Client name unavailable" }
      : null,
    api,
    esc,
    isCurrent: formCurrent,
  });
  // The booking knows the name of its client. The photo and the contacts follow.
  async function completeClient({ id, name }) {
    let client;
    try {
      [client] = (await api("/clients?id=" + encodeURIComponent(id))).clients;
    } catch {}
    if (formCurrent())
      clientPicker.fill(
        client || {
          id,
          name,
          contact: "Contact details could not be loaded.",
        },
      );
  }
  if (clientPicker.client) void completeClient(clientPicker.client);
  const bookingTags = mountTagEditor({
    root: $("booking-tags"),
    addButton: $("booking-tag-add"),
    prefix: "booking",
    api,
    isCurrent: formCurrent,
    isBusy: () => $("form-save")?.disabled,
    clientId: $("booking-client").value || null,
    appointmentId: existing?.id,
    booking: true,
    open: defaults.openTags,
  });
  const selectedTagClient = () =>
    $("new-client-check")?.checked
      ? { newClient: true }
      : { id: $("booking-client").value || null };
  const updateTagClient = () => bookingTags.setClient(selectedTagClient());
  const setClientContext = mountClientCalendarContext({
    root: $("booking-client-context"),
    role: state.user.role,
    load: loadClientCalendarContext,
    isCurrent: formCurrent,
  });
  const updateClientContext = () =>
    setClientContext(selectedTagClient().id || null);
  const summaryFields = new Set([
    "date",
    "start",
    "duration",
    "serviceId",
    "therapistId",
    "roomId",
    "bed",
  ]);
  const refreshSummary = () => {
    if (!formCurrent()) return;
    const selection = Object.fromEntries(
      [...summaryFields].map((name) => [name, form.elements[name].value]),
    );
    $("booking-summary").innerHTML = bookingSummaryHTML(
      selection,
      state.catalogue,
    );
  };
  for (const eventName of ["input", "change"])
    form.addEventListener(eventName, (event) => {
      if (event.target === form.elements.date) {
        const picker = form.elements.therapistId,
          choices = therapistsForDate(event.target.value);
        if (
          choices.length !== picker.options.length ||
          choices.some((t, index) => t.id !== picker.options[index].value)
        ) {
          picker.innerHTML = opts(choices, picker.value);
        }
      }
      if (summaryFields.has(event.target.name)) refreshSummary();
    });
  let availability = null;
  const availabilityEpoch = drawerEpoch,
    availabilityVersion = state.version;
  if (!existing) {
    const feedback = document.createElement("p");
    feedback.id = "booking-availability";
    feedback.className = "booking-availability";
    feedback.setAttribute("role", "status");
    feedback.setAttribute("aria-live", "polite");
    form.elements.bed.closest(".fields").after(feedback);
  }
  if (paymentEnabled && existing) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn";
    button.textContent = "Voucher payment & history";
    form.after(button);
    let dirty = false;
    form.addEventListener("change", () => {
      dirty = true;
    });
    form.addEventListener("input", (event) => {
      if (event.target.name) dirty = true;
    });
    button.onclick = () => {
      if (dirty || bookingTags.changesFor(selectedTagClient())) {
        toast("Save your appointment changes before opening voucher payment.");
        return;
      }
      bookingVouchers(existing);
    };
  }
  if (!existing) {
    const epoch = drawerEpoch;
    form.clientMatches = mountClientMatches({
      form,
      container: $("booking-client-matches"),
      api,
      esc,
      phone: "newPhone",
      instagram: "newInstagram",
      email: "newEmail",
      current: () => epoch === drawerEpoch && operator() && $("drawer").open,
      onUse: (c) => {
        clientPicker.set(c);
        $("new-client-check").checked = false;
        $("new-client-check").dispatchEvent(new Event("change"));
        toast("Selected existing client: " + c.name);
      },
    });
  }
  beds();
  refreshSummary();
  $("booking-room").onchange = () => {
    beds(existing ? a.bed : form.elements.bed.value);
    refreshSummary();
  };
  $("booking-service").onchange = () => {
    const s = service($("booking-service").value);
    if (!s) {
      refreshSummary();
      return;
    }
    form.elements.duration.value = s.duration;
    if (editPrices)
      form.elements.grossCents.value = form.elements.netCents.value = (
        s.priceCents / 100
      ).toFixed(2);
    else
      $("booking-price").textContent = priceLabel(
        s.id === existing?.serviceId
          ? existing
          : { grossCents: s.priceCents, netCents: s.priceCents },
      );
    refreshSummary();
  };
  $("booking-client").addEventListener("change", updateTagClient);
  $("booking-client").addEventListener("change", updateClientContext);
  // This opens the profile of the saved client, so only as long as it is chosen.
  $("booking-client").addEventListener("change", () => {
    if ($("booking-open-profile"))
      $("booking-open-profile").hidden =
        clientPicker.client?.id !== existing.clientId;
  });
  updateClientContext();
  if (!existing)
    $("new-client-check").onchange = () => {
      const enabled = $("new-client-check").checked;
      $("new-client-fields").hidden = !enabled;
      $("new-client-fields").disabled = !enabled;
      form.elements.newName.required = enabled;
      clientPicker.disabled = enabled;
      updateTagClient();
      updateClientContext();
    };
  if ($("booking-open-profile"))
    $("booking-open-profile").onclick = () =>
      clientProfile(
        existing.clientId,
        reopenBooking(existing, (booking) => appointmentDialog(booking)),
      );
  const appointmentPayment = paymentEnabled
    ? mountAppointmentPayment({
        form,
        existing,
        api,
        isCurrent: formCurrent,
      })
    : null;
  let packageSubmission;
  bindForm(
    "appointment-form",
    async (fd, isCurrent) => {
      const payment = appointmentPayment?.(fd);
      const body = {
        date: fd.get("date"),
        start: minutes(fd.get("start")),
        duration: Number(fd.get("duration")),
        serviceId: fd.get("serviceId"),
        therapistId: fd.get("therapistId"),
        roomId: fd.get("roomId"),
        bed: Number(fd.get("bed")),
        status: fd.get("status"),
        clientId: fd.get("clientId") || null,
        requestedTherapistId: fd.get("requestedTherapistId") || null,
        note: fd.get("note"),
        ...(editPrices && {
          grossCents: Math.round(Number(fd.get("grossCents")) * 100),
          netCents: Math.round(Number(fd.get("netCents")) * 100),
        }),
        ...(payment ? { payment } : {}),
        ...(existing ? { version: existing.version } : starred && { starred }),
      };
      if (!existing && $("new-client-check").checked)
        body.newClient = {
          name: fd.get("newName"),
          phone: fd.get("newPhone"),
          email: fd.get("newEmail"),
          instagram: fd.get("newInstagram"),
          note: fd.get("newNote"),
        };
      const tagChanges = bookingTags.changesFor({
        id: body.clientId,
        newClient: !!body.newClient,
      });
      if (tagChanges) body.tagChanges = tagChanges;
      if (!existing && payment?.method === "package") {
        const signature = JSON.stringify(body);
        if (packageSubmission?.signature !== signature)
          packageSubmission = { signature, requestId: crypto.randomUUID() };
        body.payment.requestId = packageSubmission.requestId;
      }
      availability?.suspend();
      let saved;
      try {
        saved = (
          await api("/appointments" + (existing ? "/" + existing.id : ""), {
            method: existing ? "PUT" : "POST",
            body,
          })
        )?.appointment;
      } catch (error) {
        if (isCurrent() && formCurrent()) void availability?.resume();
        throw error;
      }
      if (!isCurrent() || !formCurrent()) return;
      closeDrawer();
      const session = sessionEpoch,
        shown = await reloadCalendarAfterSave(state.date);
      if (sessionEpoch !== session || !state.user) return;
      if (saved?.date === state.date) highlightCalendarBooking(saved.id);
      if (existing && !isReleasedBooking(existing) && isReleasedBooking(saved))
        toast(
          savedMessage(bookingStatusMessage(saved.status, existing), shown),
          {
            label: "Undo",
            run: () => undoBookingStatus(saved, existing.status),
          },
        );
      else if (saved && state.page === "calendar" && saved.date !== state.date)
        toast(`Appointment saved. ${prettyDate(saved.date)}`, {
          label: "Show",
          run: () => showBookingInCalendar(saved).catch(showAppError),
        });
      else toast(savedMessage("Appointment saved.", shown));
    },
    "Save appointment",
  );
  if (!existing)
    availability = mountBookingAvailability({
      form,
      feedback: $("booking-availability"),
      catalogue: state.catalogue,
      defaults,
      isHistorical: isPastDay,
      // A day without what has no star cannot say who is free, so this account
      // asks for the chosen time.
      loadAppointments: ({ date, start, duration }) =>
        api(
          starredOnly()
            ? `/calendar-free?${new URLSearchParams({ date, start, duration })}`
            : calendarDayPath(date),
        ),
      applyResources: (selected) => {
        form.elements.therapistId.value = selected.therapistId;
        form.elements.roomId.value = selected.roomId;
        beds(selected.bed);
        refreshSummary();
      },
      isCurrent: () =>
        form.isConnected &&
        $("drawer").open &&
        availabilityEpoch === drawerEpoch &&
        availabilityVersion === state.version &&
        can("bookings"),
    });
  form.addEventListener("formrestored", () => void availability?.resume());
}
function bookingVouchers(booking) {
  const version = state.version;
  openVoucherRedemption(
    {
      can,
      api,
      esc,
      money,
      stamp,
      today,
      showDrawer,
      closeDrawer,
      toast,
      isCurrent: () => state.version === version && can("bookings"),
    },
    { appointmentId: booking.id },
  ).catch((error) => toast(error.message));
}
function calendarBlockDetails(block) {
  showDrawer(
    block.blocksAvailability ? "Blocked time" : "Calendar note",
    prettyDate(block.date),
    calendarBlockDetailsHTML(block, {
      role: state.user.role,
      catalogue: state.catalogue,
      canEdit: can("bookings"),
    }),
  );
  showStar(savedBlockStar(block));
  showCalendarCorrectionSummary("block", block.id);
  if (!can("bookings")) return;
  const epoch = drawerEpoch,
    session = sessionEpoch,
    version = state.version;
  const current = () =>
    $("drawer").open &&
    drawerEpoch === epoch &&
    sessionEpoch === session &&
    state.version === version &&
    state.page === "calendar" &&
    can("bookings");
  $("calendar-block-edit").onclick = () => {
    if (current()) calendarBlockDialog(block);
  };
  $("calendar-block-reschedule").onclick = () => {
    if (!current() || $("calendar-block-reschedule").disabled) return;
    closeDrawer();
    calendarReschedule?.beginBlock(block.id);
  };
  $("calendar-block-remove").onclick = async () => {
    const remove = $("calendar-block-remove"),
      edit = $("calendar-block-edit"),
      move = $("calendar-block-reschedule");
    if (!current() || remove.disabled) return;
    if (!confirm("Remove this calendar entry?")) return;
    remove.disabled = edit.disabled = move.disabled = true;
    $("calendar-block-error").hidden = true;
    try {
      await deleteCalendarBlock(block, current);
    } catch (error) {
      if (!current()) return;
      $("calendar-block-error").textContent = error.message;
      $("calendar-block-error").hidden = false;
      remove.disabled = edit.disabled = move.disabled = false;
    }
  };
}
async function deleteCalendarBlock(block, current) {
  const session = sessionEpoch;
  await api("/calendar-blocks/" + encodeURIComponent(block.id), {
    method: "DELETE",
    body: { version: block.version },
  });
  if (!current()) return;
  closeDrawer();
  try {
    await loadCalendar();
  } catch (error) {
    if (sessionEpoch === session && state.page === "calendar")
      showAppError(error);
  }
  if (sessionEpoch === session) toast("Calendar entry removed.");
}
function calendarBlockDialog(existing = null, defaults = {}) {
  if (!can("bookings")) return;
  const groups = {
    therapist: state.catalogue.therapists,
    room: state.catalogue.rooms,
  };
  const types = Object.keys(groups).filter((type) => groups[type].length);
  if (!types.length) {
    toast("Add a team member or a room before adding blocked time.");
    return;
  }
  const preferredType = defaults.therapistId
    ? "therapist"
    : defaults.roomId
      ? "room"
      : types[0];
  const initialType = existing?.resourceType || preferredType;
  const type = types.includes(initialType) ? initialType : types[0];
  const initialId =
    existing?.resourceId || defaults.therapistId || defaults.roomId;
  const resourceId = groups[type].some((r) => r.id === initialId)
    ? initialId
    : groups[type][0].id;
  const b = existing || {
    date: defaults.date || state.date,
    start: defaults.start ?? 600,
    duration: Math.min(60, END - (defaults.start ?? 600)),
    resourceType: type,
    resourceId,
    bed: type === "room" ? (defaults.bed ?? null) : null,
    title: "Blocked time",
    note: "",
    blocksAvailability: true,
  };
  showDrawer(
    existing ? "Edit blocked time" : "Add blocked time",
    prettyDate(b.date),
    `<form id="calendar-block-form"><div class="fields"><label class="wide"><span>Title</span><input name="title" value="${esc(b.title)}" maxlength="120" required></label>${input("date", "Date", b.date, "date", `min="${firstOpenDate()}" required`)}${input("start", "Start time", clock(b.start), "time", 'step="300" required')}${input("duration", "Duration (minutes)", b.duration, "number", 'min="5" max="1440" step="5" required')}<label><span>Resource type</span><select name="resourceType" id="block-resource-type">${types.map((t) => `<option value="${t}" ${t === type ? "selected" : ""}>${t === "room" ? "Room" : "Therapist"}</option>`).join("")}</select></label><label class="wide"><span>Resource</span><select name="resourceId" id="block-resource"></select></label><label id="block-table-field"><span>Table</span><select name="bed" id="block-table"></select></label><label class="wide"><span>Note · optional</span><textarea name="note" rows="4" maxlength="2000">${esc(b.note || "")}</textarea></label></div><label class="check"><input name="blocksAvailability" type="checkbox" ${b.blocksAvailability ? "checked" : ""}>Block availability</label><p class="hint" id="block-availability-help">Turn this off for a reminder or call note. Notes stay on the calendar without preventing appointments.</p><p class="hint">Calendar entries can run from 00:00 to 24:00 on one day, in 5-minute steps.</p>${errorBox()}</form>`,
  );
  const form = $("calendar-block-form"),
    epoch = drawerEpoch,
    version = state.version,
    session = sessionEpoch;
  const current = () =>
    form.isConnected &&
    $("drawer").open &&
    drawerEpoch === epoch &&
    state.version === version &&
    sessionEpoch === session &&
    state.page === "calendar" &&
    operator();
  form.elements.blocksAvailability.setAttribute(
    "aria-describedby",
    "block-availability-help",
  );
  let starred = false;
  showStar(
    existing
      ? savedBlockStar(existing)
      : { onChange: (value) => (starred = value) },
  );
  const tables = (selected = null) => {
    const isRoom = form.elements.resourceType.value === "room";
    $("block-table-field").hidden = !isRoom;
    form.elements.bed.disabled = !isRoom;
    const room = groups.room.find(
      (r) => r.id === form.elements.resourceId.value,
    );
    form.elements.bed.innerHTML =
      '<option value="">All tables</option>' +
      Array.from(
        { length: isRoom ? room?.capacity || 0 : 0 },
        (_, bed) =>
          `<option value="${bed}" ${selected === bed ? "selected" : ""}>Table ${bed + 1}</option>`,
      ).join("");
  };
  const populate = (selectedId = null, selectedBed = null) => {
    const entries = groups[form.elements.resourceType.value];
    form.elements.resourceId.innerHTML = opts(
      entries,
      selectedId || entries[0].id,
    );
    tables(selectedBed);
  };
  populate(resourceId, b.bed);
  form.elements.resourceType.onchange = () => populate();
  form.elements.resourceId.onchange = () => tables();
  bindForm(
    "calendar-block-form",
    async (data, formCurrent) => {
      if (!current() || !formCurrent()) return;
      const start = minutes(data.get("start")),
        duration = Number(data.get("duration"));
      if (
        !Number.isInteger(start) ||
        !Number.isInteger(duration) ||
        start % 5 ||
        duration % 5 ||
        start < 0 ||
        duration < 5 ||
        start + duration > END
      )
        throw new Error(
          "Choose a time and duration in 5-minute steps ending by 24:00 on the same day.",
        );
      const resourceType = data.get("resourceType"),
        date = data.get("date"),
        mode = resourceType === "room" ? "rooms" : "therapists";
      await api(
        "/calendar-blocks" +
          (existing ? "/" + encodeURIComponent(existing.id) : ""),
        {
          method: existing ? "PUT" : "POST",
          body: {
            date,
            start,
            duration,
            resourceType,
            resourceId: data.get("resourceId"),
            bed:
              resourceType === "room" && data.get("bed") !== ""
                ? Number(data.get("bed"))
                : null,
            title: data.get("title").trim(),
            note: data.get("note").trim(),
            blocksAvailability: data.has("blocksAvailability"),
            ...(existing
              ? { version: existing.version }
              : starred && { starred }),
          },
        },
      );
      if (!current() || !formCurrent()) return;
      closeDrawer();
      const session = sessionEpoch,
        shown = await reloadCalendarAfterSave(state.date);
      if (sessionEpoch !== session || !state.user) return;
      // A phone shows either rooms or people, and the entry may be on another day.
      const seen = date === state.date && calendarShows(mode);
      toast(
        savedMessage("Calendar entry saved.", shown),
        seen
          ? null
          : {
              label: "Show",
              run: () => showInCalendar(date, mode).catch(showAppError),
            },
      );
    },
    "Save calendar entry",
  );
}
function importedAppointmentOptions(items, id, currentLabel, emptyLabel) {
  const available = items.map((item) =>
    item.active === false ? { ...item, name: `${item.name} (archived)` } : item,
  );
  if (id && !available.some((item) => item.id === id))
    available.unshift({ id, name: currentLabel });
  return opts(available, id, esc(emptyLabel));
}

async function importedAppointmentDialog(a) {
  if (
    !can("bookings") ||
    state.preview ||
    a.readOnly === true ||
    !a.id.startsWith("history:")
  )
    return;
  const endpoint = `/history/appointments/${encodeURIComponent(a.id.slice("history:".length))}`;
  showDrawer(
    "Edit imported appointment",
    prettyDate(a.date),
    '<p class="hint" role="status">Loading imported appointment…</p>',
  );
  $("drawer-footer").innerHTML =
    '<button class="btn" id="form-cancel" type="button">Cancel</button>';
  $("form-cancel").onclick = closeDrawer;
  const pageVersion = state.version,
    session = sessionEpoch,
    editScope = () =>
      state.version === pageVersion &&
      sessionEpoch === session &&
      state.page === "calendar" &&
      can("bookings") &&
      !state.preview;
  const openingEpoch = drawerEpoch;
  let version, values;
  try {
    ({ version, values } = await api(endpoint));
  } catch (error) {
    if (!editScope() || openingEpoch !== drawerEpoch || !$("drawer").open)
      return;
    $("drawer-content").innerHTML =
      `${errorBox(error.message)}<button class="btn" id="imported-appointment-retry" type="button">Try again</button>`;
    $("imported-appointment-retry").onclick = () =>
      void importedAppointmentDialog(a);
    return;
  }
  if (!editScope() || openingEpoch !== drawerEpoch || !$("drawer").open) return;

  const currentClient = values.clientId
    ? [{ id: values.clientId, name: values.clientName }]
    : [];
  const sourceValue = "history:source";
  const keepSource = (name, items) => [
    { id: sourceValue, name: `Keep source: ${name}` },
    ...items,
  ];
  const clientValue =
    !values.clientId && values.clientName && values.clientName !== "Walk-in"
      ? sourceValue
      : values.clientId;
  const roomValue =
    !values.roomId && values.roomName ? sourceValue : values.roomId;
  const clientOptions = (items, id) =>
    opts(
      clientValue === sourceValue
        ? keepSource(values.clientName, items)
        : items,
      id,
      "Walk-in · no linked client",
    );
  const rooms =
    roomValue === sourceValue
      ? keepSource(values.roomName, state.catalogue.rooms)
      : state.catalogue.rooms;
  const treatments = state.catalogue.services.map((item) => ({
    ...item,
    name: `${item.name} · ${item.duration} min`,
  }));
  const sourceOption = (name, empty) => (name ? `Keep source: ${name}` : empty);
  const statuses = ["booked", "confirmed", "done", "cancelled", "no_show"].map(
    (id) => ({ id, name: statusName(id) }),
  );
  statuses.unshift({
    id: "unknown",
    name:
      values.status === "unknown" && values.statusLabel
        ? values.statusLabel
        : "Unknown",
  });
  const amountField = (name, label) =>
    input(
      name,
      label,
      values[name] == null ? "" : (values[name] / 100).toFixed(2),
      "number",
      'min="0" step="0.01"',
    );
  showDrawer(
    "Edit imported appointment",
    prettyDate(values.date),
    `<form id="imported-appointment-form" class="booking-form">
      <p class="hint">Correct this imported record. Its original Fresha values stay on file.</p>
      <section class="booking-form-section" aria-labelledby="imported-client-heading">
        <h3 id="imported-client-heading" class="booking-section-heading">Client</h3>
        <div class="fields booking-section-fields">
          <label><span>Find a client</span><input id="imported-appointment-client-search" type="search" placeholder="Search name, phone, email or Instagram" autocomplete="off"></label>
          <label><span>Selected client</span><select name="clientId">${clientOptions(currentClient, clientValue)}</select></label>
        </div>
        <p id="imported-appointment-client-error" class="error" role="alert" hidden></p>
      </section>
      <section class="booking-form-section" aria-labelledby="imported-treatment-heading">
        <h3 id="imported-treatment-heading" class="booking-section-heading">Treatment &amp; time</h3>
        <div class="fields booking-section-fields">
          <label class="wide"><span>Treatment</span><select name="serviceId">${importedAppointmentOptions(treatments, values.serviceId, values.serviceName, values.serviceId ? "Use source treatment" : sourceOption(values.serviceName, "Treatment not recorded"))}</select></label>
          ${input("date", "Date", values.date, "date", `min="${firstOpenDate()}" required`)}
          ${input("start", "Start time", clock(values.start), "time", 'step="60" required')}
          ${input("duration", "Duration (minutes)", values.duration, "number", 'min="1" max="1440" step="1" required')}
          <label><span>Status</span><select name="status">${opts(statuses, values.status)}</select></label>
        </div>
      </section>
      <section class="booking-form-section" aria-labelledby="imported-resources-heading">
        <h3 id="imported-resources-heading" class="booking-section-heading">Room &amp; therapist</h3>
        <div class="fields booking-section-fields">
          <label><span>Room</span><select name="roomId">${importedAppointmentOptions(rooms, roomValue, values.roomName, "No assigned room")}</select></label>
          <label><span>Table · optional</span><select name="bed"></select></label>
          <label class="wide"><span>Therapist</span><select name="therapistId">${importedAppointmentOptions(state.catalogue.therapists, values.therapistId, values.therapistName, values.therapistId ? "Use source therapist" : sourceOption(values.therapistName, "Therapist not recorded"))}</select></label>
        </div>
      </section>
      ${
        owner()
          ? `<section class="booking-form-section" aria-labelledby="imported-pricing-heading">
        <h3 id="imported-pricing-heading" class="booking-section-heading">Recorded pricing</h3>
        <div class="fields booking-section-fields">${amountField("grossCents", "Full price (RSD)")}${amountField("netCents", "After discount (RSD)")}</div>
        <p class="hint">Leave an amount blank to use the original value from the report, where available.</p>
      </section>`
          : ""
      }
      <section class="booking-form-section" aria-labelledby="imported-notes-heading">
        <h3 id="imported-notes-heading" class="booking-section-heading">Requests &amp; notes</h3>
        <div class="fields booking-section-fields">
          <label><span>Requested therapist</span><select name="requestState">${opts(
            [
              { id: "unknown", name: "Not recorded" },
              { id: "yes", name: "Requested" },
              { id: "no", name: "No specific request" },
            ],
            values.requestState,
          )}</select></label>
          <label class="wide"><span>Appointment note</span><textarea name="note" rows="3" maxlength="2000">${esc(values.note)}</textarea></label>
        </div>
      </section>
      ${errorBox()}
    </form>`,
  );
  const form = $("imported-appointment-form"),
    formEpoch = drawerEpoch,
    formCurrent = () =>
      editScope() &&
      form.isConnected &&
      $("drawer").open &&
      drawerEpoch === formEpoch;
  const { roomId, bed, clientId } = form.elements;
  const baseline = {
    ...values,
    clientId: clientValue,
    roomId: roomValue,
    note: form.elements.note.value,
  };
  function updateTables() {
    const selected = roomId.value === values.roomId ? values.bed : null;
    const tables = Array.from(
      { length: room(roomId.value)?.capacity ?? 0 },
      (_, number) => ({ id: number, name: `Table ${number + 1}` }),
    );
    if (selected !== null && !tables.some((table) => table.id === selected))
      tables.push({ id: selected, name: `Table ${selected + 1}` });
    bed.innerHTML = opts(tables, selected, "No table assigned");
    bed.disabled = !roomId.value || roomId.value === sourceValue;
  }
  roomId.onchange = updateTables;
  updateTables();

  const search = $("imported-appointment-client-search");
  const clientError = $("imported-appointment-client-error");
  let searchSequence = 0;
  async function searchClients(typed) {
    const sequence = ++searchSequence;
    clientError.hidden = true;
    try {
      if (typed) await typingPause();
      if (!formCurrent() || sequence !== searchSequence) return;
      const { clients } = await api(
        `/clients?q=${encodeURIComponent(search.value)}`,
      );
      if (!formCurrent() || sequence !== searchSequence) return;
      const selected = clientId.value;
      const current =
        selected && selected !== sourceValue
          ? [{ id: selected, name: clientId.selectedOptions[0].textContent }]
          : [];
      const found = clients.map((client) => ({
          id: client.id,
          name: [client.name, clientContact(client)]
            .filter(Boolean)
            .join(" · "),
        })),
        choices = found.some((client) => client.id === selected)
          ? found
          : [...current, ...found];
      clientId.innerHTML = clientOptions(choices, selected);
    } catch (error) {
      if (!formCurrent() || sequence !== searchSequence) return;
      clientError.textContent = error.message;
      clientError.hidden = false;
    }
  }
  search.oninput = searchClients;
  void searchClients();

  bindForm(
    "imported-appointment-form",
    async (data, current) => {
      if (!current() || !formCurrent()) return;
      const selected = {
        date: data.get("date"),
        start: minutes(data.get("start")),
        duration: Number(data.get("duration")),
        status: data.get("status"),
        clientId: data.get("clientId") || null,
        serviceId: data.get("serviceId") || null,
        therapistId: data.get("therapistId") || null,
        roomId: data.get("roomId") || null,
        bed: data.get("bed") ? Number(data.get("bed")) : null,
        requestState: data.get("requestState"),
        note: data.get("note"),
      };
      if (selected.start + selected.duration > 1440)
        throw new Error(
          "Choose a start time and duration that end on the same day.",
        );
      if (owner()) {
        for (const key of ["grossCents", "netCents"]) {
          const amount = data.get(key);
          const cents = amount === "" ? null : Math.round(Number(amount) * 100);
          if (cents !== (values[key] ?? null)) selected[key] = cents;
        }
      }
      const changes = Object.fromEntries(
        Object.entries(selected).filter(
          ([key, value]) => value !== baseline[key],
        ),
      );
      if (!Object.keys(changes).length) {
        closeDrawer();
        toast("No changes to save.");
        return;
      }
      const result = await api(endpoint, {
        method: "PATCH",
        body: { version, changes },
      });
      if (!current() || !formCurrent()) return;
      closeDrawer();
      try {
        if (state.date === result.date)
          await loadCalendar({ preserveEventFocus: true });
        else {
          await changeCalendarDate(result.date);
          if (editScope() && state.date === result.date && !$("drawer").open)
            $("calendar-date").focus({ preventScroll: true });
        }
        if (editScope()) toast("Imported appointment saved.");
      } catch {
        if (editScope())
          toast("Imported appointment saved. Refresh the calendar to see it.");
      }
    },
    "Save imported appointment",
  );
}

// The booking as it is saved now. What a list or an open drawer holds may be
// older, or carry no prices.
async function latestBooking({ id, date }) {
  const { appointments, history } = await api(calendarDayPath(date));
  const booking = [...appointments, ...(history?.appointments || [])].find(
    (a) => a.id === id,
  );
  if (!booking)
    throw new Error(
      starredOnly()
        ? "This booking no longer has a star, or it was moved to another day."
        : "This booking was moved to another day. Refresh to see its new date.",
    );
  return booking;
}
// The way back from a client's profile, where the booking may have changed.
const reopenBooking = (a, open) => async (isCurrent) => {
  const booking = await latestBooking(a);
  if (isCurrent()) await open(booking);
};

// Another list or profile can open these details: `back` returns to it, and
// `afterStatus` reopens it once a restored booking changed what it shows.
function appointmentDetails(a, options = {}) {
  if (!a) return;
  const { back = null, backLabel = "Back", fromClient = false } = options;
  const imported = isImportedAppointment(a),
    inCalendar = state.page === "calendar" && state.calendarDataDate === a.date;
  showDrawer(
    imported ? "Imported appointment" : "Appointment",
    prettyDate(a.date),
    imported
      ? calendarHistoryDetailsHTML(a, {
          role: state.user.role,
          canEdit: can("bookings") && !state.preview && a.readOnly !== true,
          clientLink: can("clients"),
          inCalendar,
        })
      : appointmentDetailsHTML(a, {
          role: state.user.role,
          catalogue: state.catalogue,
          variant: "summary",
          inCalendar,
          clientLink: !fromClient && can("clients"),
          canBook: can("bookings"),
          readOnly: !!state.preview,
          clashes: inCalendar ? clashesOf(a) : [],
          quickStatuses:
            state.preview || !can("bookings")
              ? []
              : quickBookingStatuses(a, {
                  today: today(),
                  minute: nowMinute(),
                }),
        }),
  );
  showStar(savedBookingStar(a));
  if (starredOnly()) void completeBooking(a);
  const quickStatus = $("drawer-content").querySelector(
    ".appointment-quick-status",
  );
  if (quickStatus) {
    quickStatus.insertAdjacentHTML("beforeend", errorBox());
    for (const button of quickStatus.querySelectorAll("button"))
      button.onclick = () =>
        changeBookingStatus(a, button.dataset.bookingStatus, options);
  }
  // Tags and a staff alert arrive a moment later. In the footer the actions stay
  // where they are, with the main one last, as in every other form.
  const actions = $("drawer-content").querySelector(
    ".appointment-summary-actions",
  );
  if (actions) {
    actions.replaceChildren(...[...actions.children].reverse());
    $("drawer-footer").append(actions);
  }
  if (back)
    (actions || $("drawer-footer")).prepend(
      drawerButton("appointment-details-back", backLabel, back),
    );
  if (operator() && !imported) {
    const client = $("drawer-content").querySelector(
        ".appointment-summary-client",
      ),
      name = client.querySelector("h3"),
      root = document.createElement("div"),
      epoch = drawerEpoch,
      session = sessionEpoch;
    const current = () =>
      $("drawer").open &&
      drawerEpoch === epoch &&
      sessionEpoch === session &&
      operator();
    const context = $("summary-client-context");
    if (context) {
      const selectClient = mountClientCalendarContext({
        root: context,
        role: state.user.role,
        load: loadClientCalendarContext,
        isCurrent: current,
      });
      selectClient(a.clientId);
    }
    if (!state.preview && can("bookings")) {
      const heading = document.createElement("div");
      heading.className = "tag-name-row";
      name.before(heading);
      heading.append(name);
      heading.insertAdjacentHTML(
        "beforeend",
        '<button class="btn tag-add" type="button" id="summary-tag-add">Add tag</button>',
      );
      $("summary-tag-add").onclick = () =>
        appointmentDialog(a, { openTags: true }).catch(showAppError);
    }
    root.id = "summary-tags";
    (context || client).after(root);
    mountTagSummary({
      root,
      api,
      clientId: a.clientId,
      appointmentId: a.id,
      isCurrent: current,
    });
  }
  if (!isImportedAppointment(a))
    showCalendarCorrectionSummary("appointment", a.id);
  if ($("appointment-summary-edit"))
    $("appointment-summary-edit").onclick = () =>
      appointmentDialog(a).catch(showAppError);
  if ($("appointment-summary-edit-imported"))
    $("appointment-summary-edit-imported").onclick = () =>
      importedAppointmentDialog(a).catch(showAppError);
  if ($("appointment-summary-client"))
    $("appointment-summary-client").onclick = () =>
      clientProfile(
        a.clientId,
        reopenBooking(a, (booking) => appointmentDetails(booking, options)),
      );
  if ($("appointment-summary-reschedule"))
    $("appointment-summary-reschedule").onclick = () => {
      closeDrawer();
      calendarReschedule?.begin(a.id);
    };
  if ($("appointment-summary-show"))
    $("appointment-summary-show").onclick = () =>
      showBookingInCalendar(a).catch(showAppError);
  if ($("appointment-summary-voucher"))
    $("appointment-summary-voucher").onclick = () => bookingVouchers(a);
  if ($("appointment-summary-restore"))
    $("appointment-summary-restore").onclick = () =>
      restoreBookingDialog(a, options);
}
// “Starred only” sees every detail of a booking at once, with the contact, the
// payment and the vouchers.
async function completeBooking(a) {
  const summary = $("drawer-content").querySelector(".appointment-summary"),
    session = sessionEpoch,
    id = isImportedAppointment(a) ? importedId(a) : a.id;
  try {
    const { item } = await api(`/starred/bookings/${encodeURIComponent(id)}`);
    if (summary.isConnected && sessionEpoch === session)
      starredItems.complete(summary, item);
  } catch (error) {
    if (summary.isConnected && sessionEpoch === session)
      summary.insertAdjacentHTML(
        "beforeend",
        `<p class="error" role="alert">${esc(error.message)}</p>`,
      );
  }
}
// A list knows less of a booking than the calendar of its day.
async function openListedBooking({ kind, id, date }) {
  showDrawer(
    "Appointment",
    prettyDate(date),
    '<p class="hint" role="status">Loading…</p>',
  );
  const epoch = drawerEpoch,
    current = () => $("drawer").open && drawerEpoch === epoch;
  try {
    const booking = await latestBooking({
      id: kind === "imported" ? `history:${id}` : id,
      date,
    });
    if (current()) appointmentDetails(booking);
  } catch (error) {
    if (!current()) return;
    $("drawer-content").innerHTML = errorBox(error.message);
    // Then the list behind it is not what the salon has now.
    if (state.page === "starred") void starredPage?.refresh();
  }
}
// A package or a voucher with everything that belongs to it, for the account that
// sees only what has a star: from its lists and from the calendar.
function openStarred(section, item) {
  const session = sessionEpoch,
    fromList = state.page === "starred",
    footer = $("drawer-footer");
  showDrawer(
    ...starredItems.title(section, item),
    '<div id="starred-details" aria-live="polite"><p class="hint">Loading…</p></div>',
  );
  starredDetails = mountStarredDetails({
    root: $("starred-details"),
    view: starredItems,
    api,
    esc,
    section,
    id: item.id,
    isCurrent: () => sessionEpoch === session,
    onChange: (current) => {
      footer.textContent = "";
      // Without its star it leaves the list and the calendar as well.
      if (!current)
        return void (fromList
          ? starredPage?.refresh()
          : loadCalendar({ routine: true }).catch(showAppError));
      const [title, kicker] = starredItems.title(section, current);
      $("drawer-title").textContent = title;
      $("drawer-kicker").textContent = kicker;
      // There it is used, corrected and sent.
      if (can(section))
        footer.append(
          drawerButton("starred-open-sales", "Open in Sales", () =>
            setPage(
              "sales",
              { item: current },
              { view: section === "packages" ? { tab: section } : {} },
            ),
          ),
        );
    },
  });
}
const appointmentCount = (count) =>
  `${count} ${count === 1 ? "appointment" : "appointments"}`;
const releasedBookingsLabel = (count) => `Cancelled and no-show (${count})`;
function releasedBookingsDrawer() {
  if (!operator() || state.calendarDataDate !== state.date) return;
  const bookings = releasedBookings(state.appointments);
  if (!bookings.length) {
    closeDrawer();
    return;
  }
  showDrawer(
    "Cancelled and no-show",
    prettyDate(state.date),
    `<p class="hint">These bookings no longer hold a time in the calendar. Open one to see its details${can("bookings") ? " or restore it" : ""}.</p>${releasedBookingsHTML(
      bookings,
      {
        esc,
        clock,
        statusName,
        therapistName: (id) => therapist(id)?.name || "Unknown therapist",
      },
    )}`,
  );
  $("drawer-content")
    .querySelectorAll("[data-released-booking]")
    .forEach((button) => {
      button.onclick = () =>
        appointmentDetails(
          bookings.find((a) => a.id === button.dataset.releasedBooking),
          { back: releasedBookingsDrawer, backLabel: "Back to list" },
        );
    });
}
function restoreBookingDialog(a, { afterStatus = null } = {}) {
  if (!can("bookings")) return;
  showDrawer(
    "Restore booking",
    prettyDate(a.date),
    restoreBookingFormHTML(a, {
      esc,
      clock,
      statusName,
      therapistName: (id) => therapist(id)?.name || "Unknown therapist",
      roomName: (id) => room(id)?.name || "Unknown room",
      selected: restoredBookingStatus(a, {
        today: today(),
        minute: nowMinute(),
      }),
      errorField: errorBox(),
    }),
  );
  const form = $("booking-status-form"),
    edit = $("booking-status-edit");
  // The old time may be taken by now. The full form can move the booking.
  edit.onclick = async () => {
    const epoch = drawerEpoch,
      current = () => $("drawer").open && drawerEpoch === epoch;
    edit.disabled = true;
    try {
      const booking = await latestBooking(a);
      if (!current()) return;
      await appointmentDialog({
        ...booking,
        status: form.elements.status.value,
      });
    } catch (error) {
      if (current()) formError(error);
    } finally {
      edit.disabled = false;
    }
  };
  bindForm(
    "booking-status-form",
    async (fd, current) => {
      try {
        await saveBookingStatus(a, fd.get("status"));
      } catch (error) {
        if (current() && error.status === 409) edit.hidden = false;
        throw error;
      }
      if (!current()) return;
      await bookingStatusSaved(a, "Booking restored.", {
        refresh: afterStatus || closeDrawer,
      });
    },
    "Restore booking",
  );
}
async function changeBookingStatus(a, status, options = {}) {
  if (!can("bookings")) return;
  const { afterStatus = null } = options,
    epoch = drawerEpoch,
    session = sessionEpoch,
    buttons = [
      ...$("drawer-content").querySelectorAll("[data-booking-status]"),
    ],
    current = () =>
      $("drawer").open && drawerEpoch === epoch && sessionEpoch === session;
  $("form-error").hidden = true;
  for (const button of buttons) {
    button.disabled = true;
    if (button.dataset.bookingStatus === status)
      button.setAttribute("aria-busy", "true");
  }
  try {
    const saved = await saveBookingStatus(a, status);
    if (sessionEpoch !== session) return;
    await bookingStatusSaved(saved, bookingStatusMessage(status, a), {
      refresh: current() ? afterStatus || closeDrawer : null,
      undo: { status: a.status, afterStatus },
    });
  } catch (error) {
    // Someone else saved this booking first: show what it says now.
    const changed =
      error.status === 409 && (await latestBooking(a).catch(() => null));
    if (changed && changed.version !== a.version && current()) {
      appointmentDetails(changed, options);
      formError(
        new Error(
          "This booking was changed a moment ago. These are its current details.",
        ),
      );
      void reloadCalendarAfterSave(changed.date);
      return;
    }
    if (current()) formError(error);
    else if (sessionEpoch === session) toast(error.message);
    for (const button of buttons) {
      button.disabled = false;
      button.removeAttribute("aria-busy");
    }
  }
}
async function saveBookingStatus(a, status) {
  const { appointment } = await api(
    "/appointments/" + encodeURIComponent(a.id),
    { method: "PUT", body: bookingStatusChange(a, status) },
  );
  return appointment;
}
// What was saved stays saved when the calendar behind it cannot load again.
// Someone working with the keyboard keeps their place on the booking.
async function reloadCalendarAfterSave(date) {
  if (state.page === "starred") await starredPage?.refresh();
  if (state.page !== "calendar" || state.date !== date) return true;
  try {
    await loadCalendar({
      preserveEventFocus: !!document.activeElement?.matches(":focus-visible"),
    });
    return true;
  } catch {
    return false;
  }
}
const savedMessage = (message, shown) =>
  shown ? message : `${message} Refresh the calendar to see it.`;
// `refresh` settles the drawer first: close it, show the client again, or leave
// what has been opened since.
async function bookingStatusSaved(
  a,
  message,
  { refresh = null, undo = null } = {},
) {
  const session = sessionEpoch;
  await refresh?.();
  const shown = await reloadCalendarAfterSave(a.date);
  if (sessionEpoch !== session || !state.user) return;
  if (state.page === "calendar" && !$("drawer").open)
    highlightCalendarBooking(a.id);
  toast(
    savedMessage(message, shown),
    undo && {
      label: "Undo",
      run: () => undoBookingStatus(a, undo.status, undo.afterStatus),
    },
  );
}
// One tap takes back a status set by mistake a moment ago.
async function undoBookingStatus(saved, status, afterStatus = null) {
  if (!can("bookings")) return;
  const profile =
    $("drawer").open &&
    $("client-native-bookings")?.dataset.clientId === saved.clientId;
  try {
    const booking = await saveBookingStatus(saved, status);
    await bookingStatusSaved(
      booking,
      isReleasedBooking(saved) ? "Booking restored." : "Change undone.",
      { refresh: profile ? afterStatus : null },
    );
  } catch (error) {
    toast(error.message);
  }
}
// A schedule that already shows one of the cards stays where the eye is.
function revealCalendarCard(cards) {
  const view = $("calendar-scroll").getBoundingClientRect(),
    top = $("calendar-headers").getBoundingClientRect().bottom;
  const inView = cards.some((card) => {
    const box = card.getBoundingClientRect();
    return (
      box.top >= top &&
      box.bottom <= view.bottom &&
      box.left >= view.left &&
      box.right <= view.right
    );
  });
  if (!inView) cards[0]?.scrollIntoView({ block: "center", inline: "nearest" });
}
function highlightCalendarBooking(id) {
  const cards = [
    ...($("calendar-body")?.querySelectorAll("[data-appointment]") || []),
  ].filter((card) => card.dataset.appointment === id);
  revealCalendarCard(cards);
  for (const card of cards) card.classList.add("is-highlighted");
  setTimeout(() => {
    for (const card of cards) card.classList.remove("is-highlighted");
  }, 2400);
}
async function showInCalendar(date, mode) {
  closeDrawer();
  if (state.page === "calendar") await changeCalendarDate(date);
  else {
    state.date = date;
    await setPage("calendar");
  }
  if (mode && !calendarShows(mode)) selectCalendarMode(mode);
}
async function showBookingInCalendar(a) {
  await showInCalendar(a.date);
  if (state.page === "calendar" && state.calendarDataDate === a.date)
    highlightCalendarBooking(a.id);
}

// A click anywhere in a list row does what its button does, unless it ends a
// selection, such as a phone number being copied.
function tapRows(root) {
  for (const row of root.querySelectorAll(".list-table tbody tr"))
    row.onclick = (event) => {
      if (!event.target.closest("button, a") && !String(getSelection()))
        row.querySelector("td:last-child button")?.click();
    };
}
// The button for the same record after its list was drawn again.
function sameListButton(previous) {
  if (previous?.id) return $(previous.id);
  const kind = [
    "service",
    "team",
    "profile",
    "permission",
    "starred-id",
    "sold",
  ].find((name) => previous?.getAttribute(`data-${name}`));
  if (!kind) return null;
  const id = CSS.escape(previous.getAttribute(`data-${kind}`));
  return document.querySelector(`[data-${kind}="${id}"]`);
}
// Closes a saved form once the list behind it shows the saved values.
async function closeSavedForm(refresh, current, message) {
  const session = sessionEpoch;
  await refresh().catch(showAppError);
  if (session !== sessionEpoch) return;
  if (current()) closeDrawer();
  toast(message);
}
// Shows a saved client in place of the form, so the page behind it, a search
// and the way back to a booking stay as they were.
async function showSavedClient(id, back, current, message) {
  if (state.page === "clients") $("client-search").oninput();
  if (state.page === "calendar") calendarTagRefresh = calendarScope();
  if (current()) {
    const form = $("drawer-content").querySelector("form");
    await clientProfile(id, back);
    // The client is saved even when the profile cannot be read again.
    if (form.isConnected) closeDrawer();
  } else refreshCalendarAfterTagEdit();
  toast(message);
}
function cancelToProfile(id, back) {
  const button = $("form-cancel");
  button.onclick = async () => {
    button.setAttribute("aria-busy", "true");
    await clientProfile(id, back);
    button.removeAttribute("aria-busy");
  };
}
async function renderClients() {
  $("page-content").innerHTML =
    '<div class="toolbar"><input type="search" id="client-search" placeholder="Search name, phone, email or Instagram" aria-label="Search clients"><button class="btn primary" id="client-add">+ New client</button></div><div id="client-results"></div>';
  const version = state.version;
  if (owner()) {
    $("client-add").insertAdjacentHTML(
      "beforebegin",
      '<button class="btn" id="client-export">Export CSV</button>',
    );
    $("client-export").onclick = () => {
      showDrawer(
        "Export clients",
        "Clients",
        '<p>Export all client profiles as a UTF-8 CSV. Photos and appointment history are not included.</p><label class="check"><input type="checkbox" id="client-export-notes"> Include client notes</label><p id="client-export-error" class="error" role="alert" hidden></p>',
      );
      $("drawer-footer").innerHTML =
        '<button class="btn primary" id="client-export-download">Download CSV</button>';
      const epoch = drawerEpoch;
      $("client-export-download").onclick = async (event) => {
        const button = event.currentTarget;
        button.disabled = true;
        try {
          await downloadReport(
            "notes=" + $("client-export-notes").checked,
            "/api/clients/export.csv?",
          );
          if (epoch === drawerEpoch) closeDrawer();
        } catch (error) {
          if (epoch === drawerEpoch) {
            $("client-export-error").textContent = error.message;
            $("client-export-error").hidden = false;
            button.disabled = false;
          }
        }
      };
    };
  }
  $("client-add").onclick = () => clientDialog();
  let sequence = 0;
  const search = async (typed) => {
    const current = ++sequence,
      wanted = () =>
        current === sequence &&
        state.page === "clients" &&
        state.version === version;
    try {
      if (typed) await typingPause();
      if (!wanted()) return;
      const data = await api(
        "/clients?q=" + encodeURIComponent($("client-search").value),
      );
      if (!wanted()) return;
      answerArrived();
      state.clients = data.clients;
      $("client-results").innerHTML = data.clients.length
        ? `<div class="table-wrap"><table class="list-table"><thead><tr><th>Client</th><th>Phone</th><th>Email / Instagram</th><th></th></tr></thead><tbody>${data.clients.map((c) => `<tr><td><div class="name-cell">${avatar("clients", c, esc)}<strong>${esc(c.name)}</strong></div></td><td>${esc(c.phone)}</td><td class="contact">${[c.email, c.instagram && `@${c.instagram}`].filter(Boolean).map(esc).join("<br>")}</td><td><button class="btn" data-profile="${esc(c.id)}">Profile</button></td></tr>`).join("")}</tbody></table></div><p class="hint">Up to 100 matching clients. Use search to narrow the list.</p>`
        : `<div class="empty"><h2>No clients found</h2><p>${starredOnly() ? closedClientsHint("choose “+ New client”") : "Add a client or leave a booking as Walk-in."}</p></div>`;
      document
        .querySelectorAll("[data-profile]")
        .forEach((b) => (b.onclick = () => clientProfile(b.dataset.profile)));
      tapRows($("client-results"));
    } catch (error) {
      showAppError(error);
    }
  };
  $("client-search").oninput = search;
  await search();
}
function clientDialog(c = null, back = null) {
  showDrawer(
    c ? "Edit client" : "New client",
    "Clients",
    `<form id="client-form"><div id="client-photo-editor"></div><div class="fields">${input("name", "Full name", c?.name, "text", 'required maxlength="100"')}${input("phone", "Phone · optional", c?.phone, "tel")}${input("email", "Email · optional", c?.email, "email")}${input("instagram", "Instagram · optional", c?.instagram, "text", 'maxlength="250" placeholder="@username or profile URL"')}${state.preview ? "" : `<label class="wide"><span>Staff alert</span><textarea id="client-staff-alert-input" name="staffAlert" rows="3" maxlength="1000" aria-describedby="client-staff-alert-help">${esc(c?.staffAlert || "")}</textarea><small id="client-staff-alert-help" class="hint">Shown to owner and reception on this client’s appointments. Up to 500 characters.</small></label>`}<label class="wide"><span>Client note</span><textarea name="note" maxlength="2000">${esc(c?.note || "")}</textarea></label></div><div id="client-matches" class="client-matches" hidden></div>${errorBox()}</form>`,
  );
  const epoch = sessionEpoch;
  const photo = mountPhotoEditor(
    $("client-photo-editor"),
    c,
    "clients",
    esc,
    () => sessionEpoch === epoch && can("clients") && $("drawer").open,
  );
  const clientForm = $("client-form");
  const staffAlert = $("client-staff-alert-input");
  if (staffAlert)
    staffAlert.oninput = () =>
      staffAlert.setCustomValidity(
        [...staffAlert.value.trim()].length > 500
          ? "Use up to 500 characters for the staff alert."
          : "",
      );
  clientForm.clientMatches = mountClientMatches({
    form: clientForm,
    container: $("client-matches"),
    api,
    esc,
    phone: "phone",
    instagram: "instagram",
    email: "email",
    exclude: c?.id || "",
    current: () => sessionEpoch === epoch && can("clients") && $("drawer").open,
    onOpen: clientProfile,
  });
  bindForm(
    "client-form",
    async (fd, current) => {
      const data = await api("/clients" + (c ? "/" + c.id : ""), {
        method: c ? "PUT" : "POST",
        body: {
          ...Object.fromEntries(fd),
          photo: photo.payload(),
          ...(c ? { version: c.version } : {}),
        },
      });
      await showSavedClient(data.id, back, current, "Client saved.");
    },
    "Save client",
  );
  if (c) cancelToProfile(c.id, back);
}
async function clientProfile(id, back = null) {
  if (!can("clients")) return;
  const epoch = ++drawerEpoch;
  try {
    const profile = await api("/clients/" + id);
    const c = profile.client;
    if (epoch !== drawerEpoch || !can("clients")) return;
    showDrawer(
      c.name,
      "Client profile",
      `<div class="profile-top">${avatar("clients", c, esc)}<div class="profile-contact"><div class="tag-name-row"><h3>${esc(c.name)}</h3>${state.preview ? "" : '<button class="btn tag-add" id="profile-tag-add" type="button">Add tag</button>'}</div><div id="profile-staff-alert" class="appointment-client-context" aria-live="polite" hidden></div><div id="profile-tags"></div><p class="hint">${esc(c.phone || "No phone")}<br>${esc(c.email || "No email")}${c.instagram ? `<br><a href="https://www.instagram.com/${encodeURIComponent(c.instagram)}/" target="_blank" rel="noopener noreferrer">@${esc(c.instagram)}</a>` : ""}</p></div></div><h3 class="form-section">Client note</h3><p class="client-note">${esc(c.note || "No client note yet.")}</p>`,
    );
    const bookingsRoot = document.createElement("section");
    bookingsRoot.id = "client-native-bookings";
    bookingsRoot.dataset.clientId = c.id;
    $("drawer-content").append(bookingsRoot);
    const historyRoot = document.createElement("section");
    historyRoot.id = "client-imported-history";
    $("drawer-content").append(historyRoot);
    const profileEpoch = drawerEpoch,
      profileSession = sessionEpoch,
      tagRefreshScope = calendarScope();
    const isProfileCurrent = () =>
      $("drawer").open &&
      drawerEpoch === profileEpoch &&
      sessionEpoch === profileSession &&
      can("clients");
    mountClientCalendarContext({
      root: $("profile-staff-alert"),
      role: state.user.role,
      load: loadClientCalendarContext,
      isCurrent: isProfileCurrent,
    })(c.id, { staffAlert: c.staffAlert });
    mountTagEditor({
      root: $("profile-tags"),
      addButton: $("profile-tag-add"),
      prefix: "profile",
      api,
      isCurrent: isProfileCurrent,
      clientId: c.id,
      onProfileChange: () => {
        if (!calendarTagScopeCurrent(tagRefreshScope)) return;
        calendarTagRefresh = tagRefreshScope;
        if (!isProfileCurrent()) refreshCalendarAfterTagEdit();
      },
    });
    clientBookingsCleanup = mountClientBookings({
      root: bookingsRoot,
      api,
      esc,
      prettyDate,
      clock,
      statusName,
      therapistName: (id) => therapist(id)?.name || "Unknown therapist",
      roomName: (id) => room(id)?.name || "Unknown room",
      clientId: c.id,
      initialData: profile,
      isCurrent: () => bookingsRoot.isConnected && isProfileCurrent(),
      onOpen:
        can("calendar") &&
        (async (row) => {
          const booking = await latestBooking(row);
          if (!isProfileCurrent()) return;
          const reopen = () => clientProfile(c.id, back);
          appointmentDetails(booking, {
            back: reopen,
            backLabel: "Back to client",
            fromClient: true,
            afterStatus: reopen,
          });
        }),
    });
    clientHistoryCleanup = mountClientHistory({
      root: historyRoot,
      api,
      esc,
      clientId: c.id,
      canViewSource: owner(),
      isCurrent: () => historyRoot.isConnected && isProfileCurrent(),
    });
    $("drawer-footer").innerHTML =
      `${back ? '<button class="btn" id="profile-back">Back to appointment</button>' : ""}<button class="btn" id="profile-photo">Upload / change photo</button><button class="btn primary" id="profile-edit">Edit client</button>`;
    if (back)
      $("profile-back").onclick = async (event) => {
        const button = event.currentTarget;
        button.disabled = true;
        try {
          await back(isProfileCurrent);
          refreshCalendarAfterTagEdit();
        } catch (error) {
          if (isProfileCurrent()) toast(error.message);
        } finally {
          button.disabled = false;
        }
      };
    $("profile-edit").onclick = () => clientDialog(c, back);
    $("profile-photo").onclick = () => {
      const epoch = sessionEpoch;
      showDrawer(
        "Profile photo",
        c.name,
        `<form id="client-photo-form"><div id="profile-photo-editor"></div>${errorBox()}</form>`,
      );
      const photo = mountPhotoEditor(
        $("profile-photo-editor"),
        c,
        "clients",
        esc,
        () => epoch === sessionEpoch && can("clients") && $("drawer").open,
      );
      bindForm(
        "client-photo-form",
        async (_fd, current) => {
          const payload = photo.payload();
          if (payload)
            await api(`/photos/clients/${c.id}`, {
              method: "PUT",
              body: payload,
            });
          await showSavedClient(c.id, back, current, "Profile photo saved.");
        },
        "Save photo",
      );
      cancelToProfile(c.id, back);
    };
  } catch (error) {
    toast(error.message);
  }
}

const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
async function renderTeam() {
  await loadCatalogue();
  if (state.page !== "team") return;
  // Reception changes only the working hours, when the owner allows it.
  const edit = owner(),
    columns = state.catalogue.therapists.filter(({ active }) => active);
  $("page-content").innerHTML =
    `<div class="toolbar"><p class="hint">${edit ? "Profiles, working hours and time off." : "Working hours and days off. The owner changes the rest."}</p>${edit ? `<button class="btn" id="team-history">Set up from history</button>${columns.length > 1 ? '<button class="btn" id="team-order">Order in calendar</button>' : ""}<button class="btn primary" id="team-add">+ Team member</button>` : ""}</div><div class="cards">${
      state.catalogue.therapists
        .filter((t) => edit || t.active)
        .map(
          (t) =>
            `<article class="team-card"><header>${avatar("therapists", t, esc)}<div><h3>${esc(t.name)}</h3><small>${t.active ? "Active" : "Inactive"}</small></div></header><p>${esc(t.fullName || "Therapist")}<br>Days off: ${
              t.weekly
                .map((d, i) => (d.enabled ? "" : weekdays[i]))
                .filter(Boolean)
                .join(", ") || "None set"
            }${timeOffLine(nextTimeOff(t.timeOff, today()))}${t.bonus ? `<br>Bonus: <span data-team-bonus="${esc(t.id)}">${esc(bonusRateText(t.bonus, money))}</span>` : ""}</p><button class="btn" data-team="${esc(t.id)}">${edit ? "Edit team member" : "Change working hours"}</button></article>`,
        )
        .join("") ||
      `<div class="empty"><h2>Your team starts here</h2><p>${edit ? "Add therapist profiles before booking." : "Ask the owner to add therapist profiles."}</p></div>`
    }</div>`;
  const open = edit ? teamDialog : workingHoursDialog;
  document
    .querySelectorAll("[data-team]")
    .forEach((b) => (b.onclick = () => open(therapist(b.dataset.team))));
  if (!edit) return;
  $("team-history").onclick = () => setPage("history-salon");
  $("team-add").onclick = () => teamDialog();
  if ($("team-order"))
    $("team-order").onclick = () => therapistOrderDialog(columns);
}
function therapistOrderDialog(therapists) {
  showDrawer(
    "Order in calendar",
    "Team",
    `<form id="order-form"><p class="hint">The number is the place in the calendar, counted from the left. Choose another number and the others make room.</p><div id="therapist-order"></div><p class="hint">A booking that starts from a room is offered to the first free therapist in this order.</p>${errorBox()}</form>`,
  );
  const order = mountTherapistOrder($("therapist-order"), therapists, esc);
  bindForm(
    "order-form",
    async (_, current) => {
      await api("/therapist-order", {
        method: "PUT",
        body: { order: order() },
      });
      await closeSavedForm(renderTeam, current, "Order in the calendar saved.");
    },
    "Save order",
  );
}
const weeklyHoursFields = (week) =>
  `<h3 class="form-section">Weekly working hours</h3>${[1, 2, 3, 4, 5, 6, 0].map((d) => `<div class="weekly-row"><label><input type="checkbox" name="day-${d}" ${week[d].enabled ? "checked" : ""}>${weekdays[d]}</label><input name="start-${d}" type="time" value="${clock(week[d].start)}" step="300" required aria-label="Start on day ${d}"><span>–</span><input name="end-${d}" type="time" value="${clock(week[d].end)}" step="300" required aria-label="End on day ${d}"></div>`).join("")}`;
const timeOffFields = `<h3 class="form-section">Time off</h3><div id="time-off"></div><p class="hint">Bookings on a day off, or outside the working hours, have to be moved first.</p>`,
  timeOffLine = (text) => (text ? `<br>${esc(text)}` : "");
const readWorkingHours = (fd) => ({
  weekly: weekdays.map((_, d) => ({
    enabled: fd.has("day-" + d),
    start: minutes(fd.get("start-" + d)),
    end: minutes(fd.get("end-" + d)),
  })),
  timeOff: fd.get("timeOff").split(/\s+/).filter(Boolean),
});
function workingHoursDialog(t) {
  showDrawer(
    t.name,
    "Working hours",
    `<form id="hours-form">${weeklyHoursFields(t.weekly)}${timeOffFields}${errorBox()}</form>`,
  );
  mountTimeOff($("time-off"), t.timeOff, { today: today() });
  bindForm(
    "hours-form",
    async (fd, current) => {
      await api("/therapists/" + t.id, {
        method: "PUT",
        body: { ...readWorkingHours(fd), version: t.version },
      });
      await closeSavedForm(renderTeam, current, "Working hours saved.");
    },
    "Save working hours",
  );
}
function teamDialog(t = null) {
  const week =
    t?.weekly ||
    Array.from({ length: 7 }, () => ({ enabled: true, start: 600, end: 1320 }));
  showDrawer(
    t ? "Edit team member" : "New team member",
    "Team",
    `<form id="team-form"><div id="team-photo-editor"></div><div class="fields">${input("name", "Display name", t?.name, "text", 'required maxlength="70"')}${input("fullName", "Full name", t?.fullName)}${input("phone", "Phone", t?.phone, "tel")}${input("email", "Contact email (optional)", t?.email, "email")}<label class="wide"><span>Owner note</span><textarea name="note" maxlength="2000">${esc(t?.note || "")}</textarea></label></div><label class="check"><input name="active" type="checkbox" ${t?.active !== false ? "checked" : ""}>Active therapist</label>${weeklyHoursFields(week)}${t ? "" : `<h3 class="form-section">Bonus</h3>${bonusFieldsHTML()}<p class="hint">Earned bonuses appear in Reports. You can change the bonus later, from any date.</p>`}${timeOffFields}${errorBox()}</form><div id="team-bonus"></div><div id="team-access"></div>`,
  );
  mountTimeOff($("time-off"), t?.timeOff, { today: today() });
  const epoch = sessionEpoch,
    opening = drawerEpoch,
    isCurrent = () =>
      epoch === sessionEpoch &&
      opening === drawerEpoch &&
      owner() &&
      $("drawer").open;
  const bonus =
    t &&
    mountTeamBonus({
      root: $("team-bonus"),
      api,
      esc,
      money,
      profile: t,
      today,
      isCurrent,
      onSaved: () => {
        document.querySelector(
          `[data-team-bonus="${CSS.escape(t.id)}"]`,
        ).textContent = bonusRateText(t.bonus, money);
      },
    });
  if (t) {
    accountAccess = mountAccountAccess({
      root: $("team-access"),
      api,
      esc,
      profile: t,
      ownerId: state.user.id,
      isCurrent,
      onPreview: startAccountPreview,
    });
  } else {
    mountBonusFields($("team-form"));
    $("team-access").innerHTML =
      '<section class="account-access"><h3 class="form-section">Access &amp; permissions</h3><p class="hint">Save this team member before setting account access.</p></section>';
  }
  const photo = mountPhotoEditor(
    $("team-photo-editor"),
    t,
    "therapists",
    esc,
    () => epoch === sessionEpoch && owner() && $("drawer").open,
  );
  bindForm(
    "team-form",
    async (fd, current) => {
      if (accountAccess?.isBusy())
        throw new Error("Wait for account access to finish saving.");
      if (accountAccess?.hasUnsavedChanges())
        throw new Error(
          "Save or discard access changes before saving team details.",
        );
      if (bonus?.isBusy())
        throw new Error("Wait for the bonus to finish saving.");
      if (bonus?.hasUnsavedChanges())
        throw new Error(
          "Save or cancel the bonus change before saving team details.",
        );
      const body = {
        photo: photo.payload(),
        name: fd.get("name"),
        fullName: fd.get("fullName"),
        phone: fd.get("phone"),
        email: fd.get("email"),
        note: fd.get("note"),
        active: fd.has("active"),
        ...(t ? {} : { bonus: readBonusFields(fd) }),
        ...readWorkingHours(fd),
        ...(t ? { version: t.version } : {}),
      };
      await api("/therapists" + (t ? "/" + t.id : ""), {
        method: t ? "PUT" : "POST",
        body,
      });
      await closeSavedForm(renderTeam, current, "Team member saved.");
    },
    "Save team member",
  );
}
async function renderServices() {
  await loadCatalogue();
  if (state.page !== "services") return;
  // Reception reads the price list and edits it only when the owner allows it.
  const edit = can("treatments"),
    services = state.catalogue.services.filter((s) => edit || s.active);
  $("page-content").innerHTML =
    `<div class="toolbar"><p class="hint">${edit ? "Each duration and price is a treatment variant." : "Current treatments with their duration and price. The owner changes this list."}</p>${owner() ? '<button class="btn" id="service-history">Set up from history</button>' : ""}${edit ? '<button class="btn primary" id="service-add">+ Treatment</button>' : ""}</div>${
      services.length || edit
        ? `<div class="table-wrap"><table class="list-table${edit ? "" : " is-read-only"}"><thead><tr><th>Treatment</th><th>Duration</th><th>Price</th>${edit ? "<th>Status</th><th></th>" : ""}</tr></thead><tbody>${services.map((s) => `<tr><td><span style="color:${esc(s.color)}">●</span> ${esc(s.name)}</td><td>${s.duration} min</td><td>${money(s.priceCents)}</td>${edit ? `<td>${s.active ? "Active" : "Archived"}</td><td><button class="btn" data-service="${esc(s.id)}">Edit</button></td>` : ""}</tr>`).join("")}</tbody></table></div>`
        : '<div class="empty"><h3>No treatments yet</h3><p>Ask the owner to add treatments with their prices.</p></div>'
    }`;
  if (!edit) return;
  if (owner()) $("service-history").onclick = () => setPage("history-salon");
  $("service-add").onclick = () => serviceDialog();
  document
    .querySelectorAll("[data-service]")
    .forEach(
      (b) => (b.onclick = () => serviceDialog(service(b.dataset.service))),
    );
  tapRows($("page-content"));
}
function serviceDialog(s = null) {
  const colours = (state.catalogue.treatmentColours || []).filter((c) =>
    /^#[0-9a-f]{6}$/i.test(c.color),
  );
  const colourOptions = colours.length
    ? `<fieldset class="treatment-colour-options"><legend>Suggested colours</legend><div class="treatment-colour-swatches">${colours.map((c) => `<button type="button" class="treatment-colour-swatch" data-treatment-colour="${esc(c.color)}" style="--service:${esc(c.color)}" aria-label="Use ${esc(c.label)} colour" aria-pressed="false"><i aria-hidden="true"></i>${esc(c.label)}</button>`).join("")}</div><div class="treatment-colour-preview" id="treatment-colour-preview"><small>Calendar preview</small><strong></strong></div></fieldset>`
    : "";
  showDrawer(
    s ? "Edit treatment" : "New treatment",
    "Treatment catalogue",
    `<form id="service-form"><div class="fields">${input("name", "Treatment name", s?.name, "text", 'required maxlength="120"')}${input("duration", "Duration (minutes)", s?.duration || 60, "number", 'min="5" max="720" step="5" required')}${input("price", "Price (RSD)", s ? (s.priceCents / 100).toFixed(2) : "", "number", 'min="0" step="0.01" required')}${input("color", "Calendar colour", s?.color || colours[0]?.color || "#2e87a0", "color")}</div>${colourOptions}<label class="check"><input name="active" type="checkbox" ${s?.active !== false ? "checked" : ""}>Active treatment</label><p class="hint">Existing appointments keep their recorded treatment name and price.</p>${errorBox()}</form>`,
  );
  const form = $("service-form"),
    colour = form.elements.color,
    preview = $("treatment-colour-preview");
  const syncColourPreview = () => {
    form.querySelectorAll("[data-treatment-colour]").forEach((button) => {
      button.setAttribute(
        "aria-pressed",
        String(button.dataset.treatmentColour === colour.value.toLowerCase()),
      );
    });
    if (preview) {
      preview.style.setProperty(
        "--service",
        calendarTreatmentColour(colour.value),
      );
      preview.querySelector("strong").textContent =
        `${form.elements.name.value || "Treatment"} · ${form.elements.duration.value || 60} min`;
    }
  };
  form.querySelectorAll("[data-treatment-colour]").forEach((button) => {
    button.onclick = () => {
      colour.value = button.dataset.treatmentColour;
      syncColourPreview();
    };
  });
  form.addEventListener("input", syncColourPreview);
  syncColourPreview();
  bindForm(
    "service-form",
    async (fd, current) => {
      await api("/services" + (s ? "/" + s.id : ""), {
        method: s ? "PUT" : "POST",
        body: {
          name: fd.get("name"),
          duration: Number(fd.get("duration")),
          priceCents: Math.round(Number(fd.get("price")) * 100),
          color: fd.get("color"),
          active: fd.has("active"),
          ...(s ? { version: s.version } : {}),
        },
      });
      await closeSavedForm(renderServices, current, "Treatment saved.");
    },
    "Save treatment",
  );
}
async function renderUsers() {
  const [{ users }, { permissions }] = await Promise.all([
    api("/users"),
    api("/permissions"),
  ]);
  if (state.page !== "users") return;
  $("page-content").innerHTML =
    `<div class="toolbar"><p class="hint">Use a username or email to sign in. Team access can also be edited in Team.</p><button class="btn primary" id="user-add">+ Account</button></div><div class="table-wrap"><table class="list-table"><thead><tr><th>Name</th><th>Email or username</th><th>Role</th><th>Access</th><th></th></tr></thead><tbody>${users.map((u) => `<tr><td>${esc(u.name)}${u.id === state.user.id ? ' <small class="hint">Your account</small>' : ""}</td><td class="contact">${esc(u.login || u.email)}</td><td>${esc(accountRole(u))}</td><td>${u.active ? "Enabled" : "No access"}</td><td><button class="btn" data-user-edit="${esc(u.id)}">Edit access</button></td></tr>`).join("")}</tbody></table></div>${permissionSetsHTML(permissions, esc)}`;
  $("user-add").onclick = () => userDialog();
  document.querySelectorAll("[data-user-edit]").forEach((button) => {
    button.onclick = () => userDialog(button.dataset.userEdit);
  });
  $("permission-add").onclick = () => permissionDialog();
  document.querySelectorAll("[data-permission]").forEach((button) => {
    button.onclick = () =>
      permissionDialog(
        permissions.find(({ id }) => id === button.dataset.permission),
      );
  });
  tapRows($("page-content"));
}
function permissionDialog(item = null) {
  showDrawer(
    item ? "Edit permission" : "New permission",
    "Accounts",
    permissionFormHTML(item, { esc, errorField: errorBox() }),
  );
  const values = mountPermissionForm($("permission-form")),
    path = "/permissions" + (item ? "/" + encodeURIComponent(item.id) : "");
  bindForm(
    "permission-form",
    async (_fd, current) => {
      await api(path, {
        method: item ? "PUT" : "POST",
        body: { ...values(), ...(item && { version: item.version }) },
      });
      await closeSavedForm(renderUsers, current, "Permission saved.");
    },
    "Save permission",
  );
  if (!item) return;
  const epoch = drawerEpoch,
    current = () => $("drawer").open && drawerEpoch === epoch;
  $("permission-delete").onclick = async (event) => {
    const button = event.currentTarget;
    if (!confirm(`Delete the permission “${item.name}”?`)) return;
    button.disabled = $("form-save").disabled = true;
    try {
      await api(path, { method: "DELETE", body: { version: item.version } });
      await closeSavedForm(renderUsers, current, "Permission deleted.");
    } catch (error) {
      if (!current()) return;
      button.disabled = $("form-save").disabled = false;
      formError(error);
    }
  };
}
function userDialog(accountId = null) {
  showDrawer(
    accountId ? "Edit account" : "New account",
    "Access management",
    '<div id="team-access"></div>',
  );
  const epoch = sessionEpoch,
    opening = drawerEpoch;
  accountAccess = mountAccountAccess({
    root: $("team-access"),
    api,
    esc,
    accountId,
    profiles: state.catalogue.therapists,
    ownerId: state.user.id,
    isCurrent: () =>
      epoch === sessionEpoch &&
      opening === drawerEpoch &&
      owner() &&
      $("drawer").open,
    onPreview: startAccountPreview,
    onSaved: () => (state.page === "users" ? renderUsers() : undefined),
  });
  $("drawer-footer").innerHTML =
    '<button type="button" class="btn" id="access-close">Close</button>';
  $("access-close").onclick = closeDrawer;
}
function passwordDialog(required = false) {
  if (state.preview) return;
  showDrawer(
    "Change password",
    required ? "First sign-in" : "Your account",
    `<form id="password-form"><div class="fields"><div class="password-field wide"><label><span>Current password</span><input name="currentPassword" type="password" autocomplete="current-password" required maxlength="128"></label></div><div class="password-field wide"><label><span>New password · at least 12 characters</span><input name="newPassword" type="password" autocomplete="new-password" required minlength="12" maxlength="128"></label></div><div class="password-field wide"><label><span>Repeat new password</span><input name="repeat" type="password" autocomplete="new-password" required minlength="12" maxlength="128"></label></div></div>${errorBox()}</form>`,
  );
  addPasswordEyes($("password-form"));
  bindForm(
    "password-form",
    async (fd) => {
      if (fd.get("newPassword") !== fd.get("repeat"))
        throw new Error("The new passwords do not match.");
      await api("/password", { method: "POST", body: Object.fromEntries(fd) });
      signOutView();
      toast("Password updated. Sign in with your new password.");
    },
    "Update password",
  );
}
$("drawer-close").onclick = closeDrawer;
$("drawer").addEventListener("cancel", (event) => {
  event.preventDefault();
  closeDrawer();
});
addPasswordEyes($("login-form"));
$("login-form").onsubmit = async (event) => {
  event.preventDefault();
  const form = event.currentTarget,
    button = form.querySelector('[type="submit"]');
  button.disabled = true;
  $("login-error").hidden = true;
  cancelSessionRefresh();
  try {
    const session = await api("/login", {
      method: "POST",
      body: Object.fromEntries(new FormData(form)),
    });
    form.reset();
    if (!restoreOpenForm(session) && !openNewVersion({ atOnce: true }))
      await enterApp(session);
  } catch (error) {
    signInNotice(error.message);
  } finally {
    button.disabled = false;
  }
};
async function signOut() {
  if (signingOut) return;
  signingOut = true;
  cancelSessionRefresh();
  try {
    await api("/logout", { method: "POST" });
    signOutView();
  } catch (error) {
    if ($("drawer").open && $("form-error")) formError(error);
    else showAppError(error);
  } finally {
    signingOut = false;
  }
}
$("preview-return").onclick = returnToOwner;
$("sign-out").onclick = signOut;
$("change-password").onclick = () => passwordDialog();
$("mobile-more").onclick = mobileMenu;
$("mobile-add").onclick = mobileAddMenu;
document.addEventListener("click", (event) => {
  const button = event.target.closest?.("[data-mobile-page]");
  if (button && state.user && leaveCart())
    void setPage(button.dataset.mobilePage);
});
window.addEventListener("resize", scheduleCalendarLayoutSync);
for (const eventName of ["pointerup", "pointercancel"])
  document.addEventListener(eventName, () => {
    if (calendarLayoutPending) scheduleCalendarLayoutSync();
  });
mobileCalendarMedia.addEventListener("change", scheduleCalendarLayoutSync);
document
  .querySelectorAll("nav [data-page]")
  .forEach((b) => (b.onclick = () => leaveCart() && setPage(b.dataset.page)));
$("page-tabs").onclick = (event) => {
  const tab = event.target.closest("a");
  if (!tab || event.metaKey || event.ctrlKey || event.shiftKey) return;
  // The address of the open tab is no news for the browser: start it afresh.
  if (tab.hash !== location.hash) return;
  event.preventDefault();
  if (leaveCart()) restorePageLocation().catch(showAppError);
};
window.addEventListener("focus", () => {
  if (state.user) void refreshSessionContext();
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && state.user) void refreshSessionContext();
});
setInterval(updateClock, 15000);
// Links and the Back button work while the first page is still loading.
window.addEventListener("hashchange", () => {
  if (!leaveCart()) return writeAddress();
  void restorePageLocation().catch(showAppError);
});
window.addEventListener("beforeunload", (event) => {
  if (filledCart()) event.preventDefault();
});
keepPlace();
const firstSession = api("/session");
await firstSession.catch(() => {});
if (!openNewVersion({ atOnce: true }))
  try {
    await enterApp(await firstSession);
  } catch (error) {
    signOutView();
    if (error.unanswered) openingNotice();
    else if (error.status !== 401) signInNotice(error.message);
  } finally {
    dropFirstAnswers();
  }
