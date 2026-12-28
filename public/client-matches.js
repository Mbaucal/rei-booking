/**
 * How an account with “Starred only” comes to a client it does not see yet. The
 * form where a contact is typed is not open to each of them.
 */
export const closedClientsHint = (choice) =>
  `Only clients who have something with a star are listed. ${
    choice
      ? `For anyone else, ${choice} and type their full phone, email or Instagram.`
      : "Ask the owner about anyone else."
  }`;
/** The same for a form that has no place of its own for a contact. */
export const closedClientsHintBeside = (can) =>
  closedClientsHint(can("clients") && "first choose “+ New client” in Clients");

// Identical contact identities are resolved by staff, never merged implicitly.
export function mountClientMatches({
  form,
  container,
  api,
  esc,
  phone,
  instagram,
  email,
  exclude = "",
  current,
  onUse,
  onOpen,
}) {
  let sequence = 0,
    timer;
  const valid = () => form.isConnected && current();
  // Only what is complete enough to belong to one person.
  const typed = () => {
    const value = (name) => form.querySelector(`[name="${name}"]`)?.value || "",
      p = value(phone),
      i = value(instagram),
      e = value(email);
    return {
      ...(p.normalize("NFKC").replace(/\D/g, "").length >= 7 && { phone: p }),
      ...(i.trim() && { instagram: i }),
      ...(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && { email: e }),
    };
  };
  // One of whom the account sees nothing yet opens by the contact typed here.
  const choose = (matches, next) => async (event) => {
    const button = event.currentTarget,
      match = matches.find((c) => c.id === button.dataset.client),
      own = sequence;
    if (!match.closed) return next(match);
    button.disabled = true;
    try {
      const { client } = await api(
        `/clients/${encodeURIComponent(match.id)}/open`,
        { method: "POST", body: typed() },
      );
      if (own === sequence && valid()) next(client);
    } catch (error) {
      if (!button.isConnected) return;
      button.disabled = false;
      const message = container.querySelector("[role=alert]");
      message.textContent = error.message;
      message.hidden = false;
    }
  };
  const show = (matches) => {
    if (!valid()) return;
    const button = (label, kind, id) =>
      `<button type="button" class="btn${kind === "use" ? " primary" : ""}" data-${kind}-client data-client="${esc(id)}">${label}</button>`;
    container.hidden = !matches.length;
    container.innerHTML = matches.length
      ? `<strong>Client already exists</strong>${matches
          .map(
            (c) =>
              `<div class="client-match"><p><strong>${esc(c.name)}</strong><br>${[
                esc(c.phone || ""),
                c.instagram && `@${esc(c.instagram)}`,
              ]
                .filter(Boolean)
                .join(
                  " · ",
                )}<br><small>Matching: ${esc((c.matchedOn || []).join(", ") || "contact details")}</small></p>${onUse ? button("Use this client", "use", c.id) : ""}${onOpen ? button("Open profile", "open", c.id) : ""}</div>`,
          )
          .join("")}<p class="error" role="alert" hidden></p>`
      : "";
    for (const b of container.querySelectorAll("[data-use-client]"))
      b.onclick = choose(matches, onUse);
    for (const b of container.querySelectorAll("[data-open-client]"))
      b.onclick = choose(matches, ({ id }) => onOpen(id));
  };
  const check = async () => {
    const own = ++sequence,
      params = new URLSearchParams({ exclude, ...typed() });
    if (params.size === 1) {
      show([]);
      return;
    }
    try {
      const data = await api("/clients/matches?" + params);
      if (own === sequence && valid()) show(data.matches);
    } catch (error) {
      if (own === sequence && valid()) {
        show([]);
        if (error.status !== 400) {
          container.hidden = false;
          container.textContent =
            "Contact check is temporarily unavailable. Saving will check for duplicates again.";
        }
      }
    }
  };
  for (const name of [phone, instagram, email]) {
    const el = form.querySelector(`[name="${name}"]`);
    if (el)
      el.addEventListener("input", () => {
        sequence++;
        show([]);
        clearTimeout(timer);
        timer = setTimeout(check, 350);
      });
  }
  return { show, check };
}
