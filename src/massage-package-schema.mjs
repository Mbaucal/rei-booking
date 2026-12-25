import { ensureSalesSchema } from "./sales-schema.mjs";
import { ensureRedemptionSchema } from "./redemption-schema.mjs";

// Additive only. Keep synchronized with migrations/0025_massage_packages.sql.
const validateAllocation = `NEW.method='package' AND NOT EXISTS (
 SELECT 1 FROM appointment_package_payments previous
 WHERE previous.appointment_id=NEW.appointment_id AND previous.package_id=NEW.package_id
 AND previous.client_id IS NEW.client_id AND previous.service_id=NEW.service_id
 AND previous.duration=NEW.duration AND (previous.units=1 OR NEW.units=0)
)`;
const auditUse = (
  row,
  action,
) => `INSERT INTO audit_log(actor_id,action,entity,entity_id,after_json,created_at)
 VALUES(NEW.updated_by,'${action}','massage_package',${row}.package_id,
 json_object('appointmentId',${row}.appointment_id,'clientId',${row}.client_id,'units',1),NEW.updated_at);`;
const transferred = `OLD.package_id IS NOT NEW.package_id OR OLD.client_id IS NOT NEW.client_id`;
export const MASSAGE_PACKAGE_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS massage_packages (
 id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE,
 buyer_client_id TEXT NOT NULL REFERENCES clients(id),
 total INTEGER NOT NULL DEFAULT 10 CHECK(total=10),
 request_id TEXT NOT NULL UNIQUE, request_hash TEXT NOT NULL,
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>0), mutation_id TEXT NOT NULL,
 created_by TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL,
 updated_by TEXT NOT NULL REFERENCES users(id), updated_at TEXT NOT NULL
)`,
  `CREATE INDEX IF NOT EXISTS massage_packages_buyer ON massage_packages(buyer_client_id)`,
  `CREATE TABLE IF NOT EXISTS massage_package_services (
 package_id TEXT NOT NULL REFERENCES massage_packages(id),
 service_id TEXT NOT NULL REFERENCES services(id),
 duration INTEGER NOT NULL CHECK(duration BETWEEN 5 AND 720 AND duration%5=0),
 PRIMARY KEY(package_id,service_id)
)`,
  `CREATE TABLE IF NOT EXISTS massage_package_shared (
 package_id TEXT NOT NULL REFERENCES massage_packages(id),
 client_id TEXT NOT NULL REFERENCES clients(id),
 session_limit INTEGER NOT NULL CHECK(session_limit BETWEEN 1 AND 10),
 PRIMARY KEY(package_id,client_id)
)`,
  `CREATE INDEX IF NOT EXISTS massage_package_shared_client ON massage_package_shared(client_id,package_id)`,
  `CREATE TABLE IF NOT EXISTS appointment_package_payments (
 appointment_id TEXT PRIMARY KEY REFERENCES appointments(id),
 method TEXT NOT NULL CHECK(method IN ('cash','package')),
 package_id TEXT REFERENCES massage_packages(id), client_id TEXT REFERENCES clients(id),
 service_id TEXT NOT NULL REFERENCES services(id), duration INTEGER NOT NULL,
 units INTEGER NOT NULL CHECK(units IN (0,1)),
 updated_by TEXT NOT NULL REFERENCES users(id), updated_at TEXT NOT NULL,
 CHECK((method='cash' AND package_id IS NULL AND units=0) OR
       (method='package' AND package_id IS NOT NULL AND client_id IS NOT NULL))
)`,
  `CREATE INDEX IF NOT EXISTS appointment_package_usage ON appointment_package_payments(package_id,client_id) WHERE units=1`,
  `CREATE TABLE IF NOT EXISTS massage_package_booking_requests (
 actor_id TEXT NOT NULL REFERENCES users(id), request_id TEXT NOT NULL,
 request_hash TEXT NOT NULL, appointment_id TEXT NOT NULL REFERENCES appointments(id),
 PRIMARY KEY(actor_id,request_id)
)`,
  `CREATE VIEW IF NOT EXISTS massage_package_balances AS
