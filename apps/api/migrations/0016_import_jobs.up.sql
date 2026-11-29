-- CSV price imports run as background jobs: a large file (tens of thousands of rows) takes minutes, longer than any
-- web request may stay open. The upload is validated and stored, then a worker processes it and records progress.
ALTER TABLE price_import_batches
  ADD COLUMN status          text NOT NULL DEFAULT 'done' CHECK (status IN ('queued','processing','done','failed')),
  ADD COLUMN processed_rows  int NOT NULL DEFAULT 0,
  ADD COLUMN started_at      timestamptz,
  ADD COLUMN finished_at     timestamptz,
  ADD COLUMN failure         text;
CREATE INDEX price_import_batches_active_idx ON price_import_batches (status, created_at) WHERE status IN ('queued','processing');
