import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { defaultWeek } from "../src/domain.mjs";
import { receptionToday } from "../src/reception-today.mjs";

const url = "https://rei.example/api/reports/today";
const reception = { role: "reception" };

test("today's report rejects historical filters and therapist access", async () => {
  await assert.rejects(
    receptionToday(new Request(`${url}?date=2026-03-28`), null, reception),
    { status: 400 },
  );
  await assert.rejects(
    receptionToday(new Request(url), null, { role: "therapist" }),
    { status: 403 },
  );
});

test("today's report follows Belgrade midnight and counts prepaid sales and treatment amounts once", async () => {
  using sqlite = new DatabaseSync(":memory:");
  sqlite.exec(await readFile("migrations/0001_core.sql", "utf8"));
  const db = {
    prepare: (sql) => ({
      sql,
      bind: (...params) => ({
        first: async () => sqlite.prepare(sql).get(...params),
      }),
    }),
    batch: async (statements) =>
      statements.map(({ sql }) => ({
        results: sql.startsWith("PRAGMA")
          ? sqlite.prepare(sql).all()
          : (sqlite.exec(sql), []),
      })),
  };
  const request = new Request(url);
  const instant = new Date("2026-03-29T16:00:00Z");
  const date = "2026-03-29";
  const stamp = instant.toISOString();
  const run = (sql, ...params) => sqlite.prepare(sql).run(...params);
  const empty = await receptionToday(request, db, { role: "owner" }, instant);
  assert.deepEqual(await empty.json(), {
    date,
    timeZone: "Europe/Belgrade",
    salesCents: 0,
    treatmentCents: 0,
    refundsCents: 0,
  });

  run(
    "INSERT INTO therapists(id,name,weekly_json,created_at,updated_at) VALUES('staff','Test Therapist',?,?,?)",
    JSON.stringify(defaultWeek()),
    stamp,
    stamp,
  );
  run(
    "INSERT INTO users(id,email,name,password_hash,role,created_at) VALUES('desk','example@rei.example','Test Reception','unused','reception',?)",
    stamp,
  );
  run(
    "INSERT INTO clients(id,name,created_at,updated_at) VALUES('client','Test Client',?,?)",
    stamp,
    stamp,
  );
  run(
    "INSERT INTO services(id,name,duration,price_cents,created_at,updated_at) VALUES('service','Test Massage',60,10000,?,?)",
    stamp,
    stamp,
  );

  const issue = (id, at, cents) => {
    run(
      `INSERT INTO sales(id,reference,request_id,request_hash,buyer_name,buyer_email,
        payment_method,payment_reference,total_cents,created_by,created_at)
       VALUES(?,?,?,'hash','Test Buyer','','cash','',?,'desk',?)`,
      id,
      id,
      id,
      cents,
      at,
    );
    run(
      `INSERT INTO gift_vouchers(id,sale_id,code,kind,service_name,price_cents,recipient_name,
        sender_name,message,design_json,issued_at) VALUES(?,?,?,'amount','',?,'','','','{}',?)`,
      id,
      id,
      id,
      cents,
      at,
    );
  };
  issue("previous", "2026-03-28T22:59:59.999Z", 50000);
  issue("first", "2026-03-28T23:00:00.000Z", 30000);
  issue("last", "2026-03-29T21:59:59.999Z", 40000);
  issue("next", "2026-03-29T22:00:00.000Z", 41000);
  issue("refund", stamp, 16000);
  issue("earlier", "2026-03-20T10:00:00.000Z", 25000);
  issue("settled", "2026-03-20T10:00:00.000Z", 27000);
  const refund = (id, cents, at) =>
    run(
      `INSERT INTO voucher_changes(id,voucher_id,request_id,request_hash,kind,expected_remaining_cents,
      amount_cents,reason,payment_method,created_by,created_at)
     VALUES(?,?,?,'hash','refund',?,?,'Test correction','cash','desk',?)`,
      id,
      id,
      id,
      cents,
      cents,
      at,
    );
  // Sold and refunded today: today's sales already exclude it.
  refund("refund", 16000, stamp);
  // Sold earlier and refunded today: the money left the register today.
  refund("earlier", 25000, "2026-03-29T21:59:59.999Z");
  refund("settled", 27000, "2026-03-28T22:59:59.999Z");

  const soldPackage = (id, soldOn, cents) => {
    run(
      `INSERT INTO massage_packages(id,code,buyer_client_id,request_id,request_hash,mutation_id,
        created_by,created_at,updated_by,updated_at) VALUES(?,?,'client',?,'hash',?,'desk',?,'desk',?)`,
      id,
      id,
      id,
      id,
      stamp,
      stamp,
    );
    run(
      "INSERT INTO massage_package_sales VALUES(?,?,'cash',?)",
      id,
      cents,
      soldOn,
    );
  };
  const closePackage = (id, kind, cents) =>
    run(
      `INSERT INTO massage_package_changes(id,package_id,request_id,request_hash,kind,units,
        amount_cents,payment_method,reason,created_by,created_at)
       VALUES(?,?,?,'hash',?,10,?,?,'Test correction','desk',?)`,
      id,
      id,
      id,
      kind,
      cents,
      kind === "refund" ? "cash" : "",
      stamp,
    );
  // Today's mistake counts as zero, today's refund keeps the rest of the sale.
  soldPackage("mistake", date, 90000);
  closePackage("mistake", "void", 90000);
  soldPackage("returned", date, 80000);
  closePackage("returned", "refund", 60000);
  soldPackage("sold-earlier", "2026-03-20", 70000);
  closePackage("sold-earlier", "refund", 7000);

  const appointment = (id, day, start, status, net) =>
    run(
      `INSERT INTO appointments(id,client_id,therapist_id,service_id,service_name,date,start_minute,
      duration,room_id,bed,status,gross_cents,net_cents,created_at,updated_at,updated_by,mutation_id)
     VALUES(?,'client','staff','service','Test Massage',?,?,60,'r1',0,?,10000,?,?,?,'desk',?)`,
      id,
      day,
      start,
      status,
      net,
      stamp,
      stamp,
      id,
    );
  appointment("cash", date, 600, "done", 5000);
  appointment("voucher", date, 660, "done", 8000);
  appointment("package", date, 720, "done", 10000);
  appointment("booked", date, 780, "booked", 10000);
  appointment("cancelled", date, 840, "cancelled", 10000);
  appointment("no-show", date, 900, "no_show", 10000);
  appointment("older", "2026-03-28", 600, "done", 1000);
  run(
    `INSERT INTO voucher_redemptions(id,request_id,request_hash,voucher_id,appointment_id,
      appointment_version,applied_cents,debited_cents,redeemed_on,appointment_json,created_by,created_at)
     VALUES('use','use','hash','previous','voucher',1,2000,2000,?,'{}','desk',?)`,
    date,
    stamp,
  );
  run(
    `INSERT INTO massage_packages(id,code,buyer_client_id,request_id,request_hash,mutation_id,
      created_by,created_at,updated_by,updated_at)
     VALUES('package','PKG-TEST','client','package','hash','package','desk',?,'desk',?)`,
    stamp,
    stamp,
  );
  run("INSERT INTO massage_package_services VALUES('package','service',60)");
  run(
    "INSERT INTO massage_package_sales VALUES('package',100000,'cash',?)",
    date,
  );
  run(
    "INSERT INTO appointment_package_payments VALUES('package','package','package','client','service',60,1,'desk',?)",
    stamp,
  );

  const response = await receptionToday(request, db, reception, instant);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await response.json(), {
    date,
    timeZone: "Europe/Belgrade",
    salesCents: 190000,
    treatmentCents: 11000,
    refundsCents: 32000,
  });

  const nextDay = await receptionToday(
    request,
    db,
    reception,
    new Date("2026-03-29T22:00:00.000Z"),
  );
  assert.deepEqual(await nextDay.json(), {
    date: "2026-03-30",
    timeZone: "Europe/Belgrade",
    salesCents: 41000,
    treatmentCents: 0,
    refundsCents: 0,
  });
});
