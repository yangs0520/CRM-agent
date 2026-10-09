import numpy as np

from crm_agent.vectorize import FeatureSpace, tokenize
from tests.conftest import make_inquiry, make_vehicle


def test_layout_and_dim(space):
    assert space.dim > 0
    slices = space.group_slices()
    assert set(slices) == {"year", "mileage_km", "price", "displacement_cc", "make", "fuel", "transmission", "body_type", "text"}
    assert slices["text"].stop == space.dim


def test_missing_values_are_neutral(space):
    q = make_inquiry()  # no preferences at all
    vec = space.transform_inquiry(q)
    assert np.allclose(vec, 0.0)
    v = make_vehicle(fuel=None, body_type=None, displacement_cc=None)
    vv = space.encode_vehicle(v)
    s = space.group_slices()
    assert np.allclose(vv[s["fuel"]], 0.0) and np.allclose(vv[s["body_type"]], 0.0) and vv[s["displacement_cc"]][0] == 0.0


def test_inquiry_and_vehicle_share_space(space):
    v = make_vehicle()
    q = make_inquiry(makes=["Hyundai"], body_types=["SUV"], fuels=["diesel"], year_min=2018, year_max=2020, budget_max=22_000_000, mileage_max=100_000)
    other = make_vehicle("V2", make="kia", model="k5", body_type="sedan", fuel="gasoline", price=9_000_000, year=2016)
    qv = space.transform_inquiry(q)
    sim_match = float(qv @ space.transform_vehicle(v)) / (np.linalg.norm(qv) * np.linalg.norm(space.transform_vehicle(v)))
    sim_other = float(qv @ space.transform_vehicle(other)) / (np.linalg.norm(qv) * np.linalg.norm(space.transform_vehicle(other)))
    assert sim_match > sim_other > -1


def test_multi_hot_shares_mass(space):
    q = make_inquiry(makes=["hyundai", "kia"])
    raw = space.encode_inquiry(q)
    seg = raw[space.group_slices()["make"]]
    assert np.isclose(seg.sum(), 1.0) and np.count_nonzero(seg) == 2


def test_weights_scale_groups(space):
    v = make_vehicle()
    raw = space.encode_vehicle(v)
    space.weights["make"] = 4.0
    weighted = space.transform_vehicle(v)
    s = space.group_slices()["make"]
    assert np.allclose(weighted[s], raw[s] * 2.0)


def test_roundtrip_serialisation(space):
    q = make_inquiry(makes=["kia"], budget_max=15_000_000, text="sorento diesel")
    restored = FeatureSpace.from_dict(space.to_dict())
    assert np.allclose(restored.transform_inquiry(q), space.transform_inquiry(q))
    assert restored.base_currency == space.base_currency


def test_currency_conversion(space):
    assert space.base_currency == "KRW"
    assert space.convert(10_000, "USD", "KRW") == 10_000 * 1350.0
    assert np.isclose(space.convert(13_500_000, "KRW", "USD"), 10_000)
    q_usd = make_inquiry(budget_max=10_000, currency="USD")
    q_krw = make_inquiry(budget_max=13_500_000, currency="KRW")
    assert np.allclose(space.transform_inquiry(q_usd), space.transform_inquiry(q_krw))


def test_reweight_matches_fresh_transform(space):
    v = make_vehicle()
    old = dict(space.weights)
    before = space.transform_vehicle(v)
    space.weights["price"] = 3.0
    space.weights["text"] = 0.1
    assert np.allclose(space.reweight(before, old), space.transform_vehicle(v))


def test_tokenize_handles_korean():
    assert "쏘렌토" in tokenize("쏘렌토 디젤 2019")
    assert tokenize(None) == []
