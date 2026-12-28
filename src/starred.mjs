import { ensureCalendarBlockSchema } from "./calendar-block-schema.mjs";
import {
  clientMatches,
  ensureClientContacts,
  instagramHandle,
} from "./client-contacts.mjs";
import {
  clientPhone,
  clientPhoneKey,
  contains,
  email,
  integer,
  isoDate,
  text,
} from "./domain.mjs";
import {
  ensureImportedAppointments,
  importedAppointment,
} from "./history-appointment-corrections.mjs";
import { historicalReportStatus } from "./history-reports.mjs";
import {
  ensureMassagePackageSchema,
  packageName,
  packageSelect,
  packageView,
  readPackage,
} from "./massage-packages.mjs";
import { requirePermission } from "./permissions.mjs";
import { ensurePhotoSchema } from "./photo-schema.mjs";
import { belgradeMidnight, belgradeToday, shiftDate } from "./reports.mjs";
import { voucherView, withOpenLinks } from "./sales.mjs";
import { fail, readJSON } from "./security.mjs";
import {
  ensureStarSchema,
  requireSeen,
  seen,
  starStatements,
} from "./stars.mjs";
import { ensureTagSchema } from "./tag-schema.mjs";
import { ensureVoucherChangeSchema } from "./voucher-change-schema.mjs";
import { redemptionHistory } from "./voucher-redemption.mjs";

// An account with "Starred only" works like Reception, on every day, with nothing
// but the bookings, packages, vouchers and blocked time that have a star. Every
// request of it comes here first. The Starred page is answered here; whatever else
// the account may do goes on to the usual routes, which leave out what has no star
// with `seen` (src/stars.mjs).
const PAGE_SIZE = 50;
// What has a star is shown complete, as the owner sees it.
const READER = { role: "owner" };
const stmt = (db, sql, ...args) => db.prepare(sql).bind(...args);
const starredVoucher = (row) =>
  withOpenLinks({ starredOnly: true }, voucherView(row));

const BOOKINGS = `SELECT 'booking' AS kind,a.id,a.date,a.start_minute,a.duration,a.status AS saved_status,
 NULL AS source_status,NULL AS completion_state,a.service_name,c.name AS client_name,c.phone,c.phone_key,
 t.name AS therapist_name,r.name AS room_name,a.net_cents
 FROM starred_appointments x CROSS JOIN appointments a ON a.id=x.item_id
 JOIN therapists t ON t.id=a.therapist_id JOIN rooms r ON r.id=a.room_id LEFT JOIN clients c ON c.id=a.client_id
UNION ALL
SELECT 'imported',h.id,h.date,h.start_minute,h.duration,h.correction_status,h.source_status,h.completion_state,
 COALESCE(s.name,json_extract(h.record_json,'$.sourceServiceLabel')),
 COALESCE(c.name,CASE WHEN h.correction_client_overridden THEN NULL ELSE json_extract(h.record_json,'$.sourceClientLabel') END),
 c.phone,c.phone_key,COALESCE(t.name,json_extract(h.record_json,'$.sourceTherapistLabel')),
 CASE WHEN h.correction_room_overridden THEN r.name ELSE json_extract(h.record_json,'$.sourceRoomLabel') END,NULL
 FROM starred_imported_appointments x CROSS JOIN history_appointments_effective h ON h.id=x.item_id
 LEFT JOIN clients c ON c.id=h.client_id LEFT JOIN therapists t ON t.id=h.correction_therapist_id
 LEFT JOIN services s ON s.id=h.correction_service_id LEFT JOIN rooms r ON r.id=h.correction_room_id`;

