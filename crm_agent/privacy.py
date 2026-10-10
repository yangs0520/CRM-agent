"""Personal-data redaction applied before inquiry text leaves the CRM (PRD FR-2.1, Q3).

Removes contact details (e-mail, phone), resident registration and card numbers,
Korean vehicle registration plates and labelled owner / name fields, and cuts
VINs to positions 1-11. The purchase details a parser needs - makes, models,
years, budgets, mileage, quantities, destinations - are left untouched.

Free-standing personal names without a label cannot be detected reliably and
are not removed; the CRM keeps the original text, only the outgoing copy is
redacted.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

# Hangul syllables used on Korean registration plates (passenger, commercial, rental)
_PLATE_SYLLABLES = "가나다라마바사아자거너더러머버서어저고노도로모보소오조구누두루무부수우주배하허호"
_PLATE_REGIONS = "서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주"

_EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
_RRN = re.compile(r"(?<!\d)\d{6}\s?-\s?[1-8]\d{6}(?!\d)")  # 주민등록번호 / 외국인등록번호
_CARD = re.compile(r"(?<!\d)(?:\d{4}[ -]){3}\d{4}(?!\d)")
_VIN = re.compile(r"(?<![A-Za-z0-9])(?=[A-HJ-NPR-Z0-9]*[A-HJ-NPR-Z])(?=[A-HJ-NPR-Z0-9]*\d)[A-HJ-NPR-Z0-9]{17}(?![A-Za-z0-9])", re.IGNORECASE)
_PLATE = re.compile(
    rf"(?<!\d)(?:(?:{_PLATE_REGIONS})\s?\d{{1,2}}|\d{{2,3}})\s?[{_PLATE_SYLLABLES}]\s?\d{{4}}(?!\d)"
)
_PHONE_NUMBER = r"\+?\(?\d{1,4}\)?(?:[\s.-]?\d{2,5}){1,5}(?!\d)"
_PHONE_LABELLED = re.compile(
    rf"(?P<label>(?i:\b(?:tel|phone|mobile|cell|whatsapp|viber|telegram)\b)|전화(?:번호)?|연락처|핸드폰|휴대폰)\s*[:：]?\s*{_PHONE_NUMBER}"
)
_PHONE_INTL = re.compile(r"(?<![\w+])\+\d{1,3}[\s.-]?\(?\d{1,4}\)?(?:[\s.-]?\d{2,4}){2,4}(?!\d)")
_PHONE_KR = re.compile(r"(?<![\d,.])0\d{1,2}[\s.-]?\d{3,4}[\s.-]?\d{4}(?![\d,])")
# a name value: one Hangul name (2-5 syllables) or up to three capitalised Latin words
_NAME_VALUE = r"(?:[가-힣]{2,5}|[A-Z][A-Za-z.'-]*(?:[ \t]+[A-Z][A-Za-z.'-]*){0,2})"
_OWNER_LABELLED = re.compile(rf"(?P<label>소유자|차주|명의자|성명|(?i:\bowner\b))\s*[:：]\s*{_NAME_VALUE}")
_NAME_LABELLED = re.compile(rf"(?m)(?P<pre>^[ \t]*|[,;(][ \t]*)(?P<label>(?i:name|contact person)|이름)\s*[:：]\s*{_NAME_VALUE}")


@dataclass
class Redaction:
    text: str
    counts: dict[str, int] = field(default_factory=dict)

    @property
    def total(self) -> int:
        return sum(self.counts.values())


def redact_pii(text: str) -> Redaction:
    """Return the text with personal data replaced by placeholders, plus counts per kind (never the values)."""
    counts: dict[str, int] = {}

    def sub(kind: str, pattern: re.Pattern[str], repl, s: str) -> str:
        out, n = pattern.subn(repl, s)
        if n:
            counts[kind] = counts.get(kind, 0) + n
        return out

    s = text
    s = sub("email", _EMAIL, "[EMAIL]", s)
    s = sub("id_number", _RRN, "[ID]", s)
    s = sub("card", _CARD, "[CARD]", s)
    s = sub("vin_12_17", _VIN, lambda m: m.group(0)[:11].upper() + "******", s)
    s = sub("plate", _PLATE, "[PLATE]", s)
    s = sub("phone", _PHONE_LABELLED, lambda m: f"{m.group('label')}: [PHONE]", s)
    s = sub("phone", _PHONE_INTL, "[PHONE]", s)
    s = sub("phone", _PHONE_KR, "[PHONE]", s)
    s = sub("name", _OWNER_LABELLED, lambda m: f"{m.group('label')}: [NAME]", s)
    s = sub("name", _NAME_LABELLED, lambda m: f"{m.group('pre')}{m.group('label')}: [NAME]", s)
    return Redaction(text=s, counts=counts)


__all__ = ["Redaction", "redact_pii"]
