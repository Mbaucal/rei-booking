import test from "node:test";
import assert from "node:assert/strict";
import {
  appointmentDetailsHTML,
  appointmentPreviewPosition,
  mountAppointmentPreview,
} from "../public/appointment-preview.js";
import { avatar } from "../public/photos.js";

const catalogue = {
  therapists: [
    { id: "t1", name: "Therapist Willow" },
    { id: "t2", name: "Therapist Maple" },
  ],
  rooms: [{ id: "r1", name: "Room 1" }],
};
const appointment = {
  id: "a1",
  date: "2026-09-30",
  start: 855,
  duration: 90,
  status: "confirmed",
  serviceName: "Aroma massage",
  color: "#527c70",
  therapistId: "t1",
  roomId: "r1",
  bed: 1,
  requestedTherapistId: "t2",
  clientId: "c1",
  clientName: "Fictional Customer",
  hasTags: true,
  note: "Sensitive fictional note\nSecond line",
  netCents: 590000,
  grossCents: 650000,
  createdAt: "2026-09-29T10:00:00Z",
};

test("owner summary shows real allowed details and only supported actions", () => {
  const html = appointmentDetailsHTML(appointment, {
    role: "owner",
    catalogue,
  });
  for (const value of [
    "14:15",
    "15:45",
    "Confirmed",
    "Fictional Customer",
    "90 minutes",
    "Room 1 · Table 2",
    "Therapist Maple requested",
    "Assigned to Therapist Willow",
    "Sensitive fictional note",
    "RSD",
    "5,900.00",
    "6,500.00",
    "appointment-summary-edit",
    "appointment-summary-reschedule",
    "appointment-summary-client",
  ])
    assert.ok(html.includes(value), value);
  assert.doesNotMatch(html, /Checkout|Repeat appointment|Recurrence/);
});

test("calendar initials keep whole emoji and combined letters in native and imported summaries", () => {
  const esc = (value) => value.replaceAll("<", "&lt;");
  for (const [initial, expected] of [
    ["👩🏽‍🔧", "👩🏽‍🔧"],
    ["🇷🇸", "🇷🇸"],
    ["a\u0301", "A\u0301"],
    ["f", "F"],
    ["<", "&lt;"],
  ]) {
    const clientName = `${initial}x Fictional`;
    for (const imported of [false, true]) {
      const html = appointmentDetailsHTML(
        { ...appointment, clientName, imported },
        { role: "owner", catalogue },
      );
      assert.ok(
        html.includes(
          `class="appointment-client-symbol" aria-hidden="true">${expected}</span>`,
        ),
        `${imported ? "imported" : "native"}: ${clientName}`,
      );
      assert.ok(html.includes(esc(clientName)));
    }
    assert.equal(
      avatar("clients", { name: clientName }, esc),
      `<span class="avatar"><span>${esc(initial)}x</span></span>`,
    );
  }
  assert.equal(
    avatar("clients", {}, esc),
    '<span class="avatar"><span>?</span></span>',
  );
});

test("therapist rendering strips client identity, tag presence, notes, financial values and operator actions even from owner-shaped input", () => {
  for (const variant of ["preview", "summary"]) {
    const html = appointmentDetailsHTML(appointment, {
      role: "therapist",
      catalogue,
      variant,
    });
    for (const value of [
      "Fictional Customer",
      "Has tags",
      "appointment-tag-indicator",
      "Sensitive fictional note",
      "RSD",
      "5,900",
      "6,500",
      "appointment-summary-client",
      "appointment-summary-edit",
      "appointment-summary-reschedule",
      "appointment-client-symbol",
      "Booked on",
    ])
      assert.ok(!html.includes(value), `${variant}: ${value}`);
    for (const value of [
      "Aroma massage",
      "90 minutes",
      "Room 1 · Table 2",
      "Therapist Maple requested",
      "14:15",
    ])
      assert.ok(html.includes(value), value);
  }
});

