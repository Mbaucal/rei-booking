import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { Log, LogLevel, Miniflare, convertV4MiniflareOptions } from "miniflare";
import { defaultWeek } from "../src/domain.mjs";
import { belgradeToday } from "../src/reports.mjs";
import { digest, token } from "../src/security.mjs";
import { DEFAULT_DESIGN } from "../src/voucher-render.mjs";

const origin = "https://fictional-gift-link.example";
const date = "2090-03-12";
const therapistId = "envelope-fixture-therapist";
const buyer = {
  name: "Fictional private payer",
  email: "fictional-payer@example.test",
  phone: "+381600000023",
  note: "Fictional internal buyer note",
};
const paymentReference = "Fictional private payment reference";
const giftDetails = {
  recipientName: "Fictional recipient",
  senderName: "Fictional friend",
  message: "Enjoy <your> rest & relaxation",
  expiresOn: date,
};
const design = {
  ...DEFAULT_DESIGN,
  theme: "forest",
  title: "Fictional envelope",
};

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

test("Gift links Worker + D1 serve only the voucher snapshot to recipients", async (t) => {
  const modules = [
    "worker.mjs",
    ...(await readdir("src")).filter(
      (name) => name.endsWith(".mjs") && name !== "worker.mjs",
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
      d1Databases: { DB: "gift-link-integration" },
      assets: {
        directory: resolve("public"),
        binding: "ASSETS",
        routerConfig: { has_user_worker: true },
        run_worker_first: true,
      },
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
  const stamp = new Date().toISOString();
  await sql(
    "INSERT INTO therapists(id,name,weekly_json,created_at,updated_at) VALUES(?,?,?,?,?)",
    therapistId,
    "Fictional envelope therapist",
    JSON.stringify(defaultWeek()),
    stamp,
    stamp,
  ).run();
  const sessions = new Map();
  for (const role of ["owner", "reception", "therapist"]) {
    const raw = token(),
      csrf = token();
    sessions.set(role, { raw, csrf });
    await sql(
      "INSERT INTO users(id,email,name,password_hash,role,therapist_id,created_at) VALUES(?,?,?,?,?,?,?)",
      role,
      `${role}@example.test`,
      `Fictional ${role}`,
      "unused-fictional-password",
      role,
      role === "therapist" ? therapistId : null,
      stamp,
    ).run();
    await sql(
      "INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at) VALUES(?,?,?,?,?)",
      digest(raw),
      role,
      csrf,
      Date.now() + 3_600_000,
      stamp,
    ).run();
  }

  function fetch(path, { role, method = "GET", body, headers = {} } = {}) {
    const session = sessions.get(role);
    return mf.dispatchFetch(origin + path, {
      method,
      headers: {
        ...(method !== "GET" ? { origin } : {}),
        ...(session
          ? {
              cookie: `__Host-rei_session=${session.raw}`,
              "x-csrf-token": session.csrf,
            }
          : {}),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }
  const post = (path, body) =>
    fetch(path, { method: "POST", role: "owner", body });
  async function create(path, body) {
    const response = await post(path, body),
      data = await response.json();
    assert.equal(response.status, 201, JSON.stringify(data));
    return data;
  }
  const service = await create("/api/services", {
    name: "Fictional envelope massage",
    duration: 60,
    priceCents: 470000,
    color: "#2e87a0",
  });
  const { id: buyerId } = await create("/api/clients", buyer);
  async function issue(kind = "amount", extra = {}) {
    const { sale } = await create("/api/sales/checkout", {
      requestId: randomUUID(),
      buyerId,
      paymentMethod: "card",
      paymentReference,
      paymentConfirmed: true,
      items: [
        {
          kind,
          serviceId: service.id,
          serviceVersion: 1,
          priceCents: 470000,
          ...giftDetails,
          design,
          ...extra,
        },
      ],
    });
    return sale.vouchers[0];
  }
  const ownerLink = (id) => `/api/sales/vouchers/${id}/gift-link`;
  const publicGift = (secret) => `/api/gift/${secret}`;
  async function link(id) {
    const response = await post(ownerLink(id));
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    const url = new URL(body.url);
    assert.deepEqual(body, { url: url.href });
    assert.equal(url.origin, origin);
    assert.match(url.pathname, /^\/gift\/[A-Za-z0-9_-]{43}$/u);
    assert.equal(url.search + url.hash, "");
    return url.pathname.split("/").at(-1);
  }
  const genericFailure = async (secret) => {
    const response = await fetch(publicGift(secret));
    assert.equal(response.status, 404);
    assert.match(response.headers.get("cache-control") || "", /no-store/i);
    return response.json();
  };
  await t.test(
    "cold anonymous reads do not initialize the link table",
    async () => {
      const giftTable = () =>
        db
          .prepare(
            "SELECT name FROM sqlite_schema WHERE name='voucher_gift_links'",
          )
          .first();
      assert.equal(await giftTable(), null);
      assert.deepEqual(
        await genericFailure(token()),
        await genericFailure("not-a-token"),
      );
      assert.equal(await giftTable(), null);
    },
  );
  const amount = await issue();
  const treatment = await issue("treatment");

  await t.test(
    "only sales staff with CSRF can create a stable, opaque link",
    async () => {
      for (const [role, status] of [
        [undefined, 401],
        ["therapist", 403],
      ]) {
        assert.equal(
          (await fetch(ownerLink(amount.id), { role, method: "POST" })).status,
          status,
        );
      }
      assert.equal(
        (
          await fetch(ownerLink(amount.id), {
            role: "owner",
            method: "POST",
            headers: { "x-csrf-token": "fictional-invalid-token" },
          })
        ).status,
        403,
      );
      assert.equal((await post(ownerLink("unknown-voucher"))).status, 404);
      const links = await Promise.all(
        Array.from({ length: 6 }, () => link(amount.id)),
      );
      assert.equal(new Set(links).size, 1);
      assert.equal(await link(amount.id), links[0]);
      assert.notEqual(await link(treatment.id), links[0]);
      assert.notEqual(links[0], amount.id);
      assert.notEqual(links[0], amount.code);
      const { results: audit } = await sql(
        "SELECT actor_id,after_json FROM audit_log WHERE action='create_gift_link' AND entity_id=?",
        amount.id,
      ).all();
      assert.equal(audit.length, 1);
      assert.equal(audit[0].actor_id, "owner");
      assert.ok(!JSON.stringify(audit).includes(links[0]));
    },
  );

  await t.test(
    "reception copies the same link for every open voucher, and needs the full code for a closed one",
    async () => {
      const copy = (id, code = "") =>
        fetch(ownerLink(id) + (code && "?code=" + code), {
          role: "reception",
          method: "POST",
        });
      const today = await copy(amount.id);
      assert.equal(today.status, 200);
      assert.equal(
        new URL((await today.json()).url).pathname,
        "/gift/" + (await link(amount.id)),
      );
      const older = "2026-01-05T11:00:00.000Z";
      await db.batch([
        sql(
          `INSERT INTO sales(id,reference,request_id,request_hash,buyer_name,buyer_email,payment_method,payment_reference,total_cents,created_by,created_at)
           VALUES('older-sale','Fictional older sale','older-request','hash','','','cash','',470000,'owner',?)`,
          older,
        ),
        sql(
          `INSERT INTO gift_vouchers(id,sale_id,code,kind,service_name,price_cents,recipient_name,sender_name,message,design_json,issued_at)
           VALUES('older-voucher','older-sale','R-90001','amount','Custom amount',470000,'Fictional guest','','',?,?)`,
          JSON.stringify(design),
          older,
        ),
      ]);
      assert.equal((await copy("older-voucher")).status, 200);
      await sql(
        `INSERT INTO voucher_changes(id,voucher_id,request_id,request_hash,kind,expected_remaining_cents,amount_cents,reason,created_by,created_at)
         VALUES('older-change','older-voucher','older-change','hash','void',470000,470000,'Entered twice','owner',?)`,
        older,
      ).run();
      assert.equal((await copy("older-voucher")).status, 404);
      assert.equal((await copy("older-voucher", "R-9000")).status, 404);
      // The code opens the voucher, but a closed gift has no link to send.
      assert.equal((await copy("older-voucher", "r-90001")).status, 409);
    },
  );

  await t.test(
    "unauthenticated readers see the amount or treatment snapshot only",
    async () => {
      const visible = await issue("treatment", {
        design: { ...design, showPrice: true },
      });
      for (const voucher of [amount, treatment, visible]) {
        const secret = await link(voucher.id);
        const response = await fetch(publicGift(secret));
        assert.equal(response.status, 200);
        assert.match(response.headers.get("cache-control") || "", /no-store/i);
        assert.deepEqual(await response.json(), {
          gift: {
            kind: voucher.kind,
            code: voucher.code,
            serviceName: voucher.serviceName,
            duration: voucher.duration,
            ...(voucher.kind === "amount"
              ? { priceCents: 470000, remainingCents: 470000 }
              : { priceCents: voucher.design.showPrice ? 470000 : null }),
            ...giftDetails,
            design: {
              title: design.title,
              terms: design.terms,
              showPrice: voucher.design.showPrice,
            },
          },
        });
      }
      const failure = await genericFailure(token());
      assert.deepEqual(await genericFailure("not-a-token"), failure);
      assert.deepEqual(await genericFailure(amount.id), failure);
      assert.deepEqual(await genericFailure(amount.code), failure);
    },
  );

  await t.test(
    "only shaped link routes serve the real generic static envelope",
    async () => {
      const secret = await link(amount.id);
      const known = await fetch(`/gift/${secret}`);
      const unknown = await fetch(`/gift/${token()}`);
      assert.equal(known.status, 200);
      assert.equal(unknown.status, 200);
      assert.match(known.headers.get("content-type") || "", /text\/html/i);
      assert.match(known.headers.get("cache-control") || "", /no-store/i);
      assert.equal(known.headers.get("referrer-policy"), "no-referrer");
      assert.match(known.headers.get("x-robots-tag") || "", /noindex/i);
      const body = await known.text();
      assert.equal(body, await unknown.text());
      assert.equal(body, await readFile("public/gift.html", "utf8"));
      for (const privateValue of [
        secret,
        amount.code,
        buyer.name,
        giftDetails.recipientName,
      ])
        assert.ok(!body.includes(privateValue));
      for (const path of ["/gift", "/gift.html", "/gift/not-a-token"])
        assert.equal((await fetch(path)).status, 404);
    },
  );

  await t.test(
    "void, refund and replacement invalidate links without identifying the cause",
    async () => {
      const failure = await genericFailure(token());
      for (const kind of ["void", "refund", "replaced"]) {
        const voucher = await issue(),
          secret = await link(voucher.id);
        const changed = await create(
          `/api/sales/vouchers/${voucher.id}/change`,
          {
            requestId: randomUUID(),
            kind,
            expectedRemainingCents: voucher.remainingCents,
            reason: "Fictional correction reason",
            confirmed: true,
            noPaymentConfirmed: true,
            refundPaidConfirmed: true,
            paymentMethod: "card",
            paymentReference,
            ...(kind === "replaced"
              ? {
                  details: {
                    ...giftDetails,
                    recipientName: "Corrected recipient",
                    design,
                  },
                }
              : {}),
          },
        );
        assert.equal((await post(ownerLink(voucher.id))).status, 409);
        assert.deepEqual(await genericFailure(secret), failure);
        if (kind === "replaced") {
          const replacement = await link(changed.replacementId);
          assert.notEqual(replacement, secret);
          const result = await fetch(publicGift(replacement));
          assert.equal(result.status, 200);
          const { gift } = await result.json();
          assert.equal(gift.recipientName, "Corrected recipient");
          assert.notEqual(gift.code, voucher.code);
        }
      }
    },
  );

  await t.test(
    "public views do not touch redemption, and full use invalidates the link",
    async () => {
      const voucher = await issue(),
        secret = await link(voucher.id);
      const ledger = () =>
        sql(
          "SELECT * FROM voucher_redemptions WHERE voucher_id=? ORDER BY id",
          voucher.id,
        )
          .all()
          .then(({ results }) => results);
      const redeem = async (start, appliedCents) => {
        const { appointment } = await create("/api/appointments", {
          date: belgradeToday(),
          start,
          duration: 60,
          therapistId,
          serviceId: service.id,
          roomId: "r1",
          bed: 0,
          status: "done",
          grossCents: 470000,
          netCents: 470000,
        });
        await create("/api/sales/redemptions", {
          requestId: randomUUID(),
          voucherId: voucher.id,
          appointmentId: appointment.id,
          appointmentVersion: appointment.version,
          appliedCents,
          confirmed: true,
        });
      };
      assert.deepEqual(await ledger(), []);
      assert.equal((await fetch(publicGift(secret))).status, 200);
      assert.deepEqual(await ledger(), []);
      await redeem(600, 170000);
      const partial = await ledger();
      assert.equal(partial.length, 1);
      const [publicRead, publicReplay, shell] = await Promise.all([
        fetch(publicGift(secret)),
        fetch(publicGift(secret)),
        fetch(`/gift/${secret}`),
      ]);
      for (const response of [publicRead, publicReplay, shell])
        assert.equal(response.status, 200);
      const current = await publicRead.json();
      assert.deepEqual(await publicReplay.json(), current);
      assert.equal(current.gift.priceCents, 470000);
      assert.equal(current.gift.remainingCents, 300000);
      assert.deepEqual(await ledger(), partial);
      await redeem(690, 300000);
      assert.equal((await ledger()).length, 2);
      assert.equal((await post(ownerLink(voucher.id))).status, 409);
      assert.deepEqual(
        await genericFailure(secret),
        await genericFailure(token()),
      );
    },
  );
});
