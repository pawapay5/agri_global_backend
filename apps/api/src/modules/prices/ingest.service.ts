import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { Worker } from "bullmq";
import type Redis from "ioredis";
import { parse } from "csv-parse/sync";
import type { PoolClient } from "pg";
import type { AuthUser } from "../../common/auth/auth.common";
import { AuditService } from "../../common/audit/audit.service";
import { Sql } from "../../common/db/database.module";
import { AppError } from "../../common/http/problem";
import type { ClientMeta } from "../../common/http/request-context";
import { D } from "../../common/money/money.math";
import { MoneyService } from "../../common/money/money.service";
import { QueueService } from "../../common/queue/queues";
import { REDIS } from "../../common/redis/redis.module";
import { StorageService } from "../../common/storage/storage.service";
import { decideStatus, robustZ, Source, validateObservation } from "./price.logic";
import { requestRetrain } from "../forecasts/retrain-request";

export interface RawObservation {
  commodityId: string; varietyId?: string | null; marketId: string; priceType: string; amount: string; currency: string; unit: string;
  observedAt: Date; quality?: string | null; source: Source; sourceId?: string | null; sourceRef?: string | null; submittedBy?: string | null;
  importBatchId?: string | null; lat?: number; lng?: number; note?: string | null; idempotencyKey?: string | null;
}

export interface IngestResult { id: string; status: string; flags: string[]; outlierScore: number | null; duplicate: boolean }


@Injectable()
export class PriceIngestService {
  private readonly log = new Logger(PriceIngestService.name);
  constructor(private readonly sql: Sql, private readonly money: MoneyService, private readonly queue: QueueService, private readonly audit: AuditService,
    private readonly storage: StorageService) {}

