"""Inquiry parsing: free text (Korean / English) -> structured ``Inquiry``.

Two parsers share one interface:

* ``ClaudeInquiryParser`` - Claude structured outputs via the official
  ``anthropic`` SDK (``pip install crm-agent[llm]``). Pinned to the company's
  account: it only runs with the API key whose SHA-256 fingerprint is configured
  (``llm_api_key_sha256``), and personal data is redacted before the text is sent.
* ``RuleBasedInquiryParser`` - regex / keyword extraction, no network, used as
  the default and as the fallback when the LLM call fails or is refused.

``InquiryParser`` is the facade the agent uses.
"""

from __future__ import annotations

import hashlib
import hmac
import logging
import os
import re
from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field

from .models import Inquiry
from .privacy import redact_pii
from .utils import new_id, utcnow

log = logging.getLogger(__name__)

DEFAULT_LLM_MODEL = "claude-opus-5-5"
ANTHROPIC_API_BASE = "https://api.anthropic.com"


class InquiryParseError(RuntimeError):
    pass


class AccountPinError(RuntimeError):
    """The Claude client would not run on the pinned company account."""


def key_fingerprint(api_key: str) -> str:
    """Fingerprint stored in config instead of the key: ``sha256:<hex>``."""
    return "sha256:" + hashlib.sha256(api_key.encode("utf-8")).hexdigest()


def _normalise_fingerprint(value: str) -> str:
    value = value.strip().lower()
    return value if value.startswith("sha256:") else "sha256:" + value


def pinned_client(expected_fingerprint: str | None, api_key_env: str = "ANTHROPIC_API_KEY") -> Any:
    """Anthropic client bound to the one pinned API key (PRD Q3), or AccountPinError.

    The key is passed explicitly so no other credential source is used, other
    bearer credentials in the environment are refused, and requests go to the
    Anthropic API only.
    """
    if not expected_fingerprint:
        raise AccountPinError("no pinned key fingerprint configured (llm_api_key_sha256); Claude parsing stays off")
    key = os.environ.get(api_key_env)
    if not key:
        raise AccountPinError(f"{api_key_env} is not set")
    if not hmac.compare_digest(key_fingerprint(key), _normalise_fingerprint(expected_fingerprint)):
        raise AccountPinError(f"{api_key_env} is not the pinned account key")
    if os.environ.get("ANTHROPIC_AUTH_TOKEN"):
        raise AccountPinError("ANTHROPIC_AUTH_TOKEN is set; only the pinned API key may authenticate")
    base_url = os.environ.get("ANTHROPIC_BASE_URL")
    if base_url and base_url.rstrip("/") != ANTHROPIC_API_BASE:
        raise AccountPinError("ANTHROPIC_BASE_URL points away from the Anthropic API")
    import anthropic  # optional dependency

    return anthropic.Anthropic(api_key=key, base_url=ANTHROPIC_API_BASE)


# --------------------------------------------------------------------------- #
# Structured-output schema the model fills in
# --------------------------------------------------------------------------- #
class InquiryExtraction(BaseModel):
    makes: list[str] = Field(default_factory=list, description="Lower-case English make names, e.g. hyundai, kia, genesis")
    models: list[str] = Field(default_factory=list, description="Lower-case English model names, e.g. sorento, santa fe")
    year_min: int | None = None
    year_max: int | None = None
    budget_min: float | None = Field(default=None, description="In the stated currency; 1만원 = 10000 KRW")
    budget_max: float | None = None
    currency: str | None = Field(default=None, description="ISO code: KRW or USD")
    mileage_max_km: float | None = Field(default=None, description="Kilometres; 10만km = 100000")
    fuels: list[str] = Field(default_factory=list, description="gasoline | diesel | hybrid | electric | lpg")
    transmissions: list[str] = Field(default_factory=list, description="auto | manual")
    body_types: list[str] = Field(default_factory=list, description="sedan | suv | van | truck | hatchback | coupe")
    quantity: int | None = None
    destination_country: str | None = None


