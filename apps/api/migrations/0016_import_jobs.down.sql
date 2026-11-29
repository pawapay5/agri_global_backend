DROP INDEX IF EXISTS price_import_batches_active_idx;
ALTER TABLE price_import_batches DROP COLUMN IF EXISTS failure, DROP COLUMN IF EXISTS finished_at, DROP COLUMN IF EXISTS started_at,
  DROP COLUMN IF EXISTS processed_rows, DROP COLUMN IF EXISTS status;
