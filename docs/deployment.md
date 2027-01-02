# Test environment and operations

## Current state

**Checkpoint — 24 September 2026:** main commit `c2bae48535bb89cd31dd410a311e5dbcbedca9fa` (release `0.4.0`) passed GitHub Actions and Cloudflare build `008e1a33-71e2-489f-9059-c0cc321bccba`, deployed version `11e96e93-b3d1-4dd5-989f-1b6bc29749a2`. The former move-test fixture collision was fixed without weakening booking conflict protection. The owner confirmed hosted sign-in. Visual/device acceptance remains open.

Release `0.5.0` adds voucher voids, recorded refunds and corrected reissues. Health identifies version `0.5.0`. Opening Sales initializes `0005_voucher_changes.sql` after the existing Sales and redemption schema. The migration adds history, a register view and guards; it also replaces the treatment catalogue guard transactionally to allow exact-value corrected copies of previously sold treatments. Existing users/passwords and original sale/voucher rows are preserved. No console SQL or password reset is required. See [voucher changes](voucher-changes.md) for acceptance steps. Deployment check results for the release are recorded in MBA-76 after publishing.

Release `0.6.0` adds private client/team portraits. `0006_profile_photos.sql` initializes after authentication and can also be applied through tracked migrations. Only processed JPEGs (maximum 512 px per side and 150 KiB) are stored in the existing dedicated D1 database. No R2 bucket, new secrets, public image hosting, console setup or account reset is needed. Image bytes are delivered through authenticated routes with no-store and same-origin resource headers. The pinned pure-JavaScript JPEG codec is generated with `npm run photos:codec`; its license is committed. Confirm upload responsiveness on the deployed Worker's actual CPU plan during device acceptance. Original files are never sent to the server.

Release `0.7.0` adds monthly report schedules, immutable archives and guarded email notifications. Its empty additive tables and indexes (`0007_monthly_reports.sql`) initialize on the first authorized monthly-report request or scheduled run; tracked migration parity is tested. The same Worker now has a `*/15 * * * *` Cron Trigger in both root and `env.test` configuration. It handles local Belgrade month boundaries and catches up after missed runs. No existing data, owner password or binding is replaced, and no manual SQL is needed for this update. `EMAIL_ENABLED` remains `false`; archive generation works independently. See [monthly reports](monthly-reports.md) and [email setup](email-setup.md).

Release `0.21.0` adds reception sales, one rule for past days, restored bookings, package money in reports, package voids and refunds, dated bonuses, voucher validity on the treatment date, gift links and sessions without a fixed end. Its schema (`0020`, `0022`–`0024` and `0033`–`0036`) initializes at runtime when a screen first needs it. The same tracked migrations can be applied before or after the Worker is deployed. Both orders were rehearsed on a local copy of release `0.20.0` with fictional bookings, sales, bonuses and a saved monthly report: every existing row stayed unchanged, report totals and saved CSV files were identical, and the previous Worker still ran on the updated database. No password reset, new secret or console SQL is needed.

Release `0.22.0` changes the look and the speed of the calendar. `0037_history_date_indexes.sql` adds three indexes over the imported history and changes no rows; it initializes at runtime with the first calendar or report, or can be applied earlier through tracked migrations. A page that was already open keeps working with the new Worker until it is reloaded. No password reset, new secret or console SQL is needed.

Release `0.23.0` stops asking for a reason when an earlier day is changed. It has no migration: a change without a reason is stored with a fixed text in the existing `calendar_correction_context`, and reasons written earlier stay with their bookings. A page that was already open still sends its reason, which is accepted. Reception opens only today and later days; earlier ones answer 403 for that role, also on a page that was already open. No stored record changes.

Release `0.24.0` opens the treatment list and all of Sales to reception and closes its **Reports** page. It has no migration and changes no stored record. `/api/reports/today` is removed and reception's voucher list no longer carries totals, so a page that reception left open from an earlier release shows `RSD NaN` above the vouchers and an error on **Reports** until it is reloaded. Reload the pages at the desk once after the deployment.

