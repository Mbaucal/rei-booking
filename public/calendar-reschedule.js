import {
  START,
  END,
  SCALE,
  STEP,
  clamp,
  calendarTop,
  calendarHeight,
  calendarTime,
  calendarStartAtY,
} from "./calendar-geometry.js";
import {
  calendarResourceItems,
  calendarBlockLabel,
} from "./calendar-blocks.js";
import { isAppointmentTagPress } from "./calendar-event.js";
import {
  calendarCorrectionField,
  calendarCorrectionReason,
  requiresCalendarCorrection,
  showCalendarCorrectionField,
} from "./calendar-corrections.js";

export const MOVE_THRESHOLD = 5;
export const TOUCH_TOLERANCE = 8;
export const LONG_PRESS_MS = 450;

// Physical tables still reserve capacity, but their choice is independent of
// where a pointer lands in the unified room column. Availability is advisory;
// the API validates again atomically when the move is saved.
export function calendarAvailableTable(
  candidate,
  room,
  appointments = [],
  blocks = [],
) {
  if (!room || !Number.isInteger(room.capacity) || room.capacity < 1)
    return null;
  const overlaps = (entry) =>
    entry.date === candidate.date &&
    entry.start < candidate.start + candidate.duration &&
    entry.start + entry.duration > candidate.start;
  const occupied = appointments.filter(
    (entry) =>
      entry.id !== candidate.id &&
      entry.roomId === room.id &&
      !["cancelled", "no_show"].includes(entry.status) &&
      overlaps(entry),
  );
  const blocking = blocks.filter(
    (entry) =>
      entry.blocksAvailability &&
      entry.resourceType === "room" &&
      entry.resourceId === room.id &&
      overlaps(entry),
  );
  const free = Array.from({ length: room.capacity }, (_, bed) => bed).filter(
    (bed) =>
      !occupied.some((entry) => entry.bed === bed) &&
      !blocking.some((entry) => entry.bed === null || entry.bed === bed),
  );
  return free.includes(candidate.bed) ? candidate.bed : (free[0] ?? null);
}

function allocateTable(candidate, context, room, original = candidate) {
  room ||= context.resources?.find(
    (resource) => resource.kind === "room" && resource.id === candidate.roomId,
  );
  if (!room) return candidate;
  const preferred = {
    ...candidate,
    bed: candidate.roomId === original.roomId ? original.bed : candidate.bed,
  };
  const bed = calendarAvailableTable(
    preferred,
    room,
    context.blockingAppointments || context.appointments,
    context.historicalCorrection ? [] : context.blocks,
  );
  // Keep a valid table even when none is free so the server returns its normal
  // authoritative conflict, rather than an unrelated invalid-table error.
  return {
    ...candidate,
    bed: bed ?? clamp(preferred.bed, 0, room.capacity - 1),
  };
}

export function calendarMoveLayout(
  resource,
  candidate,
  context,
  kind = "appointment",
) {
  return calendarResourceItems(
    resource,
    [
      ...(context.blockingAppointments || context.appointments || []).filter(
        (entry) =>
          (kind !== "appointment" || entry.id !== candidate.id) &&
          entry.date === candidate.date,
      ),
      ...(kind === "appointment" ? [candidate] : []),
    ],
    [
      ...(context.blocks || []).filter(
        (entry) =>
          (kind !== "block" || entry.id !== candidate.id) &&
          entry.date === candidate.date,
      ),
      ...(kind === "block" ? [candidate] : []),
    ],
  );
}

// Moving keeps the complete appointment snapshot, including its original
// requested therapist, client, duration, prices, notes and version.
export function calendarMovedAppointment(
  original,
  candidate,
  resource,
  rect,
  point,
  offset = 0,
  context = {},
) {
  const moved = {
    ...original,
    start: calendarStartAtY(rect, point.y, original.duration, offset),
    therapistId: candidate.therapistId,
    roomId: candidate.roomId,
    bed: candidate.bed,
  };
  if (resource.kind === "therapist") moved.therapistId = resource.id;
  else {
    moved.roomId = resource.id;
    if (candidate.roomId !== resource.id)
      moved.bed = resource.id === original.roomId ? original.bed : 0;
  }
  return allocateTable(
    moved,
    context,
    resource.kind === "room" ? resource : undefined,
    original,
  );
}

