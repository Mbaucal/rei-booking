import { reportAccessRoutes, performanceApi } from "./report-access.mjs";
import { loadPerformanceReport } from "./report-data.mjs";
import { firstOpenDay, requireOpenDays } from "./reception-days.mjs";
import { can, requirePermission } from "./permissions.mjs";
import {
  loginIdentifier,
  accountSession,
  resolveAccountPreview,
  savedAccountPreview,
  accountAccess,
  previewRoute,
  logoutAccount,
  accountAccessRoutes,
} from "./account-access.mjs";
import { readCatalogue } from "./catalogue.mjs";
import { CSVError } from "./client-csv.mjs";
import {
  ensureClientContacts,
  instagramHandle,
  instagramStatement,
  clientMatches,
  contactWrite,
} from "./client-contacts.mjs";
import { permissionSetRoutes } from "./permission-sets.mjs";
import { clientTransferRoutes } from "./client-transfer.mjs";
import { clientSearch } from "./client-search.mjs";
import { ensureClientStaffAlertSchema } from "./client-staff-alert-schema.mjs";
import {
  clientCalendarContext,
  readStaffAlert,
  staffAlertInput,
  writeStaffAlert,
} from "./client-calendar-context.mjs";
import { historyPreviewRoutes } from "./history-preview.mjs";
import { historyArchiveRoutes } from "./history-archive.mjs";
import { historySalonRoutes } from "./history-salon.mjs";
import { historyLinkingRoutes } from "./history-linking.mjs";
import { historyBulkRoutes } from "./history-bulk.mjs";
import { monthlyRoutes, runMonthly } from "./monthly-reports.mjs";
import { ensurePhotoSchema } from "./photo-schema.mjs";
import {
  photoInput,
  photoStatement,
  addPhotoMetadata,
  photoRoute,
} from "./photos.mjs";
import { randomUUID } from "node:crypto";
import {
  fail,
  HttpError,
  token,
  digest,
  hashPassword,
  verifyPassword,
  publicUser,
  requireRole,
  readSessionToken,
  sessionCookie,
  secureHeaders,
  readJSON,
} from "./security.mjs";
import {
  text,
  integer,
  isoDate,
  email,
  clientPhone,
  clientInput,
  therapistInput,
  workingHoursInput,
  serviceInput,
  projectAppointment,
} from "./domain.mjs";
import { ensureReportSchema } from "./report-schema.mjs";
import {
  appointmentBonusRule,
  bonusRuleRoutes,
  profileBonusStatement,
  therapistBonuses,
} from "./bonus-rules.mjs";
import { ensureCalendarBlockSchema } from "./calendar-block-schema.mjs";
import { calendarBlockRoutes, listCalendarBlocks } from "./calendar-blocks.mjs";
import { ensureCalendarOverlapSchema } from "./calendar-overlap-schema.mjs";
import {
  calendarCorrection,
  calendarCorrectionResponse,
  calendarCorrectionStatements,
} from "./calendar-corrections.mjs";
import { calendarPeriod, loadCalendarHistory } from "./calendar-history.mjs";
import { historyAppointmentCorrectionRoutes } from "./history-appointment-corrections.mjs";
import { salesRoutes } from "./sales.mjs";
import { voucherSalesImportRoutes } from "./voucher-sales-import.mjs";
import { voucherSalesReport } from "./voucher-sales-report.mjs";
import {
  giftHeaders,
  giftLinkToken,
  readGiftLink,
} from "./voucher-gift-link.mjs";
import {
  changeStar,
  ensureStarSchema,
  newStar,
  requireSeen,
  seen,
  starColumn,
  starStatements,
} from "./stars.mjs";
import { freeTable, soldWithStar, starredRoutes } from "./starred.mjs";
import { appointmentTagStatements, tagRoutes } from "./tags.mjs";
import { ensureTagSchema } from "./tag-schema.mjs";
import { therapistOrderRoutes } from "./therapist-order.mjs";
import {
  appointmentPaymentStatements,
  DEFAULT_MASSAGE_PACKAGE_NAME,
  ensureMassagePackageSchema,
  massagePackageRoutes,
  massagePackageWriteError,
} from "./massage-packages.mjs";
import { emailWebhook } from "./voucher-email.mjs";
import {
  belgradeToday,
  bonusInput,
  csvFile,
  reportOptions,
  reportCSV,
} from "./reports.mjs";

// The page has the same number, in public/new-version.js and in the address of each
// of its scripts: /v0.30.3/app.js is the file app.js.
const VERSION = "0.30.3",
  releaseFolder = /^\/v\d+\.\d+\.\d+(?=\/[\w-]+\.js$)/;
const now = () => new Date().toISOString();
const json = (value, status = 200, headers = {}) =>
  Response.json(value, { status, headers });
const stmt = (db, sql, ...args) => db.prepare(sql).bind(...args);
const one = (db, sql, ...args) => stmt(db, sql, ...args).first();
const all = async (db, sql, ...args) =>
  (await stmt(db, sql, ...args).all()).results;
const CONFLICT_MESSAGE = "This record changed. Refresh it before saving again.";
const APP_COLUMNS = "a.*,s.color,c.name AS client_name";
const APP_FROM =
  "FROM appointments a JOIN services s ON s.id=a.service_id LEFT JOIN clients c ON c.id=a.client_id";
const APP_SELECT = `SELECT ${APP_COLUMNS} ${APP_FROM}`;
const APP_PAYMENT_COLUMNS = `${APP_COLUMNS},
 payment.method AS payment_method,payment.package_id AS payment_package_id,
 mp.code AS payment_package_code,
 COALESCE(package_name.name,'${DEFAULT_MASSAGE_PACKAGE_NAME}') AS payment_package_name,
 payment.units AS payment_package_units`;
