DROP TABLE IF EXISTS buyer_verifications;
DROP TABLE IF EXISTS order_documents;
DROP TABLE IF EXISTS order_updates;
DROP TABLE IF EXISTS order_shipments;
ALTER TABLE orders DROP COLUMN IF EXISTS destination_port, DROP COLUMN IF EXISTS destination_country, DROP COLUMN IF EXISTS incoterm, DROP COLUMN IF EXISTS trade_type;
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_delivery_option_check;
ALTER TABLE orders ADD CONSTRAINT orders_delivery_option_check CHECK (delivery_option IN ('pickup','standard','express'));
ALTER TABLE offers DROP COLUMN IF EXISTS note, DROP COLUMN IF EXISTS lead_time_days, DROP COLUMN IF EXISTS freight, DROP COLUMN IF EXISTS destination_port,
  DROP COLUMN IF EXISTS destination_country, DROP COLUMN IF EXISTS incoterm;
DROP INDEX IF EXISTS listings_export_idx;
ALTER TABLE listings DROP COLUMN IF EXISTS export_min_qty, DROP COLUMN IF EXISTS export_docs, DROP COLUMN IF EXISTS export_port, DROP COLUMN IF EXISTS export_terms;
ALTER TABLE users DROP COLUMN IF EXISTS residence_country;
