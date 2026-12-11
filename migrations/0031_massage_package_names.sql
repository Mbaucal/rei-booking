CREATE TABLE IF NOT EXISTS massage_package_names (
 package_id TEXT PRIMARY KEY NOT NULL REFERENCES massage_packages(id),
 name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 100)
);
