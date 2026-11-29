import { Controller, Get, Injectable, Module, Query } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { Matches } from "class-validator";
import Decimal from "decimal.js";
import { Public } from "../../common/auth/auth.common";
import { Sql } from "../../common/db/database.module";
import { AppError } from "../../common/http/problem";
import { Cache } from "../../common/redis/redis.module";

class RatesQuery { @Transform(({ value }) => String(value ?? "").toUpperCase()) @Matches(/^[A-Z]{3}$/) base: string }

/** A stored leg: USD per 1 unit of `code`, as the daily FX flow writes it. */
export interface UsdLeg { code: string; usdPer: string; date: string }

/**
 * Cross rates through USD: units of each currency per 1 `base`. Each rate is dated by its older leg, so a stale leg shows
 * as a stale rate. Currencies without a rate are left out rather than guessed (exported for tests).
 */
export function crossRates(base: string, legs: UsdLeg[]): { currency: string; rate: string; asOf: string }[] | null {
  const by = new Map(legs.map((l) => [l.code, l]));
  const usd = (c: string) => (c === "USD" ? { usdPer: "1", date: null as string | null } : by.get(c) ? { usdPer: by.get(c)!.usdPer, date: by.get(c)!.date } : null);
  const b = usd(base);
  if (!b) return null;
  const codes = ["USD", ...legs.map((l) => l.code)].filter((c, i, a) => c !== base && a.indexOf(c) === i);
  return codes.flatMap((c) => {
    const q = usd(c);
    if (!q || new Decimal(q.usdPer).lte(0)) return [];
    const dates = [b.date, q.date].filter((d): d is string => Boolean(d)).sort();
    return [{ currency: c, rate: new Decimal(b.usdPer).div(q.usdPer).toSignificantDigits(10).toString(), asOf: dates[0] ?? new Date().toISOString().slice(0, 10) }];
  });
}

@Injectable()
export class FxService {
  constructor(private readonly sql: Sql, private readonly cache: Cache) {}

  async rates(base: string) {
    return this.cache.wrap(`fx:rates:${base}`, 3600, async () => {
      const legs = await this.sql.many<{ code: string; usd_per: string; d: string }>(
        `SELECT DISTINCT ON (base) base AS code, rate::text AS usd_per, rate_date::text AS d FROM fx_rates WHERE quote = 'USD' ORDER BY base, rate_date DESC`);
      const out = crossRates(base, legs.map((l) => ({ code: l.code, usdPer: l.usd_per, date: l.d })));
      if (!out) throw AppError.notFound("fx_rate", `No exchange rate for ${base}`);
      return { base, source: "open.er-api.com (daily)", rates: out };
    });
  }
}

@ApiTags("prices")
@Controller("v1/fx")
export class FxController {
  constructor(private readonly fx: FxService) {}

  /** Indicative exchange rates for showing amounts in another currency. Charges are always made in the order currency. */
  @Public() @Get("rates") @ApiOperation({ operationId: "fx_rates" })
  rates(@Query() q: RatesQuery) { return this.fx.rates(q.base); }
}

@Module({ controllers: [FxController], providers: [FxService] })
export class FxModule {}