Release `0.25.0` lets the owner choose what each account may do, save such a choice under a name, and mark bookings, packages and vouchers with a star for an account that sees nothing else. `0038_account_permissions.sql` and `0039_stars.sql` add empty tables; they initialize at runtime with the first signed-in request and the first screen that shows stars, or can be applied earlier through tracked migrations. Every account keeps the permissions it had until the owner changes them. A page that was already open keeps working: it still shows its usual buttons, and the server refuses what the owner has taken away. No password reset, new secret or console SQL is needed.

Release `0.26.0` keeps the open tab, its choices and the place on the page after a refresh, lets days off be picked from a calendar, and sets one scale of letters, colours and spacing for every screen. It changes only the files of the page: there is no migration, no new request and no change in what the server accepts. A page that was already open keeps working until it is reloaded. Addresses saved from an earlier release open the same pages, and an earlier release opens the page of a new address without its tab.

Release `0.27.0` lets an account with **Starred only** work and not just look: it books, blocks time, sells, and opens clients, reports and a dashboard, always over what has a star. `0040_starred_work.sql` adds two empty tables, for the stars of blocked time and for the clients such an account found itself. They initialize at runtime with the first screen that shows stars, or can be applied earlier through tracked migrations. **An account with Starred only that exists already gets all of this with the deployment.** To leave it only looking, turn its switches off in **Accounts → Edit access**. A page that the account left open from an earlier release turns into the pages of reception within half a minute, already limited to what has a star; reload it once for the new page with **Starred** and the times that are taken. Owner, reception and therapists keep what they had; new for the owner and reception is the star on blocked time. No password reset, new secret or console SQL is needed. After going back to `0.25.0` or `0.26.0` the account only looks again, and what it has booked and sold stays.

Release `0.28.0` lets an account with **Starred only** book, move and block time also over what it does not see. Both then stand side by side in the calendar of the salon, with a red outline and **Double booked** in the details. `0041_calendar_overlaps.sql` replaces six triggers and changes no record; it initializes at runtime with the first booking or blocked time that is saved, or can be applied earlier through tracked migrations. Nothing changes for the owner, reception and therapists: a taken therapist or table is refused to them as before. A page that was already open keeps working; one of an account with **Starred only** does not say that a time is taken until it is reloaded. The new triggers stay after going back to an earlier release, and so do the double bookings, which it draws side by side without marking them. No password reset, new secret or console SQL is needed.

Release `0.29.0` puts an eye at the end of every password field: at the sign-in, in **Change password** and in an account's access. It shows what is being typed until it is pressed again or the form is sent. Only page files change; there is no migration, and going back to `0.28.0` needs nothing. A page that was already open has it after a refresh.

Release `0.30.0` shows clients with their phone in a list under the field, lets the owner put the therapists in order, and places rooms before therapists. `0042_therapist_order.sql` adds one empty table; it initializes at runtime with the first signed-in page, or can be applied earlier through tracked migrations. Until the owner saves an order in **Team → Order in calendar**, the therapists stay in the order of their names. A page that was already open keeps working and has the new list and the new places after a refresh. A phone whose calendar was left open stays with the therapists until **Rooms** is tapped once, because the page address remembers the view. Going back to `0.29.0` needs nothing: the saved order stays in the database and counts again after the next update.

Release `0.30.1` repairs what an iPhone showed after `0.30.0`. Safari put the new page together with the scripts it still had from the earlier release, also after a refresh, so new buttons were missing and others stood in the wrong place. Every script now carries the release in its address: `/v0.30.1/app.js` is the file `public/app.js`, and the Worker takes the folder off. Date, time and month fields keep to their place in Safari on a phone. The calendar starts with the rooms also from an address that an earlier release wrote: the view stands in the address only once someone has chosen it, and as `show`. Only page files and the Worker change; there is no migration, and going back to `0.30.0` needs nothing.

From `0.30.1` on an open page finds the next release by itself. Every answer under `/api/` names the version of the server in `X-App-Version`. A page of another version opens itself again as soon as it comes back into view, or after 20 seconds without a touch and at the earliest a minute after it first heard of the release. It does not while a form, a search, a sale, an import or a move in the calendar is open or a request is on its way, and it tries the same version again only after ten minutes. A page left open from `0.30.0` or earlier does not know this yet and needs one refresh.