const APP_PAYMENT_FROM = `${APP_FROM}
 LEFT JOIN appointment_package_payments payment ON payment.appointment_id=a.id
 LEFT JOIN massage_packages mp ON mp.id=payment.package_id
 LEFT JOIN massage_package_names package_name ON package_name.package_id=mp.id`;
const selectForBooking = (user) => `SELECT ${APP_PAYMENT_COLUMNS},(
 EXISTS(SELECT 1 FROM appointment_tags WHERE appointment_id=a.id) OR
 EXISTS(SELECT 1 FROM client_tags WHERE client_id=a.client_id)
) AS has_tags${starColumn(user, "appointment", "a.id")} ${APP_PAYMENT_FROM}`;
// Valid scrypt encoding with a fixed salt, used only to equalize missing-account work.
const DUMMY_HASH =
  "scrypt$32768$8$3$00000000000000000000000000000000$0000000000000000000000000000000000000000000000000000000000000000";
// Match the browser's supported persistent-cookie horizon. Ongoing signed-in
// use renews it without a fixed end time, with at most one renewal write per day.
const SESSION_COOKIE_SECONDS = 400 * 86400;
const SESSION_LIFETIME_MS = SESSION_COOKIE_SECONDS * 1000;
const SESSION_RENEWAL_STEP_MS = 86400000;
const ELIGIBLE_ACCOUNT = "u.active=1 AND (u.role!='therapist' OR t.active=1)";

function sessionTokenHash(request) {
  const raw = readSessionToken(request);
  if (!/^[A-Za-z0-9_-]{43}$/.test(raw)) fail(401, "Please sign in.");
  return digest(raw);
}
async function authenticate(db, tokenHash) {
  const found = await one(
    db,
    `SELECT u.*,s.token_hash,s.csrf_token,s.expires_at AS session_expires_at FROM sessions s JOIN users u ON u.id=s.user_id LEFT JOIN therapists t ON t.id=u.therapist_id WHERE s.token_hash=? AND s.expires_at>? AND ${ELIGIBLE_ACCOUNT}`,
    tokenHash,
    Date.now(),
  );
  if (!found) fail(401, "Please sign in.");
  return found;
}
async function renewSessionCookie(request, db, principal) {
  const time = Date.now();
  const target = time + SESSION_LIFETIME_MS;
  const renewBefore = target - SESSION_RENEWAL_STEP_MS;
  if (principal.session_expires_at > renewBefore) return null;
  const updated = await one(
    db,
    `UPDATE sessions SET expires_at=?
       WHERE token_hash=? AND expires_at>? AND expires_at<=? AND EXISTS(
         SELECT 1 FROM users u LEFT JOIN therapists t ON t.id=u.therapist_id
         WHERE u.id=sessions.user_id AND ${ELIGIBLE_ACCOUNT}
       ) RETURNING expires_at`,
    target,
    principal.token_hash,
    time,
    renewBefore,
  );
  // Check the current expiry when another heartbeat or a revocation won.
  const expiresAt =
    updated?.expires_at ??
    (await authenticate(db, principal.token_hash)).session_expires_at;
  const maxAge = Math.min(
    SESSION_COOKIE_SECONDS,
    Math.floor((expiresAt - Date.now()) / 1000),
  );
  if (maxAge <= 0) fail(401, "Please sign in.");
  return sessionCookie(
    readSessionToken(request),
    new URL(request.url).protocol === "https:",
    maxAge,
  );
}
function checkOrigin(request, env) {
  const url = new URL(request.url);
  if (env.APP_ORIGIN !== url.origin)
    fail(503, "Application address is not configured.");
  if (
    url.protocol !== "https:" &&
    !["localhost", "127.0.0.1"].includes(url.hostname)
  )
    fail(400, "HTTPS is required.");
  if (
    !["GET", "HEAD"].includes(request.method) &&
    request.headers.get("origin") !== env.APP_ORIGIN
  )
    fail(403, "Request origin is not allowed.");
}
async function rateLimit(db, key, limit) {
  const time = Date.now(),
    start = time - 900000;
  const record = await one(
    db,
    `INSERT INTO login_limits(key,window_start,attempts) VALUES(?,?,1) ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN window_start<? THEN 1 ELSE attempts+1 END,window_start=CASE WHEN window_start<? THEN excluded.window_start ELSE window_start END RETURNING attempts`,
    key,
    time,
    start,
    start,
  );
  if (record.attempts > limit)
    fail(429, "Too many sign-in attempts. Try again in 15 minutes.");
}
async function login(request, env) {
  const body = await readJSON(request, 4096),
    mail = loginIdentifier(body.login ?? body.email);
  await rateLimit(
    env.DB,
    "ip:" + digest(request.headers.get("cf-connecting-ip") || "local"),
    60,
  );
  await rateLimit(env.DB, "email:" + digest(mail), 12);
  const user = await one(env.DB, "SELECT * FROM users WHERE email=?", mail);
  const valid = await verifyPassword(
    body.password,
    user?.password_hash || DUMMY_HASH,
  );
  if (!valid || !user?.active)
    fail(401, "Email, username or password is incorrect.");
  if (
    user.role === "therapist" &&
    !(await one(
      env.DB,
      "SELECT id FROM therapists WHERE id=? AND active=1",
      user.therapist_id,
    ))
  )
    fail(401, "Email, username or password is incorrect.");
  const raw = token(),
    csrf = token(),
    time = Date.now();
  const [access] = await Promise.all([
    accountAccess(env.DB, { userId: user.id }),
    env.DB.batch([
      stmt(env.DB, "DELETE FROM sessions WHERE expires_at<=?", time),
      stmt(
        env.DB,
        "DELETE FROM login_limits WHERE window_start<?",
        time - 86400000,
      ),
      stmt(
        env.DB,
        "INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at) VALUES(?,?,?,?,?)",
        digest(raw),
        user.id,
        csrf,
        time + SESSION_LIFETIME_MS,
        now(),
      ),
    ]),
  ]);
  return json(
    {
      user: publicUser({ ...user, ...access }),
      csrf,
      mustChangePassword: !!user.must_change_password,
    },
    200,
    {
      "Set-Cookie": sessionCookie(
        raw,
        new URL(request.url).protocol === "https:",
        SESSION_COOKIE_SECONDS,
      ),
    },
  );
}
async function auditedWrite(
  db,
  query,
  user,
  entity,
  id,
  action,
  before,
  after,
  extra = [],
) {
  const result = await db.batch([
    query,
    ...extra,
    stmt(
      db,
      `INSERT INTO audit_log(actor_id,action,entity,entity_id,before_json,after_json,created_at) SELECT ?,?,?,?,?,?,? WHERE changes()=1`,
      user.id,
      action,
      entity,
      id,
      before ? JSON.stringify(before) : null,
      JSON.stringify(after),
      now(),
    ),
  ]);
  if (!result[0].meta.changes) fail(409, CONFLICT_MESSAGE);
}
// A client that an account with "Starred only" adds stays open to it.
const ownClient = (db, user, id, time) =>
  user.starredOnly
    ? starStatements(db, user, "client", id, true, { time })
    : [];