  async ingest(o: RawObservation, db?: PoolClient, opts: { enqueue?: boolean; lookups?: IngestLookups } = {}): Promise<IngestResult> {
    const q = <T extends object>(text: string, v: unknown[]) => (db ? db.query<T & import("pg").QueryResultRow>(text, v).then((r) => r.rows) : this.sql.many<T & import("pg").QueryResultRow>(text, v));
    // Reference lookups (market, commodity, FX for a day, source trust) give the same answer for every row of an import,
    // so a batch passes a shared cache and each is fetched once rather than once per row.
    const memo = <T>(key: string, fn: () => Promise<T>): Promise<T> => {
      const m = opts.lookups;
      if (!m) return fn();
      let p = m.get(key) as Promise<T> | undefined;
      if (!p) { p = fn(); m.set(key, p); p.catch(() => m.delete(key)); }
      return p;
    };

    const hard = validateObservation({ amount: Number(o.amount), observedAt: o.observedAt });
    if (!hard.ok) throw AppError.unprocessable(`invalid_${hard.field}`, hard.message!);

    const [market] = await memo(`market:${o.marketId}`, () => q<{ country_iso2: string; region_id: string | null; currency: string }>(
      `SELECT m.country_iso2, m.region_id, c.currency FROM markets m JOIN countries c ON c.iso2 = m.country_iso2 WHERE m.id = $1 AND m.active`, [o.marketId]));
    if (!market) throw AppError.unprocessable("market_unknown", "Market not found or inactive");
    const [commodity] = await memo(`commodity:${o.commodityId}`, () => q<{ id: string }>(`SELECT id FROM commodities WHERE id = $1 AND active`, [o.commodityId]));
    if (!commodity) throw AppError.unprocessable("commodity_unknown", "Commodity not found");
    if (o.varietyId) {
      const [v] = await memo(`variety:${o.varietyId}:${o.commodityId}`, () => q(`SELECT 1 FROM varieties WHERE id = $1 AND commodity_id = $2`, [o.varietyId, o.commodityId]));
      if (!v) throw AppError.unprocessable("variety_unknown", "Variety does not belong to commodity");
    }
    const day = o.observedAt.toISOString().slice(0, 10);
    const fxNearest = (cur: string) => memo(`fx:${cur}:${day}`, () => this.money.rateNearest(cur, "USD", o.observedAt));

    // Normalise. Prices observed in a foreign currency are converted to local through USD.
    const kgPerUnit = await this.money.kgPerUnit(o.commodityId, o.unit, market.country_iso2);
    const perKgObserved = D(o.amount).div(kgPerUnit);
    // The local price is what charts and forecasts use; the USD copy needs a rate. Historical rows older than the FX
    // history use the nearest later rate, flagged so the USD figure is known to be approximate.
    const fxFlags: string[] = [];
    const localToUsd = await fxNearest(market.currency);
    if (!localToUsd) throw AppError.unprocessable("fx_missing", fxMissing(market.currency));
    if (localToUsd.approximate) fxFlags.push("fx_nearest_rate");
    let perKgLocal = perKgObserved;
    if (o.currency !== market.currency) {
      const obsToUsd = o.currency === "USD" ? { rate: "1", approximate: false } : await fxNearest(o.currency);
      if (!obsToUsd) throw AppError.unprocessable("fx_missing", fxMissing(o.currency));
      if (obsToUsd.approximate && !fxFlags.length) fxFlags.push("fx_nearest_rate");
      perKgLocal = perKgObserved.mul(obsToUsd.rate).div(localToUsd.rate);
    }
    const perKgUsd = perKgLocal.mul(localToUsd.rate);

    const [refRow] = await q<{ region_vals: string[] | null; country_vals: string[] | null; corroborating: number }>(
      `SELECT
         (SELECT array_agg(price_per_kg_local) FROM (SELECT price_per_kg_local FROM price_observations
            WHERE commodity_id = $1 AND price_type = $2 AND status = 'approved' AND region_id IS NOT DISTINCT FROM $3
              AND observed_at BETWEEN $5::timestamptz - interval '90 days' AND $5::timestamptz ORDER BY observed_at DESC LIMIT 200) a) AS region_vals,
         (SELECT array_agg(price_per_kg_local) FROM (SELECT price_per_kg_local FROM price_observations
            WHERE commodity_id = $1 AND price_type = $2 AND status = 'approved' AND country_iso2 = $4
              AND observed_at BETWEEN $5::timestamptz - interval '90 days' AND $5::timestamptz ORDER BY observed_at DESC LIMIT 400) b) AS country_vals,
         (SELECT count(*)::int FROM price_observations
            WHERE commodity_id = $1 AND price_type = $2 AND market_id = $6 AND status IN ('approved','pending')
              AND observed_at BETWEEN $5::timestamptz - interval '2 days' AND $5::timestamptz + interval '2 days'
              AND abs(price_per_kg_local - $7::numeric) <= 0.15 * $7::numeric
              AND submitted_by IS DISTINCT FROM $8) AS corroborating`,
      [o.commodityId, o.priceType, market.region_id, market.country_iso2, o.observedAt, o.marketId, perKgLocal.toString(), o.submittedBy ?? null]);
    const regionVals = (refRow?.region_vals ?? []).map(Number);
    const reference = regionVals.length >= 8 ? regionVals : (refRow?.country_vals ?? []).map(Number);
    const z = robustZ(perKgLocal.toNumber(), reference);

    let trust = 1;
    if (o.sourceId) trust = Number((await memo(`source:${o.sourceId}`, () => q<{ trust_weight: string }>(`SELECT trust_weight FROM data_sources WHERE id = $1`, [o.sourceId])))[0]?.trust_weight ?? 1);
    const decision = decideStatus(o.source, z, { corroborated: (refRow?.corroborating ?? 0) > 0, sourceTrust: trust });
    const zStored = z === null ? null : Number.isFinite(z) ? Math.round(z * 1000) / 1000 : Math.sign(z) * 99;

    const inserted = await q<{ id: string; status: string; flags: string[]; outlier_score: number | null; inserted: boolean }>(
      `INSERT INTO price_observations (
         observed_at, commodity_id, variety_id, market_id, country_iso2, region_id, price_type, amount, currency, unit_code, kg_per_unit,
         price_per_kg_local, price_per_kg_usd, fx_rate_id, quality, source, source_id, source_ref, submitted_by, import_batch_id,
         status, outlier_score, flags, location, note, idempotency_key)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,
               CASE WHEN $24::float8 IS NULL THEN NULL ELSE ST_SetSRID(ST_MakePoint($25, $24), 4326)::geography END, $26, $27)
       ON CONFLICT DO NOTHING
       RETURNING id, status, flags, outlier_score, true AS inserted`,
      [o.observedAt, o.commodityId, o.varietyId ?? null, o.marketId, market.country_iso2, market.region_id, o.priceType, o.amount, o.currency, o.unit,
        kgPerUnit, perKgLocal.toDecimalPlaces(6).toString(), perKgUsd.toDecimalPlaces(6).toString(), localToUsd.id, o.quality ?? null, o.source,
        o.sourceId ?? null, o.sourceRef ?? null, o.submittedBy ?? null, o.importBatchId ?? null, decision.status, zStored, [...decision.flags, ...fxFlags],
        o.lat ?? null, o.lng ?? null, o.note ?? null, o.idempotencyKey ?? null]);

    if (!inserted.length) {
      // Idempotent replay (same source_ref or Idempotency-Key): return the original row.
      const [existing] = await q<{ id: string; status: string; flags: string[]; outlier_score: number | null }>(
        `SELECT id, status, flags, outlier_score FROM price_observations
         WHERE observed_at = $1 AND ((source_id = $2 AND source_ref = $3) OR (submitted_by = $4 AND idempotency_key = $5)) LIMIT 1`,
        [o.observedAt, o.sourceId ?? null, o.sourceRef ?? null, o.submittedBy ?? null, o.idempotencyKey ?? null]);
      if (!existing) throw AppError.conflict("duplicate_observation");
      return { id: existing.id, status: existing.status, flags: existing.flags, outlierScore: existing.outlier_score, duplicate: true };
    }
    const row = inserted[0]!;
    if (row.status === "approved" && opts.enqueue !== false) await this.onApproved(o.commodityId, o.marketId, o.priceType, o.observedAt);
    return { id: row.id, status: row.status, flags: row.flags, outlierScore: row.outlier_score, duplicate: false };
  }

