"""Durable monitoring: requests only touch memory; one thread per process writes the summary every minute.

Nothing here stores bodies, parameters, names or exception messages, only routes, counts and code locations.
shortcut: assumes one API process; with several workers the heartbeat row is shared and CPU numbers are the last writer's.
"""
from collections import deque
from datetime import datetime, timedelta, timezone
import hashlib
import logging
import os
from pathlib import Path
import shutil
from threading import Event, Lock, Thread
from time import perf_counter
import traceback

from sqlalchemy import delete, text
from sqlalchemy.dialects import postgresql, sqlite

from app.db.models.monitoring import AiUsage, ErrorGroup, RequestStat, SystemEvent, SystemSample
from app.observability.logging import safe_dimensions

BUCKETS_MS = (100, 300, 1000, 3000)
SLOW_MS = 2000
RETENTION = {RequestStat.hour: 90, SystemSample.minute: 30, SystemEvent.occurred_at: 14, ErrorGroup.last_seen_at: 90}
_MAX_KEYS = 2000
_logger = logging.getLogger("evogym.api.monitor")


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _meminfo_percent() -> float | None:
    try:
        rows = dict(line.split(":", 1) for line in Path("/proc/meminfo").read_text().splitlines())
        total, available = (int(rows[key].split()[0]) for key in ("MemTotal", "MemAvailable"))
        return round(100 * (total - available) / total, 1)
    except (OSError, KeyError, ValueError):
        return None  # Not Linux (local development).


def _process_memory_mb() -> float | None:
    try:
        pages = int(Path("/proc/self/statm").read_text().split()[1])
        return round(pages * os.sysconf("SC_PAGE_SIZE") / 1_048_576, 1)
    except (OSError, ValueError, AttributeError):
        return None


def _load_percent() -> float | None:
    try:
        return round(100 * os.getloadavg()[0] / (os.cpu_count() or 1), 1)
    except (OSError, AttributeError):
        return None


def trace_locations(exc: BaseException) -> str:
    """File, line and function of each frame. The message and values are left out: they can hold personal data."""
    frames = traceback.extract_tb(exc.__traceback__)[-12:]
    return "\n".join(f"{'/'.join(Path(frame.filename).parts[-3:])}:{frame.lineno} {frame.name}" for frame in frames)


_MAX_REJECTED = 200


