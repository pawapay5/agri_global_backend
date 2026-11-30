import { Global, Inject, Injectable, Module, OnModuleDestroy } from "@nestjs/common";
import { JobsOptions, Queue } from "bullmq";
import Redis from "ioredis";
import { REDIS } from "../redis/redis.module";

/**
 * Queue names and job payloads shared with apps/workers.
 * Keep in sync with apps/workers/src/queues.ts (both import the same literal names).
 */
export const QUEUES = {
  notifications: "notifications",
  alerts: "alerts",
  prices: "prices",
  accounts: "accounts",
  commerce: "commerce",   // consumed by the API scheduler (RUN_SCHEDULERS=true): refunds, payouts, timeouts, reconciliation
  reports: "reports",
  messaging: "messaging",
} as const;

export interface DispatchNotificationJob {
  userId: string;
  category: "price_alert" | "market_update" | "weather" | "system" | "weekly_insight";
  templateKey: string;
  params: Record<string, string | number>;
  data?: Record<string, unknown>;
  /** Channels to try; in_app is always written. Empty = use the user's category preferences. */
  channels?: Array<"push" | "email" | "sms" | "whatsapp" | "in_app">;
  dedupeKey?: string;
}
export interface SendOtpJob { channel: "sms" | "email"; destination: string; code: string; purpose: string; locale: string }
export interface EvaluateSeriesJob { commodityId: string; marketId: string; priceType: string; bucket: string }
export interface RefreshAggregatesJob { from: string; to: string }

@Injectable()
export class QueueService implements OnModuleDestroy {
  private readonly queues = new Map<string, Queue>();
  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  private q(name: string) {
    let q = this.queues.get(name);
    if (!q) {
      q = new Queue(name, { connection: this.redis.duplicate(), defaultJobOptions: { attempts: 5, backoff: { type: "exponential", delay: 2000 }, removeOnComplete: 1000, removeOnFail: 5000 } });
      this.queues.set(name, q);
    }
    return q;
  }

  sendOtp(job: SendOtpJob) {
    // OTPs are time-critical: fewer retries, no dedupe beyond the OTP cooldown.
    return this.q(QUEUES.notifications).add("send-otp", job, { attempts: 3, backoff: { type: "fixed", delay: 1500 } });
  }
  dispatch(job: DispatchNotificationJob, opts?: JobsOptions) {
    return this.q(QUEUES.notifications).add("dispatch", job, { ...opts, jobId: job.dedupeKey ? safeJobId(`dispatch_${job.dedupeKey}`) : undefined });
  }
  evaluateSeries(job: EvaluateSeriesJob) {
    const id = `eval:${job.commodityId}:${job.marketId}:${job.priceType}:${job.bucket}`;
    return this.q(QUEUES.alerts).add("evaluate-series", job, { jobId: safeJobId(id) });
  }
  refreshAggregates(job: RefreshAggregatesJob) {
    return this.q(QUEUES.prices).add("refresh-aggregates", job);
  }
  /** Generic enqueue with an optional dedupe job id. */
  raw(queue: string, name: string, data: unknown, jobId?: string, opts?: JobsOptions) {
    return this.q(queue).add(name, data, { ...opts, jobId: jobId ? safeJobId(jobId) : undefined });
  }

  queue(name: string) { return this.q(name); }

  async onModuleDestroy() { await Promise.all([...this.queues.values()].map((q) => q.close())); }
}

@Global()
@Module({ providers: [QueueService], exports: [QueueService] })
export class QueueModule {}

/**
 * BullMQ rejects custom job ids that contain ':' (its key separator) or that look like integers. Dedupe keys are written
 * as "kind:id:…", so every id goes through here (exported for tests). Same key in, same id out, so dedupe still works.
 */
export function safeJobId(id: string): string {
  const s = id.replace(/:/g, "_");
  return /^\d+$/.test(s) ? `j_${s}` : s;
}