  /** Alerts are evaluated against the refreshed daily aggregate for that bucket. */
  async onApproved(commodityId: string, marketId: string, priceType: string, observedAt: Date) {
    const bucket = observedAt.toISOString().slice(0, 10);
    await this.queue.evaluateSeries({ commodityId, marketId, priceType, bucket }).catch((err) => this.log.error({ err }, "enqueue evaluate failed"));
  }

  // ── CSV import ──
  static readonly CSV_COLUMNS = ["observed_at", "market_code", "commodity_code", "price_type", "amount", "currency", "unit"] as const;

  /** Parses and checks a CSV upload's shape (exported logic, used before queuing and again by the worker). */
  private parseCsv(file: Buffer): Record<string, string>[] {
    let rows: Record<string, string>[];
    try {
      rows = parse(file, { columns: (h: string[]) => h.map((c) => c.trim().toLowerCase()), skip_empty_lines: true, trim: true, bom: true, relax_column_count: false });
    } catch (e) {
      throw AppError.unprocessable("csv_invalid", (e as Error).message);
    }
    if (rows.length > 50_000) throw AppError.unprocessable("csv_too_large", "Split files larger than 50,000 rows");
    if (!rows.length) throw AppError.unprocessable("csv_empty", "The file has no rows");
    const missing = PriceIngestService.CSV_COLUMNS.filter((c) => !(c in rows[0]!));
    if (missing.length) throw AppError.unprocessable("csv_columns_missing", `Missing columns: ${missing.join(", ")}`);
    return rows;
  }