class Monitor:
    def __init__(self, *, clock=utc_now) -> None:
        self._clock = clock
        self._lock = Lock()
        self._requests: dict[tuple, list[float]] = {}
        self._ai: dict[tuple, list[int]] = {}
        self._errors: dict[str, dict] = {}
        self._events: deque[dict] = deque(maxlen=1000)
        self._stop = Event()
        self._thread: Thread | None = None

    def request(self, method: object, route: object, status: int, duration_ms: float, request_id: str) -> None:
        name, path, status_class = safe_dimensions(method, route, status)
        if path.startswith("/health"):
            return
        now = self._clock()
        key = (now.replace(minute=0, second=0, microsecond=0), name, path, status_class)
        with self._lock:
            if key not in self._requests and len(self._requests) >= _MAX_KEYS:
                return
            point = self._requests.setdefault(key, [0, 0.0, 0.0, 0, 0, 0, 0])
            point[0] += 1
            point[1] += duration_ms
            point[2] = max(point[2], duration_ms)
            for index, limit in enumerate(BUCKETS_MS):
                point[3 + index] += duration_ms <= limit
            # 401/404 are routine (expired session, no open shift); only refused or broken work is worth a line.
            kind = "failed" if status >= 500 else "rejected" if status in {403, 409, 413, 415, 422, 429} \
                else "slow" if duration_ms > SLOW_MS else None
            if kind == "rejected" and sum(event["kind"] == kind for event in self._events) >= _MAX_REJECTED:
                return  # anybody can cause these: keep room for real failures
            if kind:
                self._events.append({"occurred_at": now, "level": "error" if status >= 500 else "warning", "kind": kind,
                                     "method": name, "route": path, "status": status,
                                     "duration_ms": round(duration_ms, 1), "request_id": request_id})

    def event(self, kind: str, level: str = "info") -> None:
        with self._lock:
            self._events.append({"occurred_at": self._clock(), "level": level, "kind": kind})

    def error(self, source: str, kind: str, location: str, trace: str, request_id: str | None = None) -> None:
        # PostgreSQL text refuses NUL and lone surrogates; one such row would block every later flush.
        kind, location, trace = (value.replace("\0", "").encode("utf-8", "replace").decode()[:limit]
                                 for value, limit in ((kind, 160), (location, 200), (trace, 4000)))
        fingerprint = hashlib.sha256("\0".join((source, kind, location, trace)).encode()).hexdigest()
        now = self._clock()
        with self._lock:
            row = self._errors.get(fingerprint)
            if row is None:
                if len(self._errors) >= 200:
                    return
                row = self._errors[fingerprint] = {
                    "fingerprint": fingerprint, "source": source, "kind": kind, "location": location, "trace": trace,
                    "occurrences": 0, "first_seen_at": now, "last_seen_at": now, "last_request_id": None}
            row["occurrences"] += 1
            row["last_seen_at"] = now
            row["last_request_id"] = request_id

    def exception(self, exc: BaseException, method: object, route: object, request_id: str) -> None:
        name, path, _ = safe_dimensions(method, route, 500)
        cause = getattr(exc, "orig", None)
        kind = type(exc).__name__ + (f" ({type(cause).__name__})" if cause is not None else "")
        self.error("api", kind, f"{name} {path}", trace_locations(exc), request_id)

    def ai(self, model: str, *, ok: bool, usage: object = None) -> None:
        tokens = usage if isinstance(usage, dict) else {}
        key = (self._clock().replace(hour=0, minute=0, second=0, microsecond=0), model[:80])
        with self._lock:
            row = self._ai.setdefault(key, [0, 0, 0, 0])
            row[0] += 1
            row[1] += not ok
            for index, name in ((2, "prompt_tokens"), (3, "completion_tokens")):
                value = tokens.get(name)
                row[index] += value if isinstance(value, int) and value > 0 else 0

    def flush(self, engine) -> None:
        """Write what accumulated plus one heartbeat. On failure the counters go back and are retried."""
        with self._lock:
            requests, self._requests = self._requests, {}
            ai, self._ai = self._ai, {}
            errors, self._errors = self._errors, {}
            events, self._events = list(self._events), deque(maxlen=1000)
        try:
            with engine.begin() as connection:
                self._write(connection, requests, ai, errors, events)
        except Exception:
            self._restore(requests, ai, errors, events)
            raise

    def _restore(self, requests, ai, errors, events) -> None:
        with self._lock:
            for target, source in ((self._requests, requests), (self._ai, ai)):
                for key, values in source.items():
                    current = target.get(key)
                    target[key] = values if current is None else [
                        max(a, b) if target is self._requests and index == 2 else a + b
                        for index, (a, b) in enumerate(zip(values, current))]
            for key, row in errors.items():
                if key in self._errors:
                    row["occurrences"] += self._errors[key]["occurrences"]
                    row["last_seen_at"] = self._errors[key]["last_seen_at"]
                self._errors[key] = row
            self._events.extendleft(reversed(events[:1000 - len(self._events)]))

    def _write(self, connection, requests, ai, errors, events) -> None:
        dialect = postgresql if connection.dialect.name == "postgresql" else sqlite

        def add(model, rows, keys, summed, replaced=()):
            for row in rows:
                statement = dialect.insert(model).values(**row)
                table = model.__table__.c
                connection.execute(statement.on_conflict_do_update(index_elements=keys, set_={
                    **{name: table[name] + statement.excluded[name] for name in summed},
                    **{name: statement.excluded[name] for name in replaced}}))

        for (hour, method, route, status_class), values in requests.items():
            statement = dialect.insert(RequestStat).values(
                hour=hour, method=method, route=route, status_class=status_class, requests=values[0],
                duration_ms_total=values[1], duration_ms_max=values[2],
                **{f"le_{limit}": values[3 + index] for index, limit in enumerate(BUCKETS_MS)})
            summed = ("requests", "duration_ms_total", *(f"le_{limit}" for limit in BUCKETS_MS))
            table, new = RequestStat.__table__.c, statement.excluded
            greatest = text("CASE WHEN excluded.duration_ms_max > request_stats.duration_ms_max "
                            "THEN excluded.duration_ms_max ELSE request_stats.duration_ms_max END")
            connection.execute(statement.on_conflict_do_update(
                index_elements=["hour", "method", "route", "status_class"],
                set_={**{name: table[name] + new[name] for name in summed}, "duration_ms_max": greatest}))
        add(AiUsage, [dict(day=day, model=model, calls=row[0], failures=row[1], prompt_tokens=row[2],
                           completion_tokens=row[3]) for (day, model), row in ai.items()],
            ["day", "model"], ("calls", "failures", "prompt_tokens", "completion_tokens"))
        # A failure that comes back after being marked as solved is open again.
        add(ErrorGroup, [{**row, "resolved_at": None} for row in errors.values()], ["fingerprint"],
            ("occurrences",), ("last_seen_at", "last_request_id", "resolved_at"))
        if events:
            blank = dict.fromkeys(("method", "route", "status", "duration_ms", "request_id"))
            connection.execute(SystemEvent.__table__.insert(), [{**blank, **row} for row in events])
        sample = self.sample(connection)
        columns = tuple(name for name in sample if name != "minute")
        add(SystemSample, [sample], ["minute"], (), columns)

    def sample(self, connection) -> dict:
        started = perf_counter()
        connection.execute(text("SELECT 1"))
        ping = round((perf_counter() - started) * 1000, 2)
        size = connections = None
        if connection.dialect.name == "postgresql":
            size, connections = connection.execute(text(
                "SELECT pg_database_size(current_database()) / 1048576.0, "
                "(SELECT count(*) FROM pg_stat_activity WHERE datname = current_database())")).one()
        disk = shutil.disk_usage("/")
        return {"minute": self._clock().replace(second=0, microsecond=0), "load_percent": _load_percent(),
                "memory_percent": _meminfo_percent(), "disk_percent": round(100 * disk.used / disk.total, 1),
                "process_memory_mb": _process_memory_mb(),
                "database_mb": round(float(size), 1) if size is not None else None,
                "database_connections": connections, "database_ping_ms": ping}

    def prune(self, engine) -> None:
        now = self._clock()
        with engine.begin() as connection:
            for column, days in RETENTION.items():
                connection.execute(delete(column.class_).where(column < now - timedelta(days=days)))

    def start(self, engine, *, interval: float = 60) -> None:
        self.event("started")
        self._stop.clear()

        def run() -> None:
            minutes = 0
            while True:
                try:
                    self.flush(engine)
                    if minutes % 1440 == 0:
                        self.prune(engine)
                    minutes += 1
                except Exception as exc:  # Monitoring must never take the API down.
                    _logger.warning("Monitoring could not be saved: %s", type(exc).__name__)
                if self._stop.wait(interval):
                    return

        self._thread = Thread(target=run, name="evogym-monitor", daemon=True)
        self._thread.start()

    def stop(self, engine) -> None:
        if self._thread is None:
            return
        self._stop.set()
        self._thread.join(timeout=5)
        self._thread = None
        self.event("stopped")
        try:
            self.flush(engine)
        except Exception as exc:
            _logger.warning("Monitoring could not be saved: %s", type(exc).__name__)


monitor = Monitor()
