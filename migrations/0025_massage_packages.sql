-- Additive only. Mirrors src/massage-package-schema.mjs.
CREATE TABLE IF NOT EXISTS massage_packages (
 id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE,
 buyer_client_id TEXT NOT NULL REFERENCES clients(id),
 total INTEGER NOT NULL DEFAULT 10 CHECK(total=10),
 request_id TEXT NOT NULL UNIQUE, request_hash TEXT NOT NULL,
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>0), mutation_id TEXT NOT NULL,
 created_by TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL,
 updated_by TEXT NOT NULL REFERENCES users(id), updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS massage_packages_buyer ON massage_packages(buyer_client_id);

CREATE TABLE IF NOT EXISTS massage_package_services (
 package_id TEXT NOT NULL REFERENCES massage_packages(id),
 service_id TEXT NOT NULL REFERENCES services(id),
 duration INTEGER NOT NULL CHECK(duration BETWEEN 5 AND 720 AND duration%5=0),
 PRIMARY KEY(package_id,service_id)
);

CREATE TABLE IF NOT EXISTS massage_package_shared (
 package_id TEXT NOT NULL REFERENCES massage_packages(id),
 client_id TEXT NOT NULL REFERENCES clients(id),
 session_limit INTEGER NOT NULL CHECK(session_limit BETWEEN 1 AND 10),
 PRIMARY KEY(package_id,client_id)
);

CREATE INDEX IF NOT EXISTS massage_package_shared_client ON massage_package_shared(client_id,package_id);

CREATE TABLE IF NOT EXISTS appointment_package_payments (
 appointment_id TEXT PRIMARY KEY REFERENCES appointments(id),
 method TEXT NOT NULL CHECK(method IN ('cash','package')),
 package_id TEXT REFERENCES massage_packages(id), client_id TEXT REFERENCES clients(id),
 service_id TEXT NOT NULL REFERENCES services(id), duration INTEGER NOT NULL,
 units INTEGER NOT NULL CHECK(units IN (0,1)),
 updated_by TEXT NOT NULL REFERENCES users(id), updated_at TEXT NOT NULL,
 CHECK((method='cash' AND package_id IS NULL AND units=0) OR
       (method='package' AND package_id IS NOT NULL AND client_id IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS appointment_package_usage ON appointment_package_payments(package_id,client_id) WHERE units=1;

CREATE TABLE IF NOT EXISTS massage_package_booking_requests (
 actor_id TEXT NOT NULL REFERENCES users(id), request_id TEXT NOT NULL,
 request_hash TEXT NOT NULL, appointment_id TEXT NOT NULL REFERENCES appointments(id),
 PRIMARY KEY(actor_id,request_id)
);

CREATE VIEW IF NOT EXISTS massage_package_balances AS
SELECT p.*,p.total-(SELECT COUNT(*) FROM appointment_package_payments m
 WHERE m.package_id=p.id AND m.units=1) AS remaining
FROM massage_packages p;

CREATE TRIGGER IF NOT EXISTS massage_package_payment_validate_insert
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
  SELECT COUNT(*) FROM appointment_package_payments m
  WHERE m.package_id=NEW.package_id AND m.units=1 AND m.appointment_id!=NEW.appointment_id
 ) >= (SELECT total FROM massage_packages WHERE id=NEW.package_id);
 SELECT RAISE(ABORT,'massage_package_quota_exhausted') WHERE NEW.units=1 AND (
  SELECT COUNT(*) FROM appointment_package_payments m WHERE m.package_id=NEW.package_id
  AND m.client_id=NEW.client_id AND m.units=1 AND m.appointment_id!=NEW.appointment_id
 ) >= (SELECT session_limit FROM massage_package_shared
  WHERE package_id=NEW.package_id AND client_id=NEW.client_id);
 SELECT RAISE(ABORT,'massage_package_voucher_overlap') WHERE NEW.units=1 AND EXISTS (
  SELECT 1 FROM active_voucher_redemptions v WHERE v.appointment_id=NEW.appointment_id
 );
END;

CREATE TRIGGER IF NOT EXISTS massage_package_payment_validate_update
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
  SELECT COUNT(*) FROM appointment_package_payments m
  WHERE m.package_id=NEW.package_id AND m.units=1 AND m.appointment_id!=NEW.appointment_id
 ) >= (SELECT total FROM massage_packages WHERE id=NEW.package_id);
 SELECT RAISE(ABORT,'massage_package_quota_exhausted') WHERE NEW.units=1 AND (
  SELECT COUNT(*) FROM appointment_package_payments m WHERE m.package_id=NEW.package_id
  AND m.client_id=NEW.client_id AND m.units=1 AND m.appointment_id!=NEW.appointment_id
 ) >= (SELECT session_limit FROM massage_package_shared
  WHERE package_id=NEW.package_id AND client_id=NEW.client_id);
 SELECT RAISE(ABORT,'massage_package_voucher_overlap') WHERE NEW.units=1 AND EXISTS (
  SELECT 1 FROM active_voucher_redemptions v WHERE v.appointment_id=NEW.appointment_id
 );
END;

CREATE TRIGGER IF NOT EXISTS massage_package_prevent_voucher_overlap BEFORE INSERT ON voucher_redemptions
 WHEN EXISTS (SELECT 1 FROM appointment_package_payments m WHERE m.appointment_id=NEW.appointment_id AND m.units=1) BEGIN
 SELECT RAISE(ABORT,'massage_package_voucher_overlap');
END;

CREATE TRIGGER IF NOT EXISTS massage_package_audit_issue AFTER INSERT ON massage_packages BEGIN
 INSERT INTO audit_log(actor_id,action,entity,entity_id,after_json,created_at)
 VALUES(NEW.created_by,'issue_package','massage_package',NEW.id,
 json_object('buyerClientId',NEW.buyer_client_id,'code',NEW.code,'total',NEW.total),NEW.created_at);
END;

CREATE TRIGGER IF NOT EXISTS massage_package_audit_use_insert AFTER INSERT ON appointment_package_payments
 WHEN NEW.units=1 BEGIN
 INSERT INTO audit_log(actor_id,action,entity,entity_id,after_json,created_at)
 VALUES(NEW.updated_by,'use_package_session','massage_package',NEW.package_id,
 json_object('appointmentId',NEW.appointment_id,'clientId',NEW.client_id,'units',1),NEW.updated_at);
END;

CREATE TRIGGER IF NOT EXISTS massage_package_audit_use_update AFTER UPDATE ON appointment_package_payments
 WHEN NEW.units=1 AND (OLD.units=0 OR OLD.package_id IS NOT NEW.package_id OR OLD.client_id IS NOT NEW.client_id) BEGIN
 INSERT INTO audit_log(actor_id,action,entity,entity_id,after_json,created_at)
 VALUES(NEW.updated_by,'use_package_session','massage_package',NEW.package_id,
 json_object('appointmentId',NEW.appointment_id,'clientId',NEW.client_id,'units',1),NEW.updated_at);
END;

CREATE TRIGGER IF NOT EXISTS massage_package_audit_return AFTER UPDATE ON appointment_package_payments
 WHEN OLD.units=1 AND (NEW.units=0 OR OLD.package_id IS NOT NEW.package_id OR OLD.client_id IS NOT NEW.client_id) BEGIN
 INSERT INTO audit_log(actor_id,action,entity,entity_id,after_json,created_at)
 VALUES(NEW.updated_by,'return_package_session','massage_package',OLD.package_id,
 json_object('appointmentId',OLD.appointment_id,'clientId',OLD.client_id,'units',1),NEW.updated_at);
END;