SYSTEM_PROMPT = """You extract structured purchase inquiries for a Korean used-vehicle exporter that sources cars from auto auctions.
Read the customer's message (Korean or English) and fill the schema.
Normalise: make/model names to lower-case English (현대->hyundai, 기아->kia, 쏘렌토->sorento), fuels to gasoline/diesel/hybrid/electric/lpg,
body types to sedan/suv/van/truck/hatchback/coupe, transmissions to auto/manual.
Money: convert 만원 to KRW (2000만원 = 20000000 KRW) and set currency; dollars -> USD. A single stated budget is the maximum.
Mileage: convert to kilometres (10만km = 100000). Leave anything not stated empty or null; never guess."""


# --------------------------------------------------------------------------- #
# Rule-based parser
# --------------------------------------------------------------------------- #
MAKE_ALIASES: dict[str, str] = {
    "hyundai": "hyundai", "현대": "hyundai",
    "kia": "kia", "기아": "kia",
    "genesis": "genesis", "제네시스": "genesis",
    "renault": "renault", "르노": "renault", "르노삼성": "renault", "samsung": "renault",
    "chevrolet": "chevrolet", "chevy": "chevrolet", "쉐보레": "chevrolet",
    "ssangyong": "kgm", "쌍용": "kgm", "kgm": "kgm",
    "bmw": "bmw", "비엠더블유": "bmw",
    "mercedes": "mercedes", "benz": "mercedes", "벤츠": "mercedes", "mercedes-benz": "mercedes",
    "audi": "audi", "아우디": "audi",
    "toyota": "toyota", "토요타": "toyota", "도요타": "toyota",
    "lexus": "lexus", "렉서스": "lexus",
    "honda": "honda", "혼다": "honda",
    "nissan": "nissan", "닛산": "nissan",
    "volkswagen": "volkswagen", "vw": "volkswagen", "폭스바겐": "volkswagen",
    "ford": "ford", "포드": "ford",
    "volvo": "volvo", "볼보": "volvo",
    "porsche": "porsche", "포르쉐": "porsche",
}
MODEL_ALIASES: dict[str, str] = {
    "sorento": "sorento", "쏘렌토": "sorento", "santa fe": "santa fe", "santafe": "santa fe", "싼타페": "santa fe",
    "tucson": "tucson", "투싼": "tucson", "sportage": "sportage", "스포티지": "sportage",
    "palisade": "palisade", "팰리세이드": "palisade", "mohave": "mohave", "모하비": "mohave",
    "carnival": "carnival", "카니발": "carnival", "starex": "starex", "스타렉스": "starex", "staria": "staria", "스타리아": "staria",
    "porter": "porter", "포터": "porter", "bongo": "bongo", "봉고": "bongo",
    "grandeur": "grandeur", "그랜저": "grandeur", "sonata": "sonata", "쏘나타": "sonata", "소나타": "sonata",
    "avante": "avante", "elantra": "avante", "아반떼": "avante", "k5": "k5", "k7": "k7", "k8": "k8", "k9": "k9", "k3": "k3",
    "morning": "morning", "모닝": "morning", "picanto": "morning", "ray": "ray", "레이": "ray", "spark": "spark", "스파크": "spark",
    "g70": "g70", "g80": "g80", "g90": "g90", "gv70": "gv70", "gv80": "gv80",
    "qm6": "qm6", "sm6": "sm6", "xm3": "xm3", "korando": "korando", "코란도": "korando", "rexton": "rexton", "렉스턴": "rexton",
    "tivoli": "tivoli", "티볼리": "tivoli", "malibu": "malibu", "말리부": "malibu", "trax": "trax", "트랙스": "trax",
    "kona": "kona", "코나": "kona", "venue": "venue", "베뉴": "venue", "seltos": "seltos", "셀토스": "seltos", "niro": "niro", "니로": "niro",
    "ioniq": "ioniq", "아이오닉": "ioniq", "ev6": "ev6",
}
BODY_ALIASES: dict[str, str] = {
    "suv": "suv", "에스유브이": "suv", "crossover": "suv",
    "sedan": "sedan", "세단": "sedan", "saloon": "sedan",
    "van": "van", "밴": "van", "승합": "van", "minivan": "van", "mpv": "van",
    "truck": "truck", "트럭": "truck", "화물": "truck", "pickup": "truck", "pick-up": "truck",
    "hatchback": "hatchback", "해치백": "hatchback",
    "coupe": "coupe", "쿠페": "coupe",
}
FUEL_ALIASES: dict[str, str] = {
    "diesel": "diesel", "디젤": "diesel", "경유": "diesel",
    "gasoline": "gasoline", "petrol": "gasoline", "가솔린": "gasoline", "휘발유": "gasoline",
    "hybrid": "hybrid", "하이브리드": "hybrid",
    "electric": "electric", "ev": "electric", "전기": "electric", "전기차": "electric",
    "lpg": "lpg", "엘피지": "lpg", "lpi": "lpg",
}
TRANS_ALIASES: dict[str, str] = {
    "automatic": "auto", "auto": "auto", "오토": "auto", "자동": "auto", "a/t": "auto",
    "manual": "manual", "수동": "manual", "스틱": "manual", "m/t": "manual",
}
COUNTRY_ALIASES: dict[str, str] = {
    "russia": "RU", "러시아": "RU", "vladivostok": "RU", "kazakhstan": "KZ", "카자흐스탄": "KZ", "almaty": "KZ",
    "kyrgyzstan": "KG", "키르기스스탄": "KG", "bishkek": "KG", "uzbekistan": "UZ", "우즈베키스탄": "UZ", "tajikistan": "TJ",
    "mongolia": "MN", "몽골": "MN", "ulaanbaatar": "MN", "georgia": "GE", "조지아": "GE", "ukraine": "UA", "우크라이나": "UA",
    "uae": "AE", "dubai": "AE", "두바이": "AE", "jordan": "JO", "요르단": "JO", "egypt": "EG", "이집트": "EG",
    "libya": "LY", "리비아": "LY", "iraq": "IQ", "이라크": "IQ", "syria": "SY", "yemen": "YE",
    "chile": "CL", "칠레": "CL", "peru": "PE", "페루": "PE", "paraguay": "PY", "dominican": "DO", "도미니카": "DO",
    "philippines": "PH", "필리핀": "PH", "vietnam": "VN", "베트남": "VN", "cambodia": "KH", "캄보디아": "KH",
    "myanmar": "MM", "미얀마": "MM", "nigeria": "NG", "ghana": "GH", "kenya": "KE", "tanzania": "TZ",
}