  /**
   * Accepts a CSV import and queues it. Large files take minutes, so the rows are processed by a background worker
   * (see runImport); the caller polls the batch for progress. Problems with the file itself are reported straight away.
   */
  async importCsv(file: Buffer, filename: string, country: string, sourceId: string | undefined, dryRun: boolean, user: AuthUser, client: ClientMeta) {
    if (user.role === "org_admin" || user.role === "enumerator") {
      if (user.country !== country) throw AppError.forbidden("country_scope", "You can only import prices for your own country");
    }
    const rows = this.parseCsv(file);
    const batch = await this.sql.one<{ id: string }>(
      `INSERT INTO price_import_batches (country_iso2, source_id, uploaded_by, filename, dry_run, total_rows, status) VALUES ($1,$2,$3,$4,$5,$6,'queued') RETURNING id`,
      [country, sourceId ?? null, user.id, filename.slice(0, 255), dryRun, rows.length]);
    const key = `imports/${batch!.id}.csv`;
    await this.storage.put(this.storage.cfg.s3.reportsBucket, key, file, "text/csv");
    await this.sql.exec(`UPDATE price_import_batches SET object_key = $2 WHERE id = $1`, [batch!.id, key]);
    await this.queue.raw(IMPORT_QUEUE, "csv", { batchId: batch!.id }, `import_${batch!.id}`, { attempts: 2, backoff: { type: "fixed", delay: 30_000 }, removeOnComplete: 100, removeOnFail: 100 });
    await this.audit.record({ actorId: user.id, action: "price.import.queued", entity: "price_import_batch", entityId: batch!.id, data: { total: rows.length, dryRun } }, client);
    return this.batch(user, batch!.id);
  }

  /** Progress and result of an import, for the person who uploaded it and admins (org admins: their country). */
  async batch(user: AuthUser, id: string) {
    const b = await this.sql.one<{ id: string; uploaded_by: string | null; country_iso2: string; dry_run: boolean; total_rows: number; processed_rows: number; accepted: number;
      flagged: number; rejected: number; errors: { row: number; field?: string; message: string }[]; status: string; failure: string | null; created_at: Date; finished_at: Date | null }>(
      `SELECT * FROM price_import_batches WHERE id = $1`, [id]);
    const allowed = b && (b.uploaded_by === user.id || user.role === "admin" || (user.role === "org_admin" && user.country === b.country_iso2));
    if (!b || !allowed) throw AppError.notFound("import");
    return {
      batchId: b.id, status: b.status, dryRun: b.dry_run, totalRows: b.total_rows, processedRows: b.processed_rows, accepted: b.accepted, flagged: b.flagged, rejected: b.rejected,
      errors: b.errors ?? [], failure: b.failure, createdAt: b.created_at.toISOString(), finishedAt: b.finished_at?.toISOString() ?? null,
    };
  }

