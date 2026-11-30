-- Automatic retraining: a real CSV import, or approving many prices at once, asks for the country's forecasts to be
-- retrained. The pipelines scheduler picks a request up once it has been quiet for a few minutes (so several
-- uploads in a row lead to one retrain), refreshes the price history and retrains. One row per country: a new
-- request just moves requested_at forward.
CREATE TABLE forecast_retrain_requests (
  country_iso2 char(2) PRIMARY KEY REFERENCES countries(iso2) ON DELETE CASCADE,
  requested_at timestamptz NOT NULL DEFAULT now(),
  reason       text NOT NULL
);