_YEAR_RE = re.compile(r"(?<!\d)((?:19|20)\d{2})(?!\d)")
_MONEY_RE = re.compile(
    r"(?P<cur_pre>\$|usd|us\$|₩|krw)?\s*(?P<num>\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)"
    r"\s*(?:(?P<unit>억|천만|천|만|million|mil|m|k)(?![a-z]))?\s*(?P<cur_post>원|만원|달러|dollars?|usd|krw|won)?(?![a-z])",
    re.IGNORECASE,
)
_MILEAGE_RE = re.compile(r"(?P<num>\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(?P<unit>만|k)?\s*(?:km|킬로|키로|kilometers?|kilometres?)", re.IGNORECASE)
_QTY_RE = re.compile(r"(?<![\d,])(\d{1,3})\s*(?:대|units?|cars?|vehicles?|pcs)", re.IGNORECASE)
_UPPER_WORDS = ("이하", "under", "below", "max", "up to", "within", "budget", "예산", "미만", "less than", "no more than", "around", "약")
_LOWER_WORDS = ("이상", "over", "above", "min", "at least", "from", "more than", "starting")


def _to_number(s: str) -> float:
    return float(s.replace(",", ""))


class RuleBasedInquiryParser:
    def parse(self, text: str, customer_id: str, *, inquiry_id: str | None = None, now: datetime | None = None, currency: str = "KRW", **overrides: Any) -> Inquiry:
        low = text.lower()
        data: dict[str, Any] = {
            "inquiry_id": inquiry_id or new_id("Q"),
            "customer_id": customer_id,
            "created_at": now or utcnow(),
            "text": text,
            "source": "rules",
            "currency": currency,
        }
        data["makes"] = _match_aliases(low, MAKE_ALIASES)
        data["models"] = _match_aliases(low, MODEL_ALIASES)
        data["body_types"] = _match_aliases(low, BODY_ALIASES)
        data["fuels"] = _match_aliases(low, FUEL_ALIASES)
        data["transmissions"] = _match_aliases(low, TRANS_ALIASES)
        countries = _match_aliases(low, COUNTRY_ALIASES)
        if countries:
            data["destination_country"] = countries[0]
        data.update(_parse_years(low))
        data.update(_parse_budget(low, currency))
        mileage = _parse_mileage(low)
        if mileage is not None:
            data["mileage_max"] = mileage
        qty = _QTY_RE.search(low)
        if qty:
            data["quantity"] = int(qty.group(1))
        data.update({k: v for k, v in overrides.items() if v is not None})
        return Inquiry(**data)