// Keep the original scope preference across provisional detours. A therapist
// has no table; a smaller room can use Table 1, but that scope change requires
// explicit Save in the controller rather than a desktop drop writing silently.
export function calendarMovedBlock(
  original,
  resource,
  rect,
  point,
  offset = 0,
) {
  const explicitBed =
    original.resourceType === "room" && Number.isInteger(original.bed);
  return {
    ...original,
    start: calendarStartAtY(rect, point.y, original.duration, offset),
    resourceType: resource.kind,
    resourceId: resource.id,
    bed:
      resource.kind === "room" && explicitBed
        ? original.bed < resource.capacity
          ? original.bed
          : 0
        : null,
  };
}

export function calendarBlockScopeChanged(original, candidate) {
  return (
    original.resourceType !== candidate.resourceType ||
    original.bed !== candidate.bed
  );
}

// Once a mouse drop needs review, subsequent adjustments stay in that draft
// until Save or Cancel, including a return to the original unchanged position.
export function calendarBlockMoveRequiresSave(
  original,
  candidate,
  alreadyRequired = false,
) {
  return alreadyRequired || calendarBlockScopeChanged(original, candidate);
}

const blockScope = (block) =>
  block.resourceType === "therapist"
    ? "Therapist"
    : block.bed === null
      ? "All tables"
      : `Table ${block.bed + 1}`;

export function sameCalendarPosition(a, b, kind = "appointment") {
  return (
    kind === "block"
      ? ["date", "start", "resourceType", "resourceId", "bed"]
      : ["date", "start", "therapistId", "roomId", "bed"]
  ).every((key) => a[key] === b[key]);
}

// A save/confirmation can outlive its view. Callers receive a stale result
// instead of updating another calendar; concurrent clicks never duplicate PUTs.
export function createCalendarMoveSaver({
  onSave,
  isCurrent,
  confirmTherapistChange,
  kind = "appointment",
}) {
  let busy = false;
  return {
    get busy() {
      return busy;
    },
    async save(original, candidate) {
      if (busy) return "busy";
      if (!isCurrent()) return "stale";
      if (sameCalendarPosition(original, candidate, kind)) return "unchanged";
      busy = true;
      try {
        if (
          kind === "appointment" &&
          original.requestedTherapistId &&
          original.therapistId !== candidate.therapistId
        ) {
          const accepted = await confirmTherapistChange(original, candidate);
          if (!isCurrent()) return "stale";
          if (!accepted) return "cancelled";
        }
        if (!isCurrent()) return "stale";
        await onSave(
          kind === "block"
            ? { ...candidate }
            : {
                ...candidate,
                requestedTherapistId: original.requestedTherapistId,
              },
          { ...original },
          { kind },
        );
        return isCurrent() ? "saved" : "stale";
      } catch (error) {
        if (!isCurrent()) return "stale";
        throw error;
      } finally {
        busy = false;
      }
    },
  };
}

