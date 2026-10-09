from __future__ import annotations

from datetime import datetime, timezone

import pytest

from crm_agent.agent import CRMAgent
from crm_agent.models import Customer, Inquiry, Vehicle
from crm_agent.sample_data import generate, write_sample
from crm_agent.vectorize import FeatureSpace

NOW = datetime(2026, 10, 9, 10, 0, tzinfo=timezone.utc)


def fixed_now() -> datetime:
    return NOW


@pytest.fixture
def sample():
    return generate(seed=7)


@pytest.fixture
def sample_ws(tmp_path):
    ws = tmp_path / "ws"
    write_sample(ws)
    return ws


@pytest.fixture
def agent(sample_ws):
    return CRMAgent(sample_ws, now_fn=fixed_now)


@pytest.fixture
def space(sample) -> FeatureSpace:
    return FeatureSpace().fit(sample["vehicles"])


def make_vehicle(vid="V1", **kw) -> Vehicle:
    base = dict(
        vehicle_id=vid,
        make="hyundai",
        model="santa fe",
        year=2019,
        mileage_km=80_000,
        price=20_000_000,
        fuel="diesel",
        transmission="auto",
        body_type="suv",
        displacement_cc=2200,
    )
    base.update(kw)
    return Vehicle(**base)


def make_inquiry(qid="Q1", customer_id="C1", **kw) -> Inquiry:
    base = dict(inquiry_id=qid, customer_id=customer_id, created_at=NOW)
    base.update(kw)
    return Inquiry(**base)


def make_customer(cid="C1", **kw) -> Customer:
    base = dict(customer_id=cid, name=f"Customer {cid}", country="KZ", language="en")
    base.update(kw)
    return Customer(**base)
