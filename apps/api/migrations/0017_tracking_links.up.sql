-- Read-only tracking links: the buyer (or seller) can share an order's shipping progress with a freight agent or
-- customs broker who has no AgriPrice account. The page shows status, terms, goods and shipment only: no prices,
-- addresses, contact details or documents. Revoking clears the token; creating a new one replaces it.
ALTER TABLE orders
  ADD COLUMN tracking_token            text UNIQUE CHECK (tracking_token ~ '^[A-Za-z0-9_-]{20,64}$'),
  ADD COLUMN tracking_token_created_at timestamptz;
