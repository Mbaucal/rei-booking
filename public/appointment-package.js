export const appointmentPaymentFields = `
  <label class="wide"><span>Payment</span><select name="paymentMethod" id="booking-payment-method">
    <option value="">Not recorded</option><option value="cash">Cash</option><option value="package">Package</option>
  </select></label>
  <div class="fields booking-section-fields wide" id="booking-package-fields" hidden>
    <label class="wide"><span>Massage package</span><select name="packageId" id="booking-package" aria-describedby="booking-package-status booking-package-error"></select></label>
    <p class="hint wide" id="booking-package-status" role="status"></p>
    <p class="error wide" id="booking-package-error" role="alert" hidden></p>
    <button class="btn" id="booking-package-retry" type="button" hidden>Retry packages</button>
  </div>`;

export function mountAppointmentPayment({ form, existing, api, isCurrent }) {
  const fields = form.querySelector("#booking-package-fields"),
    status = form.querySelector("#booking-package-status"),
    error = form.querySelector("#booking-package-error"),
    retry = form.querySelector("#booking-package-retry"),
    newClient = form.querySelector("#new-client-check"),
    {
      paymentMethod: method,
      packageId: picker,
      clientId,
      serviceId,
      duration,
    } = form.elements;
  const saved = existing?.payment;
  method.value = ["cash", "package"].includes(saved?.method)
    ? saved.method
    : "";
  method.options[0].disabled = Boolean(method.value);
  let selectedId = saved?.packageId || "",
    eligible = [],
    key = null,
    sequence = 0;

  const selection = () => ({
    clientId: newClient?.checked ? "" : clientId.value,
    serviceId: serviceId.value,
    duration: Number(duration.value),
  });
  const originalPackage = (choice) =>
    saved?.method === "package" &&
    saved.packageId &&
    choice.clientId === existing.clientId &&
    choice.serviceId === existing.serviceId &&
    choice.duration === existing.duration
      ? saved
      : null;
  const packageLabel = ({ name, code }) => (name ? `${name} · ${code}` : code);

  function renderOptions(
    choice,
    message,
    { busy = false, failed = false } = {},
  ) {
    const current = originalPackage(choice);
    const options = eligible.map(
      (item) =>
        new Option(
          `${packageLabel(item)} · ${item.remaining} of ${item.total} remaining`,
          item.id,
        ),
    );
    if (current && !eligible.some(({ id }) => id === current.packageId))
      options.unshift(
        new Option(
          `${packageLabel(current)} · Current package`,
          current.packageId,
        ),
      );
    picker.replaceChildren(new Option("Select a package", ""), ...options);
    picker.value = options.some(({ value }) => value === selectedId)
      ? selectedId
      : "";
    if (!method.disabled) picker.disabled = options.length === 0;
    picker.setAttribute("aria-busy", String(busy));
    status.textContent = message;
    status.hidden = !message;
    error.textContent = failed
      ? "Packages could not be loaded. Try again."
      : "";
    error.hidden = retry.hidden = !failed;
  }

  async function refresh(force = false) {
    if (!isCurrent()) return;
    fields.hidden = method.value !== "package";
    const choice = selection();
    const next = fields.hidden ? null : new URLSearchParams(choice).toString();
    if (next === key && !force) return;
    key = next;
    const request = ++sequence;
    eligible = [];
    if (fields.hidden) return;
    if (!choice.clientId) {
      renderOptions(choice, "Select an existing client to use a package.");
      return;
    }
    if (
      !Number.isInteger(choice.duration) ||
      choice.duration < 5 ||
      choice.duration > 720 ||
      choice.duration % 5 !== 0
    ) {
      renderOptions(choice, "Choose a treatment duration in 5-minute steps.");
      return;
    }
    renderOptions(choice, "Loading eligible packages…", { busy: true });
    const active = () => request === sequence && isCurrent();
    try {
      const data = await api(`/packages/eligible?${next}`);
      if (!active()) return;
      eligible = data.packages.filter(({ remaining }) => remaining > 0);
      renderOptions(
        choice,
        eligible.length
          ? "Available packages for this client and treatment."
          : originalPackage(choice)
            ? "No other eligible packages for this client and treatment."
            : "No eligible packages for this client and treatment.",
      );
    } catch {
      if (active()) renderOptions(choice, "", { failed: true });
    }
  }

  for (const control of [method, clientId, serviceId, duration, newClient])
    control?.addEventListener("change", () => void refresh());
  duration.addEventListener("input", () => void refresh());
  picker.addEventListener("change", () => {
    selectedId = picker.value;
  });
  retry.addEventListener("click", () => void refresh(true));
  form.addEventListener("formrestored", () => void refresh(true));
  void refresh();

  return (data) => {
    const choice = data.get("paymentMethod");
    if (choice === "cash" && saved?.method !== "cash")
      return { method: "cash" };
    if (choice !== "package") return undefined;
    const id = data.get("packageId");
    if (id && id === originalPackage(selection())?.packageId) return undefined;
    if (id && eligible.some((item) => item.id === id))
      return { method: "package", packageId: id };
    throw new Error(
      "Choose an eligible package before saving this appointment.",
    );
  };
}
