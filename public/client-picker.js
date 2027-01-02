import { typingPause } from "./ask-again.js";
import { avatar } from "./photos.js";

// The server lists no more of them.
const MOST = 100;
/** What tells clients of one name apart: first of all the phone. */
export const clientContact = ({ phone, instagram, email }) =>
  [phone, instagram && `@${instagram}`, email].filter(Boolean).join(" · ");

/**
 * Finds a client the same way in every form. A list with photos, names and
 * contacts opens under the field while someone types, over the form, so nothing
 * moves. The chosen client then stands in place of the field. With `keep` off
 * the field only hands each client on and stays ready for the next one.
 */
export function mountClientPicker(
  root,
  {
    id,
    name = "",
    label = "Find a client",
    hint = "",
    // Takes the place of the hint once the list closes with nobody chosen.
    unfinished = hint,
    none = "No clients found.",
    client = null,
    keep = true,
    api,
    esc,
    isCurrent = () => true,
    allowed = () => true,
    onChange = () => {},
  },
) {
  root.classList.add("client-picker");
  root.innerHTML = `${name ? `<input type="hidden" name="${esc(name)}" id="${esc(id)}">` : ""}
<div class="client-picker-find"><div class="client-picker-field">
  <label><span>${esc(label)}</span><input id="${esc(id)}-search" type="search" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="${esc(id)}-results" aria-describedby="${esc(id)}-hint" autocomplete="off" autocorrect="off" spellcheck="false" maxlength="100" placeholder="Name, phone, email or Instagram"></label>
  <div class="client-picker-list" hidden><div class="client-picker-scroll"><div id="${esc(id)}-results" role="listbox" aria-label="Clients"></div><p class="hint" role="status"></p></div></div>
</div><p class="hint" id="${esc(id)}-hint" role="status"></p></div>
<div class="client-picker-chosen" hidden><span class="client-picker-label">Selected client</span>
  <div class="client-picker-card" id="${esc(id)}-chosen" role="group" aria-label="Selected client" tabindex="-1"><span class="client-picker-client"></span><button type="button" class="client-picker-remove" aria-label="Remove client" title="Remove client">×</button></div>
</div>`;
  const $ = (selector) => root.querySelector(selector),
    field = name ? $("input[type=hidden]") : null,
    search = $("[role=combobox]"),
    list = $(".client-picker-list"),
    box = list.firstElementChild,
    results = $("[role=listbox]"),
    status = list.querySelector(".hint"),
    below = $(`.client-picker-find > .hint`),
    chosen = $(".client-picker-chosen"),
    card = $(".client-picker-card"),
    remove = $(".client-picker-remove");
  let selected = null,
    shown = [],
    // The text the shown clients were found for.
    shownFor = "",
    active = -1,
    // Why there is no list for the typed text.
    notice = "",
    sequence = 0,
    asking = false;

  const clientHTML = (person) => {
    // A saved form knows the name before it has read the rest.
    const contact =
      person.phone === undefined
        ? person.contact || "\u00a0"
        : clientContact(person) || "No contact details";
    return `${avatar("clients", person, esc)}<span class="client-picker-text"><strong>${esc(person.name)}</strong><span>${esc(contact)}</span></span>`;
  };
  function drawHint() {
    const left = list.hidden && !search.disabled && !!search.value.trim();
    // A field that is switched off says nothing, but what follows stays in place.
    below.textContent =
      search.disabled && hint ? "\u00a0" : left ? notice || unfinished : hint;
    below.hidden = !below.textContent;
    below.classList.toggle("is-unfinished", left && below.textContent !== hint);
  }
  function draw() {
    if (field) field.value = selected?.id ?? "";
    $(".client-picker-find").hidden = !!selected;
    chosen.hidden = !selected;
    $(".client-picker-client").innerHTML = selected ? clientHTML(selected) : "";
    drawHint();
  }

  // The list takes the room down to the edge of the form, or to the keyboard of
  // a phone. Where that is too little, the field first moves up to the top edge.
  function fit() {
    if (list.hidden) return;
    const field = list.parentElement.getBoundingClientRect(),
      view = window.visualViewport,
      content = root.closest(".drawer-content"),
      form = content?.getBoundingClientRect(),
      // On a page of its own the buttons of a phone lie over the bottom edge.
      bar = content
        ? null
        : document.getElementById("mobile-navigation")?.getBoundingClientRect(),
      top = Math.max(form?.top ?? 0, view?.offsetTop ?? 0) + 12,
      end = Math.min(
        form?.bottom ?? Infinity,
        bar?.height ? bar.top : Infinity,
        view ? view.offsetTop + view.height : window.innerHeight,
      ),
      room = end - field.bottom - 18,
      way = room < 260 ? Math.max(field.top - top, 0) : 0;
    // The height comes first: a form that ends here moves only as far as the
    // list below its last line reaches.
    box.style.maxHeight = `${Math.round(Math.min(Math.max(room + way, 150), 400))}px`;
    if (way) (content ?? window).scrollBy(0, way);
  }
  // A press or a step to anything else ends the search.
  const leave = ({ target }) => {
    if (!root.contains(target)) close();
  };
  function close() {
    sequence++;
    asking = false;
    list.hidden = true;
    activate(-1);
    search.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", leave, true);
    document.removeEventListener("focusin", leave, true);
    window.visualViewport?.removeEventListener("resize", fit);
    drawHint();
  }
  // Without a match the list stays away from what follows, where a new client is
  // created, and the line under the field says so.
  function show(clients, message, text) {
    shown = clients;
    shownFor = text;
    notice = clients.length ? "" : message;
    results.innerHTML = clients
      .map(
        (person, index) =>
          `<button type="button" role="option" id="${esc(id)}-option-${index}" aria-selected="false" tabindex="-1" data-client-option="${esc(person.id)}">${clientHTML(person)}</button>`,
      )
      .join("");
    status.textContent = message;
    status.hidden = !message;
    list.hidden = !clients.length;
    box.scrollTop = 0;
    activate(-1);
    search.setAttribute("aria-expanded", String(!list.hidden));
    drawHint();
    fit();
  }
  // With the event of a letter it waits for the next one, without it asks at once.
  async function find(typed) {
    const text = search.value.trim(),
      own = ++sequence;
    if (!text) {
      close();
      return;
    }
    asking = true;
    // A mark made in the list of the earlier text must not choose from it.
    activate(-1);
    document.addEventListener("pointerdown", leave, true);
    document.addEventListener("focusin", leave, true);
    window.visualViewport?.addEventListener("resize", fit);
    try {
      if (typed) await typingPause();
      if (own !== sequence || !isCurrent()) return;
      const { clients } = await api("/clients?q=" + encodeURIComponent(text));
      if (own !== sequence || !isCurrent()) return;
      const open = clients.filter(allowed);
      show(
        open,
        !open.length
          ? none
          : clients.length < MOST
            ? ""
            : `Only the first ${MOST} are listed. Add a surname or a part of the phone number.`,
        text,
      );
    } catch (error) {
      if (own === sequence && isCurrent()) show([], error.message, text);
    } finally {
      if (own === sequence) asking = false;
    }
  }
  // Brings a closed list back, unless its answer is already on the way.
  function reopen() {
    if (!asking) void find();
  }
  function activate(index) {
    results.children[active]?.setAttribute("aria-selected", "false");
    active = index;
    const option = results.children[index];
    if (!option) {
      search.removeAttribute("aria-activedescendant");
      return;
    }
    option.setAttribute("aria-selected", "true");
    option.scrollIntoView({ block: "nearest" });
    search.setAttribute("aria-activedescendant", option.id);
  }
  function set(person) {
    close();
    selected = person;
    search.value = "";
    draw();
    field?.dispatchEvent(new Event("change", { bubbles: true }));
    onChange(person);
  }
  function pick(person) {
    if (!person || !allowed(person)) return;
    if (keep) {
      set(person);
      card.focus({ preventScroll: true });
      return;
    }
    search.value = "";
    close();
    onChange(person);
    search.focus({ preventScroll: true });
  }

  search.oninput = find;
  search.onclick = () => {
    if (list.hidden) reopen();
  };
  search.onkeydown = (event) => {
    if (event.isComposing) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step) {
      event.preventDefault();
      if (list.hidden) reopen();
      else if (shown.length)
        activate(
          active < 0 && step < 0
            ? shown.length - 1
            : (active + step + shown.length) % shown.length,
        );
    } else if (event.key === "Enter") {
      // Enter chooses a client. It must not save the form with nobody chosen.
      event.preventDefault();
      const only =
        shown.length === 1 && shownFor === search.value.trim()
          ? shown[0]
          : null;
      if (list.hidden) reopen();
      else if (shown[active] || only) pick(shown[active] || only);
      // The keyboard of a phone makes room for the list.
      else if (window.matchMedia("(pointer: coarse)").matches) search.blur();
    } else if (event.key === "Escape" && !list.hidden) {
      // Only the list closes, the form around it stays.
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  };
  // A press with the mouse leaves the cursor in the field.
  results.onmousedown = (event) => event.preventDefault();
  results.onclick = ({ target }) => {
    const option = target.closest("[data-client-option]");
    if (option)
      pick(shown.find(({ id }) => id === option.dataset.clientOption));
  };
  remove.onclick = () => {
    set(null);
    search.focus({ preventScroll: true });
  };
  root.closest("form")?.addEventListener("formrestored", close);
  selected = client;
  draw();

  return {
    get client() {
      return selected;
    },
    set,
    /** Details of the chosen client that were read later. Nothing is chosen anew. */
    fill(person) {
      if (!selected || selected.id !== person.id) return;
      selected = person;
      draw();
    },
    set disabled(value) {
      root.classList.toggle("is-disabled", value);
      for (const control of [field, search, remove])
        if (control) control.disabled = value;
      close();
    },
  };
}
