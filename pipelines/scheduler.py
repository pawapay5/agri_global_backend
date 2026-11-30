"""Long-running scheduler for the `pipelines` service on Coolify (no Prefect server needed: flows run in-process).

Runs nightly_all() every day at PIPELINES_DAILY_AT (UTC, default 01:30; Ghana is UTC+0). The nightly flow itself
pulls FX every day, WFP prices on Mondays and weather on the 2nd of the month, then cleans, refreshes aggregates
and asks the ml service to retrain.

Between nightly runs it checks every minute for retrain requests (written by the API after a real CSV import or an
"approve all"), and once a request has been quiet for PIPELINES_RETRAIN_QUIET_MINUTES (default 10) it refreshes the
price history and retrains that country, so new data reaches the forecasts without waiting for the night.

On start it also runs a full pass (WFP + weather + all-history aggregates + training) when the database has no
WFP prices yet, so a fresh deployment fills itself. PIPELINES_RUN_ON_START=true forces a full pass on every start;
=false never runs on start.
"""

from __future__ import annotations

import logging
import os
import time
from datetime import datetime, timedelta, timezone

log = logging.getLogger("pipelines.scheduler")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


def next_run(now: datetime, at: str) -> datetime:
    """Next occurrence of HH:MM (UTC) strictly after `now` (exported for tests)."""
    hh, mm = (int(x) for x in at.split(":"))
    candidate = now.replace(hour=hh, minute=mm, second=0, microsecond=0)
    return candidate if candidate > now else candidate + timedelta(days=1)


def needs_backfill() -> bool:
    from flows.common import db
    with db() as conn, conn.cursor() as cur:
        cur.execute("""SELECT count(*) FROM price_observations o JOIN data_sources s ON s.id = o.source_id
                       WHERE s.code LIKE 'wfp_hdx_%%'""")
        return int(cur.fetchone()[0]) == 0


def run(full: bool) -> None:
    from flows.nightly import nightly_all
    started = time.monotonic()
    try:
        result = nightly_all(full=full)
        log.info("nightly%s finished in %.0fs: %s", " (full)" if full else "", time.monotonic() - started, result)
    except Exception:  # keep the scheduler alive; the failure is also recorded in pipeline_runs
        log.exception("nightly run failed")


POLL_SECONDS = 60
RETRAIN_QUIET_MINUTES = int(os.environ.get("PIPELINES_RETRAIN_QUIET_MINUTES", "10"))


def retrain_pass(connect, retrain, quiet_minutes: int = RETRAIN_QUIET_MINUTES) -> list[str]:
    """Runs the retrains the API asked for (forecast_retrain_requests) once each has been quiet for `quiet_minutes`,
    so several uploads in a row lead to one retrain. Only the request that was served is cleared: one made while
    training stays for the next pass. A failed retrain is cleared too (no retry every minute); the nightly run
    retrains anyway. Exported for tests: `connect` opens a DB connection, `retrain(country)` runs the flow."""
    with connect() as conn, conn.cursor() as cur:
        cur.execute("""SELECT country_iso2, requested_at FROM forecast_retrain_requests
                       WHERE requested_at <= now() - make_interval(mins => %s) ORDER BY requested_at""", (quiet_minutes,))
        due = cur.fetchall()
    done = []
    for country, requested_at in due:
        try:
            log.info("retraining %s (requested %s)", country, requested_at.isoformat(timespec="minutes"))
            log.info("%s retrain finished: %s", country, retrain(country))
            done.append(country)
        except Exception:
            log.exception("%s retrain failed; the nightly run will retry", country)
        finally:
            with connect() as conn, conn.cursor() as cur:
                cur.execute("DELETE FROM forecast_retrain_requests WHERE country_iso2 = %s AND requested_at = %s", (country, requested_at))
                conn.commit()
    return done


def clear_requests_before(connect, started: datetime) -> None:
    """The nightly run retrains every country, so requests made before it started are already served."""
    with connect() as conn, conn.cursor() as cur:
        cur.execute("DELETE FROM forecast_retrain_requests WHERE requested_at <= %s", (started,))
        conn.commit()


def _poll_retrains() -> None:
    from flows.common import db
    from flows.nightly import retrain_country
    try:
        retrain_pass(db, retrain_country)
    except Exception as e:  # e.g. the migration isn't applied yet: keep the nightly schedule running
        log.warning("retrain check skipped: %s", e)


def main() -> None:
    at = os.environ.get("PIPELINES_DAILY_AT", "01:30")
    on_start = os.environ.get("PIPELINES_RUN_ON_START", "auto").strip().lower()
    if on_start in ("1", "true", "yes"):
        run(full=True)
    elif on_start == "auto":
        try:
            if needs_backfill():
                log.info("no WFP prices yet: running a full backfill now")
                run(full=True)
        except Exception:
            log.exception("start-up check failed; waiting for the daily run")
    due = next_run(datetime.now(timezone.utc), at)
    log.info("next nightly run at %s UTC; checking for retrain requests every %ss", due.isoformat(timespec="minutes"), POLL_SECONDS)
    while True:
        now = datetime.now(timezone.utc)
        if now >= due:
            run(full=False)
            try:
                from flows.common import db
                clear_requests_before(db, now)
            except Exception as e:
                log.warning("could not clear retrain requests: %s", e)
            due = next_run(datetime.now(timezone.utc), at)
            log.info("next nightly run at %s UTC", due.isoformat(timespec="minutes"))
            continue
        _poll_retrains()
        time.sleep(max(1.0, min(POLL_SECONDS, (due - datetime.now(timezone.utc)).total_seconds())))


if __name__ == "__main__":
    main()
