"""VECTORIZATION: one feature space shared by auction vehicles and customer inquiries.

Vehicles and inquiries are encoded into the *same* vector so an inquiry can be
searched directly against vehicle clusters, and customer profiles (aggregates of
inquiry / purchase vectors) live in that space too.

Encoding rules
--------------
* numeric groups (year, mileage, price, displacement): robust scaling to
  [-1, 1] around the vehicle median, so 0 means "unknown / no preference".
* categorical groups (make, fuel, transmission, body type): one-hot for a
  vehicle, multi-hot (1/n each) for an inquiry that accepts several values.
* text group: hashed bag of words over tags / free text (stable md5 hashing).
* every group has a weight; the feedback loop may tune the weights. Weights are
  applied as sqrt(w) per dimension so cosine similarity sees weight w per group.
"""

from __future__ import annotations

import hashlib
import json
import re
from typing import Any, Iterable

import numpy as np

from .models import Inquiry, Vehicle

NUMERIC_FEATURES: tuple[str, ...] = ("year", "mileage_km", "price", "displacement_cc")
CATEGORICAL_FEATURES: tuple[str, ...] = ("make", "fuel", "transmission", "body_type")
TEXT_FEATURE = "text"

DEFAULT_WEIGHTS: dict[str, float] = {
    "year": 1.0,
    "mileage_km": 1.0,
    "price": 1.5,
    "displacement_cc": 0.5,
    "make": 1.5,
    "fuel": 1.0,
    "transmission": 0.5,
    "body_type": 1.2,
    TEXT_FEATURE: 0.3,
}

_TOKEN_RE = re.compile(r"\w+", re.UNICODE)

# units of KRW per 1 unit of currency; overridable via AgentConfig.fx_rates
DEFAULT_FX_RATES: dict[str, float] = {"KRW": 1.0, "USD": 1350.0, "EUR": 1480.0, "JPY": 9.0, "AED": 367.0, "RUB": 14.0, "CNY": 190.0}


def normalize_category(value: str | None) -> str | None:
    if value is None:
        return None
    v = str(value).strip().lower()
    return v or None


def tokenize(text: str | None) -> list[str]:
    if not text:
        return []
    return [t for t in _TOKEN_RE.findall(text.lower()) if len(t) >= 2]


