import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { Log, LogLevel, Miniflare, convertV4MiniflareOptions } from "miniflare";
import { defaultWeek } from "../src/domain.mjs";
import { belgradeToday, shiftDate } from "../src/reports.mjs";
import { digest, token } from "../src/security.mjs";
import { DEFAULT_DESIGN } from "../src/voucher-render.mjs";

const ORIGIN = "https://voucher-revenue.example";
const IMPORT = "/reports/voucher-import";
const REPORT = "/reports/vouchers";

function coreStatements(sql) {
  const statements = [];
  let pending = "";
  for (const line of sql.split("\n")) {
    pending += line + "\n";
    const statement = pending.trim();
    const complete = statement.startsWith("CREATE TRIGGER")
      ? /^END;\s*$/.test(line)
      : line.trimEnd().endsWith(";");
    if (complete) {
      statements.push(statement);
      pending = "";
    }
  }
  assert.equal(pending.trim(), "");
  return statements;
}

test("Voucher sales import and reporting Worker + D1", async (t) => {
  const files = await readdir("src");
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: [
        "worker.mjs",
        ...files.filter(
          (name) => name.endsWith(".mjs") && name !== "worker.mjs",
        ),
      ].map((name) => ({ type: "ESModule", path: resolve("src", name) })),
      modulesRoot: resolve("src"),
      compatibilityDate: "2026-09-22",
      compatibilityFlags: ["nodejs_compat"],
      bindings: { APP_ORIGIN: ORIGIN, APP_ENV: "test", EMAIL_ENABLED: "false" },
      d1Databases: { DB: "voucher-sales-report-tests" },
      log: new Log(LogLevel.ERROR),
    }),
  );
  t.after(() => mf.dispose());
  const db = await mf.getD1Database("DB");
  const sql = (query, ...args) => db.prepare(query).bind(...args);
  for (const statement of coreStatements(
    await readFile("migrations/0001_core.sql", "utf8"),
  ))
    await db.prepare(statement).run();

  const therapistId = "synthetic-therapist";
  const now = new Date().toISOString();
  const today = belgradeToday(new Date(now));
  const historyDay = shiftDate(today, -2);
  const outOfRange = shiftDate(today, -3);
  const unknownDay = shiftDate(today, -4);
  await sql(
    "INSERT INTO therapists(id,name,weekly_json,created_at,updated_at) VALUES(?,?,?,?,?)",
    therapistId,
    "Fictional treatment provider",
    JSON.stringify(defaultWeek()),
    now,
    now,
  ).run();
  const sessions = new Map();
  for (const user of ["owner", "other-owner", "reception", "therapist"]) {
    const role = user === "other-owner" ? "owner" : user;
    const csrf = token();
    const session = token();
    await sql(
      "INSERT INTO users(id,email,name,password_hash,role,therapist_id,created_at) VALUES(?,?,?,?,?,?,?)",
      user,
      user + "@example.test",
      "Fictional " + user,
      "unused",
      role,
      role === "therapist" ? therapistId : null,
      now,
    ).run();
    await sql(
      "INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at) VALUES(?,?,?,?,?)",
      digest(session),
      user,
      csrf,
      Date.now() + 3600000,
      now,
    ).run();
    sessions.set(user, { csrf, session });
  }

  function request(
    path,
    { method = "GET", body, role = "owner", headers = {} } = {},
  ) {
    const auth = sessions.get(role);
    return mf.dispatchFetch(ORIGIN + "/api" + path, {
      method,
      headers: {
        origin: ORIGIN,
        "content-type": "application/json",
        ...(auth
          ? {
              cookie: "__Host-rei_session=" + auth.session,
              "x-csrf-token": auth.csrf,
            }
          : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }
  async function json(path, options = {}, status = 200) {
    const response = await request(path, options);
    const body = await response.json();
    assert.equal(response.status, status, JSON.stringify(body));
    return body;
  }
  const post = (path, body, status, options = {}) =>
    json(path, { method: "POST", body, ...options }, status);
  const preview = (rows, status = 200, options) =>
    post(IMPORT + "/preview", { rows }, status, options);
  const confirm = (rows, reviewToken, status = 201, options) =>
    post(IMPORT + "/confirm", { rows, reviewToken }, status, options);
  const reportPath = ({
    from = historyDay,
    to = today,
    source = "all",
    appointments = false,
    csv = false,
  } = {}) => {
    const query = new URLSearchParams({ preset: "custom", from, to, source });
    if (appointments) query.set("appointments", "1");
    return REPORT + (csv ? ".csv" : "") + "?" + query;
  };
  const report = (options) => json(reportPath(options));
  const count = async (table) =>
    (await sql("SELECT COUNT(*) AS n FROM " + table).first()).n;
  const amounts = (
    count,
    originalCents,
    refundCents,
    voidCents,
    netCents,
    knownNetRows = count,
    unknownNetRows = 0,
  ) => ({
    count,
    originalCents,
    refundCents,
    voidCents,
    netCents,
    knownNetRows,
    unknownNetRows,
  });
  const zero = amounts(0, 0, 0, 0, 0);
  const sourceRow = (
    reference,
    soldOn,
    originalCents,
    refundCents = 0,
    voidCents = 0,
  ) => ({ reference, soldOn, originalCents, refundCents, voidCents });

  const privateReference = "Fictional private source identifier";
  const historicalRows = [
    sourceRow(privateReference, historyDay, 120000, 20000),
    sourceRow("Fresha fictional void", historyDay, 40000, 0, 40000),
    sourceRow("Fresha fictional same day", today, 50000),
    sourceRow("Fresha fictional outside period", outOfRange, 10000),
    sourceRow("Fresha fictional unclear refund", unknownDay, 60000, null),
  ];

  await t.test(
    "owner authorization, no-write preview, financial basis validation and replay",
    async () => {
      for (const role of ["signed-out", "reception", "therapist"]) {
        const status = role === "signed-out" ? 401 : 403;
        const options = { role };
        await json(reportPath(), options, status);
        assert.equal(
          (await request(reportPath({ csv: true }), options)).status,
          status,
        );
        await preview(historicalRows, status, options);
        await confirm(
          historicalRows,
          "fictional-review-token",
          status,
          options,
        );
      }
      await preview(historicalRows, 403, {
        headers: { "x-csrf-token": "wrong-token" },
      });
      await preview(historicalRows, 403, {
        headers: { origin: "https://another-origin.example" },
      });
      assert.deepEqual((await report()).totals, zero);
      const before = await count("historical_voucher_sales");
      const review = await preview(historicalRows);
      assert.equal(review.canConfirm, true);
      assert.equal(await count("historical_voucher_sales"), before);
      assert.deepEqual((await report()).totals, zero);
      assert.deepEqual(review.counts, { new: 5, duplicates: 0, conflicts: 0 });
      assert.deepEqual(review.totals, {
        originalCents: 280000,
        refundCents: 20000,
        voidCents: 40000,
        netCents: 160000,
        unknownNetRows: 1,
      });
      for (const invalid of [
        { soldOn: "2026-02-31" },
        { originalCents: -1 },
        { refundCents: 120001 },
        { clientName: "Fictional disallowed client data" },
        { cardCode: "Fictional disallowed card data" },
      ])
        await preview([{ ...historicalRows[0], ...invalid }], 400);
      await confirm(historicalRows, review.reviewToken, 409, {
        role: "other-owner",
      });
      await confirm(historicalRows, review.reviewToken, 403, {
        headers: { "x-csrf-token": "wrong-token" },
      });
      await confirm(
        [
          { ...historicalRows[0], originalCents: 130000 },
          ...historicalRows.slice(1),
        ],
        review.reviewToken,
        409,
      );
      const saved = await confirm(historicalRows, review.reviewToken);
      assert.deepEqual(saved, { created: 5, duplicates: 0 });
      assert.deepEqual(
        await confirm(historicalRows, review.reviewToken, 200),
        saved,
      );
      assert.equal(await count("historical_voucher_sales"), before + 5);
      const duplicateRows = [...historicalRows]
        .reverse()
        .concat(historicalRows[0]);
      const duplicate = await preview(duplicateRows);
      assert.deepEqual(duplicate.counts, {
        new: 0,
        duplicates: 5,
        conflicts: 0,
      });
      assert.deepEqual(await confirm(duplicateRows, duplicate.reviewToken), {
        created: 0,
        duplicates: 5,
      });
      const savedRows = await sql(
        "SELECT * FROM historical_voucher_sales",
      ).all();
      assert.ok(!JSON.stringify(savedRows.results).includes(privateReference));
      for (const table of ["sales", "gift_vouchers", "voucher_redemptions"])
        assert.equal(await count(table), 0);

      const freeDay = shiftDate(today, -6);
      const unpaid = [
        sourceRow("Fresha fictional free voucher", freeDay, 0, null, null),
      ];
      const freeReview = await preview(unpaid);
      assert.equal(freeReview.canConfirm, true);
      assert.equal(freeReview.totals.unknownNetRows, 0);
      assert.deepEqual(await confirm(unpaid, freeReview.reviewToken), {
        created: 1,
        duplicates: 0,
      });
      assert.deepEqual(
        (await report({ from: freeDay, to: freeDay, source: "history" }))
          .totals,
        zero,
      );
    },
  );

  await t.test(
    "competing source evidence and in-file conflicts never partially commit",
    async () => {
      const date = shiftDate(today, -5);
      const competing = sourceRow(
        "Fresha competing fictional reference",
        date,
        22000,
      );
      const unrelated = sourceRow(
        "Fresha speculative fictional row",
        date,
        12000,
      );
      const laterRows = [{ ...competing, originalCents: 26000 }, unrelated];
      const earliest = await preview([competing]);
      const later = await preview(laterRows);
      assert.equal(earliest.canConfirm, true);
      assert.equal(later.canConfirm, true);
      await confirm([competing], earliest.reviewToken);
      await confirm(laterRows, later.reviewToken, 409);
      const conflicting = await preview(laterRows);
      assert.equal(conflicting.canConfirm, false);
      assert.deepEqual(conflicting.counts, {
        new: 1,
        duplicates: 0,
        conflicts: 1,
      });
      assert.equal(conflicting.issues[0].row, 1);
      const repeatedReference = await preview([
        unrelated,
        { ...unrelated, originalCents: 19000 },
      ]);
      assert.equal(repeatedReference.canConfirm, false);
      assert.equal(repeatedReference.counts.conflicts, 1);
      const day = await report({ from: date, to: date, source: "history" });
      assert.deepEqual(day.totals, amounts(1, 22000, 0, 0, 22000));
    },
  );

  await t.test(
    "daily JSON and CSV combine sold vouchers without counting redemption or a replacement twice",
    async () => {
      const privateFields = [
        "Fictional private voucher buyer",
        "voucher-buyer@example.test",
        "Fictional private voucher recipient",
        "Fictional private voucher sender",
        "Fictional private terminal reference",
        "Fictional private redemption test note",
        privateReference,
      ];
      const buyer = await post(
        "/clients",
        { name: privateFields[0], email: privateFields[1] },
        201,
      );
      async function gift(priceCents) {
        const { sale } = await post(
          "/sales/checkout",
          {
            requestId: randomUUID(),
            buyerId: buyer.id,
            paymentMethod: "card",
            paymentConfirmed: true,
            paymentReference: privateFields[4],
            items: [
              {
                kind: "amount",
                priceCents,
                recipientName: privateFields[2],
                senderName: privateFields[3],
                message: privateFields[5],
                expiresOn: null,
                design: DEFAULT_DESIGN,
              },
            ],
          },
          201,
        );
        const [voucher] = sale.vouchers;
        privateFields.push(voucher.code);
        return voucher;
      }
      const service = await post(
        "/services",
        {
          name: "Fictional massage treatment",
          duration: 60,
          priceCents: 90000,
          color: "#2e87a0",
        },
        201,
      );
      const { appointment } = await post(
        "/appointments",
        {
          date: today,
          start: 600,
          duration: 60,
          therapistId,
          serviceId: service.id,
          roomId: "r1",
          bed: 0,
          status: "done",
          clientId: buyer.id,
          note: privateFields[5],
        },
        201,
      );
      const forRefund = await gift(40000);
      const forVoid = await gift(16000);
      const forReplacement = await gift(99000);
      const nativeOptions = {
        from: today,
        to: today,
        source: "native",
        appointments: true,
      };
      const beforeUse = await report(nativeOptions);
      await post(
        "/sales/redemptions",
        {
          requestId: randomUUID(),
          voucherId: forRefund.id,
          appointmentId: appointment.id,
          appointmentVersion: appointment.version,
          appliedCents: 25000,
          confirmed: true,
        },
        201,
      );
      assert.deepEqual(await report(nativeOptions), beforeUse);
      const change = (voucher, kind, expectedRemainingCents, extra) =>
        post(
          "/sales/vouchers/" + voucher.id + "/change",
          {
            requestId: randomUUID(),
            kind,
            expectedRemainingCents,
            reason: "Fictional adjustment",
            confirmed: true,
            ...extra,
          },
          201,
        );
      await change(forRefund, "refund", 15000, {
        refundPaidConfirmed: true,
        paymentMethod: "card",
      });
      await change(forVoid, "void", 16000, { noPaymentConfirmed: true });
      const replacement = await change(forReplacement, "replaced", 99000, {
        details: {
          recipientName: "Fictional corrected private recipient",
          senderName: "",
          message: "",
          expiresOn: null,
          design: DEFAULT_DESIGN,
        },
      });
      assert.ok(replacement.replacementId);
      privateFields.push("Fictional corrected private recipient");

      const packages = [];
      for (const amountCents of [4000000, 3000000]) {
        const { package: sold } = await post(
          "/packages",
          {
            requestId: randomUUID(),
            buyerClientId: buyer.id,
            serviceIds: [service.id],
            shared: [],
            amountCents,
            paymentMethod: "cash",
          },
          201,
        );
        privateFields.push(sold.code);
        packages.push(sold);
      }
      await post(
        `/packages/${packages[1].id}/changes`,
        {
          requestId: randomUUID(),
          kind: "refund",
          reason: "Fictional adjustment",
          expectedRemaining: 10,
          amountCents: 1000000,
          paymentMethod: "cash",
          confirmed: true,
        },
        201,
      );
      const packageSales = {
        count: 2,
        originalCents: 7000000,
        refundCents: 1000000,
        voidCents: 0,
        netCents: 6000000,
      };

      const native = amounts(2, 155000, 15000, 16000, 124000, 3);
      const history = amounts(2, 210000, 20000, 40000, 150000, 3);
      const all = await report({ appointments: true });
      assert.equal(all.from, historyDay);
      assert.equal(all.to, today);
      assert.equal(all.source, "all");
      assert.deepEqual(all.totals, amounts(4, 365000, 35000, 56000, 274000, 6));
      assert.deepEqual(all.bySource, { native, history });
      assert.deepEqual((await report({ source: "history" })).totals, history);
      assert.deepEqual((await report(nativeOptions)).totals, native);
      const dateRow = (data, day) => data.days.find(({ date }) => date === day);
      assert.deepEqual(
        dateRow(all, historyDay).voucher,
        amounts(1, 160000, 20000, 40000, 100000, 2),
      );
      const currentDay = dateRow(all, today);
      assert.deepEqual(
        currentDay.voucher,
        amounts(3, 205000, 15000, 16000, 174000, 4),
      );
      assert.deepEqual(all.packages, packageSales);
      assert.deepEqual(currentDay.package, packageSales);
      assert.equal(dateRow(all, historyDay).package.count, 0);
      const importedOnly = await report({ source: "history" });
      assert.equal(Object.hasOwn(importedOnly, "packages"), false);
      assert.equal(Object.hasOwn(importedOnly.days[0], "package"), false);
      assert.equal(currentDay.appointmentsCents, 90000);
      assert.equal(currentDay.appointmentCount, 1);
      const voucherOnly = dateRow(await report(), today);
      assert.equal(voucherOnly.appointmentsCents, null);
      assert.equal(voucherOnly.appointmentCount, 0);
      const unknown = await report({
        from: unknownDay,
        to: unknownDay,
        source: "history",
      });
      assert.deepEqual(unknown.totals, amounts(1, 60000, 0, 0, 0, 0, 1));

      const csv = await request(reportPath({ csv: true }));
      assert.equal(csv.status, 200);
      assert.match(csv.headers.get("content-type"), /text\/csv/);
      const csvText = await csv.text();
      const [header, ...csvRows] = csvText
        .trim()
        .split(/\r?\n/)
        .map((line) =>
          line.split(",").map((cell) => cell.replace(/^"|"$/g, "")),
        );
      assert.deepEqual(header, [
        "Date",
        "Source",
        "Vouchers sold",
        "Original sales (RSD)",
        "Refunded (RSD)",
        "Voided (RSD)",
        "Net sales (RSD)",
        "Rows with unknown net",
        "Packages sold",
        "Original package sales (RSD)",
        "Refunded packages (RSD)",
        "Voided packages (RSD)",
        "Net package sales (RSD)",
      ]);
      assert.deepEqual(
        csvRows.map(([date, source, ...values]) => [
          date,
          source,
          ...values.map(Number),
        ]),
        [
          [historyDay, "Fresha", 1, 1600, 200, 400, 1000, 0, 0, 0, 0, 0, 0],
          [
            today,
            "Rei",
            ...[2, 1550, 150, 160, 1240, 0],
            ...[2, 70000, 10000, 0, 60000],
          ],
          [today, "Fresha", 1, 500, 0, 0, 500, 0, 0, 0, 0, 0, 0],
        ],
      );
      const unknownCSV = await request(
        reportPath({
          from: unknownDay,
          to: unknownDay,
          source: "history",
          csv: true,
        }),
      );
      assert.match(await unknownCSV.text(), /,600\.00,0\.00,0\.00,,1,0,/);
      for (const secret of privateFields) {
        assert.ok(!JSON.stringify(all).includes(secret));
        assert.ok(!csvText.includes(secret));
      }
    },
  );

  await t.test(
    "date filters use inclusive Belgrade sale dates across seasonal midnight",
    async () => {
      const design = JSON.stringify(DEFAULT_DESIGN);
      const dates = [
        ["winter-before", "2025-01-14T22:59:59.000Z", 11000],
        ["winter-at", "2025-01-14T23:00:00.000Z", 13000],
        ["summer-before", "2025-07-14T21:59:59.000Z", 17000],
        ["summer-at", "2025-07-14T22:00:00.000Z", 19000],
      ];
      for (const [id, soldAt, value] of dates) {
        await db.batch([
          sql(
            "INSERT INTO sales(id,reference,request_id,request_hash,buyer_name,buyer_email,payment_method,payment_reference,total_cents,created_by,created_at) VALUES(?,?,?,'fixture','Fictional buyer','','cash','',?,'owner',?)",
            id,
            id,
            id,
            value,
            soldAt,
          ),
          sql(
            "INSERT INTO gift_vouchers(id,sale_id,code,kind,service_name,price_cents,recipient_name,sender_name,message,design_json,issued_at) VALUES(?,?,?,'amount','',?,'Fictional recipient','','',?,?)",
            id,
            id,
            id,
            value,
            design,
            soldAt,
          ),
        ]);
      }
      for (const [date, cents] of [
        ["2025-01-14", 11000],
        ["2025-01-15", 13000],
        ["2025-07-14", 17000],
        ["2025-07-15", 19000],
      ]) {
        const day = await report({ from: date, to: date, source: "native" });
        assert.deepEqual(day.totals, amounts(1, cents, 0, 0, cents));
      }
      await json(reportPath({ from: "2025-01-15", to: "2025-01-14" }), {}, 400);
      await json(reportPath({ source: "unsupported" }), {}, 400);
    },
  );
});