SELECT p.*,p.total-(SELECT COUNT(*) FROM appointment_package_payments m
 WHERE m.package_id=p.id AND m.units=1) AS remaining
FROM massage_packages p`,
  ...["INSERT", "UPDATE"].map(
    (operation) =>
      `CREATE TRIGGER IF NOT EXISTS massage_package_payment_validate_${operation.toLowerCase()}
 BEFORE ${operation} ON appointment_package_payments WHEN ${validateAllocation} BEGIN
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
END`,
  ),
  `CREATE TRIGGER IF NOT EXISTS massage_package_prevent_voucher_overlap BEFORE INSERT ON voucher_redemptions
 WHEN EXISTS (SELECT 1 FROM appointment_package_payments m WHERE m.appointment_id=NEW.appointment_id AND m.units=1) BEGIN
 SELECT RAISE(ABORT,'massage_package_voucher_overlap');
END`,
  `CREATE TRIGGER IF NOT EXISTS massage_package_audit_issue AFTER INSERT ON massage_packages BEGIN
 INSERT INTO audit_log(actor_id,action,entity,entity_id,after_json,created_at)
 VALUES(NEW.created_by,'issue_package','massage_package',NEW.id,
 json_object('buyerClientId',NEW.buyer_client_id,'code',NEW.code,'total',NEW.total),NEW.created_at);
END`,
  `CREATE TRIGGER IF NOT EXISTS massage_package_audit_use_insert AFTER INSERT ON appointment_package_payments
 WHEN NEW.units=1 BEGIN
 ${auditUse("NEW", "use_package_session")}
END`,
  `CREATE TRIGGER IF NOT EXISTS massage_package_audit_use_update AFTER UPDATE ON appointment_package_payments
 WHEN NEW.units=1 AND (OLD.units=0 OR ${transferred}) BEGIN
 ${auditUse("NEW", "use_package_session")}
END`,
  `CREATE TRIGGER IF NOT EXISTS massage_package_audit_return AFTER UPDATE ON appointment_package_payments
 WHEN OLD.units=1 AND (NEW.units=0 OR ${transferred}) BEGIN
 ${auditUse("OLD", "return_package_session")}
