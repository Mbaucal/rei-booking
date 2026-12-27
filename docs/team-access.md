# Team access (0.19.0)

Owners can manage a saved team member's login from **Team → Edit team member → Access & permissions**. Contact email in the team profile is optional and separate from the account's sign-in identifier.

## Sign-in and permissions

- Use a unique username or an email address. Usernames contain 3–64 characters, start with a letter, and allow letters, numbers, dots, hyphens and underscores. Sign-in is case-insensitive. Existing email sign-in continues to work.
- Choose **Therapist**, **Reception** or **Owner**. **No access** disables a linked account without removing the team profile or its bookings. A team profile can exist without any login account.
- Therapist access is read-only across the whole salon calendar, including treatment, room, timing and Requested markers. Client identity, contacts, private notes, client photos, history, prices and bonuses are not sent to therapist accounts.
- Reception can manage appointments, blocked time and clients. The rest depends on the [permissions of the account](#permissions-of-a-reception-account); this list describes the usual ones. The calendar starts today, and a client profile shows how many visits there were without listing them. A day closes at midnight in Belgrade, so a visit has to be marked Completed before then, or by the owner afterwards. **Pricing** in the booking form lets reception view and edit the price and discount for that appointment. **Treatments** shows reception the current treatments with their duration and price; the owner changes them.
- Reception does everything in **Sales**: it sells, prints, sends, corrects, voids and refunds gift vouchers, applies them to today's completed appointments, sets the voucher design, and sells, shares, checks off, voids and refunds massage packages. It sees the vouchers sold today and the packages in use. The search finds every voucher that can still be used; one used or closed on an earlier day opens by its complete code.
- The owner alone sees sales totals, the sales of other days, finished packages, the dates of earlier package visits and who voided or refunded something. Reports, exports, team and account administration, and the audit log also belong to the owner.
- New accounts use an initial password of 12–128 characters and choose their own password at first sign-in. Owners can replace a staff account's password; it is never displayed, emailed or copied from an existing password. An unchanged password field preserves the existing password.
- Account access and profile details have separate save actions. Existing multiple linked accounts are shown explicitly. A change of role, name, sign-in identifier, linked profile, status or password revokes the affected account's sessions; moving the switches of a reception account does not. Owners cannot disable or demote their own account.

## Permissions of a reception account

Every reception account has its own switches in **Accounts → Edit access**, and in **Team → Edit team member** when it is linked to a profile. An account whose switches were never moved follows the usual permissions.

| Switch                      | Usual | On                                                                                                                 | Off                                                                                      |
| --------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| Earlier days                | Off   | Days before today can be read and corrected: bookings, blocked time, client visits, voucher use and package visits | The calendar starts today, and earlier visits are only counted                           |
| Change prices and discounts | On    | The booking form has the price and the discount                                                                    | A booking takes the price of the treatment list and keeps it until its treatment changes |
| Gift vouchers               | On    | Sell, find, print, send and correct vouchers, and edit the voucher design                                          | No vouchers in **Sales**                                                                 |
| Massage packages            | On    | Sell, share and rename packages and check off visits                                                               | No packages in **Sales**                                                                 |
| Void and refund             | On    | Void a wrong sale and record a refund of a voucher or package                                                      | Only the owner voids and refunds                                                         |
| Earlier sales and totals    | Off   | The whole sales register with dates, totals, CSV, finished packages and who voided or refunded                     | Today's sales, and the vouchers and packages that can still be used                      |
| Edit treatments             | Off   | Add treatments and change their duration, price and colour                                                         | The current treatments to read                                                           |
| Working hours and days off  | Off   | **Team** lists the active therapists, with their working hours and days off and nothing else of their profile      | No **Team** page                                                                         |
| Reports                     | Off   | **Reports** and **Voucher and package sales** for any period, with CSV                                             | No **Reports** page                                                                      |

- A client can always pay for a booking with a voucher or a package they already have. That belongs to the booking and has no switch.
- **Void and refund** and **Earlier sales and totals** count only together with vouchers or packages. With both of those off, **Sales** is not in the menu.
- Dashboard, accounts and passwords, bonus rules, team profiles and photos, imports, the client export, monthly report emails, Google Sheets access, the audit log and who changed an earlier day or a price stay with the owner.
- The server checks every request, so a change applies to the next one. A page that is open follows within half a minute or when its window is used again. It never closes an open form, a move in the calendar or an unfinished sale; if the server refuses one of those, it says what is missing and that the owner can change it.
- **View as member** shows the result. Every change is in the audit log with the permissions before and after it.

## View as member

An owner can choose **View as member** for an enabled Reception or Therapist account. The target user does not need to disclose their password. The page shows a persistent preview banner and a **Return to Owner** action; refreshing preserves the preview.

The server applies the target account's actual read permissions. All changes are blocked during preview, including password changes, account changes, bookings and email actions. The preview is attached to the owner's current session and does not sign the staff member in or change their password. It is a permission preview, not proof that a staff member has completed their first sign-in.

Changing the target account's access or deactivating its required therapist profile makes the preview unavailable. It does not silently restore owner data. Return to Owner ends preview explicitly; signing out ends the owner session. Starting and ending a preview is recorded with the owner as actor.

## Persistence and compatibility

The additive schema in `0017_account_access.sql` and `0038_account_permissions.sql` initializes automatically. It stores access versions, session-bound preview records and the permissions of the reception accounts whose switches were moved. Existing users, passwords, profiles, appointments and history remain in place. The legacy `users.email` column remains the unique sign-in identifier storage and may now contain a username; usernames are never fabricated into email addresses or used to prefill notification email fields. Owner recovery by an existing email address remains supported.

Account edits use version checks and atomic database batches. Stale changes require reloading instead of overwriting another owner's edit. Version triggers also cover legacy password recovery and account enable/disable actions. Account audit entries exclude passwords and hashes.
