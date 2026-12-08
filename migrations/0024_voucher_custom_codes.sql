CREATE INDEX IF NOT EXISTS gift_vouchers_code_nocase ON gift_vouchers(code COLLATE NOCASE);

CREATE TRIGGER IF NOT EXISTS voucher_code_case_guard BEFORE INSERT ON gift_vouchers
WHEN EXISTS(SELECT 1 FROM gift_vouchers WHERE code COLLATE NOCASE=NEW.code)
BEGIN
 SELECT RAISE(ABORT,'voucher_code_taken');
END;
