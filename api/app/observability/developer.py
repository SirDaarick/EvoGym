"""Developer profile use cases: the monitoring read model, error triage and problem reports."""
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from uuid import UUID

from sqlalchemy import func, select, text

from app.auth.owner import is_developer
from app.db.models import Branch, StaffRosterProfile, StaffUser
from app.db.models.monitoring import (
    AiUsage, ErrorGroup, ProblemReport, RequestStat, SystemEvent, SystemSample,
)
from app.errors import HttpStatusError, session_factory
from app.observability.developer_access import BACKUP_EVENT
from app.observability.monitor import BUCKETS_MS, utc_now

_HISTOGRAM = tuple(getattr(RequestStat, f"le_{limit}") for limit in BUCKETS_MS)


def _utc(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def require_developer(factory, staff_id: UUID) -> None:
    with session_factory(factory)() as session:
        if not is_developer(session, staff_id):
            raise HttpStatusError(403)


def _p95(requests: int, buckets: list[int], maximum: float) -> float:
    """Upper bound of the histogram bucket that holds the 95th percentile."""
    target = requests * 0.95
    for limit, count in zip(BUCKETS_MS, buckets):
        if count >= target:
            return min(float(limit), round(maximum, 1))
    return round(maximum, 1)


def _traffic(session, since: datetime) -> dict:
    by_hour: dict[datetime, list[float]] = defaultdict(lambda: [0, 0, 0.0])
    by_route: dict[tuple[str, str], list] = defaultdict(lambda: [0, 0, 0.0, 0.0, [0] * len(BUCKETS_MS)])
    for row in session.scalars(select(RequestStat).where(RequestStat.hour >= since)):
        failed = row.requests if row.status_class == "5xx" else 0
        hour = by_hour[_utc(row.hour)]
        route = by_route[(row.method, row.route)]
        hour[0] += row.requests
        hour[1] += failed
        hour[2] += row.duration_ms_total
        route[0] += row.requests
        route[1] += failed
        route[2] += row.duration_ms_total
        route[3] = max(route[3], row.duration_ms_max)
        route[4] = [total + getattr(row, column.key) for total, column in zip(route[4], _HISTOGRAM)]
    requests = sum(values[0] for values in by_route.values())
    failed = sum(values[1] for values in by_route.values())
    total_ms = sum(values[2] for values in by_route.values())
    buckets = [sum(values[4][index] for values in by_route.values()) for index in range(len(BUCKETS_MS))]
    routes = [{"method": key[0], "route": key[1], "requests": values[0], "failed": values[1],
               "average_ms": round(values[2] / values[0], 1), "p95_ms": _p95(values[0], values[4], values[3]),
               "max_ms": round(values[3], 1)} for key, values in by_route.items()]
    return {
        "requests": requests, "failed": failed,
        "average_ms": round(total_ms / requests, 1) if requests else None,
        "p95_ms": _p95(requests, buckets, max((values[3] for values in by_route.values()), default=0)) if requests else None,
        "hourly": [{"hour": hour, "requests": values[0], "failed": values[1],
                    "average_ms": round(values[2] / values[0], 1)} for hour, values in sorted(by_hour.items())],
        "slowest": sorted(routes, key=lambda row: -row["p95_ms"] * 1_000_000 - row["average_ms"])[:8],
        "busiest": sorted(routes, key=lambda row: -row["requests"])[:8],
    }


def _uptime(session, since: datetime, now: datetime) -> dict:
    first = session.scalar(select(func.min(SystemSample.minute)))
    last = session.scalars(select(SystemSample).order_by(SystemSample.minute.desc()).limit(1)).first()
    if first is None or last is None:
        return {"percent": None, "minutes_down": 0, "outages": [], "last_seen_at": None, "started_at": None}
    start = max(since, _utc(first))
    minutes = [_utc(value) for value in session.scalars(
        select(SystemSample.minute).where(SystemSample.minute >= start).order_by(SystemSample.minute))]
    outages, down = [], 0
    for previous, current in zip([start, *minutes], [*minutes, now]):
        missing = int((current - previous).total_seconds() // 60) - 1
        if missing >= 2:  # A late heartbeat skips one minute without any real interruption.
            down += missing
            outages.append({"from": previous, "to": current, "minutes": missing})
    total = max(1, int((now - start).total_seconds() // 60))
    started = session.scalar(select(func.max(SystemEvent.occurred_at)).where(SystemEvent.kind == "started"))
    return {"percent": round(100 * (1 - down / total), 2), "minutes_down": down, "outages": outages[-10:][::-1],
            "last_seen_at": last.minute, "started_at": started}


def _resources(session, since: datetime) -> dict:
    names = ("load_percent", "memory_percent", "disk_percent", "process_memory_mb", "database_mb",
             "database_connections", "database_ping_ms")
    by_hour: dict[datetime, list[SystemSample]] = defaultdict(list)
    last = None
    for row in session.scalars(select(SystemSample).where(SystemSample.minute >= since).order_by(SystemSample.minute)):
        by_hour[_utc(row.minute).replace(minute=0)].append(row)
        last = row

    def average(rows, name):
        values = [getattr(row, name) for row in rows if getattr(row, name) is not None]
        return round(sum(values) / len(values), 1) if values else None

    return {"now": {name: getattr(last, name) for name in names} if last else None,
            "hourly": [{"hour": hour, **{name: average(rows, name) for name in names[:3]}}
                       for hour, rows in by_hour.items()]}


def _tables(session) -> list[dict]:
    if session.get_bind().dialect.name != "postgresql":
        return []
    rows = session.execute(text(
        "SELECT relname, pg_total_relation_size(relid) / 1048576.0 AS mb, n_live_tup FROM pg_stat_user_tables "
        "ORDER BY pg_total_relation_size(relid) DESC LIMIT 8"))
    return [{"name": row.relname, "size_mb": round(float(row.mb), 2), "rows": row.n_live_tup} for row in rows]


def status(factory, settings, hours: int, *, now: datetime | None = None) -> dict:
    now = now or utc_now()
    since = now - timedelta(hours=hours)
    with session_factory(factory)() as session:
        errors = session.scalars(select(ErrorGroup).where(ErrorGroup.last_seen_at >= since)
                                 .order_by(ErrorGroup.resolved_at.is_not(None), ErrorGroup.last_seen_at.desc()).limit(50)).all()
        ai = session.scalars(select(AiUsage).where(AiUsage.day >= since - timedelta(days=1)).order_by(AiUsage.day)).all()
        return {
            "generated_at": now, "hours": hours,
            "uptime": _uptime(session, since, now),
            "traffic": _traffic(session, since.replace(minute=0, second=0, microsecond=0)),
            "resources": _resources(session, since),
            "tables": _tables(session),
            "errors": [{"id": row.fingerprint, "source": row.source, "kind": row.kind, "location": row.location,
                        "trace": row.trace, "occurrences": row.occurrences, "first_seen_at": row.first_seen_at,
                        "last_seen_at": row.last_seen_at, "last_request_id": row.last_request_id,
                        "resolved_at": row.resolved_at} for row in errors],
            "ai": [{"day": row.day, "model": row.model, "calls": row.calls, "failures": row.failures,
                    "prompt_tokens": row.prompt_tokens, "completion_tokens": row.completion_tokens} for row in ai],
            "reports_open": session.scalar(select(func.count()).select_from(ProblemReport)
                                           .where(ProblemReport.status != "resolved")),
            "services": [
                {"name": "Asistente Gimi (OpenRouter)", "configured": settings.openrouter_api_key_configured},
                {"name": "Pagos con Mercado Pago", "configured": settings.mercado_pago_configured},
                {"name": "WhatsApp", "configured": settings.whatsapp_webhook_configured},
                {"name": "Correo", "configured": settings.admin_approval_delivery == "smtp"},
            ],
        }


def events(factory, level: str | None, before: int | None) -> dict:
    # Hourly backups would bury everything else; the access section shows the last one.
    statement = select(SystemEvent).where(SystemEvent.kind != BACKUP_EVENT).order_by(SystemEvent.id.desc()).limit(101)
    if level:
        statement = statement.where(SystemEvent.level == level)
    if before:
        statement = statement.where(SystemEvent.id < before)
    with session_factory(factory)() as session:
        rows = session.scalars(statement).all()
        return {"events": [{"id": row.id, "occurred_at": row.occurred_at, "level": row.level, "kind": row.kind,
                            "method": row.method, "route": row.route, "status": row.status,
                            "duration_ms": row.duration_ms, "request_id": row.request_id} for row in rows[:100]],
                "next_before": rows[99].id if len(rows) > 100 else None}


def set_error_resolved(factory, fingerprint: str, resolved: bool) -> None:
    with session_factory(factory).begin() as session:
        row = session.get(ErrorGroup, fingerprint)
        if row is None:
            raise HttpStatusError(404)
        row.resolved_at = utc_now() if resolved else None


def create_report(factory, principal, *, kind: str, page: str, description: str, browser: str) -> dict:
    with session_factory(factory).begin() as session:
        recent = session.scalar(select(func.count()).select_from(ProblemReport).where(
            ProblemReport.reporter_id == principal.staff_id,
            ProblemReport.created_at >= utc_now() - timedelta(hours=1)))
        if recent >= 20:
            raise HttpStatusError(429)
        row = ProblemReport(reporter_id=principal.staff_id, branch_id=principal.branch_id, kind=kind, page=page,
                            reporter_role="admin" if principal.organization_admin else "reception",
                            description=description, browser=browser[:300], created_at=utc_now())
        session.add(row)
        session.flush()
        return {"id": row.id, "status": row.status}


def own_reports(factory, staff_id: UUID) -> dict:
    with session_factory(factory)() as session:
        rows = session.scalars(select(ProblemReport).where(ProblemReport.reporter_id == staff_id)
                               .order_by(ProblemReport.created_at.desc()).limit(5)).all()
        return {"reports": [{"id": row.id, "created_at": row.created_at, "description": row.description,
                             "status": row.status, "reply": row.reply} for row in rows]}


def list_reports(factory) -> dict:
    with session_factory(factory)() as session:
        rows = session.execute(
            select(ProblemReport, StaffUser.login_identifier, Branch.name)
            .join(StaffUser, StaffUser.id == ProblemReport.reporter_id)
            .outerjoin(Branch, Branch.id == ProblemReport.branch_id)
            .order_by((ProblemReport.status == "resolved"), ProblemReport.created_at.desc()).limit(200)).all()
        names = dict(session.execute(
            select(StaffRosterProfile.staff_user_id, func.min(StaffRosterProfile.full_name))
            .where(StaffRosterProfile.staff_user_id.in_({row.reporter_id for row, _login, _branch in rows}))
            .group_by(StaffRosterProfile.staff_user_id)).all())
        return {"reports": [{
            "id": row.id, "created_at": row.created_at, "reporter": names.get(row.reporter_id, login),
            "reporter_role": row.reporter_role, "branch": branch, "kind": row.kind, "page": row.page,
            "description": row.description, "browser": row.browser, "status": row.status, "reply": row.reply,
        } for row, login, branch in rows]}


def update_report(factory, report_id: UUID, *, status: str, reply: str | None) -> None:
    with session_factory(factory).begin() as session:
        row = session.get(ProblemReport, report_id)
        if row is None:
            raise HttpStatusError(404)
        row.status = status
        row.reply = reply
        row.updated_at = utc_now()