END`,
];

const ledgerCapacity = (extra = "", condition = "") => `
 SELECT RAISE(ABORT,'massage_package_exhausted') WHERE ${condition}(
  SELECT COUNT(*) FROM massage_package_active_uses u WHERE u.package_id=NEW.package_id${extra}
 ) >= (SELECT total FROM massage_packages WHERE id=NEW.package_id);
 SELECT RAISE(ABORT,'massage_package_quota_exhausted') WHERE ${condition}(
  SELECT COUNT(*) FROM massage_package_active_uses u
  WHERE u.package_id=NEW.package_id AND u.client_id=NEW.client_id${extra}
 ) >= (SELECT session_limit FROM massage_package_shared
  WHERE package_id=NEW.package_id AND client_id=NEW.client_id);`;

// 0030 adds the shared use ledger while preserving 0025's existing records.
export const MASSAGE_PACKAGE_LEDGER_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS massage_package_sales (
 package_id TEXT PRIMARY KEY NOT NULL REFERENCES massage_packages(id),
 amount_cents INTEGER NOT NULL CHECK(amount_cents BETWEEN 1 AND 100000000),
 payment_method TEXT NOT NULL CHECK(payment_method IN ('cash','card','bank_transfer','other')),
 sold_on TEXT NOT NULL
)`,
  `CREATE TABLE IF NOT EXISTS massage_package_manual_uses (
 id TEXT PRIMARY KEY NOT NULL, package_id TEXT NOT NULL REFERENCES massage_packages(id),
 client_id TEXT NOT NULL REFERENCES clients(id), used_on TEXT NOT NULL,
 request_id TEXT NOT NULL, created_by TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL,
 UNIQUE(package_id,request_id)
)`,
  `CREATE INDEX IF NOT EXISTS massage_package_manual_uses_client ON massage_package_manual_uses(package_id,client_id)`,
  `CREATE TABLE IF NOT EXISTS massage_package_manual_reversals (
 use_id TEXT PRIMARY KEY NOT NULL REFERENCES massage_package_manual_uses(id),
 reversed_by TEXT NOT NULL REFERENCES users(id), reversed_at TEXT NOT NULL
)`,
  `CREATE INDEX IF NOT EXISTS appointment_package_history ON appointment_package_payments(package_id)
 WHERE package_id IS NOT NULL`,
  ...[
    "massage_package_sales",
    "massage_package_manual_uses",
    "massage_package_manual_reversals",
  ].flatMap((table) =>
    ["UPDATE", "DELETE"].map(
      (
        operation,
      ) => `CREATE TRIGGER IF NOT EXISTS ${table}_immutable_${operation.toLowerCase()} BEFORE ${operation} ON ${table}
 BEGIN
 SELECT RAISE(ABORT,'massage_package_ledger_immutable');
END`,
    ),
  ),
  `CREATE VIEW IF NOT EXISTS massage_package_active_uses AS
 SELECT package_id,client_id,appointment_id AS id,'appointment' AS source
 FROM appointment_package_payments WHERE units=1
 UNION ALL
 SELECT m.package_id,m.client_id,m.id,'manual' AS source FROM massage_package_manual_uses m
 WHERE NOT EXISTS (SELECT 1 FROM massage_package_manual_reversals r WHERE r.use_id=m.id)`,
  `DROP VIEW IF EXISTS massage_package_balances`,
  `CREATE VIEW massage_package_balances AS
 SELECT p.*,p.total-(SELECT COUNT(*) FROM massage_package_active_uses u WHERE u.package_id=p.id) AS remaining
 FROM massage_packages p`,
  ...["INSERT", "UPDATE"].flatMap((operation) => {
    const name = `massage_package_payment_validate_${operation.toLowerCase()}`;
    return [
      `DROP TRIGGER IF EXISTS ${name}`,
      `CREATE TRIGGER ${name}
 BEFORE ${operation} ON appointment_package_payments WHEN ${validateAllocation} BEGIN
 SELECT RAISE(ABORT,'massage_package_ineligible') WHERE NOT EXISTS (
  SELECT 1 FROM massage_packages p JOIN massage_package_services s ON s.package_id=p.id
  WHERE p.id=NEW.package_id AND s.service_id=NEW.service_id AND s.duration=NEW.duration
  AND (p.buyer_client_id=NEW.client_id OR EXISTS (
   SELECT 1 FROM massage_package_shared h WHERE h.package_id=p.id AND h.client_id=NEW.client_id
  ))
 );${ledgerCapacity(" AND (u.source!='appointment' OR u.id!=NEW.appointment_id)", "NEW.units=1 AND ")}
 SELECT RAISE(ABORT,'massage_package_voucher_overlap') WHERE NEW.units=1 AND EXISTS (
  SELECT 1 FROM active_voucher_redemptions v WHERE v.appointment_id=NEW.appointment_id
 );
END`,
    ];
  }),
  `CREATE TRIGGER IF NOT EXISTS massage_package_manual_use_validate BEFORE INSERT ON massage_package_manual_uses BEGIN
 SELECT RAISE(ABORT,'massage_package_manual_ineligible') WHERE NOT EXISTS (
  SELECT 1 FROM massage_packages p WHERE p.id=NEW.package_id AND
   (p.buyer_client_id=NEW.client_id OR EXISTS (
    SELECT 1 FROM massage_package_shared h WHERE h.package_id=p.id AND h.client_id=NEW.client_id
   ))
 );${ledgerCapacity()}
END`,
  `CREATE TRIGGER IF NOT EXISTS massage_package_manual_use_record AFTER INSERT ON massage_package_manual_uses BEGIN
 INSERT INTO audit_log(actor_id,action,entity,entity_id,after_json,created_at)
 VALUES(NEW.created_by,'use_package_session','massage_package',NEW.package_id,
 json_object('useId',NEW.id,'clientId',NEW.client_id,'date',NEW.used_on,'source','manual','units',1),NEW.created_at);
END`,
  `CREATE TRIGGER IF NOT EXISTS massage_package_manual_use_reverse AFTER INSERT ON massage_package_manual_reversals BEGIN
 INSERT INTO audit_log(actor_id,action,entity,entity_id,after_json,created_at)
 SELECT NEW.reversed_by,'return_package_session','massage_package',m.package_id,
 json_object('useId',m.id,'clientId',m.client_id,'date',m.used_on,'source','manual','units',1),NEW.reversed_at
 FROM massage_package_manual_uses m WHERE m.id=NEW.use_id;
END`,
  `CREATE TRIGGER IF NOT EXISTS massage_package_sale_record AFTER INSERT ON massage_package_sales BEGIN
 INSERT INTO audit_log(actor_id,action,entity,entity_id,after_json,created_at)
 SELECT p.created_by,'record_package_sale','massage_package',p.id,
 json_object('amountCents',NEW.amount_cents,'paymentMethod',NEW.payment_method,'date',NEW.sold_on),p.created_at
 FROM massage_packages p WHERE p.id=NEW.package_id;
END`,
];

