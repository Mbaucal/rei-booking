# Reports and bonus definitions

Release 0.2 implements the previously approved report prototype with authenticated Worker/D1 data. The interface is English and all period labels use Europe/Belgrade. The JSON/CSV routes answer to the owner, and to a reception account only when the owner allows it **Reports**; Team bonus settings are never sent to other roles. Client identities, contacts and appointment notes are excluded from report payloads and exports.

For an account with **Starred only** every report, comparison and total counts only the bookings, packages and vouchers that have a star. The page says so beside its title. Its CSV files start with `rei-starred-` and repeat it in their last column, **Records**, so that such a file is not taken for the numbers of the whole salon.

## Periods and totals

Opening detailed reports from Dashboard carries the loaded period and data source into Summary, clears earlier therapist/treatment/status/request filters, and preserves the comparison rule (including calendar-month comparisons). The action waits for the selected Dashboard report to finish loading. **Show imported dates** opens the archive date range with the same source and cleared detail filters.

- A changed filter applies at once. **Refresh** loads the same report again. Custom dates start from the period on screen.
- Last 7 days / Last 30 days end yesterday in Belgrade. Their comparison is the immediately preceding equal-length period.
- Last month is the complete previous calendar month and compares with the calendar month before it.
- Custom periods include both endpoints, with a maximum of 366 days. Completed custom periods compare with the immediately preceding equal number of days. Periods including today or future dates have no full-day comparison.
- Treatment date selects rows. Original booking creation time and cancellation time are separate detail fields, displayed/exported in Belgrade time.
- Shared filters select therapist, treatment variant, status and original client-request flag. Both comparison periods receive the same filters.
- All matching statuses appear in appointment counts/detail. Only `done` (Completed) contributes massage minutes, treatment revenue and earned bonus. Cancelled, no-show, booked and confirmed contribute zero to those earned metrics, even when their listed price is nonzero.
- Treatment revenue is the saved value after discount, before bonuses/costs. It is not net profit, proof of payment or voucher cash receipts. It is split by how the treatment was paid: directly, from a package (the whole price) or from gift vouchers (the amount applied).
- **Money received** adds treatments paid directly to packages and gift vouchers sold in the period. Sales belong to their original sale date in Belgrade and are counted after later refunds and voids. A treatment paid from a package or voucher is not counted as received again. For example, a RSD 40,000 package and one RSD 4,700 massage paid from it give RSD 40,000 received and RSD 4,700 treatment revenue.
- Sales have no therapist, treatment, request or appointment status. Money received is left out when one of those filters is used (status Completed is fine) and for imported history. Groups show the payment split without sales.
- Average revenue divides completed treatment revenue by completed massage count. Average hours/day uses either distinct dates with matching completed treatments (default), or all calendar days in the row's intersected period. Month/day groups use their actual slice of a custom period. Grand totals are recomputed, not averages of group averages; distinct salon days are not the sum of therapist days.
- Summary supports therapist, month, day, treatment and five combined groupings. Therapist grouping includes existing team members with zero matching activity. Summary and Appointment list share filters; optional bonus columns affect both the screen and CSV export.

## Bonus rules

Default regular rate is **100 RSD/hour**; fulfilled requested rate is **500 RSD/hour**, replacing the regular rate. Multiply by completed minutes/60. A requested 90-minute treatment earns 750 RSD; a regular one earns 150 RSD. A request is fulfilled when the requested therapist is the therapist who performed it. A replacement is still marked Requested in detail but earns regular-rate hours/bonus.

Team supports one calculation mode per therapist: fixed RSD/hour, or percentage of the **full price** (not the discounted value). Regular/requested rates are separate. Integer rates represent para/hour or hundredths of a percent. A zero rate is valid. Percentage mode does not also apply an hourly bonus.

Each therapist has a dated bonus history. **Team → Edit team member → Bonus** shows it, and **Change bonus** adds a rule with the date it applies from: any day, past or future, one rule per date (saving the same date again replaces it). A wrong entry can be edited or removed; the audit log keeps the previous values.

Reports show the current state of every appointment. A completed treatment uses the rule that is valid on **its own date** for the therapist who is on it now, no matter when it was booked or when the report is opened. A rate that applies from 15 March leaves 1–14 March unchanged; entered on 20 March, it also recalculates 15–19 March. Moving a completed treatment to another therapist moves its hours and bonus, at the new therapist's rate for that date. Archived monthly reports keep their saved numbers; a corrected version recalculates with the current history.

The history starts from the rates saved in Team before dated rules existed. Treatments dated before a therapist's first rule keep the rate saved with the booking (or its v0.1 hourly columns). The first rule starts after the last past treatment that was saved with another rate, so the update does not change any earned bonus; the owner can correct that date in Team.

Amounts are computed exactly with integer fractions. Within the filtered period, each therapist/category total is rounded half up to a para. Individual row floors receive remaining para by largest remainder, with appointment ID as a stable tie-breaker. This allocation occurs before grouping so detail, group and grand totals reconcile. Changing the filtered set can move a rounding para. Invalid/missing monetary, duration or bonus data blocks the report with an explicit error rather than silently treating it as zero.

## Persistence and delivery

The server automatically installs the bonus tables after authentication with idempotent statements that match migrations 0002 and 0035. Existing users, bookings and other salon records are preserved. A bonus change and its audit event are one transaction; it is saved separately from the profile, and only by an owner. Booking/rate writes are atomic with the booking and any new client; failed/conflicting changes cannot overwrite the rate saved with a booking.

JSON endpoint: `/api/reports/appointments`. CSV endpoint: `/api/reports/appointments.csv`, using the same query filters plus `view=summary|details` and `bonuses=1|0`. Both require the owner or a reception account with the Reports permission. CSV exports use UTF-8 BOM, quoted fields and spreadsheet-formula escaping; a plain negative number stays a number. Export CSV asks for the exact dates of the report on screen, so a report opened before midnight exports the same days after it. The payment split and sales columns are the last ones, so earlier columns keep their positions; package sales, voucher sales and money received are filled in only on the TOTAL row. More than 20,000 rows across current/comparison periods produces an explicit shorter-period request; results are never silently truncated.

Monthly scheduled snapshots and notification infrastructure were added in release 0.7; see [monthly reports](monthly-reports.md). Release 0.20 adds separately scoped read-only credentials and a [performance API](report-api.md), with an optional [Google Sheets script](google-sheets.md). The API and the application's live JSON/CSV routes share their report input loader and calculations. Actual email delivery and Google authorization remain separate setup steps. Development tests use fictional records and do not send messages or modify Google spreadsheets.
