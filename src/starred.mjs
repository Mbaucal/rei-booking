import { calendarPeriod, loadCalendarHistory } from "./calendar-history.mjs";
import { readCatalogue } from "./catalogue.mjs";
import { ensureClientContacts } from "./client-contacts.mjs";
import {
  clientPhoneKey,
  contains,
  integer,
  projectAppointment,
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
import { ensurePhotoSchema } from "./photo-schema.mjs";
import { photoRoute } from "./photos.mjs";
import { belgradeMidnight, belgradeToday, shiftDate } from "./reports.mjs";
import { voucherView } from "./sales.mjs";
import { fail } from "./security.mjs";
import { ensureStarSchema } from "./star-schema.mjs";
import { ensureTagSchema } from "./tag-schema.mjs";
import { ensureVoucherChangeSchema } from "./voucher-change-schema.mjs";
import { redemptionHistory } from "./voucher-redemption.mjs";

// The whole app of an account with "Starred only": a calendar and lists of the
// bookings, packages and vouchers that have a star, with everything that belongs
// to them. It looks and changes nothing.
const PAGE_SIZE = 50;
// What has a star is shown complete, as the owner sees it.
const READER = { role: "owner" };
const stmt = (db, sql, ...args) => db.prepare(sql).bind(...args);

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
      ...voucherView(row),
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
 * The calendar that everyone has, with only the bookings that have a star. What
 * has no time of its own, a package or a voucher, stands on the day of its sale.
 */
async function readCalendar(db, days) {
  const { from, to } = calendarPeriod(days),
    sold = [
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
  const [imported, [bookings, packages, vouchers]] = await Promise.all([
    loadCalendarHistory(db, { from, to }, READER, { starredOnly: true }),
    db.batch([
      stmt(
        db,
        `SELECT a.*,s.color,c.name AS client_name FROM appointments a
 JOIN services s ON s.id=a.service_id LEFT JOIN clients c ON c.id=a.client_id
 WHERE a.date BETWEEN ? AND ? AND EXISTS(SELECT 1 FROM starred_appointments WHERE item_id=a.id)
 ORDER BY a.date,a.start_minute`,
        from,
        to,
      ),
      soldThen(lists.packages),
      soldThen(lists.vouchers),
    ]),
  ]);
  return {
    appointments: bookings.results.map((row) =>
      projectAppointment(row, READER.role),
    ),
    blocks: [],
    history: {
      appointments: imported.appointments,
      therapists: imported.therapists,
    },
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
      ...voucherView(row),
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

export async function starredRoutes(request, db, user) {
  const { pathname, searchParams } = new URL(request.url),
    calendar = pathname === "/api/appointments",
    team = pathname === "/api/catalogue",
    [, portrait] = pathname.match(/^\/api\/photos\/therapists\/([^/]+)$/) || [],
    [, section, id] =
      pathname.match(
        /^\/api\/starred\/(bookings|packages|vouchers)(?:\/([^/]+))?$/,
      ) || [];
  if (request.method !== "GET" || !(calendar || team || portrait || section))
    fail(
      403,
      "Your account sees the bookings, packages and vouchers with a star, and changes nothing.",
    );
  if (team || portrait) {
    await ensurePhotoSchema(db);
    return team
      ? Response.json(await readCatalogue(db, user))
      : photoRoute(request, db, user, "therapists", portrait);
  }
  await ensureClientContacts(db);
  await ensureTagSchema(db);
  await ensureMassagePackageSchema(db);
  await ensureVoucherChangeSchema(db);
  await ensureImportedAppointments(db);
  await ensureStarSchema(db);
  if (calendar)
    return Response.json(
      await readCalendar(db, Object.fromEntries(searchParams)),
    );
  return Response.json(
    id
      ? { item: await details[section](db, text(id, 100, "record")) }
      : await readList(db, section, searchParams),
  );
}
