import type { Sql } from "../../common/db/database.module";

/**
 * Asks for a country's forecasts to be retrained soon (the pipelines scheduler runs it after a quiet period, so
 * several uploads in a row lead to one retrain). Never fails the caller: the nightly run retrains anyway.
 */
export async function requestRetrain(sql: Sql, countries: Iterable<string>, reason: string, onError?: (e: unknown) => void): Promise<void> {
  for (const country of new Set(countries)) {
    try {
      await sql.exec(
        `INSERT INTO forecast_retrain_requests (country_iso2, reason) VALUES ($1, $2)
         ON CONFLICT (country_iso2) DO UPDATE SET requested_at = now(), reason = EXCLUDED.reason`, [country, reason.slice(0, 200)]);
    } catch (e) {
      onError?.(e);
    }
  }
}