Release `0.30.2` removes a frame that Safari drew by itself, on a phone and on a Mac: around × in every form that opens, around **Add appointment** beside an empty time, **View** after a form closes and a booking whose details were closed, and on a gift link around the title and the envelope. Safari takes a button that the page moves to after a touch or a click for one chosen with a key. `public/last-input.js` notes what was used last, and the frame now shows only after a key, so work with the keyboard looks as before. Only page files change; there is no migration, and going back to `0.30.1` needs nothing. Open pages of `0.30.1` find this release by themselves.

Release `0.30.3` repairs what stood behind **The request could not be completed**. An open page asks the server for news every half a minute, and one answer that failed stayed on the screen as that message, although everything worked again. What only reads is now asked for up to three times within two seconds (`public/ask-again.js`). After two checks without any answer the page says **Not connected. What you see may be out of date.**, and only until the next answer. What saves is sent once, as before; when its answer is lost, the message asks to check whether it went through. An opening without an answer offers **Try again** beside the sign-in.

The server had a fault of its own. A newly started one prepares the database once, and every other request waited for the one that had begun. When the page behind that one was closed or opened again, Cloudflare dropped its request, and the others got no answer until the next server started. Now only a finished step is shared (`prepareOnce()` in `src/database-setup.mjs`), so two requests may take the same step at the same time. Each step allows that, and `tests/database-setup.test.mjs` takes every one of them twice at once and with the first request dropped at each trip to the database.

With this release `wrangler.json` turns on Cloudflare's **Observability** for the Worker, so that the cause of an unexpected error can be found later. An entry for every request stays off and query strings are removed. The Worker writes only its own unexpected errors there: the time, the kind of request, the reason and the place in the code, without identifiers, names or numbers. Cloudflare keeps them for a few days. There is no migration, and going back to `0.30.2` needs nothing. Open pages find this release by themselves.

The same kind of message would stand before everybody for hours if the database reached a daily limit. Cloudflare's Free plan allows 5 million rows read and 100,000 rows written a day; after that no query runs until 00:00 UTC, which is one or two o'clock at night in Belgrade. **D1 > the database > Metrics > Row Metrics** shows the use. Measured with 5,000 made-up clients and 15,000 imported visits: a check of an open calendar reads about 70 rows, a new booking writes about 60, and a client search reads 5,000 to 10,000, because it looks at every client. Six typed letters were six searches. Since this release a search waits until the typing stops, so a name usually costs one or two.

**For every release** change the version number in `src/worker.mjs`, `public/new-version.js`, all script addresses in `public/index.html`, `package.json`, `package-lock.json` and the third line of the README. `npm test` fails while they differ.

**Before going back to a release before `0.25.0`:** disable every account with **Starred only** or with one of the owner's own permissions, and every reception account with a switch turned off. An earlier release does not know these limits and would open the usual reception screens to them. The stars and permissions stay in the database and count again after the next update.

The files of the page (`/`, scripts, styles, images) are now sent with `Cache-Control: no-cache` and an `ETag`: the browser keeps them and asks each time whether they changed, so a release is visible on the next load. Scripts have the release in their address as well, because Safari does not ask again for the ones it has just used. Everything under `/api/`, team and client photos and public gift pages stay `no-store`.

After a deployment of `0.21.0` or later, check in order:

1. Sign in as owner. **Reports** for the last closed month shows the same revenue and bonuses as before, plus package and voucher money received.
2. Each profile in **Team** shows the bonus that is in use now.
3. A cancelled booking can be restored from **Cancelled and no-show** in the calendar.
4. Reception can open **Treatments** and **Sales**, including **Massage packages**, sees no totals and has no **Reports** page, unless its switches in **Accounts → Edit access** say otherwise. A therapist's calendar opens on their own column.
5. Open a gift link on a physical iPhone and an Android phone before sending one to a client (MBA-482).

## Recover a deployment blocked by Cron quota

The initial `0.7.0` deployment on 24 September passed its build and uploaded the Worker, then failed while updating `/schedules` because the account had reached its Workers Free Cron Trigger limit. Cloudflare reported that successful trigger changes were not rolled back. A working application or a new version number therefore does not, by itself, confirm that monthly scheduling is active.

