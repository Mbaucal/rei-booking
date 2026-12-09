export const canViewClientCalendarContext = (role) =>
  role === "owner" || role === "reception";

const escape = (value) =>
  value.replace(
    /[&<>"']/gu,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );

export function clientCalendarContextHTML(data, role) {
  if (!canViewClientCalendarContext(role)) return "";
  const alert =
    typeof data?.staffAlert === "string" ? data.staffAlert.trim() : "";
  const count = data?.noShowCount;
  const history =
    Number.isSafeInteger(count) && count > 0
      ? `<p class="client-no-show-count">${count} ${count === 1 ? "no-show" : "no-shows"}</p>`
      : "";
  return `${history}${alert ? `<aside class="client-staff-alert" role="note" aria-label="Staff alert"><strong><span aria-hidden="true">!</span> Staff alert</strong><p>${escape(alert)}</p></aside>` : ""}`;
}

// A selected client can change while a request is outstanding. Return only
// the matching response to the current, connected operator view.
export function mountClientCalendarContext({ root, role, load, isCurrent }) {
  let selected = null,
    fallback = null,
    version = 0;
  const current = (request) =>
    request === version && root.isConnected && isCurrent();
  function render(data) {
    root.innerHTML = clientCalendarContextHTML(data, role);
    root.hidden = !root.firstElementChild;
  }

  async function refresh() {
    const request = ++version;
    render(fallback);
    if (!selected || !canViewClientCalendarContext(role) || !current(request))
      return;
    try {
      const data = await load(selected);
      if (!current(request)) return;
      render(data);
    } catch {
      if (!current(request)) return;
      root.insertAdjacentHTML(
        "beforeend",
        '<div class="client-context-retry"><p class="hint">Staff details could not be loaded.</p><button type="button" class="btn">Retry staff details</button></div>',
      );
      root.hidden = false;
      root.querySelector("button").onclick = () => void refresh();
    }
  }

  root.closest("form")?.addEventListener("formrestored", () => {
    if (selected) void refresh();
  });
  return (clientId, initialContext = null) => {
    if (clientId === selected) return;
    selected = clientId;
    fallback = initialContext;
    void refresh();
  };
}
