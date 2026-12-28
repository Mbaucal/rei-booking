# Sales and gift vouchers — implementation v0.5

## Included

Everything here about reception describes its usual permissions. The owner can give or take away vouchers, packages, refunds and earlier sales for each reception account; see [team access](team-access.md#permissions-of-a-reception-account).

A voucher and a package can have a star, while they are sold or later. An account with **Starred only** has the same **Sales** for those and nothing else: it sells, finds, prints, sends, corrects, voids and refunds them, and its totals and CSV count them alone. If a starred voucher was sold together with others, the account sees neither them nor the total of that sale. What it sells gets a star by itself. See [stars](team-access.md#stars-and-starred-only).

The owner and reception can issue vouchers from **Sales → Gift vouchers → New sale**. A sale can contain 1–20 independently personalised vouchers. Current active treatment variants supply the exact treatment name, duration and price. Staff can also choose a custom RSD amount.

The owner's register searches voucher code, buyer name or recipient display name and filters by sale date in Europe/Belgrade, with pagination, filtered totals and CSV export. Reception sees **Today’s voucher sales** and has the same search, which finds every voucher that can still be used and those sold, used or closed today. A complete code opens its voucher at once, also one that was used up or closed on an earlier day. Reception gets no totals, dates or export, and the original sale only when it was made today. Imported Fresha sales are accounting records in the historical report.

The buyer is optional. Choose an existing client or stage a new client in the cart; a new client, the sale, all vouchers and audit records commit together. Duplicate client contacts reject the entire transaction. The buyer never determines the delivery address automatically. After issuance, **Use buyer’s email** is an explicit optional action in the email form; there are no automatic CC/BCC recipients.

Leave **Voucher code** blank to issue a unique sequential code such as `R-00001` or `R-00002`. Staff can also enter a code during a new sale or correction. Custom codes use 3–24 letters A–Z, digits or hyphens and start and end with a letter or digit. The register stores them in uppercase and rejects duplicates, including codes from closed vouchers. Automatic numbering skips occupied codes. Previously issued codes keep their original terms.

Each voucher has an immutable copy of its treatment or amount, price, recipient display name, gift sender, message, validity and design. Treatments are checked again by a database trigger during checkout, preventing issuance using a concurrently changed menu. Staff choose the validity for each voucher: 1, 2, 3 or 6 months, 1 year, **No expiry date** or another date. The length is counted from the issue date to the same day number, or to the last day of a shorter month, and the form shows the last valid day before saving.

Design controls cover the ivory or forest brand palette, centred or personal-letter layout, title, terms, message and optional treatment price. The original logo is used. The owner and reception can save defaults for future vouchers. A server-rendered preview is required by the cart interface before adding a voucher. The owner and reception can print or save an issued voucher as PDF through the browser's print dialog.

## Payments, retries and reports

Checkout records a payment already received externally (cash, card, bank transfer or other, with an optional reference). It does not charge a card or connect to a payment terminal. Completing a sale issues the vouchers in the same D1 transaction. A unique request ID and normalized payload hash ensure concurrent or interrupted retries return the original sale. A changed payload cannot reuse a completed request ID. A browser network failure freezes the submitted cart and offers **Retry same checkout**.

The Sales register tracks voucher sales. Package refunds and voids lower the original sale day in the same way as gift vouchers. Totals, financial reports, bonuses and exports are the owner's, and open to a reception account only when the owner allows it.

## Voucher use

**Sales → Use voucher** looks up the full code and links a confirmed use to a completed appointment. The same workflow opens from Calendar appointment details. Amount vouchers allow partial use; treatment vouchers cover one exact treatment/duration. The register and CSV show current used/remaining values. Mistaken uses can be reversed with a recorded reason; they are never deleted. Appointment edits are guarded while voucher use is active, except notes. These operations do not change treatment prices or bonuses. See [the full workflow and limits](voucher-redemption.md).

## Cancellation, refunds and corrected details

Open a voucher and use **Void erroneous voucher**, **Record refund** or **Correct details**. Net sales excludes voided, replaced and fully refunded codes. All records includes the reasons and adjusted amounts. Partial refunds retain the used amount in net sales. Sale-date filters include later adjustments to those original sales, not cash movement by adjustment date. See [voucher changes](voucher-changes.md) for eligibility and the workflows available to the owner and reception.

## Massage packages

**Sales → Massage packages** is available to the owner and reception. A package holds 10 massages of the chosen treatment variants, belongs to one client and can be shared with others up to a limit. Bookings paid from a package take a massage when they are saved and return it when they are cancelled; a no-show still uses it. Visits outside linked bookings can be checked off by hand.

Reception sees the packages in use: with massages left, booked from today on, or sold, used or closed today. Visits before today are only counted, and a visit is checked off or unchecked for today. Finished packages, the dates of earlier visits, the total of all package sales and the name of whoever voided or refunded a package are open to the owner, and to a reception account with **Earlier sales and totals**.

Open a package and use **Wrong entry or refund** when something has to be corrected:

- **Void wrong entry** removes the sale from all totals and closes the package. It is possible only while every massage is still available, or when the package was issued before sale amounts were recorded. Use it for a package entered twice or by mistake.
- **Record refund** records money already returned outside the application: the amount, payment method and reason. The suggested amount is the share of the massages that are left and can be changed, up to what remains of the sale. Massages that are left are closed. Used and booked massages stay valid, and one that is returned later, for example by a cancelled booking, can still be used or refunded.

Both need a reason and a confirmation, stay in the package and the audit log with the staff name and time, and cannot be edited or deleted. A voided or refunded package is no longer offered when booking. Voiding and booking at the same moment never both succeed. `0034_massage_package_changes.sql` adds the change history and rebuilds the balance view; it does not rewrite packages or bookings.

## Share an issued voucher

Open an active voucher in **Sales → Gift vouchers** and choose **Copy gift link**. Paste the link in the message you send to the buyer or recipient. If clipboard access is unavailable, the link appears in a selectable field. Anyone with the link can open the envelope, see the gift details and download a PDF. The link only works while the voucher is available. A corrected voucher has its own link.

The recipient can choose Serbian, English or Russian. The PDF uses the chosen language. The saved recipient name, sender, dedication, treatment name and custom terms keep their original wording. The link uses its own unpredictable identifier. Opening the envelope or downloading the PDF does not record a use. The link preview in messaging apps displays generic Rei gift information.

## Email delivery

From is fixed to **Rei Thailand Massage <info@reithailandmassage.com>**. The owner or reception enters the recipient and subject, opens **Review email**, then explicitly clicks **Send email**. Preparing or selling a voucher never sends it. The preview is the exact persisted HTML/text payload, with a unique delivery record. The voucher appears in the body of the email. Copy the gift link separately for manual delivery. Printed vouchers are available independently of email setup. Used or closed vouchers cannot prepare or send a new original-entitlement email; historical accepted/delivered records remain available.

Sending requires `EMAIL_ENABLED=true`, the server-only `RESEND_API_KEY` secret and `RESEND_WEBHOOK_SECRET`. See [email setup](email-setup.md). A successful provider API response is **Accepted by email service**, not **Delivered**. Signed Resend callbacks record delivery, delay, failure, bounce, complaint or suppression. Event IDs are deduplicated and late events cannot downgrade a terminal result. Callback-before-API-response races are reconciled after the provider ID is saved. Bounce/complaint/suppression blocks subsequent sends to that recipient.

An atomic database claim prevents concurrent sends. Retries use the exact persisted payload and the same provider idempotency key; a network timeout does not imply failure to send. Retry requests back off and are initiated from the recorded email in the UI. After 23 hours from the first attempt, unresolved deliveries require provider review instead of another send, because Resend retains idempotency keys for 24 hours. There is currently one logical email per voucher/recipient; resending a delivered gift to the same address and editing an already prepared email are not supported. The same original preview remains available in history. Permanent failures require review. No automated queue/cron is enabled.

Email API errors shown to the browser use generic codes; keys, raw provider error bodies and authorization headers are never returned or audited. Webhooks verify raw bytes using the Svix HMAC-SHA256 format, constant-time comparison and a five-minute timestamp tolerance. Only the signed callback route bypasses browser-origin/session/CSRF checks; all staff actions retain them.

## Deliberate remaining scope

- [Voucher use and balances](voucher-redemption.md) are implemented in v0.4, including completed appointment links and audited corrections. Voids, refunds already paid outside the app and corrected reissues are implemented in v0.5. Payment processing, transfers, reservations and treatment substitution remain pending.
- The final recipient design, expiry/transfer rules and PDF-attachment versus other delivery formats remain reviewable decisions.
- Browser/device visual acceptance, actual DNS verification, sender secrets and a user-authorized end-to-end delivery test are still required. Automated tests use fictional recipients and a mock provider; no real email has been sent.

`0003_sales.sql` is additive and creates only new tables, indexes and triggers. It is installed automatically when an authorized user opens Sales, preserving existing clients, accounts, appointments and reports. The same migration can subsequently be applied by Wrangler without changing records.

Official references: [Resend send API](https://resend.com/docs/api-reference/emails/send-email), [idempotency](https://resend.com/docs/dashboard/emails/idempotency-keys), [signed callbacks](https://resend.com/docs/webhooks/verify-webhooks-requests), [Svix manual verification and test vector](https://docs.svix.com/receiving/verifying-payloads/how-manual).
