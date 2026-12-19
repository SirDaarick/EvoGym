"""Small Spanish text helpers shared by the assistant's router, parameter extraction and tools."""
from datetime import date, timedelta
import re
import unicodedata

MONTHS = ("enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre",
          "noviembre", "diciembre")
WEEKDAYS = ("lunes", "martes", "miercoles", "jueves", "viernes", "sabado", "domingo")


def fold(text: str) -> str:
    """Lowercase without accents, so 'Membresía' and 'membresia' read the same."""
    return "".join(c for c in unicodedata.normalize("NFD", text.lower()) if not unicodedata.combining(c))


def money(minor) -> str:
    cents = int(minor or 0)
    sign, cents = ("-" if cents < 0 else ""), abs(cents)
    return f"{sign}${cents // 100:,}.{cents % 100:02d} MXN"


def day_label(day: date, today: date | None = None) -> str:
    label = f"{day.day} de {MONTHS[day.month - 1]}"
    return label if today is not None and today.year == day.year else f"{label} de {day.year}"


def words(text: str) -> list[str]:
    """Topic words: folded, naive singular, without one-letter noise."""
    found = re.findall(r"[a-z0-9]+(?:\.[0-9]+[a-z]*)?", fold(text))
    return [w[:-1] if w.endswith("s") and len(w) > 3 else w for w in found if len(w) > 1 or w.isdigit()]


def without(text: str, fillers: frozenset[str]) -> str:
    """The text minus filler words; what is left is the name of a person or product."""
    kept = [w for w in re.findall(r"[^\s¿?¡!,;:\"«»()]+", text) if fold(w).strip(".") not in fillers]
    return " ".join(kept).strip(" .")


def period(text: str, today: date) -> tuple[date, date] | None:
    """Dates a question refers to, or None when it names none this function understands."""
    t = fold(text)
    if "antier" in t or "anteayer" in t:
        return (today - timedelta(days=2),) * 2
    if re.search(r"\bayer\b", t):
        return (today - timedelta(days=1),) * 2
    if re.search(r"\bhoy\b", t):
        return today, today
    monday = today - timedelta(days=today.weekday())
    if "semana pasada" in t:
        return monday - timedelta(days=7), monday - timedelta(days=1)
    if "esta semana" in t or "de la semana" in t:
        return monday, today
    if "mes pasado" in t or "mes anterior" in t:
        last = today.replace(day=1) - timedelta(days=1)
        return last.replace(day=1), last
    if "este mes" in t or "del mes" in t:
        return today.replace(day=1), today
    if "este ano" in t or "del ano" in t:
        return today.replace(month=1, day=1), today
    if match := re.search(r"ultimos?\s+(\d{1,3})\s+dias?", t):
        days = min(max(int(match.group(1)), 1), 366)
        return today - timedelta(days=days - 1), today
    months = re.findall(rf"\b({'|'.join(MONTHS)})\b", t)
    if len(months) == 1 and not re.search(r"\b\d{1,2}\s+(?:de\s+)?" + months[0], t) and "semana" not in t:
        month = MONTHS.index(months[0]) + 1
        year = today.year if month <= today.month else today.year - 1
        if match := re.search(r"\b(20\d\d)\b", t):
            year = int(match.group(1))
        first = date(year, month, 1)
        last = (first + timedelta(days=32)).replace(day=1) - timedelta(days=1)
        return first, min(last, today) if first <= today else last
    return None
