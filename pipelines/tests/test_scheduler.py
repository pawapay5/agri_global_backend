from datetime import datetime, timezone

from scheduler import clear_requests_before, next_run, retrain_pass


def test_next_run_later_today():
    now = datetime(2026, 11, 26, 0, 10, tzinfo=timezone.utc)
    assert next_run(now, "01:30") == datetime(2026, 11, 26, 1, 30, tzinfo=timezone.utc)


def test_next_run_rolls_to_tomorrow_when_passed_or_exact():
    assert next_run(datetime(2026, 11, 26, 9, 0, tzinfo=timezone.utc), "01:30") == datetime(2026, 11, 27, 1, 30, tzinfo=timezone.utc)
    assert next_run(datetime(2026, 11, 26, 1, 30, tzinfo=timezone.utc), "01:30") == datetime(2026, 11, 27, 1, 30, tzinfo=timezone.utc)


class FakeDb:
    """Minimal stand-in for psycopg: answers the 'due requests' query and records deletes."""

    def __init__(self, due):
        self.due, self.deleted, self.queries = due, [], []

    def __call__(self):
        return self

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def cursor(self):
        return self

    def execute(self, sql, params=()):
        self.queries.append((sql, params))
        if sql.lstrip().startswith("DELETE"):
            self.deleted.append(params)

    def fetchall(self):
        return self.due

    def commit(self):
        pass


def test_retrain_pass_waits_for_the_quiet_period_and_retrains_each_due_country():
    at = datetime(2026, 11, 30, 15, 0, tzinfo=timezone.utc)
    db = FakeDb([("GH", at), ("NG", at)])
    ran = []
    assert retrain_pass(db, lambda c: ran.append(c) or {"promoted": True}, quiet_minutes=10) == ["GH", "NG"]
    assert ran == ["GH", "NG"]
    sql, params = db.queries[0]
    assert "now() - make_interval(mins => %s)" in sql and params == (10,)
    # Only the request that was served is cleared: a newer one (made during training) has a later requested_at.
    assert db.deleted == [("GH", at), ("NG", at)]


def test_a_failed_retrain_is_cleared_and_does_not_stop_the_others():
    at = datetime(2026, 11, 30, 15, 0, tzinfo=timezone.utc)
    db = FakeDb([("GH", at), ("NG", at)])

    def retrain(c):
        if c == "GH":
            raise RuntimeError("ml service down")
        return {}

    assert retrain_pass(db, retrain) == ["NG"]
    assert db.deleted == [("GH", at), ("NG", at)]


def test_nothing_due_means_no_training():
    db = FakeDb([])
    assert retrain_pass(db, lambda c: (_ for _ in ()).throw(AssertionError("should not train"))) == []
    assert db.deleted == []


def test_the_nightly_run_clears_requests_it_already_covered():
    db = FakeDb([])
    started = datetime(2026, 12, 1, 1, 30, tzinfo=timezone.utc)
    clear_requests_before(db, started)
    assert db.deleted == [(started,)]