// What stands in the way of new working hours may be closed to such an account.
const hoursError = (user, error) =>
  user.starredOnly && String(error?.message).includes("existing_appointments")
    ? new HttpError(
        409,
        "Existing appointments conflict with these working hours. If you do not see them, ask the owner to move them first.",
      )
    : error;
async function saveEntity(db, user, entity, body, id) {
  const config = {
    clients: { parse: clientInput, table: "clients" },
    therapists: { parse: therapistInput, table: "therapists" },
    services: { parse: serviceInput, table: "services" },
  }[entity];
  // The owner may leave the working hours, and nothing else of a team member's
  // profile, to reception.
  const hoursOnly =
    entity === "therapists" && Boolean(id) && user.role !== "owner";
  if (entity === "clients") requirePermission(user, "clients");
  else if (entity === "services") requirePermission(user, "treatments");
  else if (hoursOnly) requirePermission(user, "teamHours");
  else requireRole(user, "owner");
  const values = hoursOnly ? workingHoursInput(body) : config.parse(body),
    keys = Object.keys(values),
    time = now();
  let before = null;
  if (id) {
    before = await one(db, `SELECT * FROM ${config.table} WHERE id=?`, id);
    if (!before) fail(404, "Record not found.");
    integer(body.version, 1, 100000000, "record version");
  }
  const instagram = entity === "clients" ? instagramHandle(body.instagram) : "";
  const staffAlert =
    entity === "clients" ? staffAlertInput(body.staffAlert) : undefined;
  if (staffAlert !== undefined) {
    if (before && before.version !== body.version) fail(409, CONFLICT_MESSAGE);
    await ensureClientStaffAlertSchema(db);
    if (before) before.staffAlert = await readStaffAlert(db, id);
  }
  const recordId = id || randomUUID();
  const bonus =
    entity === "therapists" && body.bonus !== undefined
      ? bonusInput(body.bonus)
      : null;
  const bonusQuery =
    bonus &&
    (await profileBonusStatement(db, {
      therapistId: recordId,
      created: !id,
      rule: bonus,
      time,
    }));
  if (bonusQuery && before)
    before.bonus = (await therapistBonuses(db, id))(id).bonus;
  const query = id
    ? stmt(
        db,
        `UPDATE ${config.table} SET ${keys.map((k) => k + "=?").join(",")},updated_at=?,version=version+1 WHERE id=? AND version=?`,
        ...Object.values(values),
        time,
        id,
        body.version,
      )
    : stmt(
        db,
        `INSERT INTO ${config.table}(id,${keys.join(",")},created_at,updated_at) VALUES(${Array(
          keys.length + 3,
        )
          .fill("?")
          .join(",")})`,
        recordId,
        ...Object.values(values),
        time,
        time,
      );
  const photo =
    entity !== "services" && body.photo !== undefined
      ? photoInput(body.photo)
      : null;
  const write = () =>
    auditedWrite(
      db,
      query,
      user,
      entity,
      recordId,
      id ? "update" : "create",
      before,
      {
        ...values,
        ...(bonusQuery ? { bonus } : {}),
        ...(entity === "clients" && body.instagram !== undefined
          ? { instagram }
          : {}),
        ...(staffAlert !== undefined ? { staffAlert } : {}),
      },
      [
        ...(staffAlert !== undefined
          ? [writeStaffAlert(db, recordId, staffAlert)]
          : []),
        ...(entity === "clients"
          ? instagramStatement(
              db,
              recordId,
              instagram,
              !id || body.instagram !== undefined,
              true,
            )
          : []),
        ...(bonusQuery ? [bonusQuery] : []),
        ...(photo
          ? [photoStatement(db, user, entity, recordId, photo, true)]
          : []),
        ...(entity === "clients" && !id
          ? ownClient(db, user, recordId, time)
          : []),
      ],
    );
  if (entity === "clients")
    await contactWrite(db, user, { ...values, instagram }, id || "", write);
  else
    await write().catch((error) => {
      throw hoursError(user, error);
    });
  return json({ id: recordId }, id ? 200 : 201);
}
async function appointmentResponse(db, user, id, status) {
  const row = await one(db, selectForBooking(user) + " WHERE a.id=?", id);
  return json(
    { appointment: projectAppointment(row, user.role, true) },
    status,
  );
}
const holdsPlace = ({ status }) => !["cancelled", "no_show"].includes(status);
/** Comes to its table at another time, or from another room, without a new choice. */
const movesTable = (old, booking) =>
  holdsPlace(booking) &&
  (old.room_id !== booking.room_id ||
    (old.bed === booking.bed &&
      (!holdsPlace(old) ||
        ["date", "start_minute", "duration"].some(
          (key) => old[key] !== booking[key],
        ))));
