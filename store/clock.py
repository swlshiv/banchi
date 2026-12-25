"""The one UTC-second stamp every receipt writes, the one way to read it back, and the one reading of a
date from outside (DEBT86)."""

from __future__ import annotations

import re
from datetime import date, datetime, time, timezone
from typing import Optional
from zoneinfo import ZoneInfo

#: The owner's calendar. A price is "from today" by the US Central day, whatever zone this Mac is set to.
CENTRAL = ZoneInfo("America/Chicago")


def now() -> datetime:
    """Now, UTC, to the second."""
    return datetime.now(timezone.utc).replace(microsecond=0)


_current = now  # `now` is also a parameter name below


def iso(moment: datetime) -> str:
    return moment.isoformat()


def now_iso() -> str:
    """UTC, to the second, as the stamp a receipt carries."""
    return iso(now())


def parse(stamp: Optional[str]) -> Optional[datetime]:
    """A stamp as an aware datetime, or None for an empty or unreadable one. A naive stamp is UTC."""
    if not stamp:
        return None
    try:
        moment = datetime.fromisoformat(str(stamp))
    except ValueError:
        return None
    return moment if moment.tzinfo else moment.replace(tzinfo=timezone.utc)


#: A date from outside: year-month-day, then optionally a time, then optionally `Z` or an offset.
_STAMP_SHAPE = re.compile(r"\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?")


def utc_stamp(text: str) -> Optional[str]:
    """A date from outside as a UTC stamp, or None for any other shape.

    One already in UTC (`Z`, or `+00:00` as `iso` writes it) comes back byte for byte, so a stored
    stamp never reads as changed. Any other comes out ending in `Z`. A bare date, or a time with no
    zone, is the owner's local one (`CENTRAL`, unlike `parse`, which reads this app's own naive
    stamps as UTC). A bare date is its noon, so it keeps its day.
    """
    if not _STAMP_SHAPE.fullmatch(text):
        return None
    try:
        moment = datetime.fromisoformat(text)
        if text.endswith(("Z", "+00:00")):
            return text
        if len(text) == 10:
            moment = moment.replace(hour=12)
        if moment.tzinfo is None:
            moment = moment.replace(tzinfo=CENTRAL)
        return iso(moment.astimezone(timezone.utc)).replace("+00:00", "Z")
    except (ValueError, OverflowError):  # no such day, or a year past what UTC can hold
        return None


def central_day(moment: datetime) -> date:
    """The US Central calendar day an aware moment falls on."""
    return moment.astimezone(CENTRAL).date()


def latest_moment(stamp: Optional[str]) -> Optional[datetime]:
    """The latest moment a stored stamp can mean, or None for one `parse` cannot read.

    A DATE ALONE NAMES A DAY AND NO TIME, so it is that Central day's last second. It is stored
    bare, or as the noon `utc_stamp` makes of it. Any other stamp is its own moment. A caller that
    asks whether a sale can have followed something reads this, never the noon.
    """
    return _moment_of(stamp, time(23, 59, 59))


def earliest_moment(stamp: Optional[str]) -> Optional[datetime]:
    """`latest_moment`'s other end: a date alone is that Central day's first second. A caller that
    asks whether a sale can have come before something reads this."""
    return _moment_of(stamp, time(0, 0))


def _moment_of(stamp: Optional[str], of_a_day: time) -> Optional[datetime]:
    moment = parse(stamp)
    if moment is None:
        return None
    text = str(stamp)
    try:
        # A BARE DATE IS ITS OWN DAY: `parse` reads it as UTC midnight, the Central day before.
        day = date.fromisoformat(text) if len(text) == 10 else central_day(moment)
        if len(text) != 10 and text != utc_stamp(day.isoformat()):
            return moment
        return datetime.combine(day, of_a_day, CENTRAL).astimezone(timezone.utc)
    except (ValueError, OverflowError):  # a year past what UTC can hold
        return moment


def earliest_moment(stamp: Optional[str]) -> Optional[datetime]:
    """The earliest moment a stored stamp can mean, or None for one `parse` cannot read.

    `latest_moment`'s other end. A date alone is that day's first second in UTC, which is at or
    before its Central start. A caller that asks whether something can have followed a sale, or
    whether a sale was made before something, reads this.
    """
    moment, latest = parse(stamp), latest_moment(stamp)
    if moment is None or latest is None or latest == moment:
        return moment
    return datetime.combine(central_day(latest), time(), timezone.utc)


def day_of(stamp: Optional[str]) -> Optional[date]:
    """The US Central day of a stamp. A bare `YYYY-MM-DD` is already a day and is read back as it
    stands (read as a moment it would be the evening before). None for empty or unreadable."""
    if stamp and len(str(stamp)) == 10:
        try:
            return date.fromisoformat(str(stamp))
        except ValueError:
            return None
    moment = parse(stamp)
    return None if moment is None else central_day(moment)


def before_today(moment: datetime, now: Optional[datetime] = None) -> bool:
    """THE ONE FRESHNESS TEST for anything a send prices from: whether `moment` is on an earlier
    US Central day than `now` (default: now). Midnight and the two daylight-saving shifts fall out of
    comparing calendar days, never a count of seconds."""
    return central_day(moment) < central_day(now or _current())


def seconds_into_today(now: Optional[datetime] = None) -> int:
    """How long ago today's US Central day began, in real seconds (a 23 or 25 hour day included)."""
    moment = (now or _current()).astimezone(CENTRAL)
    start = moment.replace(hour=0, minute=0, second=0, microsecond=0)
    return int((moment.astimezone(timezone.utc) - start.astimezone(timezone.utc)).total_seconds())