export function mountCalendarReschedule({
  root,
  today = () => "",
  getContext,
  isCurrent,
  onSave,
  onRefresh = () => {},
  onError = () => {},
  onModeChange = () => {},
  confirmTherapistChange,
}) {
  const doc = root.ownerDocument,
    win = doc.defaultView;
  const controller = new AbortController();
  const listen = (target, name, fn, options = {}) =>
    target.addEventListener(name, fn, {
      ...options,
      signal: controller.signal,
    });
  const confirmMove =
    confirmTherapistChange ||
    (() =>
      win.confirm(
        "Move this requested appointment to another therapist? The original request will stay recorded.",
      ));
  let disposed = false,
    generation = 0,
    draft = null,
    gesture = null,
    longPress = null,
    moveFrame = null,
    pendingMoves = [],
    suppressUntil = 0,
    saving = false,
    pendingCommit = false;
  const current = () => !disposed && root.isConnected && isCurrent();
  const cards = () => [
    ...root.querySelectorAll("[data-appointment], [data-calendar-block]"),
  ];
  const identity = (card) =>
    card.dataset.calendarBlock !== undefined
      ? { kind: "block", id: card.dataset.calendarBlock }
      : { kind: "appointment", id: card.dataset.appointment };
  const matches = (card, kind, id) => {
    const selected = identity(card);
    return selected.kind === kind && selected.id === id;
  };
  const record = (kind, id) =>
    (kind === "block" ? getContext().blocks : getContext().appointments)?.find(
      (entry) => entry.id === id,
    );
  const columns = () => [...root.querySelectorAll("[data-resource]")];
  const byResource = (column, resources) =>
    resources.find(
      (r) => r.id === column.dataset.resource && r.kind === column.dataset.kind,
    );
  const selectedCard = (target) =>
    target?.closest?.("[data-appointment], [data-calendar-block]");
  const activeCard = (target) => {
    const card = selectedCard(target);
    return card && root.contains(card) ? card : null;
  };
  const suppressClick = () => {
    suppressUntil = Date.now() + 750;
  };
  const stopTimer = () => {
    if (longPress !== null) win.clearTimeout(longPress);
    longPress = null;
  };
  function stopMoveFrame() {
    if (moveFrame !== null) win.cancelAnimationFrame(moveFrame);
    moveFrame = null;
  }
  function releaseGesture() {
    stopTimer();
    stopMoveFrame();
    pendingMoves.length = 0;
    const previous = gesture;
    gesture = null;
    if (previous && root.hasPointerCapture?.(previous.id))
      root.releasePointerCapture(previous.id);
  }
  function capture(id) {
    try {
      root.setPointerCapture?.(id);
    } catch {
      /* Pointer may already have ended. */
    }
  }
  function clearDraft() {
    if (!draft) return;
    for (const preview of draft.previews) preview.remove();
    restoreLayout();
    for (const [card, visibility] of draft.originals) {
      card.style.visibility = visibility;
      card.classList.remove("is-reschedule-source", "is-reschedule-selected");
    }
    draft.bar.remove();
    draft = null;
    root.classList.remove("is-rescheduling");
    if (current()) onModeChange(false);
  }
  function restoreLayout() {
    if (!draft) return;
    for (const [card, style] of draft.layout) {
      card.style.left = style.left;
      card.style.width = style.width;
      card.classList.toggle("is-overlapping", style.overlapping);
    }
    draft.layout.clear();
  }
  function cancel({ restoreFocus = false } = {}) {
    const returnFocus =
      restoreFocus && current() ? draft?.originals[0]?.[0] : null;
    ++generation;
    releaseGesture();
    if (draft) suppressClick();
    clearDraft();
    saving = false;
    if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
  }
  function button(label, id, action) {
    const el = doc.createElement("button");
    el.type = "button";
    el.className = "btn";
    el.id = id;
    el.textContent = label;
    el.addEventListener("click", action);
    return el;
  }
  function setBusy(busy) {
    saving = busy;
    if (!draft) return;
    draft.bar.classList.toggle("is-saving", busy);
    draft.bar.setAttribute("aria-busy", String(busy));
    for (const control of draft.bar.querySelectorAll("button"))
      control.disabled = busy;
    draft.reason.disabled = busy;
    draft.save.textContent = busy ? "Saving…" : "Save";
  }
  function correctionRequired() {
    const required = requiresCalendarCorrection(
      today(),
      draft.original.date,
      draft.candidate.date,
    );
    showCalendarCorrectionField(draft.reason, required);
    return required;
  }
  function shift(delta) {
    if (!draft || saving || !current()) return;
    flushMoves();
    const focusedPreview = draft.previews.find((el) =>
      el.contains(doc.activeElement),
    );
    const focusedColumn = focusedPreview?.closest("[data-resource]");
    draft.candidate.start = clamp(
      draft.candidate.start + delta,
      START,
      END - draft.candidate.duration,
    );
    if (draft.kind === "appointment")
      draft.candidate = allocateTable(
        draft.candidate,
        getContext(),
        undefined,
        draft.original,
      );
    draft.error.hidden = true;
    redraw();
    if (focusedPreview)
      (
        draft.previews.find(
          (el) => el.closest("[data-resource]") === focusedColumn,
        ) || draft.save
      ).focus({ preventScroll: true });
  }
  function redraw() {
    if (!draft || !current()) return;
    const a = draft.candidate;
    for (const preview of draft.previews) preview.remove();
    draft.previews = [];
    restoreLayout();
    const context = getContext();
    for (const column of columns()) {
      const r = byResource(column, context.resources);
      if (!r) continue;
      const items = calendarMoveLayout(r, a, context, draft.kind);
      // Moving an entry can merge or split a visual collision group.
      // Reflow its neighbors for the draft, then restore them on cancellation.
      for (const card of column.querySelectorAll(
        "[data-appointment], [data-calendar-block]",
      )) {
        if (matches(card, draft.kind, a.id)) continue;
        const item = items.find((entry) =>
          entry.kind === "appointment"
            ? entry.record.id === card.dataset.appointment
            : entry.record.id === card.dataset.calendarBlock,
        );
        if (!item) continue;
        draft.layout.set(card, {
          left: card.style.left,
          width: card.style.width,
          overlapping: card.classList.contains("is-overlapping"),
        });
        card.style.left = `calc(${item.left}% + 3px)`;
        card.style.width = `calc(${item.width}% - 6px)`;
        card.classList.toggle("is-overlapping", item.width < 100);
      }
      const item = items.find(
        (entry) => entry.kind === draft.kind && entry.record.id === a.id,
      );
      if (!item) continue;
      const template =
        draft.originals.find(
          ([card]) => card.closest("[data-resource]")?.dataset.kind === r.kind,
        )?.[0] || draft.originals[0]?.[0];
      if (!template) continue;
      const preview = template.cloneNode(true);
      preview.removeAttribute("id");
      preview.classList.remove("is-reschedule-source");
      preview.classList.add(
        "calendar-reschedule-preview",
        "is-reschedule-selected",
      );
      preview.style.visibility = "";
      preview.style.touchAction = "none";
      preview.style.top = `${calendarTop(a.start)}px`;
      preview.style.height = `${calendarHeight(a.duration, draft.kind === "block" ? 2 : 3)}px`;
      if (draft.kind === "block") preview.dataset.blockBed = String(a.bed);
      preview.style.left = `calc(${item?.left ?? 0}% + 3px)`;
      preview.style.width = `calc(${item?.width ?? 100}% - 6px)`;
      preview.classList.toggle("is-overlapping", (item?.width ?? 100) < 100);
      const timeClass = draft.kind === "block" ? "block" : "event";
      const time = preview.querySelector(`.${timeClass}-time`);
      if (time) {
        const start = time.querySelector(`.${timeClass}-start`),
          end = time.querySelector(`.${timeClass}-end`);
        if (start && end) {
          start.textContent = calendarTime(a.start);
          end.textContent = calendarTime(a.start + a.duration);
        } else
          time.textContent = `${calendarTime(a.start)}–${calendarTime(a.start + a.duration)}`;
      }
      const label = preview.querySelector(".event-room");
      const related = context.resources.find((resource) =>
        r.kind === "room"
          ? resource.kind === "therapist" && resource.id === a.therapistId
          : resource.kind === "room" && resource.id === a.roomId,
      );
      if (label && related)
        label.textContent =
          related.name +
          (r.kind === "therapist" ? ` · table ${a.bed + 1}` : "");
      const operator = context.role === "owner" || context.role === "reception";
      const entry =
        draft.kind === "block"
          ? calendarBlockLabel(a, context.role)
          : a.serviceName;
      const tags =
        draft.kind === "appointment" && operator && a.hasTags === true
          ? " Has tags."
          : "";
      const details = `Move draft ${calendarTime(a.start)} to ${calendarTime(a.start + a.duration)}. ${r.name}${draft.kind === "block" ? ` · ${blockScope(a)}` : ""}.${tags}`;
      const withoutClient = `${entry}. ${details}`;
      let accessibleLabel = withoutClient;
      if (draft.kind === "appointment" && operator) {
        const withClient = `${a.clientName || "Walk-in"} · ${withoutClient}`;
        preview.dataset.appointmentLabel = withClient;
        preview.dataset.appointmentLabelWithoutClient = withoutClient;
        if (context.showClientNames !== false) accessibleLabel = withClient;
      }
      preview.setAttribute("aria-label", accessibleLabel);
      column.append(preview);
      draft.previews.push(preview);
    }
    const therapist = context.resources.find(
        (r) => r.kind === "therapist" && r.id === a.therapistId,
      ),
      room = context.resources.find(
        (r) => r.kind === "room" && r.id === a.roomId,
      );
    draft.time.textContent = `${calendarTime(a.start)}–${calendarTime(a.start + a.duration)} · ${a.duration} min`;
    if (draft.kind === "block") {
      const target = context.resources.find(
        (r) => r.kind === a.resourceType && r.id === a.resourceId,
      );
      draft.resource.textContent = [
        target?.name,
        blockScope(a),
        a.blocksAvailability ? "Blocked time" : "Note only",
      ]
        .filter(Boolean)
        .join(" · ");
    } else {
      draft.resource.textContent = [
        therapist?.name,
        room?.name,
        `Table ${a.bed + 1}`,
      ]
        .filter(Boolean)
        .join(" · ");
    }
    if (
      draft.kind === "appointment" &&
      room &&
      calendarAvailableTable(
        a,
        room,
        context.blockingAppointments || context.appointments,
        context.historicalCorrection ? [] : context.blocks,
      ) === null
    ) {
      draft.error.textContent =
        "No table in this room is available for the full treatment. Choose another time or room.";
      draft.error.hidden = false;
    }
    setBusy(saving);
  }
  function start(
    id,
    { touch = true, focus = true, kind = "appointment" } = {},
  ) {
    if (!current() || saving || pendingCommit) return false;
    if (!["appointment", "block"].includes(kind)) return false;
    const original = record(kind, id);
    const originals = cards().filter(
      (card) =>
        matches(card, kind, id) &&
        !card.classList.contains("calendar-reschedule-preview"),
    );
    if (!original || !originals.length) return false;
    cancel();
    const token = ++generation;
    const bar = doc.createElement("section");
    bar.id = "calendar-reschedule-bar";
    bar.className = "calendar-reschedule-bar";
    bar.setAttribute("role", "region");
    bar.setAttribute(
      "aria-label",
      kind === "block" ? "Move calendar entry" : "Reschedule appointment",
    );
    const time = doc.createElement("strong"),
      resource = doc.createElement("p"),
      error = doc.createElement("p");
    time.id = "calendar-reschedule-time";
    time.setAttribute("aria-live", "polite");
    resource.id = "calendar-reschedule-resource";
    time.className = resource.className = "calendar-move-announcement";
    resource.setAttribute("aria-live", "polite");
    bar.setAttribute("aria-keyshortcuts", "ArrowUp ArrowDown Escape");
    error.id = "calendar-reschedule-error";
    error.className = "error";
    error.hidden = true;
    error.setAttribute("role", "alert");
    const cancelButton = button("Cancel", "calendar-reschedule-cancel", () => {
      if (!saving) cancel({ restoreFocus: true });
    });
    const save = button(
      "Save",
      "calendar-reschedule-save",
      () => void commit(),
    );
    save.classList.add("primary");
    bar.append(time, resource);
    bar.insertAdjacentHTML(
      "beforeend",
      calendarCorrectionField("calendar-reschedule-reason"),
    );
    const reason = bar.querySelector("textarea");
    bar.append(error, cancelButton, save);
    const writeState = { started: false, response: null };
    const saver = createCalendarMoveSaver({
      kind,
      onSave: async (...args) => {
        writeState.started = true;
        writeState.response = await onSave(...args);
      },
      isCurrent: () => current() && generation === token && !!draft,
      confirmTherapistChange: confirmMove,
    });
    draft = {
      kind,
      original: { ...original },
      candidate: { ...original },
      touch,
      requiresConfirmation: false,
      originals: originals.map((card) => [card, card.style.visibility]),
      previews: [],
      layout: new Map(),
      bar,
      time,
      resource,
      error,
      reason,
      save,
      saver,
      writeState,
      token,
    };
    for (const card of originals) {
      card.classList.add("is-reschedule-source", "is-reschedule-selected");
      card.style.visibility = "hidden";
    }
    root.classList.add("is-rescheduling");
    doc.body.append(bar);
    onModeChange(true);
    redraw();
    suppressClick();
    if (focus) {
      correctionRequired();
      draft.previews[0]?.scrollIntoView({
        block: "nearest",
        inline: "nearest",
      });
      save.focus({ preventScroll: true });
    }
    return true;
  }
  async function commit() {
    if (!draft || saving || pendingCommit || !current()) return;
    flushMoves();
    const selected = draft;
    const requiresReason = correctionRequired();
    let candidate = selected.candidate;
    if (
      requiresReason &&
      !sameCalendarPosition(selected.original, candidate, selected.kind)
    ) {
      try {
        candidate = {
          ...candidate,
          correctionReason: calendarCorrectionReason(selected.reason.value),
        };
      } catch (error) {
        selected.error.textContent = error.message;
        selected.error.hidden = false;
        selected.reason.focus({ preventScroll: true });
        return;
      }
    }
    pendingCommit = true;
    selected.error.hidden = true;
    setBusy(true);
    try {
      const result = await selected.saver.save(selected.original, candidate);
      pendingCommit = false;
      if (!current()) return;
      if (draft !== selected) {
        // Blur cancels the visible draft, not a request already received by the
        // server. Refresh only the same still-current calendar after it settles.
        if (selected.writeState.started) await refreshAfterSave(selected);
        return;
      }
      if (result === "cancelled" || result === "busy") {
        setBusy(false);
        return;
      }
      if (result === "stale") return;
      cancel();
      if (result === "saved") await refreshAfterSave(selected);
    } catch (error) {
      if (!current() || draft !== selected) return;
      selected.error.textContent =
        error.message || "This calendar entry could not be moved. Try again.";
      selected.error.hidden = false;
      setBusy(false);
      onError(error);
    } finally {
      pendingCommit = false;
    }
  }
  async function refreshAfterSave(selected) {
    if (!current()) return;
    try {
      await onRefresh(selected.writeState.response, {
        kind: selected.kind,
        id: selected.original.id,
      });
    } catch (error) {
      if (current()) onError(error);
    }
  }
  function candidateAt({ clientX, clientY }, previous, context) {
    const column = doc
      .elementFromPoint(clientX, clientY)
      ?.closest("[data-resource]");
    if (!column || !root.contains(column)) return null;
    const resource = byResource(column, context.resources);
    if (!resource) return null;
    const position = { x: clientX, y: clientY },
      bounds = column.getBoundingClientRect();
    return draft.kind === "block"
      ? calendarMovedBlock(
          draft.original,
          resource,
          bounds,
          position,
          gesture.offset,
        )
      : calendarMovedAppointment(
          draft.original,
          previous,
          resource,
          bounds,
          position,
          gesture.offset,
          context,
        );
  }
  function flushMoves(releasePoint) {
    stopMoveFrame();
    const points = pendingMoves.splice(0);
    if (releasePoint) points.push(releasePoint);
    if (!points.length || !draft || !gesture || !current()) return false;

    const context = getContext();
    let candidate = draft.candidate,
      last = null;
    // A room and a therapist can both be selected during one frame. Preserve
    // the path's resource choices without painting intermediate positions.
    for (const point of points) {
      last = candidateAt(point, candidate, context);
      if (last) candidate = last;
    }
    if (!sameCalendarPosition(draft.candidate, candidate, draft.kind)) {
      draft.candidate = candidate;
      draft.error.hidden = true;
      redraw();
    }
    return last !== null;
  }
  function queueMove({ clientX, clientY }) {
    pendingMoves.push({ clientX, clientY });
    if (moveFrame !== null) return;
    moveFrame = win.requestAnimationFrame(() => {
      moveFrame = null;
      flushMoves();
    });
  }
  listen(root, "pointerdown", (event) => {
    if (
      !current() ||
      event.button !== 0 ||
      event.isPrimary === false ||
      saving ||
      pendingCommit
    )
      return;
    // A new deliberate gesture may act immediately; only the synthetic click
    // from the completed move remains suppressed.
    if (!draft) suppressUntil = 0;
    if (!draft && isAppointmentTagPress(event)) return;
    const card = activeCard(event.target);
    if (!card) return;
    if (draft && !matches(card, draft.kind, draft.original.id)) {
      event.preventDefault();
      return;
    }
    const selected = identity(card);
    const a = draft?.candidate || record(selected.kind, selected.id);
    if (!a) return;
    suppressUntil = 0;
    releaseGesture();
    gesture = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      entryId: a.id,
      kind: selected.kind,
      touch: event.pointerType === "touch",
      moved: false,
      selectedOnly: false,
      offset: (event.clientY - card.getBoundingClientRect().top) / SCALE,
    };
    if (draft) {
      capture(event.pointerId);
      if (event.cancelable) event.preventDefault();
      return;
    }
    if (gesture.touch) {
      const pending = gesture;
      longPress = win.setTimeout(() => {
        longPress = null;
        if (gesture !== pending || !current()) return;
        // touch-action for this gesture was chosen before long-press. Select
        // now; the next drag starts on a touch-action:none preview.
        if (
          start(pending.entryId, {
            touch: true,
            focus: false,
            kind: pending.kind,
          })
        ) {
          gesture = { ...pending, selectedOnly: true };
          suppressClick();
        }
      }, LONG_PRESS_MS);
    }
  });
  listen(
    doc,
    "pointermove",
    (event) => {
      if (!gesture || gesture.id !== event.pointerId || !current()) return;
      const distance = Math.hypot(
        event.clientX - gesture.x,
        event.clientY - gesture.y,
      );
      if (gesture.selectedOnly) return;
      if (!draft && gesture.touch) {
        if (distance > TOUCH_TOLERANCE) {
          suppressClick();
          releaseGesture();
        }
        return;
      }
      if (!gesture.moved && distance < MOVE_THRESHOLD) return;
      if (!draft) {
        const pending = gesture;
        if (
          !start(pending.entryId, {
            touch: false,
            focus: false,
            kind: pending.kind,
          })
        ) {
          releaseGesture();
          return;
        }
        gesture = pending;
        capture(event.pointerId);
      }
      gesture.moved = true;
      if (event.cancelable) event.preventDefault();
      queueMove(event);
    },
    { passive: false },
  );
  listen(doc, "pointerup", (event) => {
    if (!gesture || gesture.id !== event.pointerId) return;
    const ended = gesture;
    // The drop can arrive before the frame for the last move has run.
    const droppedInside = ended.moved && flushMoves(event);
    releaseGesture();
    if (ended.moved || ended.selectedOnly) suppressClick();
    const requiresReason = draft && correctionRequired();
    if (ended.moved && draft && !draft.touch && current()) {
      if (droppedInside) {
        if (draft.kind === "block")
          draft.requiresConfirmation = calendarBlockMoveRequiresSave(
            draft.original,
            draft.candidate,
            draft.requiresConfirmation,
          );
        if (requiresReason || draft.requiresConfirmation)
          draft.save.focus({ preventScroll: true });
        else void commit();
      } else cancel();
    }
  });
  listen(doc, "pointercancel", (event) => {
    if (gesture?.id === event.pointerId) {
      suppressClick();
      cancel();
    }
  });
  // Leaving the window ends a drag. A move that waits for its reason or for Save
  // stays as it is, with everything already typed.
  const leave = () => {
    if (!draft || gesture || saving) cancel();
  };
  listen(win, "blur", leave);
  listen(doc, "visibilitychange", () => {
    if (doc.hidden) leave();
  });
  listen(doc, "keydown", (event) => {
    if (!draft || saving || !current()) return;
    if (event.key === "Escape") {
      event.preventDefault();
      cancel({ restoreFocus: true });
      return;
    }
    const target = event.target;
    if (
      !["ArrowUp", "ArrowDown"].includes(event.key) ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.isComposing ||
      !(target instanceof win.Element) ||
      target.closest(
        "input, textarea, select, [contenteditable], [role='textbox'], [role='combobox'], [role='menu']",
      ) ||
      (!draft.bar.contains(target) &&
        !target.closest(".calendar-reschedule-preview"))
    )
      return;
    event.preventDefault();
    shift(event.key === "ArrowUp" ? -STEP : STEP);
  });
  listen(root, "contextmenu", (event) => {
    if (gesture?.touch || draft) event.preventDefault();
  });
  const shouldSuppressClick = () =>
    !!draft || pendingCommit || Date.now() < suppressUntil;
  listen(
    doc,
    "click",
    (event) => {
      if (root.contains(event.target) && shouldSuppressClick(event)) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    },
    { capture: true },
  );
  return {
    start,
    begin: start,
    beginBlock: (id, options) => start(id, { ...options, kind: "block" }),
    cancel,
    isActive: () => !!draft || !!gesture || pendingCommit,
    shouldSuppressClick,
    dispose() {
      cancel();
      disposed = true;
      controller.abort();
    },
  };
}