  /** Background worker: processes a queued import row by row, saving progress so the screen can show it. */
  async runImport(batchId: string) {
    const b = await this.sql.one<{ id: string; country_iso2: string; source_id: string | null; uploaded_by: string | null; dry_run: boolean; object_key: string | null; status: string; role: string | null }>(
      `SELECT b.*, u.role FROM price_import_batches b LEFT JOIN users u ON u.id = b.uploaded_by WHERE b.id = $1`, [batchId]);
    if (!b || b.status === "done" || !b.object_key) return;
    await this.sql.exec(`UPDATE price_import_batches SET status = 'processing', started_at = now(), processed_rows = 0, failure = NULL WHERE id = $1`, [batchId]);
    try {
      const rows = this.parseCsv(await this.storage.get(this.storage.cfg.s3.reportsBucket, b.object_key));
      const country = b.country_iso2, sourceId = b.source_id ?? undefined, dryRun = b.dry_run;
      // No exchange rate at all for the market currency: every row would fail the same way, so stop with one message.
      const fx = await this.sql.one<{ currency: string; has: boolean }>(
        `SELECT c.currency, EXISTS (SELECT 1 FROM fx_rates f WHERE f.base = c.currency AND f.quote = 'USD') AS has FROM countries c WHERE c.iso2 = $1`, [country]);
      if (fx && !fx.has && fx.currency !== "USD") throw AppError.unprocessable("fx_missing", fxMissing(fx.currency));
      const markets = new Map((await this.sql.many<{ code: string; id: string }>(`SELECT code, id FROM markets WHERE country_iso2 = $1`, [country])).map((r) => [r.code, r.id]));
      const commodities = new Map((await this.sql.many<{ code: string; id: string }>(`SELECT code, id FROM commodities`)).map((r) => [r.code, r.id]));
      const varieties = new Map((await this.sql.many<{ k: string; id: string }>(`SELECT commodity_id || ':' || code AS k, id FROM varieties`)).map((r) => [r.k, r.id]));
      const errors: { row: number; field?: string; message: string }[] = [];
      let accepted = 0, flagged = 0, rejected = 0;
      const source: Source = b.role === "enumerator" ? "enumerator" : "admin_csv";
      const save = (processed: number) => this.sql.exec(
        `UPDATE price_import_batches SET processed_rows = $2, accepted = $3, flagged = $4, rejected = $5, errors = $6 WHERE id = $1`,
        [batchId, processed, accepted, flagged, rejected, JSON.stringify(errors)]);

      const lookups: IngestLookups = new Map();

      const processRow = async (r: Record<string, string>, i: number) => {
        const rowNo = i + 2; // header is line 1
        const marketId = markets.get(r.market_code!); const commodityId = commodities.get(r.commodity_code!);
        const observedAt = new Date(r.observed_at!);
        const fail = (field: string, message: string) => { rejected++; errors.push({ row: rowNo, field, message }); };
        if (!marketId) return fail("market_code", `Unknown market '${r.market_code}'`);
        if (!commodityId) return fail("commodity_code", `Unknown commodity '${r.commodity_code}'`);
        if (Number.isNaN(observedAt.getTime())) return fail("observed_at", "Invalid date");
        if (!["retail", "wholesale", "farm_gate"].includes(r.price_type!)) return fail("price_type", "Must be retail, wholesale or farm_gate");
        if (!/^\d+(\.\d+)?$/.test(r.amount ?? "")) return fail("amount", "Must be a positive decimal");
        const varietyId = r.variety_code ? varieties.get(`${commodityId}:${r.variety_code}`) : undefined;
        if (r.variety_code && !varietyId) return fail("variety_code", `Unknown variety '${r.variety_code}'`);

        try {
          const obs: RawObservation = {
            commodityId, marketId, varietyId, priceType: r.price_type!, amount: r.amount!, currency: r.currency!.toUpperCase(), unit: r.unit!,
            observedAt, quality: r.quality || null, source, sourceId: sourceId ?? null, sourceRef: r.source_ref || `${batchId}:${rowNo}`,
            submittedBy: b.uploaded_by, importBatchId: batchId,
          };
          let res: IngestResult | undefined;
          if (dryRun) {
            // Runs the real insert (so database checks apply), then rolls it back.
            await this.sql.tx(async (c) => { res = await this.ingest(obs, c, { enqueue: false, lookups }); throw new DryRunRollback(); })
              .catch((e) => { if (!(e instanceof DryRunRollback)) throw e; });
          } else {
            res = await this.ingest(obs, undefined, { lookups });
          }
          if (res?.status === "flagged" || res?.status === "pending") flagged++; else accepted++;
        } catch (e) {
          fail("row", e instanceof AppError ? e.detail ?? e.code : "Unexpected error");
          if (!(e instanceof AppError)) this.log.error({ err: e, row: rowNo }, "csv row failed");
        }
      };

      // Rows run a few at a time (the API keeps the rest of its connection pool); progress is saved after each block.
      for (let start = 0; start < rows.length; start += IMPORT_PROGRESS_EVERY) {
        const block = rows.slice(start, start + IMPORT_PROGRESS_EVERY);
        let next = 0;
        await Promise.all(Array.from({ length: Math.min(IMPORT_CONCURRENCY, block.length) }, async () => {
          while (next < block.length) { const j = next++; await processRow(block[j]!, start + j); }
        }));
        errors.sort((x, y) => x.row - y.row);
        if (errors.length > 500) errors.length = 500;
        if (start + block.length < rows.length) await save(start + block.length);
      }

      await save(rows.length);
      await this.sql.exec(`UPDATE price_import_batches SET status = 'done', finished_at = now() WHERE id = $1`, [batchId]);
      if (!dryRun && accepted + flagged > 0) {
        const dates = rows.map((r) => new Date(r.observed_at!)).filter((d) => !Number.isNaN(d.getTime()));
        const from = new Date(Math.min(...dates.map(Number))), to = new Date(Math.max(...dates.map(Number)) + 86_400_000);
        // Backfills older than the CAGG refresh window need an explicit refresh.
        await this.queue.refreshAggregates({ from: from.toISOString(), to: to.toISOString() });
      }
      // New approved history: forecasts are retrained shortly, not only at the nightly run.
      if (!dryRun && accepted > 0) await requestRetrain(this.sql, [country], `import ${batchId}`, (err) => this.log.error({ err }, "retrain request failed"));
      if (dryRun) await this.storage.remove(this.storage.cfg.s3.reportsBucket, b.object_key).catch(() => undefined);
      await this.audit.record({ actorId: b.uploaded_by, action: "price.import", entity: "price_import_batch", entityId: batchId, data: { total: rows.length, accepted, flagged, rejected, dryRun } });
    } catch (e) {
      const msg = e instanceof AppError ? e.detail ?? e.code : "The import stopped unexpectedly. Try again.";
      this.log.error({ err: (e as Error).message, batchId }, "csv import failed");
      await this.sql.exec(`UPDATE price_import_batches SET status = 'failed', failure = $2, finished_at = now() WHERE id = $1`, [batchId, msg.slice(0, 500)]);
      throw e;
    }
  }
}