// Every list: its rows, where the search looks, the order and what the page gets.
const lists = {
  bookings: {
    select: `SELECT * FROM (${BOOKINGS}) WHERE 1`,
    columns: ["client_name", "phone", "service_name", "therapist_name"],
    phoneKey: "phone_key",
    // What is coming up first, then the days behind, from the latest one.
    order:
      "date<?1,CASE WHEN date>=?1 THEN date END,CASE WHEN date>=?1 THEN start_minute END,date DESC,start_minute DESC,id",
    view: (row) => ({
      kind: row.kind,
      id: row.id,
      date: row.date,
      start: row.start_minute,
      duration: row.duration,
      status:
        row.saved_status ??
        historicalReportStatus(row.source_status, row.completion_state),
      serviceName: row.service_name,
      clientName: row.client_name,
      therapistName: row.therapist_name,
      roomName: row.room_name,
      netCents: row.net_cents,
    }),
  },
  packages: {
    select: `${packageSelect(READER)} WHERE EXISTS(SELECT 1 FROM starred_packages x WHERE x.item_id=p.id)`,
    columns: ["c.name", "c.phone", "p.code", "n.name"],
    phoneKey: "c.phone_key",
    order: "p.created_at DESC,p.id",
    // The days ?1 to ?2 begin at ?3 and end at ?4.
    sold: "CASE WHEN sale.sold_on IS NULL THEN p.created_at>=?3 AND p.created_at<?4 ELSE sale.sold_on BETWEEN ?1 AND ?2 END",
    view: packageView,
  },
  vouchers: {
    select: `SELECT v.*,s.buyer_name,s.payment_method,s.created_at AS sold_at
 FROM voucher_register v JOIN sales s ON s.id=v.sale_id
 WHERE EXISTS(SELECT 1 FROM starred_vouchers x WHERE x.item_id=v.id)`,
    columns: ["v.code", "s.buyer_name", "v.recipient_name", "v.service_name"],
    order: "s.created_at DESC,v.code",
    sold: "s.created_at>=?3 AND s.created_at<?4",
    view: (row) => ({
      ...starredVoucher(row),
      buyerName: row.buyer_name,
      paymentMethod: row.payment_method,
      soldAt: row.sold_at,
    }),
  },
};

// The same values serve every query, also one that does not use them all.
const given = (values) =>
  `WITH given AS (SELECT ${values.map((_, index) => `?${index + 1}`).join(",")}) `;

async function readList(db, section, params) {
  const { select, columns, phoneKey, order, view } = lists[section],
    q = text(params.get("q") || "", 100, "search", true),
    page = integer(Number(params.get("page") || 0), 0, 1000000, "page"),
    // A phone number is found however it is written.
    search = [
      ...columns.map((column) => contains(column, "?2")),
      ...(phoneKey ? [contains(phoneKey, "?3")] : []),
    ],
    rows = select + (q ? ` AND (${search.join(" OR ")})` : ""),
    values = [
      belgradeToday(),
      q,
      clientPhoneKey(q, { partial: true }) || null,
      PAGE_SIZE,
      page * PAGE_SIZE,
    ],
    named = given(values);
  const [counts, found, items] = await db.batch([
    stmt(
      db,
      `SELECT (SELECT COUNT(*) FROM starred_appointments)+(SELECT COUNT(*) FROM starred_imported_appointments) AS bookings,
 (SELECT COUNT(*) FROM starred_packages) AS packages,(SELECT COUNT(*) FROM starred_vouchers) AS vouchers`,
    ),
    stmt(db, `${named}SELECT COUNT(*) AS count FROM (${rows})`, ...values),
    stmt(db, `${named}${rows} ORDER BY ${order} LIMIT ?4 OFFSET ?5`, ...values),
  ]);
  return {
    items: items.results.map(view),
    count: found.results[0].count,
    page,
    pageSize: PAGE_SIZE,
    counts: counts.results[0],
  };
}

/**
 * What the calendar of this account shows beside the bookings: a package or a
 * voucher has no time of its own, so it stands on the day of its sale.
 */
export async function soldWithStar(db, { from, to }) {
  const sold = [
      from,
      to,
      belgradeMidnight(from),
      belgradeMidnight(shiftDate(to, 1)),
    ],
    soldThen = ({ select, sold: when, order }) =>
      stmt(
        db,
        `${given(sold)}${select} AND ${when} ORDER BY ${order}`,
        ...sold,
      );
  const [packages, vouchers] = await db.batch([
    soldThen(lists.packages),
    soldThen(lists.vouchers),
  ]);
  return {
    packages: packages.results.map(lists.packages.view),
    vouchers: vouchers.results.map(lists.vouchers.view),
  };
}

