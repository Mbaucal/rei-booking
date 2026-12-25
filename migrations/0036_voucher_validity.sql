DROP TRIGGER IF EXISTS redemption_validate;

CREATE TRIGGER redemption_validate BEFORE INSERT ON voucher_redemptions BEGIN
 SELECT RAISE(ABORT,'redemption_appointment_changed') WHERE NOT EXISTS (
  SELECT 1 FROM appointments a WHERE a.id=NEW.appointment_id AND a.version=NEW.appointment_version
  AND a.status='done' AND a.date<=NEW.redeemed_on AND a.net_cents>0
 );
 SELECT RAISE(ABORT,'redemption_voucher_unavailable') WHERE NOT EXISTS (
  SELECT 1 FROM voucher_balances v JOIN appointments a ON a.id=NEW.appointment_id WHERE v.id=NEW.voucher_id
  AND (v.expires_on IS NULL OR v.expires_on>=a.date)
  AND v.remaining_cents>=NEW.debited_cents
 );
 SELECT RAISE(ABORT,'redemption_amount_exceeded') WHERE NEW.applied_cents+COALESCE((
  SELECT SUM(applied_cents) FROM active_voucher_redemptions WHERE appointment_id=NEW.appointment_id
 ),0)>(SELECT net_cents FROM appointments WHERE id=NEW.appointment_id);
 SELECT RAISE(ABORT,'redemption_entitlement_mismatch') WHERE EXISTS (
  SELECT 1 FROM gift_vouchers v JOIN appointments a ON a.id=NEW.appointment_id WHERE v.id=NEW.voucher_id AND (
   (v.kind='amount' AND NEW.debited_cents!=NEW.applied_cents) OR
   (v.kind='treatment' AND (v.service_id!=a.service_id OR v.duration!=a.duration
    OR NEW.debited_cents!=v.price_cents OR NEW.applied_cents!=a.net_cents))
  )
 );
END;