test("reception sees booking prices; previews are noninteractive and omit private notes", () => {
  const html = appointmentDetailsHTML(appointment, {
    role: "reception",
    catalogue,
  });
  assert.match(html, /Fictional Customer/);
  assert.match(html, /appointment-summary-edit/);
  assert.match(html, /RSD\s+5,900\.00/);
  assert.match(html, /Full price RSD\s+6,500\.00/);
  const preview = appointmentDetailsHTML(appointment, {
    role: "owner",
    catalogue,
    variant: "preview",
  });
  assert.doesNotMatch(preview, /<button|Sensitive fictional note|Booked on/);
  assert.match(preview, /Fictional Customer/);
  assert.doesNotMatch(
    appointmentDetailsHTML(appointment, {
      role: "owner",
      catalogue,
      variant: "preview",
      showClientName: false,
    }),
    /Fictional Customer/,
  );
  assert.match(
    preview,
    /class="appointment-tag-indicator" role="img" aria-label="Has tags"/,
  );
  assert.doesNotMatch(
    appointmentDetailsHTML(
      { ...appointment, hasTags: false },
      {
        role: "reception",
        catalogue,
        variant: "preview",
      },
    ),
    /appointment-tag-indicator/,
  );
});

test("what has the same therapist or table meanwhile is named on top, for everyone", () => {
  const clash = (extra) => ({
      entry: { start: 840, duration: 60 },
      name: "Thai <massage>",
      therapist: true,
      table: false,
      ...extra,
    }),
    html = (clashes, options) =>
      appointmentDetailsHTML(appointment, {
        role: "owner",
        catalogue,
        clashes,
        ...options,
      });
  for (const options of [{}, { variant: "preview" }, { role: "therapist" }]) {
    const all = html(
      [
        clash(),
        clash({ therapist: false, table: true }),
        clash({ table: true, name: "Blocked time" }),
      ],
      options,
    );
    assert.equal(all.match(/Double booked/g).length, 1);
    assert.ok(all.indexOf("Double booked") < all.indexOf("Treatment"));
    assert.deepEqual(
      [...all.matchAll(/<li>(.*?)<\/li>/g)].map(([, row]) => row),
      [
        "<strong>14:00–15:00</strong> Thai &lt;massage&gt; · same therapist",
        "<strong>14:00–15:00</strong> Thai &lt;massage&gt; · same table",
        "<strong>14:00–15:00</strong> Blocked time · same therapist and table",
      ],
    );
    assert.doesNotMatch(html([], options), /Double booked/);
  }
  assert.doesNotMatch(html(undefined), /Double booked/);
});

test("appointment summaries show package coverage only to booking operators", () => {
  const booking = {
    ...appointment,
    payment: {
      method: "package",
      name: "Relax & Restore",
      code: "PKG-EXAMPLE",
      applied: true,
    },
  };
  for (const role of ["owner", "reception"])
    assert.match(
      appointmentDetailsHTML(booking, { role, catalogue }),
      /Massage package.*Relax &amp; Restore.*PKG-EXAMPLE.*Package use.*Counted/,
    );
  assert.doesNotMatch(
    appointmentDetailsHTML(booking, { role: "therapist", catalogue }),
    /Relax|PKG-EXAMPLE/,
  );
  assert.match(
    appointmentDetailsHTML(
      { ...booking, payment: { ...booking.payment, applied: false } },
      { role: "owner", catalogue },
    ),
    /Package use.*Returned/,
  );
});

test("walk-ins have no profile action and completed/cancelled appointments have no reschedule action", () => {
  const walkin = appointmentDetailsHTML(
    { ...appointment, clientId: null, clientName: null },
    { role: "owner", catalogue },
  );
  assert.match(walkin, /Walk-in/);
  assert.doesNotMatch(walkin, /id="appointment-summary-client"/);
  for (const status of ["done", "cancelled", "no_show"]) {
    const html = appointmentDetailsHTML(
      { ...appointment, status },
      { role: "owner", catalogue },
    );
    assert.doesNotMatch(html, /appointment-summary-reschedule/);
    assert.match(html, /appointment-summary-edit/);
  }
});

