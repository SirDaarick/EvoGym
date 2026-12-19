"""Owner attendance use case: read-only hourly / weekday check-in bins for one authorized branch."""
from collections import Counter
from datetime import datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from app.errors import HttpStatusError, session_factory
from app.finance import queries as q
from app.finance.service import authorized_branches

DAY_NAMES = ("Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo")
DAY_SHORT = ("Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom")


def _utc(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def _hour_label(hour: int) -> str:
    return f"{hour:02d}:00"


def build_bins(occurred_at, zone):
    """Pure aggregation: UTC-ish timestamps -> (hour counter, weekday counter) in the branch zone."""
    hours, days = Counter(), Counter()
    for value in occurred_at:
        local = _utc(value).astimezone(zone)
        hours[local.hour] += 1
        days[local.weekday()] += 1
    return hours, days


def _peak(hours):
    if not hours:
        return None
    hour = max(hours, key=hours.get)
    return {"hour": hour, "label": _hour_label(hour), "visits": hours[hour]}


def owner_attendance(factory, principal, from_date, to_date, branch_id):
    with session_factory(factory)() as session:
        try:
            branches = authorized_branches(session, principal, branch_id)
        except HttpStatusError as exc:
            if exc.status == 404:
                raise HttpStatusError(403) from None
            raise
        if not branches:
            raise HttpStatusError(403)
        branch = branches[0]
        zone = ZoneInfo(branch.timezone or "America/Mexico_City")
        today = datetime.now(zone).date()
        first, last = from_date or today, to_date or today
        if last < first or (last - first).days > 366:
            raise HttpStatusError(422)
        start = datetime.combine(first, time.min, zone).astimezone(timezone.utc)
        end = datetime.combine(last + timedelta(days=1), time.min, zone).astimezone(timezone.utc)

        checkins = q.member_check_ins(session, branch.id, start, end)
        samples = q.class_sample_check_ins(session, branch.id, start, end)
        hours, days = build_bins([row.occurred_at for row in [*checkins, *samples]], zone)
        total = len(checkins) + len(samples)

        busiest = max(days, key=days.get) if days else None
        local = [_utc(row.occurred_at).astimezone(zone) for row in [*checkins, *samples]]
        cells = Counter((value.weekday(), value.hour) for value in local)
        dates = Counter(value.date() for value in local)
        span = (last - first).days + 1
        previous_start = datetime.combine(first - timedelta(days=span), time.min, zone).astimezone(timezone.utc)
        return {
            "period": {"from": first, "to": last, "branch_id": branch.id, "timezone": str(zone)},
            "total_check_ins": total,
            "previous_check_ins": len(q.member_check_ins(session, branch.id, previous_start, start))
                + len(q.class_sample_check_ins(session, branch.id, previous_start, start)),
            "unique_members": len({row.member_id for row in checkins}),
            "daily": [{"date": first + timedelta(days=offset), "visits": dates[first + timedelta(days=offset)]}
                      for offset in range(span)],
            "heatmap": [{"day_index": day, "hour": hour, "visits": count} for (day, hour), count in sorted(cells.items())],
            "member_check_ins": len(checkins),
            "class_sample_check_ins": len(samples),
            "peak_hour": _peak(hours),
            "busiest_day": None if busiest is None else {
                "day_index": busiest, "day_name": DAY_NAMES[busiest], "visits": days[busiest],
                "percent": round(100 * days[busiest] / total, 1)},
            "hourly_bins": [{"hour": h, "hour_label": _hour_label(h), "time_range": f"{_hour_label(h)}–{_hour_label((h + 1) % 24)}",
                             "raw_visits": hours.get(h, 0), "is_peak": bool(hours) and hours.get(h, 0) == max(hours.values())} for h in range(24)],
            "day_of_week_bins": [{"day_index": d, "day_name": DAY_NAMES[d], "short_name": DAY_SHORT[d],
                                  "raw_visits": days.get(d, 0), "percent": round(100 * days.get(d, 0) / total, 1) if total else 0,
                                  "is_busiest": busiest == d} for d in range(7)],
        }