const contact = (row) =>
  row?.name
    ? {
        name: row.name,
        phone: row.phone,
        email: row.email,
        instagram: row.instagram,
      }
    : null;
const CONTACT = `SELECT c.name,c.phone,c.email,COALESCE(i.instagram,'') AS instagram
 FROM clients c LEFT JOIN client_instagram i ON i.client_id=c.id WHERE c.id=?`;
const gone = () =>
  fail(404, "This no longer has a star, so it is not open to your account.");

const details = {
  async bookings(db, id) {
    const [saved, client, vouchers] = await db.batch([
      stmt(
        db,
        `SELECT a.*,t.name AS therapist_name,r.name AS room_name,r.capacity,asked.name AS requested_name,
 payment.method AS payment_method,p.code AS package_code,${packageName},
 (SELECT json_group_array(name) FROM (SELECT name FROM appointment_tags WHERE appointment_id=a.id ORDER BY tag_key)) AS tags
 FROM starred_appointments x JOIN appointments a ON a.id=x.item_id
 JOIN therapists t ON t.id=a.therapist_id JOIN rooms r ON r.id=a.room_id
 LEFT JOIN therapists asked ON asked.id=a.requested_therapist_id
 LEFT JOIN appointment_package_payments payment ON payment.appointment_id=a.id
 LEFT JOIN massage_packages p ON p.id=payment.package_id
 LEFT JOIN massage_package_names n ON n.package_id=p.id WHERE a.id=?`,
        id,
      ),
      stmt(
        db,
        CONTACT.replace(
          "c.id=?",
          "c.id=(SELECT client_id FROM appointments WHERE id=?)",
        ),
        id,
      ),
      stmt(
        db,
        `SELECT v.code,r.applied_cents AS appliedCents FROM active_voucher_redemptions r
 JOIN gift_vouchers v ON v.id=r.voucher_id WHERE r.appointment_id=? ORDER BY r.created_at,r.id`,
        id,
      ),
    ]);
    const row = saved.results[0];
    if (!row) return importedBooking(db, id);
    return {
      kind: "booking",
      id: row.id,
      date: row.date,
      start: row.start_minute,
      duration: row.duration,
      status: row.status,
      serviceName: row.service_name,
      client: contact(client.results[0]),
      therapistName: row.therapist_name,
      requestedTherapistName: row.requested_name,
      roomName: row.room_name,
      bed: row.capacity > 1 ? row.bed : null,
      grossCents: row.gross_cents,
      netCents: row.net_cents,
      payment: row.payment_method && {
        method: row.payment_method,
        ...(row.payment_method === "package" && {
          code: row.package_code,
          name: row.name,
        }),
      },
      vouchers: vouchers.results,
      tags: JSON.parse(row.tags),
      note: row.note,
      createdAt: row.created_at,
    };
  },
  async packages(db, id) {
    const [starred, services, client] = await db.batch([
      stmt(
        db,
        "SELECT p.created_at FROM starred_packages x JOIN massage_packages p ON p.id=x.item_id WHERE p.id=?",
        id,
      ),
      stmt(
        db,
        `SELECT s.name,x.duration FROM massage_package_services x JOIN services s ON s.id=x.service_id
 WHERE x.package_id=? ORDER BY s.name,x.duration`,
        id,
      ),
      stmt(
        db,
        CONTACT.replace(
          "c.id=?",
          "c.id=(SELECT buyer_client_id FROM massage_packages WHERE id=?)",
        ),
        id,
      ),
    ]);
    if (!starred.results[0]) gone();
    return {
      ...(await readPackage(db, READER, id)),
      treatments: services.results,
      buyer: contact(client.results[0]),
      createdAt: starred.results[0].created_at,
    };
  },
  async vouchers(db, id) {
    const row = await stmt(
      db,
      `SELECT v.*,s.reference,s.buyer_name,s.buyer_email,s.payment_method,s.payment_reference,s.created_at AS sold_at
 FROM starred_vouchers x JOIN voucher_register v ON v.id=x.item_id JOIN sales s ON s.id=v.sale_id WHERE v.id=?`,
      id,
    ).first();
    if (!row) gone();
    return {
      ...starredVoucher(row),
      buyerName: row.buyer_name,
      buyerEmail: row.buyer_email,
      paymentMethod: row.payment_method,
      paymentReference: row.payment_reference,
      saleReference: row.reference,
      soldAt: row.sold_at,
      uses: await redemptionHistory(db, "voucher_id", id),
    };
  },
};
async function importedBooking(db, id) {
  if (
    !(await stmt(
      db,
      "SELECT item_id FROM starred_imported_appointments WHERE item_id=?",
      id,
    ).first())
  )
    gone();
  const { values } = await importedAppointment(db, id, READER.role);
  return {
    kind: "imported",
    id,
    date: values.date,
    start: values.start,
    duration: values.duration,
    status: values.status,
    serviceName: values.serviceName,
    client:
      (values.clientId &&
        contact(await stmt(db, CONTACT, values.clientId).first())) ||
      (values.clientName ? contact({ name: values.clientName }) : null),
    therapistName: values.therapistName,
    // Fresha's file says that somebody was asked for, and that was the therapist.
    requestedTherapistName:
      values.requestState === "yes" ? values.therapistName : null,
    roomName: values.roomName,
    bed: values.bed,
    grossCents: values.grossCents,
    netCents: values.netCents,
    payment: null,
    vouchers: [],
    tags: [],
    note: values.note,
    createdAt: null,
  };
}

