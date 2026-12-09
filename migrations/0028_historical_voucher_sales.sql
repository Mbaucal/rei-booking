CREATE TABLE IF NOT EXISTS historical_voucher_sale_reviews (
    id TEXT PRIMARY KEY NOT NULL, owner_id TEXT NOT NULL REFERENCES users(id),
    token_hash TEXT NOT NULL UNIQUE, payload_hash TEXT NOT NULL,
    plan_json TEXT CHECK(plan_json IS NULL OR json_valid(plan_json)),
    new_count INTEGER NOT NULL CHECK(new_count>=0), duplicate_count INTEGER NOT NULL CHECK(duplicate_count>=0),
    expires_at INTEGER NOT NULL, commit_token TEXT
  );

CREATE INDEX IF NOT EXISTS historical_voucher_sale_review_expiry ON historical_voucher_sale_reviews(expires_at) WHERE commit_token IS NULL;

CREATE TABLE IF NOT EXISTS historical_voucher_sales (
    source TEXT NOT NULL CHECK(source='fresha'), reference_hash TEXT NOT NULL,
    sold_on TEXT NOT NULL, original_cents INTEGER NOT NULL CHECK(original_cents BETWEEN 0 AND 100000000),
    refunded_cents INTEGER CHECK(refunded_cents BETWEEN 0 AND 100000000),
    voided_cents INTEGER CHECK(voided_cents BETWEEN 0 AND 100000000),
    import_id TEXT NOT NULL REFERENCES historical_voucher_sale_reviews(id),
    CHECK(COALESCE(refunded_cents,0)+COALESCE(voided_cents,0)<=original_cents),
    PRIMARY KEY(source,reference_hash)
  );

CREATE INDEX IF NOT EXISTS historical_voucher_sales_sold_on ON historical_voucher_sales(sold_on);

CREATE TRIGGER IF NOT EXISTS historical_voucher_sales_immutable_update BEFORE UPDATE ON historical_voucher_sales BEGIN SELECT RAISE(ABORT,'historical_voucher_sale_immutable'); END;

CREATE TRIGGER IF NOT EXISTS historical_voucher_sales_immutable_delete BEFORE DELETE ON historical_voucher_sales BEGIN SELECT RAISE(ABORT,'historical_voucher_sale_immutable'); END;
