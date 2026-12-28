# Architecture and invariants

## Runtime

Static English UI and a same-origin Cloudflare Worker API; D1 stores records. Node compatibility provides scrypt password hashing. Dependency versions are locked; Wrangler's bundled Miniflare currently uses its v5 prerelease runtime, explicitly pinned for reproducible tests. Test options use the public v4-to-v5 converter plus an explicit `resourcePersistencePath`; the old `d1Persist` option is not preserved by that converter.

The authoritative approved visual reference is `docs/reference/Rei-Booking-v11-Profile-Photos.html`. It is a standalone prototype, not the production data layer. The new UI retains the Rei logo and palette but only exposes implemented first-release workflows.

## Access

| Capability                                      | Owner | Reception   | Therapist |
| ----------------------------------------------- | ----- | ----------- | --------- |
| Full salon calendar, today and later            | Yes   | Yes         | Yes       |
| Earlier days, and the client visits in them     | Yes   | No\*        | Read-only |
| Client identities/contacts/notes                | Yes   | Yes         | No        |
| Create/edit appointments and clients            | Yes   | Yes         | No        |
| Appointment prices and discounts                | Yes   | Yes\*       | No        |
| Treatment list with durations and prices        | Yes   | Read-only\* | No        |
| Pay for a booking with a voucher or package     | Yes   | Yes         | No        |
| Sell, send and correct gift vouchers            | Yes   | Yes\*       | No        |
| Voucher design and gift emails                  | Yes   | Yes\*       | No        |
| Massage packages in use: sales and visits       | Yes   | Yes\*       | No        |
| Void and refund vouchers and packages           | Yes   | Yes\*       | No        |
| Sales of other days, their totals and CSV       | Yes   | No\*        | No        |
| Reports of earnings and bonuses                 | Yes   | No\*        | No        |
| Who changed an earlier day or a price, and when | Yes   | No          | No        |
| Working hours and days off                      | Yes   | No\*        | No        |
| Team profiles, bonus rules and imports          | Yes   | No          | No        |
| Account management and audit API                | Yes   | No          | No        |