async function saveAppointment(db, user, body, id) {
  requirePermission(user, "bookings");
  await ensureMassagePackageSchema(db);
  await ensureTagSchema(db);
  await ensureStarSchema(db);
  const requestId =
    !id && body.payment?.method === "package"
      ? text(body.payment.requestId, 36, "booking request ID")
      : null;
  if (
    requestId &&
    !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(requestId)
  )
    fail(400, "Refresh the booking form and try again.");
  const requestHash = requestId && digest(JSON.stringify(body));
  async function replayPackageBooking() {
    if (!requestId) return null;
    const receipt = await one(
      db,
      "SELECT appointment_id,request_hash FROM massage_package_booking_requests WHERE actor_id=? AND request_id=?",
      user.id,
      requestId,
    );
    if (!receipt) return null;
    if (receipt.request_hash !== requestHash)
      fail(
        409,
        "This booking request was already saved with different details.",
      );
    await requireSeen(db, user, "appointment", receipt.appointment_id);
    return appointmentResponse(db, user, receipt.appointment_id, 200);
  }
  const alreadySaved = await replayPackageBooking();
  if (alreadySaved) return alreadySaved;
  const old = id
    ? await one(db, "SELECT * FROM appointments WHERE id=?", id)
    : null;
  if (id && !old) fail(404, "Appointment not found.");
  if (id) {
    integer(body.version, 1, 100000000, "record version");
    if (old.version !== body.version) fail(409, CONFLICT_MESSAGE);
  }
  const date = isoDate(body.date),
    today = belgradeToday();
  requireOpenDays(user, old?.date, date);
  // A closed day keeps the treatments it had, even when they are archived now.
  const closedDay = date < today && (!old || old.date < today);
  const variant = await one(
    db,
    "SELECT * FROM services WHERE id=?",
    text(body.serviceId, 100, "treatment"),
  );
  if (
    !variant ||
    (!variant.active && variant.id !== old?.service_id && !closedDay)
  )
    fail(400, "Choose an active treatment.");
  const start = integer(body.start, 600, 1315, "start time"),
    duration = integer(body.duration, 5, 720, "duration");
  if (start % 5 || duration % 5 || start + duration > 1320)
    fail(400, "Use 5-minute steps within 10:00–22:00.");
  const status = body.status || "booked";
  if (!["booked", "confirmed", "done", "cancelled", "no_show"].includes(status))
    fail(400, "Choose an appointment status.");
  const serviceChanged = !old || old.service_id !== variant.id;
  const listed = {
    gross: serviceChanged ? variant.price_cents : old.gross_cents,
    net: serviceChanged ? variant.price_cents : old.net_cents,
  };
  let { gross, net } = listed;
  if (body.grossCents !== undefined)
    gross = integer(body.grossCents, 0, 100000000, "full price");
  if (body.netCents !== undefined)
    net = integer(body.netCents, 0, gross, "price after discount");
  if (net > gross) fail(400, "Discounted price cannot exceed the full price.");
  if ((gross !== listed.gross || net !== listed.net) && !can(user, "prices")) {
    const amount = (cents) => `RSD ${(cents / 100).toLocaleString("en-GB")}`;
    fail(
      403,
      `Your account cannot change prices. This booking costs ${amount(listed.gross)}${listed.net === listed.gross ? "" : `, or ${amount(listed.net)} after discount`}. The owner can change that.`,
    );
  }
  if (body.newClient && (id || body.clientId))
    fail(
      400,
      "Add a new client only to a new appointment without an existing client selected.",
    );
  const newClient = body.newClient
    ? {
        id: randomUUID(),
        ...clientInput(body.newClient),
        instagram: instagramHandle(body.newClient.instagram),
      }
    : null;
  if (body.clientId) await requireSeen(db, user, "client", body.clientId);
  const time = now(),
    values = {
      client_id: newClient?.id || body.clientId || null,
      therapist_id: text(body.therapistId, 100, "therapist"),
      service_id: variant.id,
      service_name: serviceChanged ? variant.name : old.service_name,
      date,
      start_minute: start,
      duration,
      room_id: text(body.roomId, 100, "room"),
      bed: integer(body.bed, 0, 1, "table"),
      status,
      requested_therapist_id: body.requestedTherapistId || null,
      note: text(body.note || "", 2000, "note", true),
      gross_cents: gross,
      net_cents: net,
      updated_at: time,
      cancelled_at: status === "cancelled" ? old?.cancelled_at || time : null,
      updated_by: user.id,
      mutation_id: randomUUID(),
    };
  if (user.starredOnly && old && movesTable(old, values))
    values.bed = await freeTable(db, id, values);
  const recordId = id || randomUUID(),
    keys = Object.keys(values);
  const tagQueries =
    body.tagChanges === undefined
      ? []
      : await appointmentTagStatements(db, body.tagChanges, {
          id: recordId,
          mutationId: values.mutation_id,
          clientId: values.client_id,
          user,
          time,
        });
  const correction = calendarCorrection(body.correctionReason, {
    sourceDate: old?.date,
    destinationDate: date,
    time,
  });
  await ensureCalendarOverlapSchema(db);
  const correctionQueries = calendarCorrectionStatements(db, correction, {
    entity: "appointment",
    id: recordId,
    version: id ? body.version : undefined,
    actorId: user.id,
    time,
  });
  const rule = await appointmentBonusRule(db, old, {
    therapistId: values.therapist_id,
    date,
  });
  const appointmentQuery = id
    ? stmt(
        db,
        `UPDATE appointments SET ${keys.map((k) => k + "=?").join(",")},version=version+1 WHERE id=? AND version=? RETURNING id`,
        ...Object.values(values),
        id,
        body.version,
      )
    : stmt(
        db,
        `INSERT INTO appointments(id,${keys.join(",")},created_at) VALUES(${Array(
          keys.length + 2,
        )
          .fill("?")
          .join(",")}) RETURNING id`,
        recordId,
        ...Object.values(values),
        time,
      );
  const ruleQuery = stmt(
    db,
    `INSERT INTO appointment_bonus_rules(appointment_id,mode,regular_rate,requested_rate,captured_at)
SELECT id,?,?,?,? FROM appointments WHERE id=? AND mutation_id=?
ON CONFLICT(appointment_id) DO UPDATE SET mode=excluded.mode,regular_rate=excluded.regular_rate,requested_rate=excluded.requested_rate,captured_at=CASE WHEN appointment_bonus_rules.mode=excluded.mode AND appointment_bonus_rules.regular_rate=excluded.regular_rate AND appointment_bonus_rules.requested_rate=excluded.requested_rate THEN appointment_bonus_rules.captured_at ELSE excluded.captured_at END`,
    rule.mode,
    rule.regular_rate,
    rule.requested_rate,
    time,
    recordId,
    values.mutation_id,
  );
  const paymentQueries = await appointmentPaymentStatements(db, user, body, {
    recordId,
    mutationId: values.mutation_id,
    clientId: values.client_id,
  });
  // A saved booking changes its star on its own, never by the way.
  const starQueries =
    !id && newStar(user, body.starred)
      ? starStatements(db, user, "appointment", recordId, true, { time })
      : [];
  const queries = [
    ...correctionQueries,
    appointmentQuery,
    ruleQuery,
    ...tagQueries,
    ...paymentQueries,
    ...starQueries,
  ];
  if (requestId)
    queries.push(
      stmt(
        db,
        "INSERT INTO massage_package_booking_requests(actor_id,request_id,request_hash,appointment_id) VALUES(?,?,?,?)",
        user.id,
        requestId,
        requestHash,
        recordId,
      ),
    );
  let saved;
  try {
    if (newClient) {
      const { instagram, ...clientFields } = newClient;
      const clientKeys = Object.keys(clientFields);
      const results = await contactWrite(db, user, newClient, "", () =>
        db.batch([
          stmt(
            db,
            `INSERT INTO clients(${clientKeys.join(",")},created_at,updated_at) VALUES(${Array(
              clientKeys.length + 2,
            )
              .fill("?")
              .join(",")})`,
            ...Object.values(clientFields),
            time,
            time,
          ),
          ...queries,
          stmt(
            db,
            "INSERT INTO audit_log(actor_id,action,entity,entity_id,after_json,created_at) VALUES(?,?,?,?,?,?)",
            user.id,
            "create",
            "clients",
            newClient.id,
            JSON.stringify(newClient),
            time,
          ),
          ...instagramStatement(db, newClient.id, instagram),
          ...ownClient(db, user, newClient.id, time),
        ]),
      );
      saved = results[1 + correctionQueries.length].results[0];
    } else
      saved = (await db.batch(queries))[correctionQueries.length].results[0];
  } catch (error) {
    const replay = await replayPackageBooking();
    if (replay) return replay;
    throw error;
  }
  if (!saved) fail(409, CONFLICT_MESSAGE);
  return appointmentResponse(db, user, recordId, id ? 200 : 201);
}
const isGiftPage = (path) =>
  path === "/gift" || path === "/gift.html" || path.startsWith("/gift/");
