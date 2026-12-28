import { ensureClientContacts } from "./client-contacts.mjs";
import { ensureClientTransferSchema } from "./client-transfer-schema.mjs";
import { ensureHistoryArchiveSchema } from "./history-archive-schema.mjs";
import { ensureHistoryAppointmentCorrectionSchema } from "./history-appointment-correction-schema.mjs";
import { ensureHistoryPreviewSchema } from "./history-preview-schema.mjs";
import {
  clientHistoryCandidates,
  historicalReportStatus,
} from "./history-reports.mjs";
import { requirePermission } from "./permissions.mjs";
import { fail } from "./security.mjs";
import { seen } from "./stars.mjs";
import {
  ensureClientStaffAlertSchema,
  MAX_STAFF_ALERT_LENGTH,
} from "./client-staff-alert-schema.mjs";

export function staffAlertInput(input) {
  if (input === undefined) return undefined;
  if (typeof input !== "string") fail(400, "Enter a staff alert as text.");
  const alert = input.replace(/\r\n?/g, "\n").trim();
  if ([...alert].length > MAX_STAFF_ALERT_LENGTH || alert.includes("\0"))
    fail(
      400,
      `Use up to ${MAX_STAFF_ALERT_LENGTH} characters for the staff alert.`,
    );
  return alert;
}

export async function readStaffAlert(db, clientId) {
  const row = await db
    .prepare("SELECT alert FROM client_staff_alerts WHERE client_id=?")
    .bind(clientId)
    .first();
  return row?.alert ?? "";
}

export function writeStaffAlert(db, clientId, alert) {
  // This must be the first statement following the client's versioned save.
  // Writing an empty value still reports one affected row for later CAS guards.
  return db
    .prepare(
      `INSERT INTO client_staff_alerts(client_id,alert) SELECT ?,? WHERE changes()=1
   ON CONFLICT(client_id) DO UPDATE SET alert=excluded.alert`,
    )
    .bind(clientId, alert);
}

const selectArchivedVisits = (user) => `${clientHistoryCandidates(user)}
SELECT h.source,h.ref_hash,h.source_status,h.completion_state,h.correction_status,
 MAX(EXISTS (
  SELECT 1 FROM appointments a WHERE a.client_id=h.client_id AND a.date=h.date
   AND a.start_minute<h.start_minute+h.duration AND h.start_minute<a.start_minute+a.duration
   AND ${seen(user, "appointment", "a.id")}
 )) AS native_overlap
FROM client_history h
GROUP BY h.source,h.ref_hash,h.source_status,h.completion_state,h.correction_status`;

export async function clientCalendarContext(db, user, clientId) {
  requirePermission(user, "clients", "calendar");
  await ensureClientStaffAlertSchema(db);
  await ensureClientContacts(db);
  await ensureClientTransferSchema(db);
  await ensureHistoryPreviewSchema(db);
  await ensureHistoryArchiveSchema(db);
  await ensureHistoryAppointmentCorrectionSchema(db);
  const [clientResult, archiveResult] = await db.batch([
    db
      .prepare(
        `SELECT COALESCE(s.alert,'') AS staffAlert,
     (SELECT COUNT(*) FROM appointments a WHERE a.client_id=c.id AND a.status='no_show'
      AND ${seen(user, "appointment", "a.id")}) AS nativeNoShows
     FROM clients c LEFT JOIN client_staff_alerts s ON s.client_id=c.id WHERE c.id=?`,
      )
      .bind(clientId),
    db.prepare(selectArchivedVisits(user)).bind(clientId),
  ]);
  const client = clientResult.results[0];
  if (!client) fail(404, "Client not found.");

  // A multi-service visit is a no-show only if every linked line supports it.
  // Native data takes precedence on overlap, just as it does in reports.
  const missed = new Map();
  for (const row of archiveResult.results) {
    const key = JSON.stringify([row.source, row.ref_hash]);
    const isNoShow =
      (row.correction_status ??
        historicalReportStatus(row.source_status, row.completion_state)) ===
      "no_show";
    missed.set(
      key,
      missed.get(key) !== false && isNoShow && !row.native_overlap,
    );
  }
  let count = client.nativeNoShows;
  for (const noShow of missed.values()) if (noShow) count++;
  return Response.json({ staffAlert: client.staffAlert, noShowCount: count });
}
