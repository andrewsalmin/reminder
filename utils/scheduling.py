"""Convert local form input to instants and suggest dates without saving."""
import re
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

from utils.reminder_parser import parse_reminder_input


def resolve_time(local: datetime, zone: str) -> datetime:
    if local.tzinfo is not None:
        raise ValueError("Укажите местное время")
    tz = ZoneInfo(zone)
    instant = local.replace(tzinfo=tz).astimezone(UTC)
    if instant.astimezone(tz).replace(tzinfo=None) != local:
        raise ValueError("Такого времени нет из-за перевода часов")
    if local.replace(tzinfo=tz, fold=1).astimezone(UTC) != instant:
        raise ValueError("Это время встречается дважды. Выберите другое время")
    if instant <= datetime.now(UTC):
        raise ValueError("Выберите время в будущем")
    return instant


_DAYS = "понедельник вторник среду четверг пятницу субботу воскресенье".split()
_EN = "monday tuesday wednesday thursday friday saturday sunday".split()
_DAY = re.compile(
    r"^(сегодня|завтра|послезавтра|today|tomorrow|(?:в |во |on )?(?:"
    + "|".join(_DAYS + _EN) + r"))\s+", re.I)
_CLOCK = re.compile(r"^(?:(?:в|at) )?([01]?\d|2[0-3]):([0-5]\d)\s+", re.I)
_DELAY = re.compile(r"^(?:через|in) (\d{1,5}) (минут[уы]?|мин|час(?:а|ов)?|minutes?|hours?)\s+", re.I)


def suggest(text: str, zone: str, now=None):
    tz = ZoneInfo(zone)
    now = now or datetime.now(tz)
    text = re.sub(r'^через\s+час\s+', 'через 1 час ', text, flags=re.I)
    relative = _DELAY.match(text)
    day = _DAY.match(text)
    offset = day.end() if day else 0
    clock = _CLOCK.match(text[offset:])
    if relative:
        amount, unit = relative.groups()
        minutes = int(amount) * (60 if unit.lower().startswith(("час", "hour")) else 1)
        when = (now.astimezone(UTC) + timedelta(minutes=minutes)).astimezone(tz)
        offset = relative.end()
    elif day or clock:
        days = 0
        if day:
            word = day[1].lower().split()[-1]
            days = {"сегодня": 0, "today": 0, "завтра": 1, "tomorrow": 1, "послезавтра": 2}.get(word)
            if days is None:
                days = ((_DAYS + _EN).index(word) - now.weekday()) % 7 or 7
        when = now + timedelta(days=days)
        if clock:
            offset += clock.end()
            when = when.replace(hour=int(clock[1]), minute=int(clock[2]), second=0, microsecond=0)
            if not day and when <= now:
                when += timedelta(days=1)
        else:
            return {"date": when.date(), "time": None, "text": text[offset:]}
    else:
        parsed = parse_reminder_input(text, zone)
        if not parsed:
            return None
        when, tail = parsed
        offset = len(text) - len(tail)
    return {"date": when.date(), "time": when.strftime("%H:%M"), "text": text[offset:]}
