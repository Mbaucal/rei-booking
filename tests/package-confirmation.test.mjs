import assert from "node:assert/strict";
import test from "node:test";
import {
  packageConfirmation,
  packageEmailDraft,
} from "../public/package-confirmation.js";

const packageRecord = {
  name: "Masaže & oporavak",
  code: "PKG-FICTIONAL",
  total: 10,
  remaining: 3,
  buyerName: "Private buyer",
  shared: [{ name: "Private shared client" }],
  uses: [{ date: "2026-12-09" }],
  sale: { date: "2026-12-01", amountCents: 3900050, paymentMethod: "card" },
};

test("paid package confirmation uses the original purchase details only", () => {
  const { subject, message } = packageConfirmation(packageRecord);
  assert.equal(subject, "Potvrda kupovine paketa · Masaže & oporavak");
  assert.match(message, /Masaže & oporavak · 10 masaža/);
  assert.match(message, /ID paketa PKG-FICTIONAL/);
  assert.match(message, /Datum kupovine · 1\..*2026/);
  assert.match(message, /Plaćeno .*39\.000,5/);
  assert.doesNotMatch(message, /Private|2026-12-09|3 masaža/);
});

test("an older package without a sale has shareable package details", () => {
  const { subject, message } = packageConfirmation({
    ...packageRecord,
    sale: null,
  });
  assert.match(subject, /Podaci o paketu/);
  assert.match(message, /PKG-FICTIONAL/);
  assert.doesNotMatch(message, /Plaćeno|Datum kupovine|RSD/);
});

test("email draft percent-encodes the recipient and each field independently", () => {
  const recipient = "kupac+paket&oznaka@example.test";
  const draft = packageConfirmation({
    ...packageRecord,
    name: "Oporavak? &bcc=nobody@example.test\nNovi red",
  });
  const url = new URL(packageEmailDraft(recipient, draft));
  assert.equal(url.protocol, "mailto:");
  assert.equal(decodeURIComponent(url.pathname), recipient);
  assert.deepEqual([...url.searchParams.keys()], ["subject", "body"]);
  assert.equal(url.searchParams.get("subject"), draft.subject);
  assert.equal(
    url.searchParams.get("body"),
    draft.message.replaceAll("\n", "\r\n"),
  );
  assert.equal(new URL(packageEmailDraft("", draft)).pathname, "");
});