class FeatureSpace:
    """Fit on vehicles, then transform vehicles and inquiries consistently."""

    def __init__(self, weights: dict[str, float] | None = None, text_dims: int = 32, fx_rates: dict[str, float] | None = None) -> None:
        self.weights: dict[str, float] = dict(DEFAULT_WEIGHTS)
        if weights:
            self.weights.update(weights)
        self.text_dims = int(text_dims)
        self.fx_rates: dict[str, float] = dict(DEFAULT_FX_RATES)
        if fx_rates:
            self.fx_rates.update({k.upper(): float(v) for k, v in fx_rates.items()})
        self.base_currency = "KRW"
        self.numeric_stats: dict[str, tuple[float, float, float]] = {}  # (p5, median, p95)
        self.vocab: dict[str, list[str]] = {}
        self._layout: list[tuple[str, int, int]] = []
        self._fitted = False

    # ------------------------------------------------------------------ fit
    def fit(self, vehicles: Iterable[Vehicle]) -> "FeatureSpace":
        vehicles = list(vehicles)
        if not vehicles:
            raise ValueError("FeatureSpace.fit needs at least one vehicle")
        currencies = [v.currency.upper() for v in vehicles]
        self.base_currency = max(set(currencies), key=currencies.count)
        for feat in NUMERIC_FEATURES:
            if feat == "price":
                vals = np.array([self.to_base(v.price, v.currency) for v in vehicles], dtype=float)
            else:
                vals = np.array(
                    [float(getattr(v, feat)) for v in vehicles if getattr(v, feat) is not None], dtype=float
                )
            if vals.size == 0:
                self.numeric_stats[feat] = (0.0, 0.0, 0.0)
            else:
                p5, med, p95 = np.percentile(vals, [5, 50, 95])
                self.numeric_stats[feat] = (float(p5), float(med), float(p95))
        for feat in CATEGORICAL_FEATURES:
            cats = {normalize_category(getattr(v, feat)) for v in vehicles}
            cats.discard(None)
            self.vocab[feat] = sorted(cats)  # type: ignore[arg-type]
        self._build_layout()
        self._fitted = True
        return self

    def _build_layout(self) -> None:
        layout: list[tuple[str, int, int]] = []
        pos = 0
        for feat in NUMERIC_FEATURES:
            layout.append((feat, pos, pos + 1))
            pos += 1
        for feat in CATEGORICAL_FEATURES:
            n = len(self.vocab.get(feat, []))
            layout.append((feat, pos, pos + n))
            pos += n
        layout.append((TEXT_FEATURE, pos, pos + self.text_dims))
        self._layout = layout

    @property
    def fitted(self) -> bool:
        return self._fitted

    @property
    def dim(self) -> int:
        return self._layout[-1][2] if self._layout else 0

    @property
    def groups(self) -> list[str]:
        return [g for g, _, _ in self._layout]

    def group_slices(self) -> dict[str, slice]:
        return {g: slice(a, b) for g, a, b in self._layout}

    def layout(self) -> list[tuple[str, int, int]]:
        """(group, start, end) triples in vector order."""
        return list(self._layout)

    def fingerprint(self) -> str:
        """Stable id of this exact coordinate system (layout, vocab, scaling stats, weights, FX)."""
        self._check()
        payload = json.dumps(self.to_dict(), sort_keys=True, ensure_ascii=True)
        return "fs-" + hashlib.sha1(payload.encode("utf-8")).hexdigest()[:12]

    # ------------------------------------------------------------- currency
    def convert(self, amount: float | None, from_currency: str | None, to_currency: str | None) -> float | None:
        if amount is None:
            return None
        src = self.fx_rates.get((from_currency or self.base_currency).upper(), 1.0)
        dst = self.fx_rates.get((to_currency or self.base_currency).upper(), 1.0)
        return float(amount) * src / dst

    def to_base(self, amount: float | None, currency: str | None) -> float | None:
        return self.convert(amount, currency, self.base_currency)

    # ------------------------------------------------------------- encoding
    def scale_numeric(self, feat: str, value: float | None) -> float:
        if value is None:
            return 0.0
        lo, med, hi = self.numeric_stats.get(feat, (0.0, 0.0, 0.0))
        span = hi - lo
        if span <= 0:
            return 0.0
        return float(np.clip((float(value) - med) / span * 2.0, -1.0, 1.0))

    def _encode_categorical(self, feat: str, values: list[str | None]) -> np.ndarray:
        vocab = self.vocab.get(feat, [])
        out = np.zeros(len(vocab), dtype=float)
        norm = [normalize_category(v) for v in values]
        norm = [v for v in norm if v is not None and v in vocab]
        if not norm:
            return out
        share = 1.0 / len(norm)
        for v in norm:
            out[vocab.index(v)] += share
        return out

    def encode_text(self, tokens: Iterable[str]) -> np.ndarray:
        out = np.zeros(self.text_dims, dtype=float)
        if self.text_dims == 0:
            return out
        for tok in tokens:
            digest = hashlib.md5(tok.encode("utf-8")).digest()
            idx = int.from_bytes(digest[:4], "little") % self.text_dims
            sign = 1.0 if digest[4] & 1 else -1.0
            out[idx] += sign
        norm = np.linalg.norm(out)
        return out / norm if norm > 0 else out

    def encode_vehicle(self, v: Vehicle) -> np.ndarray:
        """Unweighted vector for a vehicle."""
        self._check()
        parts = [
            np.array([self.scale_numeric(f, self.to_base(v.price, v.currency) if f == "price" else getattr(v, f))])
            for f in NUMERIC_FEATURES
        ]
        for feat in CATEGORICAL_FEATURES:
            parts.append(self._encode_categorical(feat, [getattr(v, feat)]))
        tokens = tokenize(" ".join([v.model, v.make, *(v.tags or [])]))
        parts.append(self.encode_text(tokens))
        return np.concatenate(parts)

    def encode_inquiry(self, q: Inquiry) -> np.ndarray:
        """Unweighted vector for an inquiry (ranges collapse to a preferred point)."""
        self._check()
        year = _midpoint(q.year_min, q.year_max, lo_only=lambda a: a + 2, hi_only=lambda b: b - 2)
        price = self.to_base(_midpoint(q.budget_min, q.budget_max, lo_only=lambda a: a * 1.15, hi_only=lambda b: b * 0.85), q.currency)
        mileage = None if q.mileage_max is None else q.mileage_max * 0.75
        parts = [
            np.array([self.scale_numeric("year", year)]),
            np.array([self.scale_numeric("mileage_km", mileage)]),
            np.array([self.scale_numeric("price", price)]),
            np.array([0.0]),  # displacement is rarely requested explicitly
        ]
        parts.append(self._encode_categorical("make", list(q.makes)))
        parts.append(self._encode_categorical("fuel", list(q.fuels)))
        parts.append(self._encode_categorical("transmission", list(q.transmissions)))
        parts.append(self._encode_categorical("body_type", list(q.body_types)))
        tokens = tokenize(" ".join([*q.models, *q.makes, q.text or ""]))
        parts.append(self.encode_text(tokens))
        return np.concatenate(parts)

    # -------------------------------------------------------------- weights
    def weight_vector(self) -> np.ndarray:
        self._check()
        w = np.ones(self.dim, dtype=float)
        for g, a, b in self._layout:
            w[a:b] = np.sqrt(max(0.0, float(self.weights.get(g, 1.0))))
        return w

    def apply_weights(self, raw: np.ndarray) -> np.ndarray:
        return raw * self.weight_vector()

    def transform_vehicle(self, v: Vehicle) -> np.ndarray:
        return self.apply_weights(self.encode_vehicle(v))

    def transform_inquiry(self, q: Inquiry) -> np.ndarray:
        return self.apply_weights(self.encode_inquiry(q))

    def transform_vehicles(self, vehicles: Iterable[Vehicle]) -> np.ndarray:
        rows = [self.transform_vehicle(v) for v in vehicles]
        return np.vstack(rows) if rows else np.zeros((0, self.dim))

    def reweight(self, raw_or_weighted: np.ndarray, old_weights: dict[str, float]) -> np.ndarray:
        """Re-express a vector built under *old_weights* with the current weights."""
        self._check()
        out = raw_or_weighted.astype(float).copy()
        for g, a, b in self._layout:
            old = np.sqrt(max(0.0, float(old_weights.get(g, 1.0))))
            new = np.sqrt(max(0.0, float(self.weights.get(g, 1.0))))
            if old > 0:
                out[a:b] = out[a:b] / old * new
            else:
                out[a:b] = 0.0
        return out

    # ---------------------------------------------------------- explanation
    def group_agreement(self, a: np.ndarray, b: np.ndarray) -> dict[str, float]:
        """Cosine agreement per feature group between two (weighted) vectors."""
        out: dict[str, float] = {}
        for g, lo, hi in self._layout:
            x, y = a[lo:hi], b[lo:hi]
            nx, ny = np.linalg.norm(x), np.linalg.norm(y)
            out[g] = float(np.dot(x, y) / (nx * ny)) if nx > 0 and ny > 0 else 0.0
        return out

    def describe_centroid(self, centroid: np.ndarray) -> dict[str, Any]:
        """Human-readable summary of a centroid: dominant categories + numeric tendency."""
        self._check()
        desc: dict[str, Any] = {}
        w = self.weight_vector()
        raw = np.divide(centroid, w, out=np.zeros_like(centroid), where=w > 0)
        for g, a, b in self._layout:
            if g in NUMERIC_FEATURES:
                desc[g] = self._unscale(g, float(raw[a]))
            elif g in CATEGORICAL_FEATURES:
                vocab = self.vocab.get(g, [])
                seg = raw[a:b]
                if len(vocab) and seg.max() > 0:
                    order = np.argsort(-seg)[:3]
                    desc[g] = [vocab[i] for i in order if seg[i] > 0.05]
                else:
                    desc[g] = []
        return desc

    def _unscale(self, feat: str, scaled: float) -> float | None:
        lo, med, hi = self.numeric_stats.get(feat, (0.0, 0.0, 0.0))
        span = hi - lo
        if span <= 0:
            return None
        return float(med + scaled * span / 2.0)

    # --------------------------------------------------------- persistence
    def to_dict(self) -> dict[str, Any]:
        return {
            "weights": dict(self.weights),
            "text_dims": self.text_dims,
            "fx_rates": dict(self.fx_rates),
            "base_currency": self.base_currency,
            "numeric_stats": {k: list(v) for k, v in self.numeric_stats.items()},
            "vocab": {k: list(v) for k, v in self.vocab.items()},
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "FeatureSpace":
        fs = cls(weights=data.get("weights"), text_dims=int(data.get("text_dims", 32)), fx_rates=data.get("fx_rates"))
        fs.base_currency = str(data.get("base_currency", "KRW"))
        fs.numeric_stats = {k: tuple(float(x) for x in v) for k, v in data.get("numeric_stats", {}).items()}  # type: ignore[misc]
        fs.vocab = {k: list(v) for k, v in data.get("vocab", {}).items()}
        fs._build_layout()
        fs._fitted = True
        return fs

    def _check(self) -> None:
        if not self._fitted:
            raise RuntimeError("FeatureSpace is not fitted; call fit(vehicles) first")


def _midpoint(lo, hi, *, lo_only, hi_only):
    if lo is None and hi is None:
        return None
    if lo is not None and hi is not None:
        return (float(lo) + float(hi)) / 2.0
    if lo is not None:
        return float(lo_only(float(lo)))
    return float(hi_only(float(hi)))


__all__ = [
    "CATEGORICAL_FEATURES",
    "DEFAULT_FX_RATES",
    "DEFAULT_WEIGHTS",
    "FeatureSpace",
    "NUMERIC_FEATURES",
    "TEXT_FEATURE",
    "normalize_category",
    "tokenize",
]
