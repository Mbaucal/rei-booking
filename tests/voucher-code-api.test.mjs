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
  async function redeemFully(voucher, start = 600) {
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
      start,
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
      voucherId: voucher.id,
      appointmentId: appointment.id,
      appointmentVersion: appointment.version,
      appliedCents: 470000,
      confirmed: true,
    });
  }

  await seedExisting([
    ...legacy,
    "R-00007",
    "R-12",
    "R-000999",
    "R-99998-EXTERNAL",
    "old-lower-code",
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
      await redeemFully(redeemable);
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

  await t.test(
    "manual codes normalize and automatic codes skip only those already claimed",
    async () => {
      const before = await sequence();
      const manual = cart(
        "Existing claim",
        "High claim",
        "Unpadded code",
        "Padded code",
      );
      const claims = [code(before + 2), code(before + 50000), "R-1", "R-00001"];
      manual.items.forEach((item, index) => {
        item.code = claims[index].toLowerCase();
      });
      assert.deepEqual(
        new Set(issued(await checkout(manual)).map((v) => v.code)),
        new Set(claims),
      );
      assert.equal(await sequence(), before);

      const body = cart(
        "Omitted code",
        "Custom code",
        "Blank code",
        "Second custom",
      );
      body.items[1].code = "  team-gift-42  ";
      body.items[2].code = "   ";
      body.items[3].code = code(before + 1).toLowerCase();
      const { data: preview } = await request(
        "/sales/preview",
        body.items[1],
        200,
      );
      assert.match(preview.html, /TEAM-GIFT-42/);
      assert.match(preview.html, /PREVIEW/);
      assert.equal(await sequence(), before);

      const result = await checkout(body);
      assert.deepEqual(
        Object.fromEntries(
          issued(result).map((v) => [v.recipientName, v.code]),
        ),
        {
          "Omitted code": code(before + 3),
          "Custom code": "TEAM-GIFT-42",
          "Blank code": code(before + 4),
          "Second custom": code(before + 1),
        },
      );
      const normalized = structuredClone(body);
      normalized.items[1].code = "TEAM-GIFT-42";
      normalized.items[2].code = null;
      normalized.items[3].code = code(before + 1);
      assert.deepEqual(
        receipt(await checkout(normalized, 200)),
        receipt(result),
      );
      normalized.items[1].code = "DIFFERENT-CODE";
      await checkout(normalized, 409);
      assert.equal(await sequence(), before + 4);
    },
  );

  await t.test(
    "invalid and duplicate codes reject the entire cart",
    async () => {
      const fixture = cart("Fixture closed voucher");
      fixture.items[0].code = "FIXTURE-CLOSED-27";
      const [closed] = issued(await checkout(fixture));
      await request(`/sales/vouchers/${closed.id}/change`, {
        requestId: randomUUID(),
        kind: "void",
        expectedRemainingCents: closed.remainingCents,
        reason: "Fictional duplicate voucher",
        confirmed: true,
        noPaymentConfirmed: true,
      });
      const snapshot = () =>
        db
          .prepare(
            `SELECT
      (SELECT last_number FROM voucher_code_sequence WHERE id=1) AS sequence,
      (SELECT count(*) FROM sales) AS sales,
      (SELECT count(*) FROM gift_vouchers) AS vouchers,
      (SELECT count(*) FROM clients) AS clients,
      (SELECT count(*) FROM audit_log) AS audit`,
          )
          .first();
      const before = await snapshot();
      const reject = async (sentCodes, status) => {
        const body = cart(
          "Automatic item must roll back",
          ...sentCodes.map((_, n) => `Rejected item ${n}`),
        );
        body.newBuyer = {
          name: "Fictional rejected buyer",
          email: "rejected@example.test",
        };
        sentCodes.forEach((sent, index) => {
          body.items[index + 1].code = sent;
        });
        await checkout(body, status);
        assert.deepEqual(await snapshot(), before);
      };
      for (const malformed of [
        "AB",
        "-BAD",
        "BAD-",
        "BAD_CODE",
        "ß123",
        "X".repeat(25),
        9124,
      ])
        await reject([malformed], 400);
      for (const occupied of [
        " team-gift-42",
        "fixture-closed-27",
        "R-99998-external",
        "OLD-LOWER-CODE",
        "r-100000",
      ])
        await reject([occupied], 409);
      await reject(["same-cart-12", "  SAME-CART-12  "], 409);

      const first = cart("Concurrent automatic A", "Concurrent custom A");
      const second = cart("Concurrent automatic B", "Concurrent custom B");
      first.items[1].code = " RACE-CUSTOM-9 ";
      second.items[1].code = "race-custom-9";
      const results = await Promise.all([
        checkout(first, null),
        checkout(second, null),
      ]);
      assert.deepEqual(results.map(({ status }) => status).sort(), [201, 409]);
      const saved = issued(results.find(({ status }) => status === 201));
      assert.deepEqual(
        new Set(saved.map((v) => v.code)),
        new Set(["RACE-CUSTOM-9", code(before.sequence + 1)]),
      );
      assert.deepEqual(await snapshot(), {
        ...before,
        sequence: before.sequence + 1,
        sales: before.sales + 1,
        vouchers: before.vouchers + 2,
        audit: before.audit + 1,
      });
    },
  );

  await t.test(
    "custom correction, gift link and redemption preserve the automatic sequence",
    async () => {
      const before = await sequence();
      const revisedCode = code(before + 1);
      const body = cart("Fictional original custom gift");
      body.items[0].code = " original-gift-56 ";
      const [original] = issued(await checkout(body));
      assert.equal(original.code, "ORIGINAL-GIFT-56");
      const share = async (voucher) => {
        const {
          data: { url },
        } = await request(`/sales/vouchers/${voucher.id}/gift-link`, {}, 200);
        return new URL(url).pathname;
      };
      const publicGift = async (path, expected) => {
        const response = await mf.dispatchFetch(origin + "/api" + path);
        assert.equal(response.status, expected);
        return response.json();
      };
      const originalLink = await share(original);
      assert.equal(
        (await publicGift(originalLink, 200)).gift.code,
        original.code,
      );
      const path = `/sales/vouchers/${original.id}`;
      const correction = {
        requestId: randomUUID(),
        kind: "replaced",
        expectedRemainingCents: original.remainingCents,
        reason: "Fictional correction with new code",
        confirmed: true,
        details: {
          code: `  ${revisedCode.toLowerCase()} `,
          recipientName: "Corrected fictional recipient",
          expiresOn: null,
          design: DEFAULT_DESIGN,
        },
      };
      await request(
        `${path}/change`,
        {
          ...correction,
          details: { ...correction.details, code: original.code },
        },
        409,
      );
      assert.equal(
        (await publicGift(originalLink, 200)).gift.code,
        original.code,
      );
      const { data: preview } = await request(
        `${path}/correction-preview`,
        { details: correction.details },
        200,
      );
      assert.ok(preview.html.includes(revisedCode));
      assert.match(preview.html, /PREVIEW/);
      const { data: saved } = await request(`${path}/change`, correction);
      const { data: replay } = await request(
        `${path}/change`,
        {
          ...correction,
          details: { ...correction.details, code: revisedCode },
        },
        200,
      );
      assert.equal(replay.replacementId, saved.replacementId);
      await publicGift(originalLink, 404);

      const replacement = await lookup(revisedCode.toLowerCase());
      assert.equal(replacement.id, saved.replacementId);
      const correctedLink = await share(replacement);
      assert.notEqual(correctedLink, originalLink);
      assert.equal(
        (await publicGift(correctedLink, 200)).gift.code,
        revisedCode,
      );
      await redeemFully(replacement, 690);
      assert.equal((await lookup(revisedCode)).status, "redeemed");
      await publicGift(correctedLink, 404);
      assert.equal(await sequence(), before);
      assert.equal(
        issued(await checkout(cart("Next automatic code")))[0].code,
        code(before + 2),
      );
    },
  );
});
