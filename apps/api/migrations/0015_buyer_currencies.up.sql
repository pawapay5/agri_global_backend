-- Currencies overseas buyers commonly pay in. The daily FX flow stores a rate for every row here, so checkout can show
-- an indicative amount in the buyer's own currency. (Also listed in country-packs/_global/reference.yaml.)
INSERT INTO currencies (code, name, minor_units) VALUES
  ('CNY', 'Chinese Yuan', 2),
  ('INR', 'Indian Rupee', 2),
  ('JPY', 'Japanese Yen', 0),
  ('KRW', 'South Korean Won', 0),
  ('CAD', 'Canadian Dollar', 2),
  ('AUD', 'Australian Dollar', 2),
  ('CHF', 'Swiss Franc', 2),
  ('SEK', 'Swedish Krona', 2),
  ('NOK', 'Norwegian Krone', 2),
  ('DKK', 'Danish Krone', 2),
  ('PLN', 'Polish Zloty', 2),
  ('TRY', 'Turkish Lira', 2),
  ('SAR', 'Saudi Riyal', 2),
  ('QAR', 'Qatari Riyal', 2),
  ('EGP', 'Egyptian Pound', 2),
  ('MAD', 'Moroccan Dirham', 2),
  ('XAF', 'Central African CFA Franc', 0),
  ('SGD', 'Singapore Dollar', 2),
  ('MYR', 'Malaysian Ringgit', 2),
  ('BRL', 'Brazilian Real', 2),
  ('MXN', 'Mexican Peso', 2),
  ('ILS', 'Israeli New Shekel', 2)
ON CONFLICT (code) DO NOTHING;