/**
 * Which therapists and tables are taken at one time, each of them once: neither by
 * whom, nor how often, nor whether by a booking or by blocked time. Only what the
 * account sees stops it. The rest is “hidden”: it can book there all the same, and
 * without this answer it would not know that two will meet.
 */
async function takenThen(db, user, params) {
  const date = isoDate(params.get("date")),
    start = integer(Number(params.get("start")), 0, 1435, "start time"),
    duration = integer(Number(params.get("duration")), 5, 1440, "duration"),
    during = [date, start + duration, start];
  const [bookings, blocks] = await db.batch([
    stmt(
      db,
      `SELECT a.therapist_id,a.room_id,a.bed,${seen(user, "appointment", "a.id")} AS seen FROM appointments a
 WHERE a.date=? AND a.start_minute<? AND a.start_minute+a.duration>? AND a.status NOT IN ('cancelled','no_show')`,
      ...during,
    ),
    stmt(
      db,
      `SELECT b.resource_id,b.bed,r.capacity,${seen(user, "block", "b.id")} AS seen
 FROM calendar_blocks b LEFT JOIN rooms r ON b.resource_type='room' AND r.id=b.resource_id
 WHERE b.date=? AND b.start_minute<? AND b.start_minute+b.duration>? AND b.blocks_availability=1 AND b.deleted_at IS NULL`,
      ...during,
    ),
  ]);
  const taken = { appointments: new Set(), hidden: new Set() },
    take = (row, place) =>
      taken[row.seen ? "appointments" : "hidden"].add(JSON.stringify(place));
  for (const row of bookings.results) {
    take(row, { therapistId: row.therapist_id });
    take(row, { roomId: row.room_id, bed: row.bed });
  }
  // On an earlier day blocked time stands in nobody's way.
  for (const row of date < belgradeToday() ? [] : blocks.results) {
    if (!row.capacity) take(row, { therapistId: row.resource_id });
    // Without a table the whole room is closed.
    for (let bed = 0; bed < row.capacity; bed++)
      if ((row.bed ?? bed) === bed) take(row, { roomId: row.resource_id, bed });
  }
  const places = (keys) =>
    [...keys]
      .sort()
      .map((place) => ({ date, start, duration, ...JSON.parse(place) }));
  return {
    appointments: places(taken.appointments),
    hidden: places(taken.hidden),
  };
}

/**
 * The table for a booking that such an account moves. The page offers one that is
 * free as far as it can tell. When something has it all the same, and nothing has
 * the other one in that room, the booking goes there.
 */
