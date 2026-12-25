CREATE TABLE IF NOT EXISTS massage_package_changes (
 id TEXT PRIMARY KEY NOT NULL, package_id TEXT NOT NULL REFERENCES massage_packages(id),
 request_id TEXT NOT NULL UNIQUE, request_hash TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('void','refund')),
 units INTEGER NOT NULL CHECK(units BETWEEN 1 AND 10),
 amount_cents INTEGER NOT NULL CHECK(amount_cents BETWEEN 0 AND 100000000),
 payment_method TEXT NOT NULL DEFAULT '' CHECK(payment_method IN ('','cash','card','bank_transfer','other')),
 reason TEXT NOT NULL CHECK(length(reason) BETWEEN 3 AND 500),
 created_by TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL,
 CHECK((kind='refund' AND amount_cents>0 AND payment_method!='') OR (kind='void' AND payment_method=''))
);

CREATE INDEX IF NOT EXISTS massage_package_changes_package ON massage_package_changes(package_id);

CREATE INDEX IF NOT EXISTS massage_package_changes_date ON massage_package_changes(created_at);

DROP VIEW IF EXISTS massage_package_balances;

CREATE VIEW massage_package_balances AS
 SELECT p.*,p.total-(SELECT COUNT(*) FROM massage_package_active_uses u WHERE u.package_id=p.id)
  -COALESCE((SELECT SUM(c.units) FROM massage_package_changes c WHERE c.package_id=p.id),0) AS remaining
 FROM massage_packages p;

CREATE VIEW IF NOT EXISTS massage_package_sale_totals AS
 SELECT s.package_id,s.sold_on,s.amount_cents AS original_cents,COALESCE(c.refund_cents,0) AS refund_cents,
  CASE WHEN c.voided=1 THEN s.amount_cents ELSE 0 END AS void_cents,
  CASE WHEN c.voided=1 THEN 0 ELSE s.amount_cents-COALESCE(c.refund_cents,0) END AS net_cents
 FROM massage_package_sales s LEFT JOIN (
  SELECT package_id,MAX(kind='void') AS voided,
   SUM(CASE WHEN kind='refund' THEN amount_cents ELSE 0 END) AS refund_cents
  FROM massage_package_changes GROUP BY package_id
 ) c ON c.package_id=s.package_id;

CREATE TRIGGER IF NOT EXISTS massage_package_change_validate BEFORE INSERT ON massage_package_changes BEGIN
 SELECT RAISE(ABORT,'massage_package_balance_changed') WHERE NOT EXISTS (
  SELECT 1 FROM massage_package_balances b WHERE b.id=NEW.package_id AND b.remaining=NEW.units
 );
 SELECT RAISE(ABORT,'massage_package_void_used') WHERE NEW.kind='void'
  AND NEW.units!=(SELECT total FROM massage_packages WHERE id=NEW.package_id)
  AND EXISTS (SELECT 1 FROM massage_package_sales WHERE package_id=NEW.package_id);
 SELECT RAISE(ABORT,'massage_package_refund_exceeds_sale') WHERE NEW.kind='refund' AND NEW.amount_cents>COALESCE((
  SELECT net_cents FROM massage_package_sale_totals WHERE package_id=NEW.package_id
 ),0);
END;

CREATE TRIGGER IF NOT EXISTS massage_package_closed_payment_insert
 BEFORE INSERT ON appointment_package_payments WHEN NEW.units=1 AND EXISTS (SELECT 1 FROM massage_package_changes c WHERE c.package_id=NEW.package_id) AND NEW.method='package' AND NOT EXISTS (
 SELECT 1 FROM appointment_package_payments previous
 WHERE previous.appointment_id=NEW.appointment_id AND previous.package_id=NEW.package_id
 AND previous.client_id IS NEW.client_id AND previous.service_id=NEW.service_id
 AND previous.duration=NEW.duration AND (previous.units=1 OR NEW.units=0)
) BEGIN
 SELECT RAISE(ABORT,'massage_package_closed') WHERE (
  SELECT COUNT(*) FROM massage_package_active_uses u WHERE u.package_id=NEW.package_id
  AND (u.source!='appointment' OR u.id!=NEW.appointment_id)
 )>=(SELECT p.total-COALESCE((
  SELECT SUM(c.units) FROM massage_package_changes c WHERE c.package_id=p.id
 ),0) FROM massage_packages p WHERE p.id=NEW.package_id);
END;

CREATE TRIGGER IF NOT EXISTS massage_package_closed_payment_update
 BEFORE UPDATE ON appointment_package_payments WHEN NEW.units=1 AND EXISTS (SELECT 1 FROM massage_package_changes c WHERE c.package_id=NEW.package_id) AND NEW.method='package' AND NOT EXISTS (
 SELECT 1 FROM appointment_package_payments previous
 WHERE previous.appointment_id=NEW.appointment_id AND previous.package_id=NEW.package_id
 AND previous.client_id IS NEW.client_id AND previous.service_id=NEW.service_id
 AND previous.duration=NEW.duration AND (previous.units=1 OR NEW.units=0)
) BEGIN
 SELECT RAISE(ABORT,'massage_package_closed') WHERE (
  SELECT COUNT(*) FROM massage_package_active_uses u WHERE u.package_id=NEW.package_id
  AND (u.source!='appointment' OR u.id!=NEW.appointment_id)
 )>=(SELECT p.total-COALESCE((
  SELECT SUM(c.units) FROM massage_package_changes c WHERE c.package_id=p.id
 ),0) FROM massage_packages p WHERE p.id=NEW.package_id);
END;

CREATE TRIGGER IF NOT EXISTS massage_package_closed_manual_use BEFORE INSERT ON massage_package_manual_uses
 WHEN EXISTS (SELECT 1 FROM massage_package_changes c WHERE c.package_id=NEW.package_id) BEGIN
 SELECT RAISE(ABORT,'massage_package_closed') WHERE (
  SELECT COUNT(*) FROM massage_package_active_uses u WHERE u.package_id=NEW.package_id
 )>=(SELECT p.total-COALESCE((
  SELECT SUM(c.units) FROM massage_package_changes c WHERE c.package_id=p.id
 ),0) FROM massage_packages p WHERE p.id=NEW.package_id);
END;

CREATE TRIGGER IF NOT EXISTS massage_package_change_audit AFTER INSERT ON massage_package_changes BEGIN
 INSERT INTO audit_log(actor_id,action,entity,entity_id,after_json,created_at)
 VALUES(NEW.created_by,NEW.kind||'_package','massage_package',NEW.package_id,
 json_object('changeId',NEW.id,'units',NEW.units,'amountCents',NEW.amount_cents,
  'paymentMethod',NEW.payment_method,'reason',NEW.reason),NEW.created_at);
END;

CREATE TRIGGER IF NOT EXISTS massage_package_changes_immutable_update BEFORE UPDATE ON massage_package_changes
 BEGIN
 SELECT RAISE(ABORT,'massage_package_ledger_immutable');
END;

CREATE TRIGGER IF NOT EXISTS massage_package_changes_immutable_delete BEFORE DELETE ON massage_package_changes
 BEGIN
 SELECT RAISE(ABORT,'massage_package_ledger_immutable');
END;
