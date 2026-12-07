// Exercise the shipped Sales and recipient pages against isolated Worker/D1 data.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { digest, token } from "../src/security.mjs";
import { DEFAULT_DESIGN } from "../src/voucher-render.mjs";

if (!process.env.REI_PLAYWRIGHT_MODULE)
  throw new Error(
    "Set REI_PLAYWRIGHT_MODULE to the installed Playwright index.mjs.",
  );
const { chromium, devices } = await import(
  pathToFileURL(resolve(process.env.REI_PLAYWRIGHT_MODULE)).href
);

const rawSession = token(),
  csrf = token(),
  sessionName = "rei_session";
const recipientName = '<b data-gift-probe="recipient">Fictional Guest</b>',
  senderName = '<i data-gift-probe="sender">Fictional Giver</i>',
  message = '<em data-gift-probe="message">Uživaj</em> & relax.';

let origin, worker;
const server = createServer(async (request, response) => {
  try {
    const headers = new Headers(request.headers);
    // Keep the bridge transparent to the shipped JS, HTML and assets.
    headers.delete("accept-encoding");
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const result = await worker.dispatchFetch(origin + request.url, {
      method: request.method,
      headers,
      body: chunks.length ? Buffer.concat(chunks) : undefined,
    });
    response.writeHead(result.status, Object.fromEntries(result.headers));
    response.end(Buffer.from(await result.arrayBuffer()));
  } catch (error) {
    console.error(error);
    response.statusCode = 500;
    response.end();
  }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
origin = `http://127.0.0.1:${server.address().port}`;

async function ownerRequest(path, body, status = 201) {
  const response = await fetch(origin + "/api" + path, {
    method: "POST",
    headers: {
      origin,
      cookie: `${sessionName}=${rawSession}`,
      "x-csrf-token": csrf,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const data = await response.text();
  assert.equal(response.status, status, data);
  return JSON.parse(data);
}

async function issueVoucher({
  treatment = "Fictional Thai massage",
  ...gift
} = {}) {
  const { id: serviceId } = await ownerRequest("/services", {
    name: treatment,
    duration: 60,
    priceCents: 590000,
    color: "#d7bb81",
  });
  const { sale } = await ownerRequest("/sales/checkout", {
    requestId: randomUUID(),
    buyerId: null,
    paymentMethod: "cash",
    paymentConfirmed: true,
    items: [
      {
        kind: "treatment",
        serviceId,
        serviceVersion: 1,
        priceCents: 590000,
        recipientName,
        senderName,
        message,
        expiresOn: null,
        design: { ...DEFAULT_DESIGN, showPrice: false },
        ...gift,
      },
    ],
  });
  return sale.vouchers[0];
}

function waitForWrite(page, path) {
  return page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === path &&
      response.request().method() === "POST",
  );
}

let browser;
const persistence = await mkdtemp(resolve(tmpdir(), "rei-gift-browser-"));
try {
  const workerModules = (await readdir("src"))
    .filter((name) => name.endsWith(".mjs") && name !== "worker.mjs")
    .sort();
  worker = new Miniflare({
    ...convertV4MiniflareOptions({
      modules: ["worker.mjs", ...workerModules].map((name) => ({
        type: "ESModule",
        path: resolve("src", name),
      })),
      modulesRoot: resolve("src"),
      compatibilityDate: "2026-09-22",
      compatibilityFlags: ["nodejs_compat"],
      bindings: { APP_ORIGIN: origin, APP_ENV: "test" },
      assets: {
        directory: resolve("public"),
        binding: "ASSETS",
        routerConfig: { has_user_worker: true },
        run_worker_first: true,
      },
      d1Databases: { DB: "gift-browser-acceptance" },
    }),
    resourcePersistencePath: persistence,
  });
  const db = await worker.getD1Database("DB");
  const core = await readFile("migrations/0001_core.sql", "utf8");
  let statement = "";
  for (const line of core.split("\n")) {
    statement += line + "\n";
    const complete = statement.trim().startsWith("CREATE TRIGGER")
      ? line.trim() === "END;"
      : line.trimEnd().endsWith(";");
    if (complete) {
      await db.prepare(statement.trim()).run();
      statement = "";
    }
  }
  assert.equal(statement.trim(), "");
  const now = new Date().toISOString();
  await db
    .prepare(
      "INSERT INTO users(id,email,name,password_hash,role,created_at) VALUES(?,?,?,?,?,?)",
    )
    .bind(
      "owner",
      "owner@example.test",
      "Fixture owner",
      "unused",
      "owner",
      now,
    )
    .run();
  await db
    .prepare(
      "INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at,created_at) VALUES(?,?,?,?,?)",
    )
    .bind(digest(rawSession), "owner", csrf, Date.now() + 3600000, now)
    .run();

  const voucher = await issueVoucher();
  assert.ok(voucher.code);
  browser = await chromium.launch({ headless: true });
  const owner = await browser.newContext();
  const recipient = await browser.newContext({
    ...devices["Pixel 7"],
    viewport: { width: 360, height: 780 },
    reducedMotion: "reduce",
    acceptDownloads: true,
  });
  const browserErrors = [];
  for (const context of [owner, recipient]) {
    context.setDefaultTimeout(10000);
    await context.route("**/*", (route) =>
      new URL(route.request().url()).origin === origin
        ? route.continue()
        : route.abort(),
    );
    context.on("page", (page) =>
      page.on("pageerror", (error) => browserErrors.push(error.message)),
    );
  }
  await owner.addCookies([
    {
      name: sessionName,
      value: rawSession,
      url: origin,
      httpOnly: true,
    },
  ]);
  await owner.grantPermissions(["clipboard-read", "clipboard-write"], {
    origin,
  });
  const sales = await owner.newPage();
  await sales.goto(origin + "/#page=sales");
  await sales.locator(`[data-voucher="${voucher.id}"]`).click();
  const issuing = waitForWrite(
    sales,
    `/api/sales/vouchers/${voucher.id}/gift-link`,
  );
  await sales.locator("#copy-gift-link").click();
  const issued = await issuing;
  assert.equal(issued.status(), 200);
  const { url } = await issued.json();
  assert.equal(new URL(url).origin, origin);
  assert.match(new URL(url).pathname, /^\/gift\/[A-Za-z0-9_-]{43}$/);
  await sales.getByText("Gift link copied.", { exact: true }).waitFor();
  assert.equal(await sales.evaluate(() => navigator.clipboard.readText()), url);
  console.log("PASS owner copies the bearer link from Sales");

  const preview = await fetch(url, {
    headers: { "user-agent": "facebookexternalhit/1.1" },
  });
  assert.equal(preview.status, 200);
  const previewHTML = await preview.text();
  assert.match(previewHTML, /<meta\s+property="og:title"/i);
  for (const value of [
    voucher.code,
    "Fictional Guest",
    "Fictional Giver",
    "Uživaj",
  ])
    assert.ok(
      !previewHTML.includes(value),
      "Link preview exposed a gift detail",
    );
  console.log(
    "PASS generic link preview excludes voucher code and recipient data",
  );

  const gift = await recipient.newPage();
  const available = await gift.goto(url);
  assert.equal(available.status(), 200);
  assert.equal(
    await gift.evaluate(
      () => matchMedia("(prefers-reduced-motion: reduce)").matches,
    ),
    true,
  );
  const open = gift.getByRole("button", { name: "Otvori poklon" });
  await open.waitFor();
  assert.equal(
    await gift.getByText(voucher.code, { exact: true }).isVisible(),
    false,
  );
  await open.click();
  const downloadButton = gift.getByRole("button", { name: "Preuzmi PDF" });
  await downloadButton.waitFor({ timeout: 2000 });
  await gift.getByText(voucher.code, { exact: true }).waitFor();
  assert.equal(
    await gift
      .locator("#gift-title")
      .evaluate((title) => document.activeElement === title),
    true,
  );
  for (const selector of [".gift-envelope-flap", "#gift-reveal-panel"])
    assert.equal(
      await gift
        .locator(selector)
        .evaluate((element) => getComputedStyle(element).animationName),
      "none",
    );
  const giftContent = await gift.locator("body").innerText();
  for (const value of [recipientName, senderName, message])
    assert.ok(
      giftContent.includes(value),
      "Gift should render literal voucher text",
    );
  assert.equal(await gift.locator("[data-gift-probe]").count(), 0);
  assert.equal(
    await gift.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  );
  console.log(
    "PASS signed-out phone opens the gift with reduced motion and literal text",
  );
  const downloading = gift.waitForEvent("download");
  await downloadButton.click();
  const download = await downloading;
  assert.match(download.suggestedFilename(), /^rei-gift-voucher-.*\.pdf$/);
  const pdf = await readFile(await download.path());
  assert.ok(pdf.subarray(0, 5).equals(Buffer.from("%PDF-")));
  assert.match(pdf.subarray(-32).toString(), /%%EOF\s*$/);
  console.log("PASS recipient downloads a real PDF from the revealed voucher");

  await sales.locator("#void-voucher").click();
  await sales.getByLabel("Reason").fill("Fictional voucher issued in error");
  await sales.locator('[name="acknowledged"]').check();
  const voiding = waitForWrite(
    sales,
    `/api/sales/vouchers/${voucher.id}/change`,
  );
  await sales
    .getByRole("button", { name: "Void voucher", exact: true })
    .click();
  const voided = await voiding;
  assert.ok(
    voided.ok(),
    `Expected a successful void, received ${voided.status()}`,
  );
  const unavailable = "Ovaj link za poklon više nije dostupan.";
  await downloadButton.click();
  await gift.getByText(unavailable, { exact: true }).waitFor();
  assert.equal(await gift.locator("#gift-code").textContent(), "");
  const revoked = await recipient.newPage();
  await revoked.goto(url);
  await revoked.getByRole("button", { name: "Otvori poklon" }).click();
  await revoked.getByText(unavailable, { exact: true }).waitFor();
  assert.equal(
    await revoked.getByText(voucher.code, { exact: true }).isVisible(),
    false,
  );
  assert.equal(
    await revoked.getByRole("button", { name: "Preuzmi PDF" }).isVisible(),
    false,
  );
  assert.deepEqual(browserErrors, []);
  console.log(
    "PASS voiding the voucher makes the previous recipient link unavailable",
  );

  const artifacts = process.env.REI_GIFT_ARTIFACT_DIR;
  if (artifacts) {
    const sample = await issueVoucher({
      treatment: "Tajlandska masaža",
      recipientName: "Ana",
      senderName: "Milica",
      message: "Poklanjam ti trenutak mira i opuštanja. Uživaj!",
      expiresOn: new Date(Date.now() + 90 * 86400000)
        .toISOString()
        .slice(0, 10),
      design: {
        ...DEFAULT_DESIGN,
        title: "Tvoj trenutak za opuštanje",
        terms: "Pri zakazivanju navedi kod vaučera.",
        showPrice: false,
      },
    });
    const sampleLink = await ownerRequest(
      `/sales/vouchers/${sample.id}/gift-link`,
      undefined,
      200,
    );
    const samplePage = await recipient.newPage();
    await samplePage.goto(sampleLink.url);
    const sampleOpen = samplePage.getByRole("button", {
      name: "Otvori poklon",
    });
    await sampleOpen.waitFor();
    await mkdir(artifacts, { recursive: true });
    await samplePage.screenshot({
      path: resolve(artifacts, "gift-mobile-closed.png"),
    });
    await sampleOpen.click();
    await samplePage
      .getByRole("heading", { name: "Tvoj trenutak za opuštanje" })
      .waitFor();
    await samplePage.screenshot({
      path: resolve(artifacts, "gift-mobile-opened.png"),
      fullPage: true,
    });
  }
} finally {
  await browser?.close();
  await worker?.dispose();
  await new Promise((done) => server.close(done));
  await rm(persistence, { recursive: true, force: true });
}
