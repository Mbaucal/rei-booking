import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { Log, LogLevel, Miniflare, convertV4MiniflareOptions } from "miniflare";
import { belgradeToday } from "../src/reports.mjs";
import { ensureSalesSchema } from "../src/sales-schema.mjs";
import { digest, token } from "../src/security.mjs";
import { VOUCHER_CODE_SEQUENCE_SCHEMA } from "../src/voucher-code-sequence.mjs";
import { DEFAULT_DESIGN } from "../src/voucher-render.mjs";

const origin = "https://fictional-voucher-codes.example";
const code = (number) => `R-${String(number).padStart(5, "0")}`;
const legacy = [
  "REI-A102-B203-C304-D405-E506-F607",
  "REI-ABC0-DEF1-1234-5678-AABB-CCCC",
];

function coreStatements(sql) {
  const statements = [];
  let current = "";
  for (const line of sql.split("\n")) {
    current += line + "\n";
    if (
      current.trimStart().startsWith("CREATE TRIGGER")
        ? /^END;\s*$/.test(line)
        : line.trimEnd().endsWith(";")
    ) {
      statements.push(current.trim());
      current = "";
    }
  }
  assert.equal(current.trim(), "");
  return statements;
}

test("Short native voucher codes through Worker and D1", async (t) => {
  const modules = [
    "worker.mjs",
    ...(await readdir("src")).filter(
      (name) => name !== "worker.mjs" && name.endsWith(".mjs"),
    ),
  ];
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: modules.map((name) => ({
        type: "ESModule",
        path: resolve("src", name),
      })),
      modulesRoot: resolve("src"),
      compatibilityDate: "2026-09-22",
      compatibilityFlags: ["nodejs_compat"],
      bindings: { APP_ORIGIN: origin, APP_ENV: "test", EMAIL_ENABLED: "false" },
      d1Databases: { DB: "voucher-code-integration" },
      log: new Log(LogLevel.ERROR),
    }),
  );
  t.after(() => mf.dispose());
  const db = await mf.getD1Database("DB");
  const sql = (query, ...args) => db.prepare(query).bind(...args);
  await db.batch(
    coreStatements(await readFile("migrations/0001_core.sql", "utf8")).map(
      (statement) => db.prepare(statement),
    ),
  );
  const user = "voucher-code-owner",
    session = token(),
    csrf = token(),
    stamp = new Date().toISOString();
  await sql(
    `INSERT INTO users(id,email,name,password_hash,role,created_at)
     VALUES(?,'fictional-owner@example.test','Fictional owner','unused','owner',?)`,
    user,
    stamp,
  ).run();
  await sql(
    `INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at)
     VALUES(?,?,?,?,?)`,
    digest(session),
    user,
    csrf,
    Date.now() + 3_600_000,
    stamp,
  ).run();
  async function request(
    path,
    body,
    expected = body === undefined ? 200 : 201,
  ) {
    const response = await mf.dispatchFetch(origin + "/api" + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        origin,
        cookie: "__Host-rei_session=" + session,
        "x-csrf-token": csrf,
        "content-type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = await response.json();
    if (expected !== null)
      assert.equal(response.status, expected, JSON.stringify(data));
    return { status: response.status, data };
  }
  const oldSale = "fictional-existing-voucher-sale";
  async function seedExisting(codes) {
    await ensureSalesSchema(db);
    await sql(
      `INSERT INTO sales(id,reference,request_id,request_hash,buyer_name,buyer_email,payment_method,payment_reference,total_cents,created_by,created_at)
       VALUES(?,'Fictional historical sale','fictional-legacy-checkout','fixture-hash','','','cash','',?,?,?)`,
      oldSale,
      codes.length * 470000,
      user,
      stamp,
    ).run();
    for (const [index, value] of codes.entries()) {
      await sql(
        `INSERT INTO gift_vouchers(id,sale_id,code,kind,service_name,price_cents,recipient_name,sender_name,message,design_json,issued_at)
         VALUES(?,?,?,'amount','Custom amount',470000,'Fictional archived guest','','',?,?)`,
        `old-${index}`,
        oldSale,
        value,
        JSON.stringify(DEFAULT_DESIGN),
        stamp,
      ).run();
    }
  }
  const checkout = (body, expected) =>
    request("/sales/checkout", body, expected);
  const cart = (...names) => ({
    requestId: randomUUID(),
    paymentMethod: "cash",
    paymentConfirmed: true,
    items: names.map((recipientName) => ({
      kind: "amount",
      priceCents: 470000,
      recipientName,
      expiresOn: null,
      design: DEFAULT_DESIGN,
    })),
  });
  const lookup = async (value) =>
    (await request("/sales/voucher-lookup?code=" + encodeURIComponent(value)))
      .data.voucher;
  const sequence = async () =>
    (
      await db
        .prepare("SELECT last_number FROM voucher_code_sequence WHERE id=1")
        .first()
    ).last_number;
  const issued = ({ data }) => data.sale.vouchers;
  const receipt = (result) =>
    issued(result).map(({ id, code, recipientName }) => ({
      id,
      code,
      recipientName,
    }));

  await seedExisting([
    ...legacy,
    "R-00007",
    "R-12",
    "R-000999",
    "R-99998-EXTERNAL",
  ]);
  await t.test(
    "bootstraps existing canonical codes and returns each cart in issuance order",
    async () => {
      assert.equal(
        await db
          .prepare(
            "SELECT name FROM sqlite_schema WHERE name='voucher_code_sequence'",
          )
          .first(),
        null,
      );
      const names = ["Fictional first recipient", "Fictional second recipient"];
      const result = await checkout(cart(...names));
      assert.deepEqual(
        issued(result).map((voucher) => voucher.code),
        [code(8), code(9)],
      );
      assert.deepEqual(
        issued(result).map((voucher) => voucher.recipientName),
        names,
      );
      assert.match(result.data.sale.reference, /^REI-S-[A-F0-9]{12}$/u);
      assert.equal(await sequence(), 9);
      const migration = await readFile(
        "migrations/0023_voucher_code_sequence.sql",
        "utf8",
      );
      assert.equal(
        migration,
        VOUCHER_CODE_SEQUENCE_SCHEMA.join(";\n\n") + ";\n",
      );
      await db.batch(
        VOUCHER_CODE_SEQUENCE_SCHEMA.map((statement) => db.prepare(statement)),
      );
      assert.equal(await sequence(), 9);
    },
  );

  await t.test(
    "concurrent multi-item carts are separate, contiguous and replay safely during an unrelated upload",
    async () => {
      const rows = [
        ["qa-1", "Fictional first import"],
        ["qa-2", "Fictional second import"],
      ];
      const { data: upload } = await request("/clients/import/bulk/start", {
        headers: ["ID", "Name"],
        mapping: { sourceId: 0, name: 1 },
        source: "fresha",
        total: rows.length,
        fileHash: digest(JSON.stringify(rows)),
      });
      await request(
        `/clients/import/bulk/${upload.id}/upload`,
        { offset: 0, rows: rows.slice(0, 1) },
        200,
      );
      const readUpload = () =>
        sql(
          "SELECT uploaded,phase FROM client_bulk_uploads WHERE import_id=?",
          upload.id,
        ).first();
      assert.deepEqual(await readUpload(), { uploaded: 1, phase: "upload" });
      assert.equal(await sequence(), 9);

      const first = cart("First cart one", "First cart two"),
        second = cart(
          "Second cart one",
          "Second cart two",
          "Second cart three",
        );
      const [left, duplicate, right] = await Promise.all([
        checkout(first, null),
        checkout(first, null),
        checkout(second),
      ]);
      assert.deepEqual([left.status, duplicate.status].sort(), [200, 201]);
      assert.equal(left.data.sale.id, duplicate.data.sale.id);
      assert.deepEqual(receipt(left), receipt(duplicate));
      assert.notEqual(left.data.sale.id, right.data.sale.id);
      for (const [result, sent] of [
        [left, first],
        [right, second],
      ]) {
        const vouchers = issued(result);
        const start = Number(vouchers[0].code.slice(2));
        assert.deepEqual(
          vouchers.map(({ code }) => code),
          sent.items.map((_, index) => code(start + index)),
        );
        assert.deepEqual(
          vouchers.map(({ recipientName }) => recipientName),
          sent.items.map(({ recipientName }) => recipientName),
        );
      }
      assert.deepEqual(
        [...issued(left), ...issued(right)].map(({ code }) => code).sort(),
        [10, 11, 12, 13, 14].map(code),
      );
      assert.deepEqual(receipt(await checkout(first, 200)), receipt(left));
      await checkout({ ...first, items: first.items.slice(0, 1) }, 409);
      assert.equal(await sequence(), 14);
      assert.deepEqual(await readUpload(), { uploaded: 1, phase: "upload" });
    },
  );

  await t.test(
    "a failed second insertion rolls back the whole sale and its numbers before retry",
    async () => {
      const body = {
        ...cart("Fixture first insertion", "Fixture abort second insertion"),
        newBuyer: {
          name: "Fictional rollback buyer",
          email: "rollback@example.test",
        },
      };
      await db
        .prepare(
          `CREATE TRIGGER qa_abort_voucher BEFORE INSERT ON gift_vouchers
       WHEN NEW.recipient_name='Fixture abort second insertion' BEGIN
       SELECT RAISE(ABORT,'voucher_treatment_changed'); END`,
        )
        .run();
      try {
        await checkout(body, 409);
        assert.equal(await sequence(), 14);
        assert.equal(
          await sql(
            "SELECT id FROM sales WHERE request_id=?",
            body.requestId,
          ).first(),
          null,
        );
        assert.equal(
          await sql(
            "SELECT id FROM clients WHERE email=?",
            body.newBuyer.email,
          ).first(),
          null,
        );
        assert.equal(
          await sql(
            "SELECT id FROM gift_vouchers WHERE recipient_name=?",
            body.items[0].recipientName,
          ).first(),
          null,
        );
      } finally {
        await db.prepare("DROP TRIGGER qa_abort_voucher").run();
      }
      const result = await checkout(body);
      assert.deepEqual(
        issued(result).map(({ code }) => code),
        [code(15), code(16)],
      );
      assert.deepEqual(receipt(await checkout(body, 200)), receipt(result));
      assert.equal(await sequence(), 16);
    },
  );

  await t.test(
    "legacy long code redemption is unchanged and its correction gets one new number",
    async () => {
      const redeemable = await lookup(legacy[0].toLowerCase());
      assert.equal(redeemable.code, legacy[0]);
      const { data: therapist } = await request("/therapists", {
        name: "Fictional therapist",
      });
      const { data: service } = await request("/services", {
        name: "Fictional massage",
        duration: 60,
        priceCents: 470000,
        color: "#2e87a0",
      });
      const {
        data: { appointment },
      } = await request("/appointments", {
        date: belgradeToday(),
        start: 600,
        duration: 60,
        therapistId: therapist.id,
        serviceId: service.id,
        roomId: "r1",
        bed: 0,
        status: "done",
        grossCents: 470000,
        netCents: 470000,
      });
      await request("/sales/redemptions", {
        requestId: randomUUID(),
        voucherId: redeemable.id,
        appointmentId: appointment.id,
        appointmentVersion: appointment.version,
        appliedCents: 470000,
        confirmed: true,
      });
      assert.equal((await lookup(legacy[0])).status, "redeemed");
      assert.equal(await sequence(), 16);

      const original = await lookup(legacy[1]);
      const change = `/sales/vouchers/${original.id}/change`;
      const body = {
        requestId: randomUUID(),
        kind: "replaced",
        expectedRemainingCents: 470000,
        reason: "Fictional recipient correction",
        confirmed: true,
        details: {
          recipientName: "Corrected fictional recipient",
          expiresOn: null,
          design: DEFAULT_DESIGN,
        },
      };
      const [first, replay] = await Promise.all([
        request(change, body, null),
        request(change, body, null),
      ]);
      assert.deepEqual([first.status, replay.status].sort(), [200, 201]);
      assert.equal(first.data.replacementId, replay.data.replacementId);
      const replacement = await lookup(code(17).toLowerCase());
      assert.equal(replacement.id, first.data.replacementId);
      assert.equal(replacement.saleId, original.saleId);
      assert.equal(replacement.recipientName, body.details.recipientName);
      assert.equal((await lookup(legacy[1])).status, "replaced");
      await request(
        change,
        { ...body, reason: "Different fictional correction" },
        409,
      );
      assert.equal(await sequence(), 17);
      assert.equal(
        issued(await checkout(cart("After corrected copy")))[0].code,
        code(18),
      );
    },
  );

  await t.test(
    "the sequence grows beyond five digits without changing lookup",
    async () => {
      await db
        .prepare(
          "UPDATE voucher_code_sequence SET last_number=99998 WHERE id=1",
        )
        .run();
      const result = await checkout(
        cart("Last five-digit code", "First six-digit code"),
      );
      assert.deepEqual(
        issued(result).map(({ code }) => code),
        ["R-99999", "R-100000"],
      );
      assert.equal((await lookup("r-100000")).id, issued(result)[1].id);
      assert.equal(await sequence(), 100000);
    },
  );
});