The owner confirmed upgrading the account on 25 September. After the increased quota is available, retry the failed build in Cloudflare, or deploy the same application source through the connected `main` branch. Keep the existing check, test and deploy commands. Rei Booking needs one Cron Trigger, `*/15 * * * *`; do not remove schedules belonging to other applications to make room.

Confirm the new **Workers Builds: rei-booking** check succeeds and record the commit, build and Worker version in MBA-81. In the Worker's **Settings → Trigger Events → Cron Triggers**, verify the quarter-hour expression. Allow up to 15 minutes for a new trigger to propagate, then verify a scheduled invocation before treating hosted execution as accepted. The app evaluates each report's Belgrade due date on those invocations; the quarter-hour trigger does not generate or email a report every 15 minutes.

An owner can check **Reports → Monthly reports** and save a closed-month report to verify archive and CSV behavior independently of the scheduler. `EMAIL_ENABLED=false` still prevents live delivery; upgrading Cloudflare does not configure the sender or activate email. This recovery requires no database reset, new owner password or manual SQL.

References: [Cron Trigger configuration and propagation](https://developers.cloudflare.com/workers/configuration/cron-triggers/) and [Git-triggered Workers builds](https://developers.cloudflare.com/workers/ci-cd/builds/).

## Cloudflare dashboard connection

In Workers & Pages, open the existing `rei-booking` Worker and confirm these build settings. Do not create another Worker:

| Setting                           | Value                                                                                                |
| --------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Repository                        | `Mbaucal/rei-booking`                                                                                |
| Worker name                       | `rei-booking`                                                                                        |
| Branch                            | `main`                                                                                               |
| Root directory                    | Repository root (`/`)                                                                                |
| Build command                     | `npm run check && npm test && npm run build`                                                         |
| Deploy command                    | `npm run deploy:test`                                                                                |
| Node.js                           | Version 24 is selected by `.node-version`; if a `NODE_VERSION` build override exists, set it to `24` |
| Preview builds for other branches | Disabled for this initial setup                                                                      |
| Preview command                   | Unused while preview builds are disabled                                                             |
| Protect with Cloudflare Access    | Leave off during this initial setup; application sign-in remains required for protected data         |

Cloudflare may label `main` as the production branch of this Worker; this Worker still uses the isolated **test** environment through the explicit `--env test` in the deploy script. After deployment, verify that the returned URL matches `env.test.vars.APP_ORIGIN`. Build variables are separate from application runtime variables, which remain in `wrangler.json`. If the Git URL import flow creates a copy of the repository, confirm the connected repository before relying on automatic updates.

Apply the migration and provision the first owner using the authorized local Wrangler flow below before application acceptance. `npm run deploy:test` only deploys the Worker; it does not migrate the database or create an owner. Cloudflare's default Builds token does not list D1 edit permission, so do not assume it can execute migrations. Do not paste tokens or passwords into chat. If GitHub asks which repositories Cloudflare can access, select only `rei-booking` where that option is available.

References: [Cloudflare build configuration](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/) and [Wrangler environments in Builds](https://developers.cloudflare.com/workers/ci-cd/builds/advanced-setups/).

## Initialize the test database and first owner

An earlier D1 Console table-list query returned only `_cf_KV`. The owner's latest screenshot now shows the application tables and `d1_migrations`. Login has progressed to `Email or password is incorrect.` This does not distinguish an absent owner from a password mismatch or disabled account. The setup flow below is for initial provisioning; use the recovery flow if provisioning was interrupted or the initial password is unavailable.

Use Node.js 24 and a terminal on the owner's machine, in an up-to-date checkout of this repository. The assistant's environment has no authenticated Cloudflare CLI session. Replace the example email with the owner's email; keep real credentials out of the public repository.

```sh
npm ci
npx wrangler login
npm run setup:test -- owner@example.com
npm run deploy:test
```

Sign in to the Cloudflare account that owns the displayed database. The setup command:

1. Checks the configured environment and verifies Cloudflare's database name and ID before changes.
2. Shows the target and asks before applying pending migrations to the test database.
3. Leaves any existing owner account and password unchanged.
4. If no owner exists, asks for a display name and a temporary password of 12–128 characters, twice, with password input hidden.
5. Uses the application's password hash, creates the owner once, and verifies the account. It removes its temporary SQL and associated log on completion.

Never pass a password as a command argument. First sign-in requires replacing the temporary password. Open https://rei-booking.mbaucal.workers.dev after setup and deployment complete.

## Recover the owner password

### Browser and D1 console (no terminal)

Download [owner-access.html](tools/owner-access.html), then open the downloaded file in Safari, Chrome or Firefox. GitHub's source preview does not run the form. This standalone tool has no external scripts, storage or network requests; its CSP blocks connections and form submissions. Fill in the owner email, name and a temporary password twice. **Show passwords** makes typing visible. Click **Prepare Cloudflare command**.

In the authenticated Cloudflare dashboard, open **D1 Database → rei-booking-test → Console**. Check database ID `7078aa06-6963-4e34-bdee-90e32e2764ae`. Paste the entire generated SQL and click **Execute**. The last result must say `OWNER_READY`. Then sign in at https://rei-booking.mbaucal.workers.dev and replace the temporary password. Clear the form after use; do not put the generated SQL into GitHub, Linear or chat.

The command handles either an absent first owner or an already-existing active owner at the supplied email. It preserves the existing owner's ID, profile and related records. It revokes only that owner's sessions, clears only that email's login limit and records an audit event without credentials. It does not promote another role, reactivate a disabled account or create an additional owner when a different owner exists. If the result is `NOT_CHANGED`, check the owner email/account status. The form prepares a command; it does not itself save or verify remote data. Each command is for one explicit administrator recovery: do not replay it after replacing the temporary password.

On 22 September the owner's CLI screenshot showed no owner before password entry, followed by `Cloudflare returned an unexpected result; setup stopped.` This message comes from parsing Wrangler stdout, after a command exits successfully. It can occur after a database write; it does not prove the write failed. The owner subsequently recovered access using the browser/console route. The browser/console route avoids that parser and covers both possible account states. Database tables and runtime origin have already been confirmed in the owner's screenshots; do not recreate the database or rerun migrations for this error.

Browser scrypt is pinned to `@noble/hashes` and matches the server's existing parameters and hex-string salt. The generated file is reproducible with `npm run owner:form`. Tests cover the distributed bundle/CSP, password mismatch handling, SQL injection escaping, first-owner creation, recovery, preservation of other accounts/data, and Worker/D1 sign-in plus mandatory password replacement. The owner subsequently confirmed successful hosted sign-in.

### Authenticated CLI alternative

In the existing local checkout, with the Cloudflare login still active:

```sh
git pull --ff-only
npm run owner:reset -- owner@example.com
```

Replace the example email with the owner's email. The command verifies the exact test database and asks for confirmation, then takes the new temporary password twice through hidden input. It applies no migrations. If no owner exists, it prompts for a display name and creates the first owner. If an owner already exists, the supplied email must identify an active owner; reception accounts and disabled accounts are never promoted or reactivated.

For an existing owner, the guarded update requires the previously read password hash to still match, avoiding overwrite of a concurrent password change. It clears that owner's existing sessions and email-specific login attempt limit, leaves IP limits and other accounts intact, and writes an `owner_password_reset` audit entry attributed to the Cloudflare CLI with no password/hash in the audit record. The command verifies the stored hash privately after saving. Temporary SQL and private logs are removed on completion. Open the application and use the new temporary password; replace it when prompted at first sign-in.

This is an authenticated Cloudflare administrator recovery operation. The assistant has not executed a remote reset or received the owner's password. A hosted login rejection alone is not evidence that a reset has succeeded.

## Manual alternative

Use the owner's existing Cloudflare account through its normal sign-in flow. Do not send account passwords or API tokens through chat or commit them.

1. Use the existing `Mbaucal/rei-booking` repository. The package contents, lockfile and workflow are committed. Exclude `node_modules`, `.wrangler`, `private`, `dist` and credentials.
2. Authenticate Wrangler locally with `npx wrangler login` and confirm the intended Cloudflare account.
3. Use the existing dedicated database `rei-booking-test` (`7078aa06-6963-4e34-bdee-90e32e2764ae`); its ID is already in `env.test.d1_databases[0]` in `wrangler.json`. Confirm Wrangler is using the same Cloudflare account that owns this database.
4. Confirm `env.test.vars.APP_ORIGIN` matches the test Worker's actual HTTPS address, without a trailing slash: `https://rei-booking.mbaucal.workers.dev`. `npm run dev` overrides this to `http://localhost:8787` for local development without editing the deployment configuration.
5. Run `npm run check`, `npm test` and `npm run build`.
6. Apply the migration with `npx wrangler d1 migrations apply rei-booking-test --env test --remote`.
7. Prepare the first owner as described in the README, apply its protected SQL with `npx wrangler d1 execute rei-booking-test --env test --remote --file private/first-owner.sql`, then delete the credential input and SQL files after verifying provisioning.
8. Run `npm run deploy:test`. This checks the exact test database ID, Worker name and HTTPS origin.
9. Verify sign-in over HTTPS, forced password change and each role using fictional data. Check the actual deployment's CPU budget under concurrent password verification; the password KDF must not be weakened to fit a lower runtime limit.

No salon production environment or automatic deployment to a production database is defined. Remote hosting/usage charges have not been calculated.

## Device acceptance before salon use

- Owner creates a 60-minute appointment by clicking an empty slot; a new client can be added in the same save, or the booking stays a walk-in.
- Move and edit bookings on laptop, touch tablet and mobile; verify 5-minute snapping, scrolling, error recovery and day boundaries.
- Two different therapists can share a couple room on separate tables. A third booking or an overlapping booking for either therapist is rejected.
- Two separate browser sessions try to reserve the same table; one succeeds and the other receives a clear conflict.
- An account with **Starred only** books a therapist who already has a booking without a star. The booking is saved, and the calendar of the owner shows both side by side with a red outline.
- Therapist sees the whole schedule and requested hearts, without client names, initials, photos, contacts, notes or financial fields. Confirm API responses as well as the visible screen.
- With the usual permissions, reception can operate bookings, prices, clients, gift vouchers and massage packages from today on, and reads the treatment list. Earlier days, finished packages, sales totals, reports, team and account settings remain inaccessible.
- Moving a switch in **Accounts → Edit access** changes what the reception account can open on its own device within half a minute, without a new sign-in.
- An account with **Starred only** opens the calendar on its own device. The calendar, **Starred**, **Clients**, **Sales** and **Reports** hold exactly what has a star. After a star is removed, the record is gone from it within half a minute.
- The same account books an appointment, blocks time and sells a voucher and a package. Each has a star at once, and the owner sees them like all others. A booking on a time that another booking takes is refused, without saying whose it is.
- With all switches of that account off, only **Calendar**, **Starred** and **Treatments** are left, with nothing to change.
- Refresh, sign out/in and restart the deployment: records persist. Disabled accounts immediately lose access.

## Backups and recovery before production

### Prepare a restore file

D1 exports portraits as hexadecimal SQL literals. The app accepts JPEGs up to 150 KiB, so one portrait can produce an insert over D1’s 100 KB SQL statement limit. The restore preparation script keeps the schema, business rows, portrait edit versions and audit history. It clears JPEG bytes and their image dimensions from the restore file. Profiles remain editable and their portraits can be uploaded again. The original export is preserved and still contains any portraits.

Agree who owns encrypted backup storage, retention and restore access. Both SQL files can contain private client records, password hashes and session data. Keep the files and command logs outside the repository in restricted storage. Use the existing authenticated Cloudflare CLI on an authorized administrator’s computer.

From the repository with its locked dependencies installed, use a restricted directory on that storage. Choose a quiet period for the export and keep Wrangler’s confirmation prompt. Exporting can make the active database briefly unavailable.

```sh
umask 077
rei_backup_root=/absolute/path/to/restricted/backup-storage
rei_backup_dir=$(mktemp -d "$rei_backup_root/rei-booking.XXXXXX") &&
  npx --no-install wrangler d1 export rei-booking-test --env test --remote --output "$rei_backup_dir/original.sql" &&
  node scripts/prepare-d1-backup.mjs "$rei_backup_dir/original.sql" "$rei_backup_dir/restore.sql"
```

Use the complete SQL export generated by the pinned Wrangler version. The script creates a new private file and reports statement and portrait counts. If it reports an unsupported export format or an oversized non-portrait statement, retain the original in restricted storage and resolve that error before starting a restore. No partial restore file is published. Record the UTC time, source database and application revision with the backup.

### Rehearse on a separate Cloudflare D1 database

1. In the same Cloudflare account, create a new empty database with a unique name such as `rei-booking-restore-drill-YYYYMMDD`. Do not bind a Worker to it during the drill. In the restricted backup directory, save the following as `restore.wrangler.json` with the new database’s actual name and UUID. Verify the UUID differs from the source in the repository’s `wrangler.json`.

   ```json
   {
     "name": "rei-booking-restore-drill",
     "compatibility_date": "2026-09-22",
     "d1_databases": [
       {
         "binding": "DB",
         "database_name": "REPLACE_WITH_NEW_RESTORE_DB_NAME",
         "database_id": "REPLACE_WITH_NEW_RESTORE_DB_UUID"
       }
     ]
   }
   ```

2. Use only this separate configuration for the rehearsal. Check that this command identifies the new database and returns no application tables.

   ```sh
   rei_restore_config="$rei_backup_dir/restore.wrangler.json"
   npx --no-install wrangler d1 execute DB --config "$rei_restore_config" --remote --command "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'"
   ```

   Once the identity and empty result are verified, import the prepared SQL into that database and record the elapsed time.

   ```sh
   time npx --no-install wrangler d1 execute DB --config "$rei_restore_config" --remote --file "$rei_backup_dir/restore.sql"
   ```

3. Compare the restored client, appointment, occupancy slot, audit and portrait-record counts against counts taken around the export. Check sample appointment dates, prices and requested flags. Account for any source changes that occurred after the snapshot. These queries also check that the prepared restore has no JPEG bytes and no foreign key violations.

   ```sh
   npx --no-install wrangler d1 execute DB --config "$rei_restore_config" --remote --command 'SELECT (SELECT COUNT(*) FROM clients) AS clients, (SELECT COUNT(*) FROM appointments) AS appointments, (SELECT COUNT(*) FROM booking_slots) AS slots, (SELECT COUNT(*) FROM audit_log) AS audit_entries, (SELECT COUNT(*) FROM profile_photos) AS portrait_records, (SELECT COUNT(*) FROM profile_photos WHERE jpeg IS NOT NULL) AS portrait_images; PRAGMA foreign_key_check;'
   ```

4. Revoke all restored sessions on the isolated database and confirm the result is zero. This also removes any associated account previews.

   ```sh
   npx --no-install wrangler d1 execute DB --config "$rei_restore_config" --remote --command 'DELETE FROM sessions; SELECT COUNT(*) AS remaining_sessions FROM sessions;'
   ```

5. Record the outcome, elapsed time and any discrepancies. Keep the restore database private and apply the agreed retention to both backup files. The existing CI test job runs a local Wrangler rehearsal with fictional records, including a 150 KiB JPEG and a portrait edit record. Run it separately with `node --test tests/d1-backup*.test.mjs`. The separate Cloudflare rehearsal and its measured recovery time are still pending.

## Recovery limitations in 0.1.0

Self-service email password resets, MFA, notification/email providers, file storage and monitoring/alerting are not configured. Lost-owner recovery needs an authorized database administrator. No credentials are embedded in the code or package.

## Voucher redemption release 0.4

Health now identifies version `0.4.0`. Existing Workers build/check/test/deploy settings remain unchanged. Opening an owner Sales route initializes the additive redemption ledger, views and guards; `0004_voucher_redemptions.sql` provides the equivalent tracked migration. Existing vouchers begin with their full original value, and existing accounts, passwords, appointments and sales are preserved. No manual console setup or reset is required for this feature.

See [Voucher redemption](voucher-redemption.md) for owner acceptance steps. Browser acceptance and actual email sending remain separate from the automated Worker/D1 checks.
