CREATE TABLE IF NOT EXISTS voucher_code_sequence (
 id INTEGER PRIMARY KEY CHECK(id=1),
 last_number INTEGER NOT NULL CHECK(typeof(last_number)='integer' AND last_number>=0)
);

INSERT OR IGNORE INTO voucher_code_sequence(id,last_number)
SELECT 1,COALESCE((
 SELECT MAX(CAST(substr(code,3) AS INTEGER)) FROM gift_vouchers
 WHERE code GLOB 'R-[0-9]*' AND code=printf('R-%05d',CAST(substr(code,3) AS INTEGER))
),0) WHERE NOT EXISTS(SELECT 1 FROM voucher_code_sequence WHERE id=1);