// Keep synchronized with migrations/0031_massage_package_names.sql.
export const MASSAGE_PACKAGE_NAME_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS massage_package_names (
 package_id TEXT PRIMARY KEY NOT NULL REFERENCES massage_packages(id),
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 100)
)`,
];

// A refund or void closes the massages left at that moment. Massages already used
// or booked stay valid, and one that is returned later can still be used.
const openCapacity = `(SELECT p.total-COALESCE((
  SELECT SUM(c.units) FROM massage_package_changes c WHERE c.package_id=p.id
 ),0) FROM massage_packages p WHERE p.id=NEW.package_id)`;
const hasClosedUnits =
  "EXISTS (SELECT 1 FROM massage_package_changes c WHERE c.package_id=NEW.package_id)";

// Keep synchronized with migrations/0034_massage_package_changes.sql.
export const MASSAGE_PACKAGE_CHANGE_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS massage_package_changes (
 id TEXT PRIMARY KEY NOT NULL, package_id TEXT NOT NULL REFERENCES massage_packages(id),
 request_id TEXT NOT NULL UNIQUE, request_hash TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('void','refund')),
 units INTEGER NOT NULL CHECK(units BETWEEN 1 AND 10),
 amount_cents INTEGER NOT NULL CHECK(amount_cents BETWEEN 0 AND 100000000),
 payment_method TEXT NOT NULL DEFAULT '' CHECK(payment_method IN ('','cash','card','bank_transfer','other')),
 reason TEXT NOT NULL CHECK(length(reason) BETWEEN 3 AND 500),
 created_by TEXT NOT NULL REFERENCES users(id), created_at TEXT NOT NULL,
 CHECK((kind='refund' AND amount_cents>0 AND payment_method!='') OR (kind='void' AND payment_method=''))
)`,
  `CREATE INDEX IF NOT EXISTS massage_package_changes_package ON massage_package_changes(package_id)`,
  `CREATE INDEX IF NOT EXISTS massage_package_changes_date ON massage_package_changes(created_at)`,
  `DROP VIEW IF EXISTS massage_package_balances`,
  `CREATE VIEW massage_package_balances AS
 SELECT p.*,p.total-(SELECT COUNT(*) FROM massage_package_active_uses u WHERE u.package_id=p.id)
  -COALESCE((SELECT SUM(c.units) FROM massage_package_changes c WHERE c.package_id=p.id),0) AS remaining
 FROM massage_packages p`,
  // Refunds and voids lower the day of the original sale, as they do for vouchers.
  `CREATE VIEW IF NOT EXISTS massage_package_sale_totals AS
 SELECT s.package_id,s.sold_on,s.amount_cents AS original_cents,COALESCE(c.refund_cents,0) AS refund_cents,
  CASE WHEN c.voided=1 THEN s.amount_cents ELSE 0 END AS void_cents,
  CASE WHEN c.voided=1 THEN 0 ELSE s.amount_cents-COALESCE(c.refund_cents,0) END AS net_cents
 FROM massage_package_sales s LEFT JOIN (
  SELECT package_id,MAX(kind='void') AS voided,
   SUM(CASE WHEN kind='refund' THEN amount_cents ELSE 0 END) AS refund_cents
  FROM massage_package_changes GROUP BY package_id
 ) c ON c.package_id=s.package_id`,
  `CREATE TRIGGER IF NOT EXISTS massage_package_change_validate BEFORE INSERT ON massage_package_changes BEGIN
 SELECT RAISE(ABORT,'massage_package_balance_changed') WHERE NOT EXISTS (
  SELECT 1 FROM massage_package_balances b WHERE b.id=NEW.package_id AND b.remaining=NEW.units
 );
 SELECT RAISE(ABORT,'massage_package_void_used') WHERE NEW.kind='void'
  AND NEW.units!=(SELECT total FROM massage_packages WHERE id=NEW.package_id)
  AND EXISTS (SELECT 1 FROM massage_package_sales WHERE package_id=NEW.package_id);
 SELECT RAISE(ABORT,'massage_package_refund_exceeds_sale') WHERE NEW.kind='refund' AND NEW.amount_cents>COALESCE((
  SELECT net_cents FROM massage_package_sale_totals WHERE package_id=NEW.package_id
 ),0);
END`,
  ...["INSERT", "UPDATE"].map(
    (
      operation,
    ) => `CREATE TRIGGER IF NOT EXISTS massage_package_closed_payment_${operation.toLowerCase()}
 BEFORE ${operation} ON appointment_package_payments WHEN NEW.units=1 AND ${hasClosedUnits} AND ${validateAllocation} BEGIN
 SELECT RAISE(ABORT,'massage_package_closed') WHERE (
  SELECT COUNT(*) FROM massage_package_active_uses u WHERE u.package_id=NEW.package_id
  AND (u.source!='appointment' OR u.id!=NEW.appointment_id)
 )>=${openCapacity};
END`,
  ),
  `CREATE TRIGGER IF NOT EXISTS massage_package_closed_manual_use BEFORE INSERT ON massage_package_manual_uses
 WHEN ${hasClosedUnits} BEGIN
 SELECT RAISE(ABORT,'massage_package_closed') WHERE (
  SELECT COUNT(*) FROM massage_package_active_uses u WHERE u.package_id=NEW.package_id
 )>=${openCapacity};
END`,
  `CREATE TRIGGER IF NOT EXISTS massage_package_change_audit AFTER INSERT ON massage_package_changes BEGIN
 INSERT INTO audit_log(actor_id,action,entity,entity_id,after_json,created_at)
 VALUES(NEW.created_by,NEW.kind||'_package','massage_package',NEW.package_id,
 json_object('changeId',NEW.id,'units',NEW.units,'amountCents',NEW.amount_cents,
  'paymentMethod',NEW.payment_method,'reason',NEW.reason),NEW.created_at);
END`,
  ...["UPDATE", "DELETE"].map(
    (
      operation,
    ) => `CREATE TRIGGER IF NOT EXISTS massage_package_changes_immutable_${operation.toLowerCase()} BEFORE ${operation} ON massage_package_changes
 BEGIN
 SELECT RAISE(ABORT,'massage_package_ledger_immutable');
END`,
  ),
];

const initialized = new WeakMap();
export async function ensureMassagePackageSchema(db) {
  let pending = initialized.get(db);
  if (!pending) {
    pending = (async () => {
      await ensureSalesSchema(db);
      await ensureRedemptionSchema(db);
      const [ledger, names, changes] = await db.batch([
        db.prepare("PRAGMA table_info(massage_package_active_uses)"),
        db.prepare("PRAGMA table_info(massage_package_names)"),
        db.prepare("PRAGMA table_info(massage_package_changes)"),
      ]);
      const missing = [
        ...(ledger.results.length
          ? []
          : [...MASSAGE_PACKAGE_SCHEMA, ...MASSAGE_PACKAGE_LEDGER_SCHEMA]),
        ...(names.results.length ? [] : MASSAGE_PACKAGE_NAME_SCHEMA),
        ...(changes.results.length ? [] : MASSAGE_PACKAGE_CHANGE_SCHEMA),
      ];
      if (missing.length) await db.batch(missing.map((sql) => db.prepare(sql)));
    })().catch((error) => {
      initialized.delete(db);
      throw error;
    });
    initialized.set(db, pending);
  }
  await pending;
}