export const IMPORT_QUEUE = "imports";
/** How often (in rows) a running import saves its progress. */
export const IMPORT_PROGRESS_EVERY = 250;
/** Rows processed at once by an import (each holds one database connection; the pool has 20). */
export const IMPORT_CONCURRENCY = 6;
/** Per-import cache of reference lookups, shared by every row of the batch. */
export type IngestLookups = Map<string, Promise<unknown>>;

/** Runs queued CSV imports on the scheduler deployment (RUN_SCHEDULERS=true), one at a time. */
@Injectable()
export class PriceImportWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger("price-import-worker");
  private worker?: Worker;
  constructor(private readonly ingest: PriceIngestService, @Inject(REDIS) private readonly redis: Redis) {}

  onApplicationBootstrap() {
    if (process.env.RUN_SCHEDULERS !== "true") return;
    this.worker = new Worker(IMPORT_QUEUE, async (job) => (job.name === "csv" ? this.ingest.runImport(job.data.batchId) : undefined), { connection: this.redis.duplicate(), concurrency: 1 });
    this.worker.on("failed", (j, e) => this.log.error({ id: j?.id, err: e.message }, "import job failed"));
  }

  async onModuleDestroy() { await this.worker?.close(); }
}

class DryRunRollback extends Error {}

/** Shown when no exchange rate exists at all for a currency (exported for tests). */
export const fxMissing = (currency: string) =>
  `No exchange rate for ${currency} has been loaded yet. Run the daily FX job (pipelines: fx-daily) once, then try again.`;