\* The usual permission. The owner can change every "Yes" of reception as well, for each account or as a permission with its own name; see [team access](team-access.md#permissions-of-a-reception-account).

`src/permissions.mjs` names every permission, its usual value, what it needs beside it and its refusal. `requirePermission(user, ...keys)` guards a route and `can(user, key)` decides what an answer holds. The permissions are read with the session, so a change counts from the next request. `account_permissions` has a row only for an account that differs from the usual reception: its own switches, one of the owner's `permission_sets`, or **Starred only**. `public/permissions.js` repeats the list for the page, which leaves out what the server would refuse; a test keeps the two equal.

A fourth kind of account, **Starred only**, does the work of reception and sees only what has a star. `users.role` has a fixed list of roles that many tables depend on, so such an account is stored as `reception` with `account_permissions.starred_only`. `accountAccess` reads that before any route runs, and first makes sure that the table exists: a new server never takes the account for reception. A request of the account carries `role: "reception"`, `starredOnly: true` and permissions of its own, which `permissions_json` keeps under `starred`, beside those it had as reception.

Two rules keep the rest of the salon closed to it:

- The gate in `src/worker.mjs` hands every request of such an account to `src/starred.mjs` first. Its list of open addresses says what each `:id` has to be: a booking, package, voucher or blocked time with a star, a client who belongs to one, or a sale, delivery or voucher use that belongs to one. Every address that is not in the list answers 403, also one that is added to the app later. A test keeps a second copy of the list and sends every address in the source to the gate.
- What passes goes on to the usual routes. `seen(user, kind, id)` from `src/stars.mjs` is a condition in each of their queries, so a list, a search, a count, a total and a CSV hold only what has a star; `requireSeen` checks every id in the body of a request. For everyone else `seen` is `1`, so there is one query for all accounts. A new route over bookings, packages, vouchers, blocked time or clients needs `seen` before its address goes into the list.

What the account adds gets its star in the same batch. A client is open to it when they are on a starred booking, bought or share a starred package, or bought a starred voucher. `starred_clients` holds those that such an account added itself or found by their whole phone number, email or Instagram; like every star it counts for all accounts of this kind. The one thing it learns about the rest of the salon is which therapists and tables are taken at the time it asks about: `GET /api/calendar-free` names each of them once, so it tells neither by whom, nor why, nor how often. It keeps apart what has a star, which stops the account, and what has none (`hidden`), which only makes the form suggest something else or say that two will meet. `src/stars.mjs` keeps the stars in tables of their own, apart from the bookings, packages, vouchers and blocked time, so a star changes neither their version nor their history.

Profile creation does not grant access. A therapist account requires a linked active therapist profile. Reception works with prices, vouchers and packages because it sells them; every price change, void and refund records who made it. The owner sees price changes in the appointment details, and voucher and package adjustments in their own details.

Reception's days start today in Belgrade, unless its account has access to earlier days. `src/reception-days.mjs` refuses an earlier one with 403 wherever a day is read or written: the calendar, blocked time, imported appointments, voucher use and package visits. The client profile lists the visits from today on and counts all of them. The page does not ask for days it may not open. Therapists see every day without client names or prices.

Sales follow the same line. Without access to earlier sales, reception lists the vouchers sold today and finds every voucher that still has value; one that was used up or closed on an earlier day answers only to its complete code. It lists the packages in use: with massages left, booked from today on, or sold, used or closed today. A package counts its earlier visits without their dates. No answer for such an account holds a sum over several sales.

Sessions use 32 random bytes, a database-stored SHA-256 token digest, no fixed end during use (each day of use renews them for 400 days), and HttpOnly/SameSite=Strict cookies with the `__Host-` prefix over HTTPS. Each write checks origin and a session-bound CSRF token. Password changes revoke all sessions. Temporary credentials require replacement before accessing operational endpoints. There is no public signup. Sign-in is rate-limited in D1 by hashed IP and email keys. The API whitelists returned fields; it does not merely hide client data in HTML. The frontend discards responses from a previous session after sign-out/account changes.

Password hashes use scrypt N=32768, r=8, p=3, a per-password random salt and 32-byte output. Hosted CPU/memory limits must be verified during test deployment; no claim is made that a free hosting tier supports the selected KDF budget.

## Booking consistency

- Dates and wall-clock minutes belong to Europe/Belgrade. Audit timestamps are UTC ISO instants.
- The first version supports 10:00–22:00 in 5-minute steps. Working hours and dated time off restrict each therapist.
- Room capacities are 2, 2 and 1. Every appointment explicitly occupies a numbered table.
- Insert/update triggers validate capacity, availability and overlaps, and append audit history in the same transaction. They are the final authority, even with concurrent requests: one therapist, and one table, has one appointment at a time, from its first minute up to the minute it ends. A refused move changes nothing.
- Cancelled and no-show appointments occupy nothing. Completed appointments keep their place.
- There is one exception, in `src/calendar-overlap-schema.mjs`. An appointment or blocked time without a star does not stop an account with **Starred only**, which does not see it. An update is judged only by what it newly overlaps, with the therapist and the table apart, so that either of two that overlap can still be confirmed, shortened or moved away. `bookingClashes` in `public/calendar-blocks.js` finds them for the calendar.
- `booking_slots` still lists the five-minute steps of each appointment for earlier releases and the restore check. It has room for one appointment at a time, keeps the first of two that overlap, and decides nothing.
- Updates require the version observed by the editor. Stale changes return 409 and do not silently overwrite another user.
- Creating a client from a new appointment is a D1 batch transaction. If booking fails, the new client is not left behind.
- New service selection snapshots its name and price. Editing the menu does not rewrite an existing appointment. All amounts are integer minor units: 100 minor units = 1 RSD.
- Requested therapist ID records the original request separately from the assigned therapist. A move does not silently relabel who was requested; its confirmation and reporting treatment need user acceptance.
- Weekly availability changes are rejected if they strand booked/confirmed appointments from UTC yesterday onward. This conservative one-day buffer avoids missing local-date bookings around midnight; a dedicated effective-dated availability model is future work.

## Reports and Sales

Version 0.20 exposes one sessionless, read-only performance route using owner-issued scoped tokens. Only that endpoint accepts bearer credentials; calendar, clients, sales, account administration and report-token management retain session/role checks. Credentials are stored as hashes and bound to the issuing owner's access version. See [report API](report-api.md). The live JSON/CSV and bearer routes share report loading and revision checks as well as the existing calculator.

Version 0.2 implements the Dashboard, report API/CSV, Team bonus editor and saved booking rules. See [report definitions](reports.md) for completed-only treatment revenue, requested hours, percentage bonuses and rounding. Payout/adjustment history is not yet implemented.

Version 0.3 adds immutable Sales/voucher snapshots, transactional issuance with request idempotency and catalogue-change guards, and a separate persisted email delivery lifecycle. Sale totals do not alter treatment-performance reports. See [Sales invariants](sales.md). Financial routes follow the access table above; the signed email webhook is the sole sessionless write route and verifies raw-body HMAC before storing events.

There is no delete endpoint for appointments or client history. Audit access is owner-only. Before production, define retention, corrections and export rules alongside reporting requirements.

## Primary implementation references

- https://developers.cloudflare.com/workers/static-assets/binding/
- https://developers.cloudflare.com/workers/runtime-apis/nodejs/crypto/
- https://developers.cloudflare.com/d1/worker-api/d1-database/
- https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html
- https://github.com/actions/checkout
- https://github.com/actions/setup-node
