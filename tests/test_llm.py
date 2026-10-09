from types import SimpleNamespace

import pytest

from crm_agent.llm import ClaudeInquiryParser, InquiryExtraction, InquiryParseError, InquiryParser, RuleBasedInquiryParser


@pytest.mark.parametrize(
    "text,expected",
    [
        (
            "Looking for 5 units diesel SUV, Santa Fe or Sorento, 2018 or newer, under 100,000 km, budget up to 2500만원 each. Ship to Almaty.",
            dict(models=["santa fe", "sorento"], year_min=2018, year_max=None, budget_min=None, budget_max=25_000_000, currency="KRW", mileage_max=100_000, fuels=["diesel"], body_types=["suv"], quantity=5, destination_country="KZ"),
        ),
        (
            "Need gasoline sedans Sonata / K5 2017-2020, max 120,000 km, budget $12,000 per car, 3 cars for Jordan.",
            dict(models=["sonata", "k5"], year_min=2017, year_max=2020, budget_max=12_000, currency="USD", mileage_max=120_000, fuels=["gasoline"], quantity=3, destination_country="JO"),
        ),
        (
            "Carnival or Starex diesel van 2016 이상 주행 15만km 이하 예산 1500만원 2대 필리핀 선적",
            dict(models=["carnival", "starex"], year_min=2016, budget_max=15_000_000, mileage_max=150_000, fuels=["diesel"], body_types=["van"], quantity=2, destination_country="PH"),
        ),
        (
            "예산 2천만원 이상 3천만원 이하 쏘렌토 디젤 2019년식 이상 주행 10만km 이하 3대 러시아",
            dict(models=["sorento"], year_min=2019, budget_min=20_000_000, budget_max=30_000_000, mileage_max=100_000, fuels=["diesel"], quantity=3, destination_country="RU"),
        ),
        (
            "between $10,000 and $15,000, Sonata 2018, automatic, 100k km max",
            dict(models=["sonata"], year_min=2018, year_max=2018, budget_min=10_000, budget_max=15_000, currency="USD", mileage_max=100_000, transmissions=["auto"]),
        ),
        ("Genesis G80 or GV80 2019+ under 60,000 km, budget 5000만원, Dubai.", dict(makes=["genesis"], models=["g80", "gv80"], year_min=2019, budget_max=50_000_000, mileage_max=60_000, destination_country="AE")),
    ],
)
def test_rule_based_parser(text, expected):
    q = RuleBasedInquiryParser().parse(text, "C1", inquiry_id="Q1")
    for key, value in expected.items():
        assert getattr(q, key) == value, (key, getattr(q, key), value)
    assert q.text == text and q.source == "rules" and q.customer_id == "C1"


def test_rule_parser_make_without_model():
    q = RuleBasedInquiryParser().parse("현대 투싼 가솔린 오토 2020년 이하", "C2")
    assert q.makes == ["hyundai"] and q.models == ["tucson"] and q.fuels == ["gasoline"] and q.transmissions == ["auto"]
    assert q.year_max == 2020 and q.year_min is None


class _FakeMessages:
    def __init__(self, response):
        self.response = response
        self.calls = []

    def parse(self, **kwargs):
        self.calls.append(kwargs)
        return self.response


def _fake_client(response):
    return SimpleNamespace(beta=SimpleNamespace(messages=_FakeMessages(response)))


def test_claude_parser_uses_structured_output():
    extraction = InquiryExtraction(makes=["Hyundai"], models=["Santa Fe"], year_min=2018, budget_max=20_000_000, currency="krw", mileage_max_km=100_000, fuels=["Diesel"], body_types=["SUV"], quantity=3, destination_country="KZ")
    client = _fake_client(SimpleNamespace(stop_reason="end_turn", parsed_output=extraction))
    parser = ClaudeInquiryParser(model="claude-opus-5-5", client=client)
    q = parser.parse("any text", "C1", inquiry_id="Q9")
    assert q.makes == ["hyundai"] and q.models == ["santa fe"] and q.fuels == ["diesel"] and q.body_types == ["suv"]
    assert q.currency == "KRW" and q.mileage_max == 100_000 and q.quantity == 3 and q.source == "llm" and q.inquiry_id == "Q9"
    call = client.beta.messages.calls[0]
    assert call["model"] == "claude-opus-5-5" and call["output_format"] is InquiryExtraction
    assert call["fallbacks"] == "default" and "server-side-fallback-2026-07-01" in call["betas"]
    assert call["messages"] == [{"role": "user", "content": "any text"}] and call["output_config"]["effort"] == "low"


def test_claude_refusal_raises_and_facade_falls_back():
    client = _fake_client(SimpleNamespace(stop_reason="refusal", parsed_output=None, stop_details=SimpleNamespace(category="general_harms")))
    with pytest.raises(InquiryParseError):
        ClaudeInquiryParser(client=client).parse("text", "C1")
    facade = InquiryParser(use_llm=True, client=client)
    q = facade.parse("Kia Sorento 2019 diesel 2000만원", "C1")
    assert q.source == "rules" and q.models == ["sorento"] and q.budget_max == 20_000_000


def test_facade_prefers_llm_when_available():
    extraction = InquiryExtraction(makes=["kia"])
    facade = InquiryParser(use_llm=True, client=_fake_client(SimpleNamespace(stop_reason="end_turn", parsed_output=extraction)))
    assert facade.parse("anything", "C1").source == "llm"
    assert InquiryParser(use_llm=False).parse("kia", "C1").source == "rules"