def _match_aliases(low: str, aliases: dict[str, str]) -> list[str]:
    """Canonical values mentioned in *low*, ordered by first appearance in the text."""
    first_pos: dict[str, int] = {}
    for alias, canon in aliases.items():
        pattern = r"(?<![a-z0-9])" + re.escape(alias) + r"(?![a-z0-9])" if alias.isascii() else re.escape(alias)
        m = re.search(pattern, low)
        if m and (canon not in first_pos or m.start() < first_pos[canon]):
            first_pos[canon] = m.start()
    return sorted(first_pos, key=first_pos.__getitem__)


def _parse_years(low: str) -> dict[str, Any]:
    years = [int(y) for y in _YEAR_RE.findall(low) if 1990 <= int(y) <= 2035]
    if not years:
        return {}
    if len(years) >= 2:
        return {"year_min": min(years), "year_max": max(years)}
    y = years[0]
    pos = low.find(str(y))
    tail = low[pos + 4 : pos + 24]
    head = low[max(0, pos - 24) : pos]
    if any(w in tail or w in head for w in ("이상", "이후", "newer", "later", "above", "+", "or newer", "and up", "부터", "from")):
        return {"year_min": y}
    if any(w in tail or w in head for w in ("이하", "이전", "older", "below", "up to", "까지")):
        return {"year_max": y}
    return {"year_min": y, "year_max": y}


def _parse_budget(low: str, default_currency: str) -> dict[str, Any]:
    amounts: list[tuple[float, str, int]] = []
    for m in _MONEY_RE.finditer(low):
        unit = (m.group("unit") or "").lower()
        cur_pre = (m.group("cur_pre") or "").lower()
        cur_post = (m.group("cur_post") or "").lower()
        if not (cur_pre or cur_post or unit in ("억", "천만", "만", "million", "mil", "k")):
            continue
        # skip things that look like years / mileage
        if re.fullmatch(r"(?:19|20)\d{2}", m.group("num")) and not (cur_pre or cur_post):
            continue
        tail = low[m.end() : m.end() + 4].strip()
        if tail.startswith(("km", "킬", "키", "kilo")):
            continue
        num = _to_number(m.group("num"))
        currency = default_currency
        if cur_pre in ("$", "usd", "us$") or cur_post in ("달러", "dollar", "dollars", "usd"):
            currency = "USD"
        elif cur_pre in ("₩", "krw") or cur_post in ("원", "만원", "krw", "won"):
            currency = "KRW"
        mult = 1.0
        if unit == "억":
            mult = 100_000_000
        elif unit == "천만":
            mult = 10_000_000
        elif unit == "천":
            mult = 1_000
        elif unit == "만" or cur_post == "만원":
            mult = 10_000
        elif unit in ("million", "mil", "m"):
            mult = 1_000_000
        elif unit == "k":
            mult = 1_000
        if cur_post == "만원" and unit == "만":
            mult = 10_000
        amounts.append((num * mult, currency, m.start()))
    if not amounts:
        return {}
    out: dict[str, Any] = {"currency": amounts[0][1]}
    if len(amounts) >= 2:
        vals = sorted(a for a, _, _ in amounts[:2])
        out["budget_min"], out["budget_max"] = vals[0], vals[1]
        return out
    amount, _, pos = amounts[0]
    window = low[max(0, pos - 30) : pos + 30]
    if any(w in window for w in _LOWER_WORDS) and not any(w in window for w in _UPPER_WORDS):
        out["budget_min"] = amount
    else:
        out["budget_max"] = amount
    return out


def _parse_mileage(low: str) -> float | None:
    best: float | None = None
    for m in _MILEAGE_RE.finditer(low):
        num = _to_number(m.group("num"))
        unit = (m.group("unit") or "").lower()
        if unit == "만":
            num *= 10_000
        elif unit == "k":
            num *= 1_000
        best = num if best is None else max(best, num)
    return best


