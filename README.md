# Rei Booking

Current implementation release, **0.30.2** — 2 January 2027.

An English-language internal booking application for Rei Thailand Massage. This is a working development slice with a real server and persistent database. The test Worker is deployed, the database tables exist, and the owner confirmed successful hosted sign-in. This is **not the complete approved product**. The approved v11 prototype remains the reference for the remaining screens and workflows.

## Included

- **The whole working day on one screen.** On a computer the hours are as tall as the screen allows with 10:00 to 22:00 in view, beside all rooms and therapists. Column headers show the photo, working hours or day off, and the number of tables. A therapist or room has one colour, in its header and as a dot on cards in other columns.
- **Rooms come first.** There are fewer rooms than therapists, so they stand in front of the therapists in the calendar, on its buttons and in the booking form. **Rooms** above the calendar leaves only the rooms, and each card there names its therapist. A phone starts with the rooms and changes to the team and back with one tap beside the hours. A therapist's own account starts with the therapists on a phone.
- **The owner puts the therapists in order.** **Team → Order in calendar** gives each of them a place, counted from the left. The same order applies to the lists in forms, and a booking that starts from a room is offered to the first free therapist in it. A new team member stands last until the owner moves them. Colours and reports do not change.
- **Clients of one name are told apart.** In a booking, a sale and a package a list opens under the field while someone types, with the photo, name, phone, Instagram and email of each client. Every typed word has to match, in any order, so a name with a few digits of the phone is enough, and č, ć, š, ž and đ may be typed without their marks. Names that begin with the text come first, and the rest follow the alphabet.
- **A quick refresh.** The calendar, the catalogue and the sign-in are asked for together, a newly started server no longer repeats its set-up steps, and the browser keeps the page's own files and only checks whether they changed. Salon data is still never stored by the browser.
- **A mistake can be corrected.** Cancelled and no-show bookings can be restored, a wrong package sale can be voided and a sold package refunded, and the owner sees who changed a price and when. The owner changes a day that has ended like any other, with no reason to write, and sees who changed it and when. A deactivated therapist keeps earlier work, and that work stays correctable.
- **Sales → Massage packages**: package sale, checklist of used massages, shared clients, printable confirmation, void and refund. Reports and Dashboard show package and voucher money received separately from the treatments they pay for, so prepaid massages are not counted twice. See [Sales](docs/sales.md) and [report definitions](docs/reports.md).
- Reception works with today and the days ahead: it books, changes appointment prices, reads the treatment list, and does everything in Sales, from vouchers and packages to refunds, voucher design and gift emails. The owner sees who did it. Earlier days, sales totals, reports and Team stay with the owner unless the owner opens them.
- **The owner decides what each account may do.** Switches in **Accounts → Edit access** give or take away the calendar, bookings, prices, earlier days, clients, vouchers, packages, refunds, earlier sales, stars, treatments, working hours and reports. The owner can also save such a choice as a permission with its own name and give it to any account. A change applies at once, without a new sign-in. Accounts, passwords, bonus rules and imports always stay with the owner. See [team access](docs/team-access.md).
- **A star shows something to one more account.** A booking, package, voucher or blocked time takes a star while it is entered or later. An account with **Starred only** sees only what has one, and works with it like everyone else: it books, blocks time, sells vouchers and packages, takes them as payment, and opens its clients, reports and dashboard. What it adds gets a star by itself. It can also book over what it does not see: the main calendar then shows both side by side, with a red outline and **Double booked** in the details. The owner can switch off each of these in **Accounts**, down to an account that only looks. See [stars](docs/team-access.md#stars-and-starred-only).
- A gift voucher can be sent as a link: a public page with the envelope, the message, Serbian or English text and a PDF. Codes are short and sequential, or chosen at the sale. Validity is counted from the issue date and checked on the treatment date.
- A bonus applies from the date the owner enters. Reports use the rule valid on the treatment date for the therapist who is on the booking now.
- Staff stay signed in while they work. If a session ends, an open booking or client form is kept and returns after the same person signs in.
- Owner **Reports → Google Sheets / API** provides scoped, revocable read-only report credentials and a downloadable Apps Script template. The API shares the application's report loader and calculations; the script creates separate dated snapshot tabs and preserves existing workbook content. No Google connection or automatic sync is enabled by deployment. See [API contract](docs/report-api.md) and [Google Sheets setup](docs/google-sheets.md).

- Team → Edit access management: email or username sign-in, editable account roles, enable/disable and password replacement. Owner-only View as member uses actual target-role reads in a read-only preview, with Return to Owner. Profiles and login access remain separate. See [team access](docs/team-access.md).

- Dashboard → Open detailed reports keeps the displayed period, source and comparison, with previous detail-only filters cleared. Client profiles show lifetime Rei booking counts and all appointments in pages of 50, including records older than the former 500-row cutoff. These display fixes do not change stored bookings or reporting rules.

- **A refresh stays where you were.** The open page and its tab come back, with the chosen period, filters and place on the page: vouchers or packages in Sales, each part of Reports, the date and view of the calendar. The browser tab names the open page. Back and Forward move between the tabs and return to the same place in a list, and a filled sales cart asks before it is left. Navigation URLs contain no client details, searches or unsaved forms.
- **A new release opens by itself.** A page that was left open, also on a phone, notices a release and opens it where it was: as soon as it comes back into view, or once nobody has touched it for a while. It waits while a form, a search, a sale, an import or a move in the calendar is open.

- **Sales → Gift vouchers**: sold register, search/date filters, the owner's CSV, treatment/custom-amount cart and atomic checkout with an optional buyer.
- Voucher code lookup from Sales/Calendar, completed-appointment use, partial amount balances, exact treatment entitlements and auditable corrections. See [voucher use](docs/voucher-redemption.md).
- Voucher voids, externally paid refund records and corrected reissues with new codes. Net sales excludes zero-net vouchers; All records preserves history. See [voucher changes](docs/voucher-changes.md).
- Personalised voucher design, unique immutable codes, treatment/price snapshots, separate buyer/recipient, preview and browser Print / Save as PDF.
- Persisted email previews, guarded Resend sending/retries and signed delivery callbacks. **Live sending is disabled pending domain verification and Worker secrets.** No email was sent during development.
- Owner Dashboard with completed treatment revenue, massage count and hours, Last 7/30 days and previous-period comparisons.
- Owner Reports with shared filters, nine groupings, Summary/Appointment list, and CSV export without client identities.
- Monthly report schedules in Belgrade time, immutable archives and corrected versions, previous-month comparisons and three saved CSV exports. Verified-recipient email notifications are implemented but remain disabled until sender setup. See [monthly reports](docs/monthly-reports.md).
- Team bonus settings: 100 RSD/hour regular, 500 RSD/hour fulfilled requested by default; optional percentages on full price. Report totals reconcile with the appointment list.
- Cookie-based sign-in, password change, first-login password replacement and owner-managed accounts. An eye in every password field shows what is being typed.
- Server-enforced owner, reception, therapist and starred-only permissions.
- Private client/team photo upload, preview, replace/remove/undo and persistent avatars in profiles, lists, booking details and calendar headers. See [profile photos](docs/profile-photos.md).
- Client records with notes, Instagram profile links, search by any words of the name, phone, email or Instagram, and visit history. Named duplicate warnings and profile/use-existing actions protect entry from Clients, Calendar and Sales; therapist views still omit client identities.
- Owner client CSV import of one file up to 50,000 rows / 25 MiB, automatic resumable upload parts, explicit column mapping, preview/selection, duplicate and conflict checks, atomic repeat-safe confirmation; all-client CSV export with optional notes. See [client transfer](docs/client-transfer.md).
- Therapist profiles, weekly hours and dated time off, independent of login accounts. Days off are picked from a calendar, one day or several in a row, and the team card shows the next ones.
- Treatment variants with duration, price and calendar colour.
- Distinct treatment-family colours across durations, stronger calendar-card contrast and editable palette swatches with a preview in Treatments. Untouched history-created default colours are initialized once without overwriting manual choices. See [treatment colours and review notes](docs/treatment-colours.md).
- An empty treatment catalogue explains the setup requirement and gives the owner a direct Add treatment route from Calendar. Reception is directed to the owner. Services and prices are entered explicitly, with no automatic sample records.
- Daily calendar by therapist, room or both; two-table couple rooms; current Belgrade time. A thumbs-up marks a confirmed booking and a check a completed one.
- Confirmed imported history also appears on its original calendar dates, with Imported labels, original source statuses and read-only details. Explicitly mapped therapists share their existing column; unmapped source therapists get historical columns without creating or activating staff. Imported records reserve no new slots, and rooms/tables are never guessed. Reception sees operational details; therapist accounts receive no client identity or financial fields. Cancelled/no-show history is visible but excluded from the active appointment count.
- Phone Calendar is schedule-first: a compact date bar, bottom navigation and contextual Add/View/More menus replace the desktop rail and large toolbar. Empty-treatment setup remains directly reachable. The grid fills the remaining viewport, with three equal-width resource columns and a compact 60-pixel hour. On larger screens an hour is 48 to 120 pixels, the most that keeps the working day in view, and at least 60 on a touch screen. Each room has one column: a lone card uses its full width, while overlapping appointments and notes share lanes within it. Physical tables remain assigned and capacity is enforced; an empty-room click or drop selects an available table rather than a hidden left/right table lane. Resizing preserves the logical scroll position and does not discard an active reschedule draft.
- Touch layouts use readable form controls and constrain ordinary pinch/double-tap gestures while retaining one-finger scrolling and appointment dragging. Browser and system accessibility zoom remain under the user's control. Native-app/PWA installation and offline booking are not included in this release.
- Calendar uses four 15-minute divisions per hour. Empty-slot selection uses 15-minute starts; existing appointment movement uses independent 5-minute steps. The full-day grid runs from 00:00 to 24:00, with visible boundary labels. A day opens at its first working hour or entry, and today near the current time.
- Grey blocked-time cards store breaks, comments and call reminders, including outside working hours. The Block availability switch reserves a therapist, one table or a whole room; note-only entries do not prevent appointments. Blocks can be moved in 5-minute steps, edited or removed, and never count toward massage reports or bonuses. Free text is hidden from therapist accounts. See [calendar blocks](docs/calendar-blocks.md).
- Desktop appointment cards offer a hover/focus information preview. Click or tap opens the appointment summary, with edit and reschedule actions for authorized roles. Therapist summaries exclude client identity, notes and financial data.
- **Mark as** in the appointment summary saves Confirmed, Completed, No-show or Cancelled with one tap, and the message that follows offers **Undo**. Completed and No-show appear once the visit has started. A completed visit that no package covers also offers **Pay with voucher**.
- Cancelled and no-show bookings leave the schedule. **Cancelled and no-show** above the calendar (in **View** on a phone) lists them for the chosen day, and **Restore booking** brings one back as Booked, Confirmed or Completed. The same action is available from the client's profile.
- Mouse dragging moves appointments, blocked time and notes in 5-minute steps. On touch, hold a card to select a reschedule draft, lift your finger, then drag the selected card. The draft dims other appointments and remains unsaved until Save; Cancel restores the original placement. The compact move footer shows only Cancel and Save. Time stays visible on the moving card and is announced to screen readers. The Reschedule action and ArrowUp/ArrowDown in the selected draft provide a keyboard alternative in five-minute steps. Server conflict errors retain the draft for correction.
- A floating Today button on narrow screens returns other dates to today in Europe/Belgrade.
- Calendar hover and keyboard selection show the containing quarter-hour start; clicking an empty slot opens quick actions next to that slot. Add appointment retains the selected time, therapist or room. The popover stays in the viewport and closes on Escape, outside interaction, scrolling or navigation.
- Booking forms open at once and at the top, and ignore stale responses after closing or navigation. Add a new client while booking, edit appointments and move bookings with a pointer-based drag handle using 5-minute snapping.
- New/Edit appointment forms group Client, Treatment & time, Room & therapist, Pricing, and Requests & notes. A live Current selection summary follows time, duration, treatment and resource edits, including automatic resource suggestions. Incomplete values show prompts rather than invented times; availability feedback remains separate. Save/Cancel stay outside the form's scroll area.
- New-booking suggestions find an available therapist and room/table for the full treatment duration while keeping the clicked time and explicit resource choices. Availability messages remain advisory; the server authoritatively checks conflicts when saving.
- Database-level prevention of simultaneous bookings for the same therapist or table, including concurrent requests. Only an account with **Starred only** can book over something, and only over what it does not see.
- Version checks against overwriting another user's edits, appointment creation timestamps, price/name snapshots and owner-only audit data.

The browser interface has scoped desktop, tablet and phone viewport checks using fictional data. Full-product visual acceptance and physical-device touch checks remain pending. Calendar refresh pauses during a draft reschedule. This release otherwise uses 30-second calendar refresh and refresh on window focus; it is not a push-based realtime feed.

The `calendar-browser` CI job checks new-booking resource suggestions in Chromium at desktop, phone and tablet viewport sizes using fictional API fixtures and the real application assets. It covers slot clicks/taps, duration changes, explicit selections, keyboard entry, failed saves and delayed responses. The contextual-menu checks also cover popup and drawer geometry, hover times, loading/retry and stale opening responses. Calendar interaction scenarios cover the quarter-hour grid, appointment previews, summary/edit flow, draft rescheduling, Save/Cancel and Today navigation. Native touch behavior still needs a physical-device check. This is scoped browser emulation, not a full product visual review or physical-device certification. Run the same script locally with `REI_PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs node scripts/test-calendar-browser.mjs` when Chromium is installed. Browser test tools are installed separately from application dependencies.

## Appointment history import

Owners can open **Clients → Import history**, read one appointment CSV up to 50,000 rows / 25 MiB, confirm column mappings and save explicit client matches. The optional Fresha `Resource` column is recognized; `No resource` remains raw evidence with an unknown room. Uploads are bounded and resumable, and review remains paginated.

Choose **Review full report**, inspect the totals and resolve any unmatched or conflicting rows, then explicitly confirm once. The application processes the entire report in bounded steps automatically, with saved progress and a Resume action after interruption. There is no per-50-row import confirmation or need to split the CSV. Keep the import screen open while processing; closing it pauses requests and preserves completed work. Confirmed history is permanent and appears in client profiles with counts of the original source statuses, including **Cancelled** and **No Show**. Exact repeats from renamed, reordered or overlapping reports are skipped; changed content or a different client for the same source reference is blocked. No real history is imported automatically.

Temporary previews expire after 24 hours; confirmed jobs, archives and import receipts survive their deletion. Each processing step commits atomically; a later interruption preserves the completed steps. If underlying records change, processing stops for a new review rather than silently expanding the confirmed plan.

Imported visit counts follow the salon’s agreed rule: exclude only **No Show** and **Canceled/Cancelled**; every other supplied status counts, including **New**, **Confirmed** and **Started**. Missing status remains unknown. A client’s visit count covers the whole archive and counts each source appointment reference once, including multi-service appointments with at least one eligible line. This applies to already imported history without reimporting. Original status and completion evidence remain unchanged; a counted visit is not a claim of verified treatment completion.

Current bookings, financial reports and bonuses are unchanged, and unknown request, currency and timezone fields stay unknown. Owners can inspect source evidence; reception sees operational history only, and therapists cannot access client history. See the [archive API and duplicate rules](docs/history-archive.md), [source contract](docs/history-import-contract.md) and [preview details](docs/history-preview.md).

## Local setup

Requires Node.js 24 and npm. Do not load this application's `index.html` directly from disk; it requires its API. The standalone prototype under `docs/reference/` is separate.

```sh
npm ci
npm run db:local
```

Create the first owner using a private JSON file containing `email`, `name` and a temporary `password` of 12–128 characters. Use an editor or password manager on your own machine; do not put passwords in shell arguments, commits, issues or chat. Restrict the file to your OS account.

```sh
npm run owner:prepare -- /absolute/path/to/private/owner.json
npx wrangler d1 execute rei-booking-test --env test --local --file private/first-owner.sql
npm run dev
```

Open `http://localhost:8787`. Change the temporary password at first sign-in, then add team profiles, treatment variants, clients and user accounts. There is no public registration or built-in demo password. The preparation script creates an owner only if no owner exists. Delete the input credential file and generated SQL after successful provisioning.

Local data lives in `.wrangler/state/`. Keep that directory to preserve development data. Automated tests use an isolated temporary D1 database with fictional records and remove it afterward.

## Checks

```sh
npm run check
npm test
npm run build
```

`npm test` runs the actual Worker with D1 in Miniflare, including a runtime restart and simultaneous writes. `npm run build` bundles a deployment dry run and does not publish. The GitHub Actions workflow performs these checks with read-only repository access; it has no deployment credentials. The initial implementation passed [GitHub Actions](https://github.com/Mbaucal/rei-booking/actions/runs/35763142350); subsequent results are under Actions.

## Test deployment

For browser-based owner setup or recovery, download [owner-access.html](docs/tools/owner-access.html) and open the downloaded file in Safari, Chrome or Firefox. It is self-contained and works offline. Enter your owner email, name and a new temporary password; use **Show passwords** to check the input. Click **Prepare Cloudflare command**, then paste the entire result into **Cloudflare → D1 Database → rei-booking-test → Console** and click **Execute**. An `OWNER_READY` result confirms the password was saved. Sign in to the application and replace it when prompted. No terminal, deployment or password sharing is needed for this method.

The form does not connect to Cloudflare or the application. Executing its command requires your existing Cloudflare database administrator access. It creates the first owner or resets the matching active owner, revokes only that owner's sessions, clears its email login limit and records an audit event. It cannot promote another role or reactivate an account. Use the command once, then clear the form. Its browser scrypt output is tested against the server verifier and the actual Worker/D1 sign-in and password-change flow. To regenerate the downloadable file from its source, run `npm run owner:form`; the browser dependency license is included alongside it.

The owner's Cloudflare log confirms deployment at **https://rei-booking.mbaucal.workers.dev** with the dedicated D1 database `rei-booking-test`. The configuration matches that actual Worker name and address. A later screenshot confirms the application tables and migration-tracking table; the owner has now confirmed successful sign-in.

With Node.js 24 installed, run these commands from this repository, replacing the example email with the owner's email:

```sh
npm ci
npx wrangler login
npm run setup:test -- owner@example.com
npm run deploy:test
```

The setup command checks the test database ID, asks before applying pending migrations and creates the first owner only if none exists. It asks for the display name and a temporary password through hidden terminal input. Passwords are never shell arguments. The temporary SQL and associated setup log are removed when the command finishes. Existing accounts and passwords are preserved. Change the temporary password at first sign-in.

See [the deployment guide](docs/deployment.md) for details and the manual alternative. `npm run dev` uses the localhost origin separately. Do not repurpose the CMS or Staff Planner database.

If the initial password is lost or was entered incorrectly, run `npm run owner:reset -- owner@example.com` from an up-to-date checkout in the same authenticated terminal. Enter the real owner email instead of the example. This checks the dedicated test database, resets only the matching active owner's password, signs out that owner's existing sessions and requires a password change at the next sign-in. If no owner exists yet, it creates the first owner after prompting for a name. It does not promote another role or reactivate a disabled account. The password is entered privately and never passed as an argument. This command requires Cloudflare database administrator access; it is not a public password-reset endpoint.

## Reporting operations

The report update automatically creates two empty bonus-rule tables after authentication. It is an additive, idempotent migration and preserves all existing records; no terminal or manual SQL is needed. The same SQL is supplied as `migrations/0002_report_bonuses.sql` for tracked Wrangler migrations. Bonus rules now have dates: a completed treatment uses the rule that is valid on its own date for the therapist who is on it now. Reports count only Completed appointments as earned treatment revenue, hours and bonuses. Last 7/30 days exclude today; Last month compares calendar months. See [report definitions](docs/reports.md).

## Next implementation stages

1. Confirm Reports/Team/Dashboard and Sales on the test URL and complete role/device acceptance.
2. Validate imported history and explicit client matches against the [history import contract](docs/history-import-contract.md). Apply the agreed imported-visit rule while keeping unknown source completion, requested flags and other missing evidence separate.
3. Complete hosted monthly report acceptance. Optionally connect the delivered Google Sheets integration and reconcile its first snapshot before enabling a daily trigger. Agree loyalty rules before implementing rewards.
4. Last, finish [voucher email setup](docs/email-setup.md). See [the implemented Sales scope](docs/sales.md).

These requirements are preserved in [scope and decisions](docs/scope.md). An item being in the prototype does not mean it is implemented in this release.

Opening Sales as owner installs its empty additive tables and indexes automatically (`0003_sales.sql`); no terminal or manual SQL is required. Existing data and owner access are preserved. Sales records payments already received externally; voucher redemption uses its additive ledger (`0004_voucher_redemptions.sql`). Voids, recorded refunds of the full remaining balance and corrected reissues use `0005_voucher_changes.sql`. The application does not move money or charge cards. Gift sales are not added to completed-treatment revenue on the Dashboard.

Repository: https://github.com/Mbaucal/rei-booking

Project: https://linear.app/mbaucal/project/rei-booking-42809d54d6b8

Setup: https://linear.app/mbaucal/issue/MBA-71/postaviti-zaseban-github-repozitorijum-i-test-okruzenje

### Existing appointment history and salon setup (0.17.0)

Owner: open **Clients → Import history → Set up team & treatments**, or **Team/Treatments → Set up from history**. This reads the already confirmed archive; no CSV reupload is required. A preview alone does not import records. The review shows the imported date range, therapist names and treatment variants. Confirm missing source currency/timezone and review current menu prices before saving. Historical net sales are suggestions, not current full prices. Existing catalogue entries are linked without overwrites. Newly created therapists are inactive with no enabled working days or login accounts; activate current staff and set their schedules in Team.

Reports and Dashboard default to **All data** and offer **Rei bookings** / **Imported history** filters. Imported attendance includes supplied statuses other than No Show/Canceled/Cancelled; missing status remains unknown. Hours, treatment lines and unique source visits are distinguished. Imported source net sales remain separate currency totals, without inventing full prices, requested flags or historical bonuses. Repeated appointment references with multiple service lines have unconfirmed money allocation; their net sales are excluded until evidence is available. Possible native overlaps are flagged and excluded from historical totals. Saved monthly reports use the same source rules; older snapshots remain unchanged.

The setup is owner-only, review-bound, atomic and retry-safe. It creates source mappings without rewriting archive evidence, client matches, previous deduplication keys or live calendar slots. Unknown/invalid prices can be corrected or skipped. Setup reviews expire after 15 minutes and reject stale source/catalogue versions. Tests use fictional data only.

### Importing history before client matching (0.18.0)

In **Clients → Import history**, explicitly select **Import without linking unresolved clients** before reviewing the report. A saved, blocked review can be reviewed again with that option using the same unexpired preview. Review the linked/unlinked counts and acknowledge the unlinked rows before confirming. Invalid source rows, contradictory contact evidence and stale explicit matches still block confirmation. This creates immutable archive records, without placeholder clients or live calendar bookings. Exact retries and repeated reports remain deduplicated.

After import, use **Set up team & treatments** to review catalogue suggestions, and **Reports → Imported history** to inspect the imported dates. Unlinked history contributes to salon totals but appears on no client profile. **Link imported clients** groups the remaining source labels and lets the owner review selected visits and explicitly choose an existing client. Linking uses a separate audited overlay; source data and duplicate keys stay unchanged. Reviews are version-bound, and applying the same request again returns the original receipt. New contact conflicts or possible native booking overlaps must be resolved before linking.
