-- International buyers: export listings with trade terms (Incoterms), quotes with freight, export orders with shipment
-- tracking and documents, a business check for large orders, and where a buyer lives (any country, not only covered ones).

-- Where the person lives. users.country_iso2 stays the market they use (a country AgriPrice covers).
ALTER TABLE users ADD COLUMN residence_country char(2) CHECK (residence_country ~ '^[A-Z]{2}$');

ALTER TABLE listings
  ADD COLUMN export_terms   text[] NOT NULL DEFAULT '{}' CHECK (export_terms <@ ARRAY['EXW','FCA','FOB','CIF','DAP']::text[]),
  ADD COLUMN export_port    text CHECK (char_length(export_port) <= 80),
  ADD COLUMN export_docs    text[] NOT NULL DEFAULT '{}' CHECK (export_docs <@ ARRAY['phytosanitary','certificate_of_origin','quality_certificate','fumigation','organic']::text[]),
  ADD COLUMN export_min_qty numeric(18,3) CHECK (export_min_qty > 0);
CREATE INDEX listings_export_idx ON listings (country_iso2, status) WHERE cardinality(export_terms) > 0;

ALTER TABLE offers
  ADD COLUMN incoterm            text CHECK (incoterm IN ('EXW','FCA','FOB','CIF','DAP')),
  ADD COLUMN destination_country char(2) CHECK (destination_country ~ '^[A-Z]{2}$'),
  ADD COLUMN destination_port    text CHECK (char_length(destination_port) <= 80),
  ADD COLUMN freight             numeric(18,2) CHECK (freight >= 0),
  ADD COLUMN lead_time_days      int CHECK (lead_time_days BETWEEN 0 AND 365),
  ADD COLUMN note                text CHECK (char_length(note) <= 1000);

ALTER TABLE orders DROP CONSTRAINT orders_delivery_option_check;
ALTER TABLE orders
  ADD CONSTRAINT orders_delivery_option_check CHECK (delivery_option IN ('pickup','standard','express','export')),
  ADD COLUMN trade_type          text NOT NULL DEFAULT 'domestic' CHECK (trade_type IN ('domestic','export')),
  ADD COLUMN incoterm            text CHECK (incoterm IN ('EXW','FCA','FOB','CIF','DAP')),
  ADD COLUMN destination_country char(2),
  ADD COLUMN destination_port    text;

-- Shipment tracking: one current record per order, plus every update in order_updates for the timeline.
CREATE TABLE order_shipments (
  order_id        uuid PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
  mode            text NOT NULL CHECK (mode IN ('sea','air','road','courier')),
  carrier         text NOT NULL CHECK (char_length(carrier) BETWEEN 2 AND 80),
  tracking_number text NOT NULL CHECK (char_length(tracking_number) BETWEEN 2 AND 80),
  tracking_url    text CHECK (tracking_url ~ '^https?://' AND char_length(tracking_url) <= 500),
  departed_at     date,
  eta             date,
  updated_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE order_updates (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id    uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('shipment','document','note')),
  body        jsonb NOT NULL DEFAULT '{}',
  actor_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  actor_role  text NOT NULL CHECK (actor_role IN ('buyer','seller','admin','system')),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX order_updates_order_idx ON order_updates (order_id, id);

-- Trade documents (private bucket; shown through short-lived links to the buyer, seller and admins only).
CREATE TABLE order_documents (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id     uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  kind         text NOT NULL CHECK (kind IN ('commercial_invoice','packing_list','phytosanitary','certificate_of_origin','quality_certificate','fumigation','bill_of_lading','airway_bill','import_permit','other')),
  file_key     text NOT NULL,
  file_name    text NOT NULL CHECK (char_length(file_name) <= 200),
  content_type text NOT NULL,
  size_bytes   int NOT NULL,
  uploaded_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX order_documents_order_idx ON order_documents (order_id, created_at);

-- Business check for buyers placing large orders, reviewed by an admin like seller applications.
CREATE TABLE buyer_verifications (
  user_id              uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  company_name         text NOT NULL CHECK (char_length(company_name) BETWEEN 2 AND 160),
  registration_number  text NOT NULL CHECK (char_length(registration_number) BETWEEN 2 AND 60),
  company_country      char(2) NOT NULL CHECK (company_country ~ '^[A-Z]{2}$'),
  website              text CHECK (website ~ '^https?://' AND char_length(website) <= 300),
  import_licence       text CHECK (char_length(import_licence) <= 60),
  registration_doc_key text NOT NULL,
  licence_doc_key      text,
  status               text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','verified','rejected')),
  submitted_at         timestamptz NOT NULL DEFAULT now(),
  reviewed_by          uuid REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at          timestamptz,
  rejection_reason     text
);
CREATE INDEX buyer_verifications_queue_idx ON buyer_verifications (status, submitted_at);
