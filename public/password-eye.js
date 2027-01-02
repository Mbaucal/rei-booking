const icon = (crossedOut) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M2.5 12C4.3 8.2 7.8 5.7 12 5.7s7.7 2.5 9.5 6.3c-1.8 3.8-5.3 6.3-9.5 6.3S4.3 15.8 2.5 12Z"/><circle cx="12" cy="12" r="2.9"/>${crossedOut ? '<path d="m4.6 19.4 14.8-14.8" stroke="var(--panel)" stroke-width="4.4"/><path d="m4.6 19.4 14.8-14.8"/>' : ""}</svg>`;

/**
 * Puts an eye at the end of every `.password-field` of a form. It shows what was
 * typed, until it is pressed again or the form is sent.
 */
export function addPasswordEyes(form) {
  const fields = [];
  for (const field of form.querySelectorAll(".password-field")) {
    const input = field.querySelector("input"),
      eye = document.createElement("button");
    if (input.disabled) continue;
    const show = (shown) => {
      input.type = shown ? "text" : "password";
      eye.innerHTML = icon(shown);
      eye.title = shown ? "Hide password" : "Show password";
      eye.setAttribute("aria-label", eye.title);
    };
    // While it can be read, no phone may correct it and no browser may check it.
    input.autocapitalize = "none";
    input.setAttribute("autocorrect", "off");
    input.spellcheck = false;
    eye.type = "button";
    eye.className = "password-eye";
    // The field keeps the cursor, and a phone its keyboard.
    eye.addEventListener("mousedown", (event) => event.preventDefault());
    eye.addEventListener("click", () => show(input.type === "password"));
    show(false);
    field.append(eye);
    fields.push(show);
  }
  // Sent as a password, it is never kept among the texts a browser suggests.
  for (const event of ["submit", "reset"])
    form.addEventListener(event, () => fields.forEach((show) => show(false)));
}
