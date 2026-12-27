# Gift voucher use — release 0.4

## Using a voucher

1. Open **Sales → Use voucher**, enter the complete code and select the date and completed appointment. You can also open an issued voucher and choose **Use voucher**, choose **Pay with voucher** in the details of a completed appointment, or open a saved Calendar appointment and choose **Voucher payment & history**.
2. Review the treatment, client, therapist, date, voucher entitlement and remaining value. Save any appointment edits before opening voucher payment. The owner can apply vouchers to completed appointments dated today or earlier, and reception to today's, or also to earlier ones when its account has access to earlier days. Dates and expiry use Europe/Belgrade. A voucher covers a treatment done through its last valid day, even when the use is recorded later or applied again after a correction; a treatment done after that day is refused.
3. A treatment voucher covers one matching treatment ID and duration in full, including the appointment's recorded discount. Its original face value is consumed once. There is no substitution, upgrade charge or price adjustment. Amount vouchers can be partly used, up to the lesser of their balance and the appointment value not covered by other vouchers.
4. Tick the confirmation and choose **Confirm voucher use**. An interrupted response offers **Retry same voucher use**, which retrieves the same operation without creating duplicates.
5. The owner's Sales register and CSV show used and remaining value and status. Reception's register shows today's voucher sales. Search on **Sales → Gift vouchers** for a voucher that can still be used, or enter the complete code of any voucher, to view it and its linked uses. The original voucher details stay on the issued record.

**Not covered by vouchers** is not an unpaid-balance claim: this release does not record other appointment payment methods.

## Correcting a mistake

Open the voucher or appointment history, choose **Correct this use**, give a reason and confirm. This restores the voucher value and records who corrected it and when. It does not refund money, change the sale or cancel the appointment; an expired voucher remains expired, but it can be applied again to a treatment done while it was valid. The original use record is retained. A use cannot be reversed after its voucher is closed or refunded; that would restore value already returned to the customer. A use can be reversed once, and retrying the original use after reversal does not reapply it.

Reception can correct a use from today's appointment it paid for or from the opened voucher. The owner can view the staff member and time recorded for the correction.

While voucher use is active, changing the appointment's client, time, therapist, treatment, price, request, room/table or status is rejected. Notes can still be edited. Reverse the use first if the linked appointment was wrong, then edit and apply the appropriate voucher again.

## Reports and access

Recorded voucher sales and performed treatments remain separate. Redemption creates no new sale and does not change completed treatment earnings, full-price percentage bonuses, requested bonuses, hours or appointment prices. Voucher sales must not be added to performed treatment revenue as though they were an extra treatment. Refunds of the unused balance are recorded separately in Sales; they do not rewrite completed treatment performance. See [voucher changes](voucher-changes.md).

Full sale history, totals and CSV export are the owner's unless the owner opens them to a reception account. Applying a voucher to an appointment belongs to the booking and needs no access to voucher sales. See [team access](team-access.md#permissions-of-a-reception-account). Reception can view the balance and correct eligible uses of a voucher it opens, send the gift by email and set the voucher design. Therapist access remains limited to the read-only calendar.

## Delivery and limits

A used voucher cannot prepare or send a new email showing its original full entitlement. Previously accepted/delivered email records remain available. Printed issued documents retain the original entitlement; check the code in Sales for its current status. Actual email sender verification is still pending; this feature sends no automatic messages.

This release does not add voucher reservations for future bookings, payment processing, transfers, service substitutions, package sessions or loyalty rewards. Those policies remain to be defined.

## Hosted acceptance with fictional data

- Issue a custom-value voucher, mark a fictional appointment Completed, use part of the amount and confirm the remaining value after reload.
- Attempt to spend that balance from two owner sessions: only available value can be used.
- Issue a treatment voucher and check that a different treatment or duration is rejected.
- Correct a use, confirm its reason/actor/time and restored balance, then edit the appointment.
- Verify the owner workflow on laptop, tablet and mobile. Check reception's search, exact-code lookup and application to an appointment. Full sales reports and voucher controls stay outside the therapist calendar.

Worker/D1 API behavior is tested locally; visual/device acceptance is still pending.
