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
  message = '<em data-gift-probe="message">Uživaj</em> & relax.',
  title = "Fictional gift for some quiet time",
  terms = "Navedi kod vaučera u salonu.";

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
        design: { ...DEFAULT_DESIGN, title, terms, showPrice: false },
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

async function copyGiftLink(sales, voucherId) {
  const issuing = waitForWrite(
    sales,
    `/api/sales/vouchers/${voucherId}/gift-link`,
  );
  await sales.locator("#copy-gift-link").click();
  const issued = await issuing;
  assert.equal(issued.status(), 200);
  const { url } = await issued.json();
  assert.equal(new URL(url).origin, origin);
  assert.match(new URL(url).pathname, /^\/gift\/[A-Za-z0-9_-]{43}$/);
  await sales.getByText("Gift link copied.", { exact: true }).waitFor();
  assert.equal(await sales.evaluate(() => navigator.clipboard.readText()), url);
  return url;
}

async function assertVoucherPDF(download, code) {
  assert.equal(download.suggestedFilename(), `rei-gift-voucher-${code}.pdf`);
  const pdf = await readFile(await download.path());
  assert.ok(pdf.subarray(0, 5).equals(Buffer.from("%PDF-")));
  assert.match(pdf.subarray(-32).toString(), /%%EOF\s*$/);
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
  assert.equal(voucher.code, "R-00001");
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
  // Actions below the gift stay in place from the moment they can be used.
  await sales.evaluate(() => {
    window.places = new Set();
    const watch = () => {
      const button = document.querySelector("#copy-gift-link");
      if (button && getComputedStyle(button).visibility === "visible")
        window.places.add(Math.round(button.getBoundingClientRect().top));
      window.watching = requestAnimationFrame(watch);
    };
    watch();
  });
  await sales.locator(`[data-voucher="${voucher.id}"]`).click();
  await sales.locator("#copy-gift-link").waitFor();
  await sales.waitForTimeout(500);
  assert.equal(
    await sales.evaluate(() => {
      cancelAnimationFrame(window.watching);
      return window.places.size;
    }),
    1,
  );
  const url = await copyGiftLink(sales, voucher.id);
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
  const giftAPI = new URL("/api" + new URL(url).pathname, origin).href;
  const giftReads = [];
  gift.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/gift/"))
      giftReads.push(request.url());
  });
  const available = await gift.goto(url);
  assert.equal(available.status(), 200);
  assert.equal(
    await gift.evaluate(
      () => matchMedia("(prefers-reduced-motion: reduce)").matches,
    ),
    true,
  );
  const language = gift.locator("#gift-language");
  await gift.getByRole("button", { name: "Otvori poklon" }).waitFor();
  assert.equal(await language.inputValue(), "sr-Latn");
  await language.selectOption("en");
  const openInEnglish = gift.getByRole("button", { name: "Open gift" });
  await openInEnglish.waitFor();
  assert.equal(await gift.locator("html").getAttribute("lang"), "en");
  assert.equal(await gift.locator("#gift-reveal-panel").isVisible(), false);
  assert.equal(await gift.locator("#gift-code").textContent(), "");
  assert.deepEqual(giftReads, []);
  assert.equal(gift.url(), url);
  console.log("PASS language changes before opening without fetching the gift");

  await openInEnglish.click();
  const downloadButton = gift.locator("#gift-download");
  await downloadButton.waitFor({ timeout: 2000 });
  assert.equal(await downloadButton.innerText(), "Download PDF");
  await gift.getByText(voucher.code, { exact: true }).waitFor();
  assert.deepEqual(giftReads, [giftAPI]);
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
  await language.selectOption("ru");
  await gift.getByRole("button", { name: "Скачать PDF" }).waitFor();
  assert.equal(await gift.locator("html").getAttribute("lang"), "ru");
  assert.equal(await gift.locator("#gift-envelope-panel").isVisible(), false);
  for (const [part, value] of Object.entries({
    title,
    terms,
    recipient: recipientName,
    sender: senderName,
    message,
    code: voucher.code,
  }))
    assert.equal(await gift.locator(`#gift-${part}`).textContent(), value);
  assert.deepEqual(giftReads, [giftAPI]);
  assert.equal(gift.url(), url);
  const sharedAgain = await ownerRequest(
    `/sales/vouchers/${voucher.id}/gift-link`,
    undefined,
    200,
  );
  assert.equal(sharedAgain.url, url);
  console.log(
    "PASS the opened gift changes language while keeping its content and link",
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
  const refreshing = gift.waitForResponse(giftAPI);
  await downloadButton.click();
  const refreshed = await refreshing;
  assert.equal(refreshed.status(), 200);
  assert.equal((await refreshed.json()).gift.code, voucher.code);
  assert.deepEqual(giftReads, [giftAPI, giftAPI]);
  await assertVoucherPDF(await downloading, voucher.code);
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
  await downloadButton.click();
  await gift
    .getByText("Ссылка на подарок больше не действует.", { exact: true })
    .waitFor();
  assert.equal(await gift.locator("#gift-code").textContent(), "");
  const revoked = await recipient.newPage();
  await revoked.goto(url);
  await revoked.getByRole("button", { name: "Otvori poklon" }).click();
  await revoked
    .getByText("Ovaj link za poklon više nije dostupan.", { exact: true })
    .waitFor();
  assert.equal(
    await revoked.getByText(voucher.code, { exact: true }).isVisible(),
    false,
  );
  assert.equal(
    await revoked.getByRole("button", { name: "Preuzmi PDF" }).isVisible(),
    false,
  );
  console.log(
    "PASS voiding the voucher makes the previous recipient link unavailable",
  );

  await sales.reload();
  await sales.getByRole("button", { name: "New sale" }).click();
  await sales.getByRole("button", { name: /Fictional Thai massage/ }).click();
  await sales.getByLabel("For (optional)").fill("Ana");
  await sales.getByLabel("Gift from (optional)").fill("Milica");
  await sales.getByLabel("Personal message").fill("Uživaj u svom poklonu!");
  await sales.getByLabel("Validity").selectOption("none");
  await sales.getByLabel("Voucher code (optional)").fill("poklon-ana");
  await sales.getByRole("button", { name: "Preview gift" }).click();
  const customCode = "POKLON-ANA";
  await sales
    .frameLocator("#voucher-preview")
    .getByText(customCode, { exact: true })
    .waitFor();
  await sales.getByRole("button", { name: "Add to cart" }).click();
  await sales.getByText(`Code ${customCode}`, { exact: true }).waitFor();
  await sales.getByLabel("Payment has been received").check();
  const buying = waitForWrite(sales, "/api/sales/checkout");
  await sales
    .getByRole("button", { name: "Complete sale & issue vouchers" })
    .click();
  const bought = await buying;
  assert.equal(bought.status(), 201, await bought.text());
  assert.equal(bought.request().postDataJSON().items[0].code, customCode);
  const { sale } = await bought.json();
  const [customVoucher] = sale.vouchers;
  assert.equal(customVoucher.code, customCode);
  await sales.locator(`[data-voucher="${customVoucher.id}"]`).click();
  const customLink = await copyGiftLink(sales, customVoucher.id);
  assert.notEqual(customLink, url);

  const customGift = await recipient.newPage();
  await customGift.addInitScript((code) => {
    // The voucher PDF rasterizes its text using the actual browser canvas.
    const drawText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
      if (text === code) window.drewCustomVoucherCode = true;
      return drawText.call(this, text, ...args);
    };
  }, customCode);
  await customGift.goto(customLink);
  await customGift.getByRole("button", { name: "Otvori poklon" }).click();
  await customGift.getByText(customCode, { exact: true }).waitFor();
  const customDownloading = customGift.waitForEvent("download");
  await customGift.getByRole("button", { name: "Preuzmi PDF" }).click();
  await assertVoucherPDF(await customDownloading, customCode);
  assert.equal(
    await customGift.evaluate(() => window.drewCustomVoucherCode),
    true,
  );
  console.log(
    "PASS Sales previews and issues the chosen code, and the share link and PDF display it",
  );

  // After a touch Chrome draws no frame around the title or the envelope that the
  // page moves to, but Safari does. A real key, followed by a touch that only the page
  // hears of, brings Chrome to the same.
  const touchGift = (id) =>
      customGift.locator("#" + id).evaluate((button) => {
        button.dispatchEvent(
          new PointerEvent("pointerdown", { bubbles: true }),
        );
        button.click();
      }),
    giftFocus = () =>
      customGift.evaluate(() => {
        const at = document.activeElement;
        return [
          at.id,
          at.matches(":focus-visible"),
          getComputedStyle(at).outlineStyle !== "none",
        ];
      });
  await customGift.locator("#gift-close").focus();
  await customGift.keyboard.press("ArrowLeft");
  assert.deepEqual(await giftFocus(), ["gift-close", true, true]);
  await touchGift("gift-close");
  await customGift.locator("#gift-open").waitFor();
  assert.deepEqual(await giftFocus(), ["gift-open", true, false]);
  await touchGift("gift-open");
  await customGift.getByText(customCode, { exact: true }).waitFor();
  assert.deepEqual(await giftFocus(), ["gift-title", true, false]);
  await customGift.locator("#gift-close").focus();
  await customGift.keyboard.press("Enter");
  await customGift.locator("#gift-open").waitFor();
  assert.deepEqual(await giftFocus(), ["gift-open", true, true]);
  await touchGift("gift-open");
  await customGift.getByText(customCode, { exact: true }).waitFor();
  console.log(
    "PASS a touch leaves no frame around the title or the envelope, a key does",
  );

  const customArtifacts = process.env.REI_GIFT_CUSTOM_ARTIFACT_DIR;
  if (customArtifacts) {
    await mkdir(customArtifacts, { recursive: true });
    await customGift.screenshot({
      path: resolve(customArtifacts, "gift-custom-code.png"),
      fullPage: true,
    });
  }

  await sales.getByRole("button", { name: "Correct details" }).click();
  const correctionCode = sales.getByLabel("Voucher code (optional)");
  assert.equal(await correctionCode.inputValue(), "");
  await correctionCode.fill("poklon-ana-v2");
  await sales
    .getByLabel("Reason for correction")
    .fill("Fictional code correction");
  await sales.getByRole("button", { name: "Preview correction" }).click();
  const replacementCode = "POKLON-ANA-V2";
  await sales
    .frameLocator("#voucher-preview")
    .getByText(replacementCode, { exact: true })
    .waitFor();
  await sales
    .getByRole("checkbox", { name: /I confirm the old code will be invalid/ })
    .check();
  const replacing = waitForWrite(
    sales,
    `/api/sales/vouchers/${customVoucher.id}/change`,
  );
  await sales.getByRole("button", { name: "Issue corrected voucher" }).click();
  const replaced = await replacing;
  assert.ok(replaced.ok(), await replaced.text());
  const { replacementId } = await replaced.json();
  assert.ok(replacementId);
  assert.notEqual(replacementId, customVoucher.id);
  const replacementLink = await copyGiftLink(sales, replacementId);
  assert.notEqual(replacementLink, customLink);
  await customGift.getByRole("button", { name: "Preuzmi PDF" }).click();
  await customGift
    .getByText("Ovaj link za poklon više nije dostupan.", { exact: true })
    .waitFor();
  await customGift.goto(replacementLink);
  await customGift.getByRole("button", { name: "Otvori poklon" }).click();
  await customGift.getByText(replacementCode, { exact: true }).waitFor();
  console.log(
    "PASS Sales corrects a chosen code and only the replacement gift link remains usable",
  );

  const artifacts = process.env.REI_GIFT_ARTIFACT_DIR;
  if (artifacts) {
    const sample = await issueVoucher({
      treatment: "Тайский массаж",
      recipientName: "Анна",
      senderName: "Милица",
      message: "Пусть этот подарок подарит тебе спокойствие и отдых.",
      expiresOn: new Date(Date.now() + 90 * 86400000)
        .toISOString()
        .slice(0, 10),
      design: {
        ...DEFAULT_DESIGN,
        title: "Твой момент для отдыха",
        terms: "Назови код ваучера при записи.",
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
    await samplePage.locator("#gift-language").selectOption("ru");
    const sampleOpen = samplePage.getByRole("button", {
      name: "Открыть подарок",
    });
    await sampleOpen.waitFor();
    await mkdir(artifacts, { recursive: true });
    await samplePage.screenshot({
      path: resolve(artifacts, "gift-mobile-closed.png"),
    });
    await sampleOpen.click();
    await samplePage
      .getByRole("heading", { name: "Твой момент для отдыха" })
      .waitFor();
    await samplePage.screenshot({
      path: resolve(artifacts, "gift-mobile-opened.png"),
      fullPage: true,
    });
  }
  assert.deepEqual(browserErrors, []);
} finally {
  await browser?.close();
  await worker?.dispose();
  await new Promise((done) => server.close(done));
  await rm(persistence, { recursive: true, force: true });
}