# --------------------------------------------------------------------------- #
# Claude parser (structured outputs)
# --------------------------------------------------------------------------- #
class ClaudeInquiryParser:
    """``client`` is for tests and dependency injection; without one the client is pinned (``pinned_client``)."""

    def __init__(
        self,
        model: str = DEFAULT_LLM_MODEL,
        client: Any | None = None,
        *,
        api_key_sha256: str | None = None,
        api_key_env: str = "ANTHROPIC_API_KEY",
    ) -> None:
        self.model = model
        self.client = client if client is not None else pinned_client(api_key_sha256, api_key_env)

    def parse(self, text: str, customer_id: str, *, inquiry_id: str | None = None, now: datetime | None = None, currency: str = "KRW", **overrides: Any) -> Inquiry:
        outgoing = redact_pii(text)  # only the redacted copy leaves the CRM; the Inquiry keeps the original
        if outgoing.total:
            log.info("redacted personal data before Claude parsing: %s", outgoing.counts)
        response = self.client.beta.messages.parse(
            model=self.model,
            max_tokens=4096,
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",  # re-run on Anthropic's recommended model if a safety classifier declines
            output_config={"effort": "low"},
            system=SYSTEM_PROMPT,
            messages=[{"role": "user", "content": outgoing.text}],
            output_format=InquiryExtraction,
        )
        if response.stop_reason == "refusal":
            details = getattr(response, "stop_details", None)
            raise InquiryParseError(f"model declined to parse the inquiry ({getattr(details, 'category', None)})")
        parsed: InquiryExtraction | None = response.parsed_output
        if parsed is None:
            raise InquiryParseError("no structured output returned")
        data: dict[str, Any] = {
            "inquiry_id": inquiry_id or new_id("Q"),
            "customer_id": customer_id,
            "created_at": now or utcnow(),
            "text": text,
            "source": "llm",
            "makes": [m.lower() for m in parsed.makes],
            "models": [m.lower() for m in parsed.models],
            "year_min": parsed.year_min,
            "year_max": parsed.year_max,
            "budget_min": parsed.budget_min,
            "budget_max": parsed.budget_max,
            "currency": (parsed.currency or currency).upper(),
            "mileage_max": parsed.mileage_max_km,
            "fuels": [f.lower() for f in parsed.fuels],
            "transmissions": [t.lower() for t in parsed.transmissions],
            "body_types": [b.lower() for b in parsed.body_types],
            "quantity": parsed.quantity or 1,
            "destination_country": parsed.destination_country,
        }
        data.update({k: v for k, v in overrides.items() if v is not None})
        return Inquiry(**data)


# --------------------------------------------------------------------------- #
# Facade
# --------------------------------------------------------------------------- #
class InquiryParser:
    def __init__(
        self,
        *,
        use_llm: bool = False,
        model: str = DEFAULT_LLM_MODEL,
        client: Any | None = None,
        api_key_sha256: str | None = None,
        api_key_env: str = "ANTHROPIC_API_KEY",
    ) -> None:
        self.rules = RuleBasedInquiryParser()
        self.llm: ClaudeInquiryParser | None = None
        if use_llm:
            try:
                self.llm = ClaudeInquiryParser(model=model, client=client, api_key_sha256=api_key_sha256, api_key_env=api_key_env)
            except Exception as exc:  # account not pinned / key mismatch / anthropic missing
                log.warning("LLM inquiry parser unavailable (%s); using rule-based parser", exc)

    def parse(self, text: str, customer_id: str, **kwargs: Any) -> Inquiry:
        if self.llm is not None:
            try:
                return self.llm.parse(text, customer_id, **kwargs)
            except Exception as exc:  # network / refusal / schema problems -> deterministic fallback
                log.warning("LLM inquiry parsing failed (%s); falling back to rules", exc)
        return self.rules.parse(text, customer_id, **kwargs)


__all__ = [
    "AccountPinError",
    "ClaudeInquiryParser",
    "InquiryExtraction",
    "InquiryParseError",
    "InquiryParser",
    "RuleBasedInquiryParser",
    "SYSTEM_PROMPT",
    "key_fingerprint",
    "pinned_client",
]