async function routes(request, env) {
  const url = new URL(request.url),
    path = url.pathname,
    method = request.method,
    db = env.DB;
  if (isGiftPage(path)) {
    if (method !== "GET" || !giftLinkToken(path))
      return giftHeaders(
        new Response("Gift voucher not found.", { status: 404 }),
      );
    return giftHeaders(await env.ASSETS.fetch(new URL("/gift", url)));
  }
  if (path === "/api/email/webhook") return emailWebhook(request, env);
  checkOrigin(request, env);
  if (path === "/api/gift" || path.startsWith("/api/gift/")) {
    if (method !== "GET")
      return giftHeaders(
        json({ error: "Method not allowed." }, 405, { Allow: "GET" }),
      );
    return readGiftLink(db, giftLinkToken(path));
  }
  if (path === "/api/v1/reports/performance")
    return performanceApi(request, env);
  if (path === "/api/health" && method === "GET")
    return json({ ok: true, version: VERSION, environment: env.APP_ENV });
  if (path === "/api/login" && method === "POST") return login(request, env);
  const tokenHash = sessionTokenHash(request);
  const [principal, savedPreview, access] = await Promise.all([
    authenticate(db, tokenHash),
    savedAccountPreview(db, tokenHash),
    accountAccess(db, { tokenHash }),
  ]);
  // Signed out between the two answers. The account alone does not say what it
  // may see.
  if (!access) fail(401, "Please sign in.");
  Object.assign(principal, access);
  const effective = await resolveAccountPreview(db, principal, savedPreview);
  const user = effective.user;
  if (
    !["GET", "HEAD"].includes(method) &&
    digest(request.headers.get("x-csrf-token") || "") !==
      digest(principal.csrf_token)
  )
    fail(403, "The session changed. Refresh the page.");
  if (path === "/api/session" && method === "GET") {
    const cookie = await renewSessionCookie(request, db, principal);
    return json(
      accountSession(principal, user, effective.preview),
      200,
      cookie ? { "Set-Cookie": cookie } : {},
    );
  }
  if (path === "/api/account-preview")
    return previewRoute(request, db, principal, effective.preview);
  if (path === "/api/logout" && method === "POST") {
    await logoutAccount(db, principal);
    return json({ ok: true }, 200, {
      "Set-Cookie": sessionCookie("", url.protocol === "https:", 0),
    });
  }
  if (effective.preview) {
    if (effective.preview.unavailable)
      fail(409, "This member preview is no longer available. Return to Owner.");
    if (!["GET", "HEAD"].includes(method))
      fail(
        403,
        "Member preview is read-only. Return to Owner to make changes.",
      );
  }
  if (path === "/api/password" && method === "POST") {
    const body = await readJSON(request, 4096);
    await rateLimit(db, "password:" + user.id, 12);
    if (!(await verifyPassword(body.currentPassword, user.password_hash)))
      fail(400, "Current password is incorrect.");
    const hash = await hashPassword(body.newPassword);
    await db.batch([
      stmt(
        db,
        "UPDATE users SET password_hash=?,must_change_password=0 WHERE id=?",
        hash,
        user.id,
      ),
      stmt(db, "DELETE FROM sessions WHERE user_id=?", user.id),
    ]);
    return json({ ok: true }, 200, {
      "Set-Cookie": sessionCookie("", url.protocol === "https:", 0),
    });
  }
  if (!effective.preview && user.must_change_password)
    fail(403, "Change your temporary password before continuing.");
  // An account with "Starred only" passes this line only with an address that is
  // open to it, for something it may see.
  if (user.starredOnly) {
    const answer = await starredRoutes(request, db, user);
    if (answer) return answer;
  }
  const reportAccessResponse = await reportAccessRoutes(request, env, user);
  if (reportAccessResponse) return reportAccessResponse;
  const accountResponse = await accountAccessRoutes(request, db, user);
  if (accountResponse) return accountResponse;
  const permissionResponse = await permissionSetRoutes(request, db, user);
  if (permissionResponse) return permissionResponse;
  const orderResponse = await therapistOrderRoutes(request, db, user);
  if (orderResponse) return orderResponse;
  const historyCorrection = await historyAppointmentCorrectionRoutes(
    request,
    db,
    user,
    effective.preview,
  );
  if (historyCorrection) return historyCorrection;
  const calendarContext = path.match(
    /^\/api\/clients\/([^/]+)\/calendar-context$/,
  );
  if (calendarContext && method === "GET")
    return clientCalendarContext(db, user, calendarContext[1]);
  if (path === "/api/tags" || path.startsWith("/api/tags/")) {
    const tags = await tagRoutes(request, db, user);
    if (tags) return tags;
  }
  if (path === "/api/calendar-corrections" && method === "GET")
    return calendarCorrectionResponse(db, user, url.searchParams);
  await ensureReportSchema(db);
  await ensurePhotoSchema(db);
  await ensureClientContacts(db);
  await ensureCalendarBlockSchema(db);
  const blockResponse = await calendarBlockRoutes(request, db, user);
  if (blockResponse) return blockResponse;
  const photoMatch = path.match(
    /^\/api\/photos\/(clients|therapists)\/([^/]+)$/,
  );
  if (photoMatch)
    return photoRoute(request, db, user, photoMatch[1], photoMatch[2]);
  if (path.startsWith("/api/sales/")) {
    requireRole(user, "owner", "reception");
    await ensureMassagePackageSchema(db);
    await ensureStarSchema(db);
    return salesRoutes(request, env, user);
  }
  const bonusResponse = await bonusRuleRoutes(request, db, user);
  if (bonusResponse) return bonusResponse;
  const packageResponse = await massagePackageRoutes(request, db, user);
  if (packageResponse) return packageResponse;
  if (path.startsWith("/api/reports/voucher-import/"))
    return voucherSalesImportRoutes(request, db, user);
  if (
    ["/api/reports/vouchers", "/api/reports/vouchers.csv"].includes(path) &&
    method === "GET"
  )
    return voucherSalesReport(request, db, user);
  if (path === "/api/catalogue" && method === "GET")
    return json(await readCatalogue(db, user));
  if (
    /^\/api\/reports\/(monthly|archive|recipients|notifications)(\/|$)/.test(
      path,
    )
  )
    return monthlyRoutes(request, env, user);
  if (
    ["/api/reports/appointments", "/api/reports/appointments.csv"].includes(
      path,
    ) &&
    method === "GET"
  ) {
    requirePermission(user, "reports");
    const options = reportOptions(url.searchParams);
    const { report } = await loadPerformanceReport(db, options, user);
    if (path.endsWith(".csv"))
      return new Response(
        reportCSV(
          report,
          url.searchParams.get("view") || "summary",
          url.searchParams.get("bonuses") !== "0",
          user.starredOnly,
        ),
        {
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename="${csvFile(user, "appointments")}-${options.from}-${options.to}.csv"`,
          },
        },
      );
    return json(report);
  }
  if (path === "/api/clients/matches" && method === "GET") {
    requirePermission(user, "clients", "bookings", "vouchers");
    const phone = clientPhone(url.searchParams.get("phone")),
      instagram = instagramHandle(url.searchParams.get("instagram") || ""),
      mail = email(url.searchParams.get("email") || "");
    return json({
      matches: await clientMatches(
        db,
        user,
        { phone, instagram, email: mail },
        url.searchParams.get("exclude") || "",
      ),
    });
  }
  const historyLinks = await historyLinkingRoutes(request, db, user);
  if (historyLinks) return historyLinks;
  const historySalon = await historySalonRoutes(request, db, user);
  if (historySalon) return historySalon;
  const historyPreview = await historyPreviewRoutes(request, db, user);
  if (historyPreview) return historyPreview;
  const historyArchive = await historyArchiveRoutes(request, db, user);
  if (historyArchive) return historyArchive;
  const historyBulk = await historyBulkRoutes(request, db, user);
  if (historyBulk) return historyBulk;
  const transfer = await clientTransferRoutes(request, db, user);
  if (transfer) return transfer;
  if (path === "/api/clients" && method === "GET") {
    // Bookings and sales have to find their client. Without the client list
    // they get only what tells one client from another.
    requirePermission(user, "clients", "bookings", "vouchers", "packages");
    const q = (url.searchParams.get("q") || "").trim();
    if (q.length > 100) fail(400, "Search is too long.");
    // A form that already knows its client asks for this one only.
    const id = url.searchParams.get("id"),
      { where, order, values } =
        id === null
          ? clientSearch(q)
          : { where: "c.id=?", order: "c.name", values: [id] };
    const rows = await all(
      db,
      `SELECT c.id,c.name,c.phone,c.email,c.note,c.version,c.created_at,COALESCE(i.instagram,'') AS instagram FROM clients c LEFT JOIN client_instagram i ON i.client_id=c.id WHERE ${where} AND ${seen(user, "client", "c.id")} ORDER BY ${order} LIMIT 100`,
      ...values,
    );
    return json({
      clients: await addPhotoMetadata(
        db,
        "clients",
        can(user, "clients")
          ? rows
          : rows.map(({ id, name, phone, email, instagram }) => ({
              id,
              name,
              phone,
              email,
              instagram,
            })),
      ),
    });
  }
  const clientMatch = path.match(/^\/api\/clients\/([^/]+)$/);
  if (clientMatch && method === "GET") {
    requirePermission(user, "clients");
    const pages = url.searchParams.getAll("appointments_page"),
      rawPage = pages[0] ?? "0",
      pageSize = 50;
    if (pages.length > 1 || !/^\d{1,7}$/.test(rawPage))
      fail(400, "Choose a valid appointment page.");
    const page = Number(rawPage);
    await ensureClientStaffAlertSchema(db);
    const client = await one(
      db,
      `SELECT c.id,c.name,c.phone,c.email,c.note,c.version,c.created_at,
       COALESCE(i.instagram,'') AS instagram,COALESCE(s.alert,'') AS staffAlert
       FROM clients c LEFT JOIN client_instagram i ON i.client_id=c.id
       LEFT JOIN client_staff_alerts s ON s.client_id=c.id WHERE c.id=?`,
      clientMatch[1],
    );
    if (!client) fail(404, "Client not found.");
    await ensureMassagePackageSchema(db);
    await ensureStarSchema(db);
    // The summary covers the whole client history, independently of this page.
    // Reception gets the bookings from today on, and only the numbers of the
    // earlier ones. One batch gives both the same database snapshot.
    const from = firstOpenDay(user) ?? undefined;
    const [summaryResult, itemsResult] = await db.batch([
      stmt(
        db,
        `SELECT COUNT(*) AS total,
          COALESCE(SUM(status='done'),0) AS completed,
          COALESCE(SUM(status='cancelled'),0) AS cancelled,
          COALESCE(SUM(status='no_show'),0) AS noShow,
          COALESCE(SUM(date>=?),0) AS listed
         FROM appointments a WHERE a.client_id=? AND ${seen(user, "appointment", "a.id")}`,
        from ?? "",
        client.id,
      ),
      stmt(
        db,
        `SELECT ${APP_PAYMENT_COLUMNS}${starColumn(user, "appointment", "a.id")} ${APP_PAYMENT_FROM}
         WHERE a.client_id=? AND a.date>=? AND ${seen(user, "appointment", "a.id")} ORDER BY a.date DESC,a.start_minute DESC,a.id DESC LIMIT ? OFFSET ?`,
        client.id,
        from ?? "",
        pageSize,
        page * pageSize,
      ),
    ]);
    const { listed, ...appointmentSummary } = summaryResult.results[0],
      totalPages = Math.max(1, Math.ceil(listed / pageSize));
    if (page >= totalPages) fail(400, "This appointment page does not exist.");
    return json({
      client: (await addPhotoMetadata(db, "clients", [client]))[0],
      appointments: itemsResult.results.map((a) =>
        projectAppointment(a, user.role),
      ),
      appointmentSummary,
      appointmentPagination: { page, pageSize, totalPages, from },
    });
  }
  if (path === "/api/appointments" && method === "GET") {
    const { from, to } = calendarPeriod(Object.fromEntries(url.searchParams));
    const operator = user.role !== "therapist";
    if (operator) {
      requirePermission(user, "calendar");
      await ensureTagSchema(db);
      await ensureMassagePackageSchema(db);
      await ensureStarSchema(db);
    }
    requireOpenDays(user, from);
    const [rows, blocks, history, sold] = await Promise.all([
      all(
        db,
        `${operator ? selectForBooking(user) : APP_SELECT}
         WHERE a.date BETWEEN ? AND ? AND ${seen(user, "appointment", "a.id")}
         ORDER BY a.date,a.start_minute`,
        from,
        to,
      ),
      listCalendarBlocks(db, user, from, to),
      loadCalendarHistory(db, { from, to }, user),
      user.starredOnly && soldWithStar(db, { from, to }),
    ]);
    return json({
      appointments: rows.map((a) => projectAppointment(a, user.role, true)),
      blocks,
      history,
      ...sold,
    });
  }
  if (path === "/api/appointments" && method === "POST")
    return saveAppointment(db, user, await readJSON(request), null);
  const appointmentMatch = path.match(/^\/api\/appointments\/([^/]+)$/);
  if (appointmentMatch && method === "PUT")
    return saveAppointment(
      db,
      user,
      await readJSON(request),
      appointmentMatch[1],
    );
  const appointmentStar = path.match(/^\/api\/appointments\/([^/]+)\/star$/);
  if (appointmentStar && method === "PUT") {
    requirePermission(user, "calendar");
    const booking = await one(
      db,
      "SELECT id,date FROM appointments WHERE id=?",
      appointmentStar[1],
    );
    if (!booking) fail(404, "Appointment not found.");
    requireOpenDays(user, booking.date);
    return changeStar(request, db, user, "appointment", booking.id);
  }
  for (const entity of ["clients", "therapists", "services"]) {
    if (path === "/api/" + entity && method === "POST")
      return saveEntity(
        db,
        user,
        entity,
        await readJSON(request, 250000),
        null,
      );
    const match = path.match(new RegExp("^/api/" + entity + "/([^/]+)$"));
    if (match && method === "PUT")
      return saveEntity(
        db,
        user,
        entity,
        await readJSON(request, 250000),
        match[1],
      );
  }
  if (path === "/api/audit" && method === "GET") {
    requireRole(user, "owner");
    return json({
      events: await all(
        db,
        "SELECT * FROM audit_log ORDER BY id DESC LIMIT 100",
      ),
    });
  }
  fail(404, "This feature is not available in the first development release.");
}
// Nobody did anything wrong when the server itself fails. What was being saved may be
// saved all the same, with only the answer of the database missing.
const unexpectedMessage = ({ method, url }) =>
  method === "GET" || new URL(url).pathname === "/api/login"
    ? "Rei Booking could not answer. Try again in a moment."
    : "Rei Booking could not finish this. Check whether it went through before you try again.";
// Why it failed, for whoever looks for the cause. Cloudflare keeps these notes for a
// few days, so they leave out whom the request was about: the address loses its
// identifiers and everything typed, the reason what it quotes and every long number.
function noteUnexpected({ method, url }, error) {
  const plain = (text) =>
    String(text ?? "")
      .replace(/(["'`]).*?\1/gs, "…")
      .replace(/\d{4,}/g, "…")
      .slice(0, 300);
  console.error({
    message: "Unexpected error",
    method,
    path: new URL(url).pathname
      .split("/")
      .map((part) => (/^[a-z-]*(\.csv)?$/.test(part) ? part : "…"))
      .join("/"),
    reason: `${error?.name || "Error"}: ${plain(error?.message)}`,
    at: String(error?.stack || "")
      .split("\n")
      .filter((line) => /^\s*at /.test(line))
      .slice(0, 6)
      .map((line) => line.trim()),
  });
}
// An open page compares the version with its own and opens itself again.
function apiAnswer(response) {
  const out = secureHeaders(response);
  out.headers.set("X-App-Version", VERSION);
  return out;
}
export default {
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(runMonthly(env, controller.scheduledTime));
  },
  async fetch(request, env) {
    try {
      const url = new URL(request.url),
        path = url.pathname;
      // The files of the page hold no salon data. The browser may keep them, but
      // asks each time whether they changed, so a release is seen at once.
      if (!path.startsWith("/api/") && !isGiftPage(path)) {
        url.pathname = path.replace(releaseFolder, "");
        return secureHeaders(
          await env.ASSETS.fetch(new Request(url, request)),
          "no-cache",
        );
      }
      return apiAnswer(await routes(request, env));
    } catch (caught) {
      const error = massagePackageWriteError(caught);
      let status =
          error instanceof HttpError || error instanceof CSVError
            ? error.status
            : 500,
        message =
          error instanceof HttpError || error instanceof CSVError
            ? error.message
            : unexpectedMessage(request);
      const detail = String(error?.message || "");
      if (detail.includes("target_tag_limit")) {
        status = 409;
        message = "Keep up to 20 tags per client or appointment.";
      } else if (detail.includes("photo_conflict")) {
        status = 409;
        message = "This photo changed. Reopen the profile before saving again.";
      } else if (detail.includes("photo_missing_profile")) {
        status = 404;
        message = "Profile not found.";
      } else if (detail.includes("calendar_block_conflict")) {
        status = 409;
        message =
          "This time conflicts with an appointment or blocked time. Choose another time or resource.";
      } else if (detail.includes("calendar_block_resource")) {
        status = 400;
        message = "Choose an existing therapist or room.";
      } else if (
        detail.includes("calendar_block_deleted") ||
        detail.includes("calendar_block_immutable")
      ) {
        status = 409;
        message =
          "This block changed. Refresh the calendar before saving again.";
      } else if (detail.includes("booking_slots.")) {
        status = 409;
        message =
          "That therapist or table is already booked. Choose another time or resource.";
      } else if (detail.includes("therapist_unavailable")) {
        status = 409;
        message = "The therapist is not available at this time.";
      } else if (detail.includes("existing_appointments")) {
        status = 409;
        message =
          "Existing appointments conflict with these working hours. Move them first.";
      } else if (detail.includes("room_capacity")) {
        status = 400;
        message = "Choose a valid table for this room.";
      } else if (detail.includes("redeemed_appointment_locked")) {
        status = 409;
        message =
          "Reverse the voucher use in Sales before changing this appointment. Notes can still be edited.";
      } else if (detail.includes("UNIQUE constraint failed")) {
        status = 409;
        message =
          "These details already exist. Refresh or select the existing record.";
      } else if (detail.includes("CHECK constraint failed")) {
        status = 400;
        message =
          "Some details are too short, too long or not allowed. Check the form and try again.";
      } else if (detail.includes("FOREIGN KEY constraint failed")) {
        status = 400;
        message =
          "A selected client, therapist, room or treatment no longer exists.";
      }
      if (status === 500) noteUnexpected(request, error);
      return apiAnswer(
        json(
          {
            error: message,
            ...(error instanceof HttpError && error.matches
              ? { matches: error.matches }
              : {}),
          },
          status,
        ),
      );
    }
  },
};
