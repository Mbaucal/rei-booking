CREATE TABLE IF NOT EXISTS voucher_gift_links (
 voucher_id TEXT PRIMARY KEY NOT NULL REFERENCES gift_vouchers(id),
 secret TEXT NOT NULL UNIQUE CHECK(length(secret)=43 AND secret NOT GLOB '*[^A-Za-z0-9_-]*')
);