export async function freeTable(db, id, booking) {
  const { date, start_minute: start, duration, room_id: room, bed } = booking,
    { results } = await stmt(
      db,
      `SELECT t.value AS bed,(EXISTS(SELECT 1 FROM appointments a WHERE a.date=?1 AND a.start_minute<?3 AND a.start_minute+a.duration>?2
 AND a.room_id=r.id AND a.bed=t.value AND a.id!=?5 AND a.status NOT IN ('cancelled','no_show'))
 OR EXISTS(SELECT 1 FROM calendar_blocks b WHERE b.date=?1 AND b.start_minute<?3 AND b.start_minute+b.duration>?2
 AND b.resource_type='room' AND b.resource_id=r.id AND (b.bed IS NULL OR b.bed=t.value)
 AND b.blocks_availability=1 AND b.deleted_at IS NULL AND b.date>=?6)) AS taken
 FROM rooms r JOIN json_each('[0,1]') t ON t.value<r.capacity WHERE r.id=?4`,
      date,
      start,
      start + duration,
      room,
      id,
      belgradeToday(),
    ).all(),
    taken = new Map(results.map((row) => [row.bed, !!row.taken]));
  return taken.get(bed) && taken.get(1 - bed) === false ? 1 - bed : bed;
}

/**
 * Opens a client whose own phone, email or Instagram was typed in full. That is
 * how a client whom this account does not see yet comes to a new booking or sale.
 */
async function openClient(request, db, user, id) {
  requirePermission(user, "clients", "bookings", "vouchers");
  const body = await readJSON(request, 4096),
    matches = await clientMatches(db, user, {
      phone: clientPhone(body.phone ?? ""),
      email: email(body.email ?? ""),
      instagram: instagramHandle(body.instagram ?? ""),
    });
  if (!matches.some((client) => client.id === id))
    fail(404, "No client has these contact details.");
  await db.batch(starStatements(db, user, "client", id, true));
  return stmt(
    db,
    `SELECT c.id,c.name,c.phone,c.email,COALESCE(i.instagram,'') AS instagram
 FROM clients c LEFT JOIN client_instagram i ON i.client_id=c.id WHERE c.id=?`,
    id,
  ).first();
}