test("client warnings show an exact no-show count and escape alert text", () => {
  const clientContext = {
    staffAlert: "Quiet arrival.\n<staff instruction>",
    noShowCount: 1,
  };
  const view = (booking, role, context = clientContext) =>
    appointmentDetailsHTML(booking, {
      role,
      catalogue,
      variant: "preview",
      clientContext: context,
    });
  const ownerPreview = view(appointment, "owner");
  assert.match(ownerPreview, /1 no-show</);
  assert.match(ownerPreview, /Quiet arrival\.\s*&lt;staff instruction&gt;/);
  assert.match(
    view(appointment, "reception", { noShowCount: 3 }),
    /3 no-shows</,
  );
  assert.doesNotMatch(
    view(appointment, "owner", { noShowCount: 0 }),
    /no-shows?</,
  );
  assert.doesNotMatch(
    view(appointment, "therapist"),
    /Quiet arrival|1 no-show</,
  );
  assert.doesNotMatch(
    view({ ...appointment, clientId: null, clientName: null }, "owner"),
    /Quiet arrival|1 no-show</,
  );
});

test("all untrusted text is escaped and invalid service colors cannot escape the style attribute", () => {
  const value = '<img src=x onerror="alert(1)"> & O\'Neil';
  const html = appointmentDetailsHTML(
    {
      ...appointment,
      clientName: value,
      serviceName: value,
      note: value,
      color: 'red\" onmouseover=\"alert(1)',
    },
    {
      role: "owner",
      catalogue: {
        therapists: [
          { id: "t1", name: value },
          { id: "t2", name: value },
        ],
        rooms: [{ id: "r1", name: value }],
      },
    },
  );
  assert.doesNotMatch(html, /<img|onmouseover=/);
  assert.match(
    html,
    /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt; &amp; O&#39;Neil/,
  );
  assert.match(html, /--service:#a8863d/);
});

test("floating previews stay within desktop/tablet/offset viewport bounds near every edge", () => {
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 768, height: 1024 },
    { left: 15, top: 30, width: 390, height: 560 },
  ]) {
    const size = { width: 326, height: 430 };
    for (const x of [0, viewport.width - 100])
      for (const y of [0, viewport.height - 100]) {
        const left = x + (viewport.left || 0),
          top = y + (viewport.top || 0);
        const result = appointmentPreviewPosition(
          { left, right: left + 100, top },
          size,
          viewport,
        );
        assert.ok(result.left >= (viewport.left || 0) + 10);
        assert.ok(result.top >= (viewport.top || 0) + 10);
        assert.ok(
          result.left + size.width <=
            (viewport.left || 0) + viewport.width - 10,
        );
        assert.ok(
          result.top + size.height <=
            (viewport.top || 0) + viewport.height - 10,
        );
      }
  }
});

