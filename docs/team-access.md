# Team access

Owners can manage a saved team member's login from **Team → Edit team member → Access & permissions**. Contact email in the team profile is optional and separate from the account's sign-in identifier.

## Sign-in and permissions

- Use a unique username or an email address. Usernames contain 3–64 characters, start with a letter, and allow letters, numbers, dots, hyphens and underscores. Sign-in is case-insensitive. Existing email sign-in continues to work.
- Choose **Therapist**, **Reception**, **Starred only**, **Owner** or a [permission with your own name](#permissions-with-your-own-name). **No access** disables a linked account without removing the team profile or its bookings. A team profile can exist without any login account.
- Therapist access is read-only across the whole salon calendar, including treatment, room, timing and Requested markers. Client identity, contacts, private notes, client photos, history, prices and bonuses are not sent to therapist accounts.
- Reception can manage appointments, blocked time and clients. The rest depends on the [permissions of the account](#permissions-of-a-reception-account); this list describes the usual ones. The calendar starts today, and a client profile shows how many visits there were without listing them. A day closes at midnight in Belgrade, so a visit has to be marked Completed before then, or by the owner afterwards. **Pricing** in the booking form lets reception view and edit the price and discount for that appointment. **Treatments** shows reception the current treatments with their duration and price; the owner changes them.
- Reception does everything in **Sales**: it sells, prints, sends, corrects, voids and refunds gift vouchers, applies them to today's completed appointments, sets the voucher design, and sells, shares, checks off, voids and refunds massage packages. It sees the vouchers sold today and the packages in use. The search finds every voucher that can still be used; one used or closed on an earlier day opens by its complete code.
- The owner alone sees sales totals, the sales of other days, finished packages, the dates of earlier package visits and who voided or refunded something. Reports, exports, team and account administration, and the audit log also belong to the owner.
- New accounts use an initial password of 12–128 characters and choose their own password at first sign-in. Owners can replace a staff account's password; it is never displayed, emailed or copied from an existing password. An unchanged password field preserves the existing password.
- **Starred only** has the same calendar with only the bookings, packages and vouchers that have a star, sees every detail of those, and nothing else. See [stars](#stars-and-starred-only).
- Account access and profile details have separate save actions. Existing multiple linked accounts are shown explicitly. A change of role, name, sign-in identifier, linked profile, status or password revokes the affected account's sessions, and so does a change to or from **Starred only**. Moving the switches of a reception account, or giving it one of your own permissions, does not. Owners cannot disable or demote their own account.

## Permissions of a reception account

Every reception account has its own switches in **Accounts → Edit access**, and in **Team → Edit team member** when it is linked to a profile. An account whose switches were never moved follows the usual permissions.

| Switch                      | Usual | On                                                                                                                 | Off                                                                                      |
| --------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| Calendar                    | On    | The schedule of the salon with clients, therapists and rooms                                                       | No **Calendar** page, and nothing to book                                                |
| Add and change bookings     | On    | Book, move, complete and cancel, block time, and take vouchers and packages as payment                             | The calendar is only to read                                                             |
| Change prices and discounts | On    | The booking form has the price and the discount                                                                    | A booking takes the price of the treatment list and keeps it until its treatment changes |
| Earlier days                | Off   | Days before today can be read and corrected: bookings, blocked time, client visits, voucher use and package visits | The calendar starts today, and earlier visits are only counted                           |
| Client list                 | On    | Client profiles with contacts, notes, photos and visits                                                            | No **Clients** page; a booking or a sale still finds its client by name or contact       |
| Gift vouchers               | On    | Sell, find, print, send and correct vouchers, and edit the voucher design                                          | No vouchers in **Sales**                                                                 |
| Massage packages            | On    | Sell, share and rename packages and check off visits                                                               | No packages in **Sales**                                                                 |
| Void and refund             | On    | Void a wrong sale and record a refund of a voucher or package                                                      | Only the owner voids and refunds                                                         |
| Earlier sales and totals    | Off   | The whole sales register with dates, totals, CSV, finished packages and who voided or refunded                     | Today's sales, and the vouchers and packages that can still be used                      |
| Stars                       | On    | See, add and remove the [star](#stars-and-starred-only) of a booking, package or voucher                           | No stars anywhere in the app                                                             |
| Edit treatments             | Off   | Add treatments and change their duration, price and colour                                                         | The current treatments to read                                                           |
| Working hours and days off  | Off   | **Team** lists the active therapists, with their working hours and days off and nothing else of their profile      | No **Team** page                                                                         |
| Reports                     | Off   | **Reports** and **Voucher and package sales** for any period, with CSV                                             | No **Reports** page                                                                      |

- A client can pay for a booking with a voucher or a package they already have. That belongs to **Add and change bookings** and needs no access to sales.
- Some switches count only together with others. Bookings need the calendar, and prices need bookings. **Void and refund** and **Earlier sales and totals** need vouchers or packages; with both of those off, **Sales** is not in the menu. Stars need the calendar, vouchers or packages. A switch that waits for another keeps its choice.
- Dashboard, accounts and passwords, bonus rules, team profiles and photos, imports, the client export, monthly report emails, Google Sheets access, the audit log and who changed an earlier day or a price stay with the owner.
- The server checks every request, so a change applies to the next one. A page that is open follows within half a minute or when its window is used again. It never closes an open form, a move in the calendar or an unfinished sale; if the server refuses one of those, it says what is missing and that the owner can change it.
- **View as member** shows the result. Every change is in the audit log with the permissions before and after it.

## Permissions with your own name

**Accounts → Your permissions → + Permission** saves a choice of the same switches under a name of your own, for example “Weekend desk”. It starts with the usual reception permissions. It then stands beside **Reception** and **Therapist** as a choice in **Edit access**, and the account carries its name instead of “Reception”.

- One permission can belong to several accounts. A change to it counts for all of them at once, without a new sign-in.
- The account shows what the permission allows, without switches. Choosing **Reception** again brings back the switches the account had before.
- Names are unique, and the names of the built-in roles are taken. A permission that an account still has cannot be deleted; the list shows how many accounts have it.
- What always belongs to the owner cannot be given this way either.

## Stars and Starred only

A star marks what one more account should see. The owner, and a reception account with **Stars**, sets it in the header of the drawer:

- while a booking, a package or a voucher is entered: the star is saved together with it;
- on a saved booking, a booking imported from Fresha, a package or a voucher: at once, without **Save**. The message says who sees it from then on.

Cards and lists show the star to the accounts that may use it. Therapists never see it. A star changes nothing else: no price, report or bonus, and no version of the booking, so nobody who has it open is interrupted. A corrected voucher takes over the star of the one it replaces. The audit log keeps who added or removed it. Voucher sales imported from Fresha exist only in reports and have no star.

An account with **Starred only** opens the same **Calendar** as everyone else, with every day, therapist and room. It holds only what has a star: the bookings in their places, also those imported from Fresha, and above the hours the packages and vouchers sold on that day. A package whose sale was not recorded stands on the day it was entered. Cancelled bookings are listed under **Cancelled and no-show**, as for everyone.

A click opens the whole record as the owner sees it: client and contacts, therapist, room, time, price and discount, payment, tags and note; the visits, shared clients and changes of a package; the buyer, recipient, message, payment and use of a voucher.

The second page, **Starred**, lists the same **Bookings**, **Packages** and **Vouchers** of all days and has a search. Bookings from today on come before the earlier ones, and **Show in calendar** leads from a booking to its day.

The account changes nothing and reaches nothing else. The calendar names the team, rooms and treatments and shows working hours and days off, without contacts, price list or bonuses, and without blocked time. Clients, sales, totals, reports and accounts stay closed. If a starred voucher was sold together with others, the account sees neither them nor the total of that sale. When a star is removed, the record is closed to the account from its next request, also when its details are open.

To open such an account: **Accounts → + Account**, enter a name, an email address or username and an initial password, and choose **Starred only**. **View as member** shows what it sees.

## View as member

An owner can choose **View as member** for an enabled account that is not an owner. The target user does not need to disclose their password. The page shows a persistent preview banner and a **Return to Owner** action; refreshing preserves the preview.

The server applies the target account's actual read permissions. All changes are blocked during preview, including password changes, account changes, bookings and email actions. The preview is attached to the owner's current session and does not sign the staff member in or change their password. It is a permission preview, not proof that a staff member has completed their first sign-in.

Changing the target account's access or deactivating its required therapist profile makes the preview unavailable. It does not silently restore owner data. Return to Owner ends preview explicitly; signing out ends the owner session. Starting and ending a preview is recorded with the owner as actor.

## Persistence and compatibility

The additive schema in `0017_account_access.sql`, `0038_account_permissions.sql` and `0039_stars.sql` initializes automatically. It stores access versions, session-bound preview records, the owner's own permissions, the permissions of accounts that differ from the usual ones, and the stars. In `users` an account with **Starred only** or with one of the owner's permissions still has the role `reception`; `account_permissions` says what it really is. Existing users, passwords, profiles, appointments and history remain in place. The legacy `users.email` column remains the unique sign-in identifier storage and may now contain a username; usernames are never fabricated into email addresses or used to prefill notification email fields. Owner recovery by an existing email address remains supported.

Account edits use version checks and atomic database batches. Stale changes require reloading instead of overwriting another owner's edit. Version triggers also cover legacy password recovery and account enable/disable actions. Account audit entries exclude passwords and hashes.
