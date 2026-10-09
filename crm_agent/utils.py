"""Small helpers shared across modules."""

from __future__ import annotations

import secrets
from collections import Counter
from datetime import datetime, timezone
from typing import Iterable


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def ensure_aware(dt: datetime | None) -> datetime | None:
    """Treat naive datetimes as UTC so arithmetic never mixes aware/naive values."""
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


def days_between(later: datetime, earlier: datetime) -> float:
    a = ensure_aware(later)
    b = ensure_aware(earlier)
    assert a is not None and b is not None
    return max(0.0, (a - b).total_seconds() / 86400.0)


def new_id(prefix: str) -> str:
    stamp = utcnow().strftime("%Y%m%d%H%M%S")
    return f"{prefix}-{stamp}-{secrets.token_hex(3)}"


def top_values(values: Iterable[str | None], n: int = 3) -> list[str]:
    counts = Counter(v.strip().lower() for v in values if v)
    return [v for v, _ in counts.most_common(n)]


def fmt_money(amount: float | None, currency: str = "KRW") -> str:
    if amount is None:
        return "-"
    if currency.upper() == "KRW":
        if abs(amount) >= 10_000:
            return f"₩{amount / 10_000:,.0f}만"
        return f"₩{amount:,.0f}"
    if currency.upper() == "USD":
        return f"${amount:,.0f}"
    return f"{amount:,.0f} {currency}"


def fmt_km(km: float | None) -> str:
    return "-" if km is None else f"{km:,.0f} km"


__all__ = ["days_between", "ensure_aware", "fmt_km", "fmt_money", "new_id", "top_values", "utcnow"]