// Exercise the mounted controller with real EventTarget listeners; geometry is
// fixed so this checks focus lifecycle independently of browser layout.
function previewFixture({ hover = true } = {}) {
  class Element extends EventTarget {
    attributes = new Map();
    style = {};
    dataset = {};
    children = [];
    isConnected = true;
    scrollTop = 0;
    scrollLeft = 0;
    append(child) {
      child.parentElement = this;
      this.children.push(child);
    }
    remove() {
      this.isConnected = false;
    }
    contains(node) {
      for (; node; node = node.parentElement) if (node === this) return true;
      return false;
    }
    closest(selector) {
      return selector === "[data-appointment]" && this.dataset.appointment
        ? this
        : null;
    }
    setAttribute(name, value) {
      this.attributes.set(name, value);
    }
    getAttribute(name) {
      return this.attributes.get(name) ?? null;
    }
    removeAttribute(name) {
      this.attributes.delete(name);
    }
    getBoundingClientRect() {
      return { top: 100, left: 100, right: 280, width: 326, height: 430 };
    }
  }
  const doc = new EventTarget();
  doc.defaultView = new EventTarget();
  doc.defaultView.innerHeight = 900;
  doc.defaultView.matchMedia = () => ({ matches: hover });
  doc.documentElement = { clientWidth: 1440 };
  doc.body = new Element();
  doc.createElement = () => new Element();
  const root = new Element(),
    item = new Element(),
    other = new Element();
  root.ownerDocument = doc;
  item.dataset.appointment = appointment.id;
  doc.body.append(root);
  root.append(item);
  root.append(other);
  const controller = mountAppointmentPreview({
    root,
    appointments: [appointment],
    role: "owner",
    catalogue,
    isCurrent: () => true,
  });
  const card = doc.body.children.at(-1);
  const emit = (surface, type, properties) => {
    const event = new Event(type);
    for (const [key, value] of Object.entries(properties))
      Object.defineProperty(event, key, { value });
    surface.dispatchEvent(event);
  };
  return { root, item, other, doc, card, controller, emit };
}

test("Escape and Enter dismiss a focused preview until a fresh keyboard visit", () => {
  for (const key of ["Escape", "Enter"]) {
    const { root, item, other, doc, card, controller, emit } = previewFixture();
    try {
      emit(root, "focusin", { target: item });
      assert.equal(card.hidden, false);
      assert.equal(item.getAttribute("aria-describedby"), "appointment-hover");
      emit(key === "Escape" ? doc : root, "keydown", { target: item, key });
      assert.equal(card.hidden, true);
      assert.equal(item.getAttribute("aria-describedby"), null);
      emit(root, "focusin", { target: item });
      assert.equal(card.hidden, true, "same interaction stays dismissed");
      emit(root, "focusout", { target: item, relatedTarget: other });
      emit(root, "focusin", { target: other });
      emit(root, "focusout", { target: other, relatedTarget: item });
      emit(root, "focusin", { target: item });
      assert.equal(
        card.hidden,
        false,
        "returning by keyboard opens the preview again",
      );
      assert.equal(item.getAttribute("aria-describedby"), "appointment-hover");
    } finally {
      controller.dispose();
    }
  }
});

test("touch lift and compatibility focus/mouse events never cover the tap, while keyboard focus still works on a touch device", async () => {
  const { root, item, other, doc, card, controller, emit } = previewFixture({
    hover: false,
  });
  try {
    emit(root, "pointerover", { target: item, pointerType: "touch" });
    emit(doc, "pointerdown", { target: item, pointerType: "touch" });
    emit(root, "pointerout", {
      target: item,
      pointerType: "touch",
      relatedTarget: null,
    });
    emit(root, "focusin", { target: item });
    assert.equal(
      card.hidden,
      true,
      "touch-generated focus must not intercept the ensuing click",
    );
    emit(root, "pointerover", {
      target: item,
      pointerType: "mouse",
      buttons: 0,
      relatedTarget: null,
    });
    await new Promise((resolve) => setTimeout(resolve, 140));
    assert.equal(
      card.hidden,
      true,
      "compatibility mouse events cannot create a phone hover card",
    );
    assert.equal(item.getAttribute("aria-describedby"), null);
    emit(doc, "keydown", { target: item, key: "Tab" });
    emit(root, "focusout", { target: item, relatedTarget: other });
    emit(root, "focusin", { target: other });
    emit(doc, "keydown", { target: other, key: "Tab", shiftKey: true });
    emit(root, "focusout", { target: other, relatedTarget: item });
    emit(root, "focusin", { target: item });
    assert.equal(
      card.hidden,
      false,
      "a real keyboard visit works even on a touch-only screen",
    );
  } finally {
    controller.dispose();
  }
});
