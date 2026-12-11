CREATE TABLE IF NOT EXISTS massage_package_sales (
 package_id TEXT PRIMARY KEY NOT NULL REFERENCES massage_packages(id),
 amount_cents INTEGER NOT NULL CHECK(amount_cents BETWEEN 1 AND 100000000),
 payment_method TEXT NOT NULL CHECK(payment_method IN ('cash','card','bank_transfer','other')),
 sold_on TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS massage_package_manual_uses (
 id TEXT PRIMARY KEY NOT NULL, package_id TEXT NOT NULL REFERENCES massage_packages(id),
 client_id TEXT NOT NULL REFERENCES clients(id), used_on TEXT NOT NULL,
 request_id TEXT NOT NULL, created_by TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL,
 UNIQUE(package_id,request_id)
);

CREATE INDEX IF NOT EXISTS massage_package_manual_uses_client ON massage_package_manual_uses(package_id,client_id);

CREATE TABLE IF NOT EXISTS massage_package_manual_reversals (
 use_id TEXT PRIMARY KEY NOT NULL REFERENCES massage_package_manual_uses(id),
 reversed_by TEXT NOT NULL REFERENCES users(id), reversed_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS appointment_package_history ON appointment_package_payments(package_id)
 WHERE package_id IS NOT NULL;

CREATE TRIGGER IF NOT EXISTS massage_package_sales_immutable_update BEFORE UPDATE ON massage_package_sales
 BEGIN
 SELECT RAISE(ABORT,'massage_package_ledger_immutable');
END;

CREATE TRIGGER IF NOT EXISTS massage_package_sales_immutable_delete BEFORE DELETE ON massage_package_sales
 BEGIN
 SELECT RAISE(ABORT,'massage_package_ledger_immutable');
END;

CREATE TRIGGER IF NOT EXISTS massage_package_manual_uses_immutable_update BEFORE UPDATE ON massage_package_manual_uses
 BEGIN
 SELECT RAISE(ABORT,'massage_package_ledger_immutable');
END;

CREATE TRIGGER IF NOT EXISTS massage_package_manual_uses_immutable_delete BEFORE DELETE ON massage_package_manual_uses
 BEGIN
 SELECT RAISE(ABORT,'massage_package_ledger_immutable');
END;

CREATE TRIGGER IF NOT EXISTS massage_package_manual_reversals_immutable_update BEFORE UPDATE ON massage_package_manual_reversals
 BEGIN
 SELECT RAISE(ABORT,'massage_package_ledger_immutable');
END;

CREATE TRIGGER IF NOT EXISTS massage_package_manual_reversals_immutable_delete BEFORE DELETE ON massage_package_manual_reversals
 BEGIN
 SELECT RAISE(ABORT,'massage_package_ledger_immutable');
END;

CREATE VIEW IF NOT EXISTS massage_package_active_uses AS
 SELECT package_id,client_id,appointment_id AS id,'appointment' AS source
 FROM appointment_package_payments WHERE units=1
 UNION ALL
 SELECT m.package_id,m.client_id,m.id,'manual' AS source FROM massage_package_manual_uses m
 WHERE NOT EXISTS (SELECT 1 FROM massage_package_manual_reversals r WHERE r.use_id=m.id);

DROP VIEW IF EXISTS massage_package_balances;

CREATE VIEW massage_package_balances AS
 SELECT p.*,p.total-(SELECT COUNT(*) FROM massage_package_active_uses u WHERE u.package_id=p.id) AS remaining
 FROM massage_packages p;

DROP TRIGGER IF EXISTS massage_package_payment_validate_insert;

CREATE TRIGGER massage_package_payment_validate_insert
 BEFORE INSERT ON appointment_package_payments WHEN NEW.method='package' AND NOT EXISTS (
 SELECT 1 FROM appointment_package_payments previous
 WHERE previous.appointment_id=NEW.appointment_id AND previous.package_id=NEW.package_id
 AND previous.client_id IS NEW.client_id AND previous.service_id=NEW.service_id
 AND previous.duration=NEW.duration AND (previous.units=1 OR NEW.units=0)
) BEGIN
 SELECT RAISE(ABORT,'massage_package_ineligible') WHERE NOT EXISTS (
  SELECT 1 FROM massage_packages p JOIN massage_package_services s ON s.package_id=p.id
  WHERE p.id=NEW.package_id AND s.service_id=NEW.service_id AND s.duration=NEW.duration
  AND (p.buyer_client_id=NEW.client_id OR EXISTS (
   SELECT 1 FROM massage_package_shared h WHERE h.package_id=p.id AND h.client_id=NEW.client_id
  ))
 );
 SELECT RAISE(ABORT,'massage_package_exhausted') WHERE NEW.units=1 AND (
  SELECT COUNT(*) FROM massage_package_active_uses u WHERE u.package_id=NEW.package_id AND (u.source!='appointment' OR u.id!=NEW.appointment_id)
 ) >= (SELECT total FROM massage_packages WHERE id=NEW.package_id);
 SELECT RAISE(ABORT,'massage_package_quota_exhausted') WHERE NEW.units=1 AND (
  SELECT COUNT(*) FROM massage_package_active_uses u
  WHERE u.package_id=NEW.package_id AND u.client_id=NEW.client_id AND (u.source!='appointment' OR u.id!=NEW.appointment_id)
 ) >= (SELECT session_limit FROM massage_package_shared
  WHERE package_id=NEW.package_id AND client_id=NEW.client_id);
 SELECT RAISE(ABORT,'massage_package_voucher_overlap') WHERE NEW.units=1 AND EXISTS (
  SELECT 1 FROM active_voucher_redemptions v WHERE v.appointment_id=NEW.appointment_id
 );
END;

DROP TRIGGER IF EXISTS massage_package_payment_validate_update;

CREATE TRIGGER massage_package_payment_validate_update
 BEFORE UPDATE ON appointment_package_payments WHEN NEW.method='package' AND NOT EXISTS (
 SELECT 1 FROM appointment_package_payments previous
 WHERE previous.appointment_id=NEW.appointment_id AND previous.package_id=NEW.package_id
 AND previous.client_id IS NEW.client_id AND previous.service_id=NEW.service_id
 AND previous.duration=NEW.duration AND (previous.units=1 OR NEW.units=0)
) BEGIN
 SELECT RAISE(ABORT,'massage_package_ineligible') WHERE NOT EXISTS (
  SELECT 1 FROM massage_packages p JOIN massage_package_services s ON s.package_id=p.id
  WHERE p.id=NEW.package_id AND s.service_id=NEW.service_id AND s.duration=NEW.duration
  AND (p.buyer_client_id=NEW.client_id OR EXISTS (
   SELECT 1 FROM massage_package_shared h WHERE h.package_id=p.id AND h.client_id=NEW.client_id
  ))
 );
 SELECT RAISE(ABORT,'massage_package_exhausted') WHERE NEW.units=1 AND (
  SELECT COUNT(*) FROM massage_package_active_uses u WHERE u.package_id=NEW.package_id AND (u.source!='appointment' OR u.id!=NEW.appointment_id)
 ) >= (SELECT total FROM massage_packages WHERE id=NEW.package_id);
 SELECT RAISE(ABORT,'massage_package_quota_exhausted') WHERE NEW.units=1 AND (
  SELECT COUNT(*) FROM massage_package_active_uses u
  WHERE u.package_id=NEW.package_id AND u.client_id=NEW.client_id AND (u.source!='appointment' OR u.id!=NEW.appointment_id)
 ) >= (SELECT session_limit FROM massage_package_shared
  WHERE package_id=NEW.package_id AND client_id=NEW.client_id);
 SELECT RAISE(ABORT,'massage_package_voucher_overlap') WHERE NEW.units=1 AND EXISTS (
  SELECT 1 FROM active_voucher_redemptions v WHERE v.appointment_id=NEW.appointment_id
 );
END;

CREATE TRIGGER IF NOT EXISTS massage_package_manual_use_validate BEFORE INSERT ON massage_package_manual_uses BEGIN
 SELECT RAISE(ABORT,'massage_package_manual_ineligible') WHERE NOT EXISTS (
  SELECT 1 FROM massage_packages p WHERE p.id=NEW.package_id AND
   (p.buyer_client_id=NEW.client_id OR EXISTS (
    SELECT 1 FROM massage_package_shared h WHERE h.package_id=p.id AND h.client_id=NEW.client_id
   ))
 );
 SELECT RAISE(ABORT,'massage_package_exhausted') WHERE (
  SELECT COUNT(*) FROM massage_package_active_uses u WHERE u.package_id=NEW.package_id
 ) >= (SELECT total FROM massage_packages WHERE id=NEW.package_id);
 SELECT RAISE(ABORT,'massage_package_quota_exhausted') WHERE (
  SELECT COUNT(*) FROM massage_package_active_uses u
  WHERE u.package_id=NEW.package_id AND u.client_id=NEW.client_id
 ) >= (SELECT session_limit FROM massage_package_shared
  WHERE package_id=NEW.package_id AND client_id=NEW.client_id);
END;

CREATE TRIGGER IF NOT EXISTS massage_package_manual_use_record AFTER INSERT ON massage_package_manual_uses BEGIN
 INSERT INTO audit_log(actor_id,action,entity,entity_id,after_json,created_at)
 VALUES(NEW.created_by,'use_package_session','massage_package',NEW.package_id,
 json_object('useId',NEW.id,'clientId',NEW.client_id,'date',NEW.used_on,'source','manual','units',1),NEW.created_at);
END;

CREATE TRIGGER IF NOT EXISTS massage_package_manual_use_reverse AFTER INSERT ON massage_package_manual_reversals BEGIN
 INSERT INTO audit_log(actor_id,action,entity,entity_id,after_json,created_at)
 SELECT NEW.reversed_by,'return_package_session','massage_package',m.package_id,
 json_object('useId',m.id,'clientId',m.client_id,'date',m.used_on,'source','manual','units',1),NEW.reversed_at
 FROM massage_package_manual_uses m WHERE m.id=NEW.use_id;
END;

CREATE TRIGGER IF NOT EXISTS massage_package_sale_record AFTER INSERT ON massage_package_sales BEGIN
 INSERT INTO audit_log(actor_id,action,entity,entity_id,after_json,created_at)
 SELECT p.created_by,'record_package_sale','massage_package',p.id,
 json_object('amountCents',NEW.amount_cents,'paymentMethod',NEW.payment_method,'date',NEW.sold_on),p.created_at
 FROM massage_packages p WHERE p.id=NEW.package_id;
END;