// Every other address that is open to the account, with what its :id has to be
// for the account to see it. A * is something that everyone may see. An address
// that is not here stays closed, also one that is added to the app later.
const open = Object.entries({
  "GET /catalogue": null,
  "POST /services": null,
  "PUT /services/*": null,
  "PUT /therapists/*": null,
  "GET /photos/therapists/*": null,
  "GET /photos/clients/:id": "client",
  "PUT /photos/clients/:id": "client",
  "GET /appointments": null,
  "POST /appointments": null,
  "PUT /appointments/:id": "appointment",
  "GET /history/appointments/:id": "imported",
  "PATCH /history/appointments/:id": "imported",
  "POST /calendar-blocks": null,
  "PUT /calendar-blocks/:id": "block",
  "DELETE /calendar-blocks/:id": "block",
  "GET /clients": null,
  "POST /clients": null,
  "GET /clients/matches": null,
  "GET /clients/:id": "client",
  "PUT /clients/:id": "client",
  "GET /clients/:id/calendar-context": "client",
  "GET /clients/:id/history": "client",
  "GET /tags": null,
  "GET /tags/suggestions": null,
  "PATCH /tags/clients/:id": "client",
  "GET /packages": null,
  "POST /packages": null,
  "GET /packages/eligible": null,
  "GET /packages/:id": "package",
  "PUT /packages/:id": "package",
  "POST /packages/:id/changes": "package",
  "POST /packages/:id/uses": "package",
  "DELETE /packages/:id/uses/*": "package",
  "GET /sales/settings": null,
  "PUT /sales/settings": null,
  "GET /sales/checkout-options": null,
  "POST /sales/preview": null,
  "POST /sales/checkout": null,
  "GET /sales/orders/:id": "sale",
  "GET /sales/vouchers": null,
  "GET /sales/vouchers.csv": null,
  "GET /sales/vouchers/:id": "voucher",
  "GET /sales/vouchers/:id/print": "voucher",
  "POST /sales/vouchers/:id/gift-link": "voucher",
  "POST /sales/vouchers/:id/email-preview": "voucher",
  "POST /sales/vouchers/:id/correction-preview": "voucher",
  "POST /sales/vouchers/:id/change": "changed",
  "GET /sales/deliveries/:id": "delivery",
  "POST /sales/deliveries/:id/send": "delivery",
  "GET /sales/voucher-lookup": null,
  "GET /sales/redemption-appointments": null,
  "GET /sales/appointments/:id": "appointment",
  "POST /sales/redemptions": null,
  "POST /sales/redemptions/:id/reverse": "use",
  "GET /reports/appointments": null,
  "GET /reports/appointments.csv": null,
  "GET /reports/vouchers": null,
  "GET /reports/vouchers.csv": null,
}).map(([address, kind]) => ({
  kind,
  pattern: new RegExp(
    `^${address
      .replaceAll(".", "\\.")
      .replace("*", "[^/.]+")
      .replace(":id", "([^/.]+)")}$`,
  ),
}));
// What has no star of its own belongs to a voucher, or to a booking.
const belongs = {
  sale: "SELECT 1 FROM gift_vouchers v JOIN starred_vouchers x ON x.item_id=v.id WHERE v.sale_id=?",
  delivery:
    "SELECT 1 FROM voucher_deliveries d JOIN starred_vouchers x ON x.item_id=d.voucher_id WHERE d.id=?",
  // The star of a corrected voucher is on the new one already when the same
  // correction arrives once more.
  changed: `SELECT 1 FROM starred_vouchers x WHERE x.item_id=?1
 UNION ALL SELECT 1 FROM voucher_changes c JOIN starred_vouchers x ON x.item_id=c.replacement_id WHERE c.voucher_id=?1`,
  use: `SELECT 1 FROM voucher_redemptions r WHERE r.id=? AND (
 EXISTS(SELECT 1 FROM starred_vouchers WHERE item_id=r.voucher_id) OR
 EXISTS(SELECT 1 FROM starred_appointments WHERE item_id=r.appointment_id))`,
};

/** What stands above for a request like "GET /clients/c1", if it is open. */
export const openAddress = (address) =>
  open.find(({ pattern }) => pattern.test(address));

async function ensureSchemas(db) {
  await ensurePhotoSchema(db);
  await ensureCalendarBlockSchema(db);
  await ensureClientContacts(db);
  await ensureTagSchema(db);
  await ensureMassagePackageSchema(db);
  await ensureVoucherChangeSchema(db);
  await ensureImportedAppointments(db);
  await ensureStarSchema(db);
}

/** An answer, or null when the usual routes may go on with this request. */
export async function starredRoutes(request, db, user) {
  const { pathname, searchParams } = new URL(request.url),
    path = pathname.replace(/^\/api/, ""),
    { method } = request,
    [, section, id] =
      path.match(/^\/starred\/(bookings|packages|vouchers)(?:\/([^/]+))?$/) ||
      [],
    [, client] = path.match(/^\/clients\/([^/]+)\/open$/) || [];
  await ensureSchemas(db);
  if (section && method === "GET")
    return Response.json(
      id
        ? { item: await details[section](db, text(id, 100, "record")) }
        : await readList(db, section, searchParams),
    );
  if (client && method === "POST")
    return Response.json({
      client: await openClient(request, db, user, client),
    });
  if (path === "/calendar-free" && method === "GET") {
    requirePermission(user, "bookings");
    return Response.json(await takenThen(db, user, searchParams));
  }
  const address = `${method} ${path}`,
    route = openAddress(address);
  if (!route) fail(403, "You do not have access to this action.");
  if (!route.kind) return null;
  const [, named] = address.match(route.pattern);
  if (!belongs[route.kind]) await requireSeen(db, user, route.kind, named);
  else if (!(await stmt(db, belongs[route.kind], named).first())) gone();
  return null;
}
