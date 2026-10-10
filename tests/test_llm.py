from types import SimpleNamespace

import pytest

from crm_agent.llm import (
    AccountPinError,
    ClaudeInquiryParser,
    InquiryExtraction,
    InquiryParseError,
    InquiryParser,
    RuleBasedInquiryParser,
    key_fingerprint,
    pinned_client,
)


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


# --------------------------------------------------------------------------- #
# PRD Q3: Claude parsing is pinned to the company account and never sees personal data
# --------------------------------------------------------------------------- #
def test_claude_receives_redacted_text_and_inquiry_keeps_original():
    client = _fake_client(SimpleNamespace(stop_reason="end_turn", parsed_output=InquiryExtraction(models=["sorento"])))
    text = "Sorento diesel 2019, WhatsApp +7 701 123 4567, john@example.com, 차량번호 12가3456, VIN KNAPH81ABH7123456"
    q = ClaudeInquiryParser(client=client).parse(text, "C1")
    sent = client.beta.messages.calls[0]["messages"][0]["content"]
    for secret in ("701 123 4567", "john@example.com", "12가3456", "7123456"):
        assert secret not in sent
    assert "Sorento diesel 2019" in sent and "KNAPH81ABH7******" in sent
    assert q.text == text  # the CRM ledger keeps the original


@pytest.fixture
def clean_env(monkeypatch):
    for var in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "COMPANY_CLAUDE_KEY"):
        monkeypatch.delenv(var, raising=False)
    return monkeypatch


def test_key_fingerprint_format():
    fp = key_fingerprint("sk-ant-test")
    assert fp.startswith("sha256:") and len(fp) == len("sha256:") + 64 and "sk-ant" not in fp


def test_pinned_client_refuses_without_pin_or_with_another_key(clean_env):
    clean_env.setenv("ANTHROPIC_API_KEY", "sk-ant-other")
    with pytest.raises(AccountPinError, match="no pinned key"):
        pinned_client(None)
    with pytest.raises(AccountPinError, match="not the pinned account key"):
        pinned_client(key_fingerprint("sk-ant-company"))
    clean_env.delenv("ANTHROPIC_API_KEY")
    with pytest.raises(AccountPinError, match="is not set"):
        pinned_client(key_fingerprint("sk-ant-company"))


def test_pinned_client_refuses_other_credentials_and_endpoints(clean_env):
    clean_env.setenv("ANTHROPIC_API_KEY", "sk-ant-company")
    pin = key_fingerprint("sk-ant-company")
    clean_env.setenv("ANTHROPIC_AUTH_TOKEN", "token-of-another-account")
    with pytest.raises(AccountPinError, match="ANTHROPIC_AUTH_TOKEN"):
        pinned_client(pin)
    clean_env.delenv("ANTHROPIC_AUTH_TOKEN")
    clean_env.setenv("ANTHROPIC_BASE_URL", "https://llm-proxy.example.com")
    with pytest.raises(AccountPinError, match="ANTHROPIC_BASE_URL"):
        pinned_client(pin)


def test_pinned_client_binds_the_key_and_the_anthropic_endpoint(clean_env):
    pytest.importorskip("anthropic")
    clean_env.setenv("COMPANY_CLAUDE_KEY", "sk-ant-company")
    client = pinned_client(key_fingerprint("sk-ant-company").removeprefix("sha256:").upper(), "COMPANY_CLAUDE_KEY")
    assert client.api_key == "sk-ant-company"
    assert str(client.base_url).rstrip("/") == "https://api.anthropic.com"


def test_facade_stays_on_rules_when_the_account_is_not_pinned(clean_env):
    clean_env.setenv("ANTHROPIC_API_KEY", "sk-ant-company")
    facade = InquiryParser(use_llm=True)  # no pin configured
    assert facade.llm is None
    assert facade.parse("Kia Sorento 2019 diesel 2000만원", "C1").source == "rules"


def test_llm_pin_cli_stores_only_the_fingerprint(tmp_path, clean_env, capsys):
    from crm_agent.cli import main
    from crm_agent.storage import Workspace

    ws = tmp_path / "ws"
    assert main(["-w", str(ws), "init"]) == 0
    clean_env.setenv("ANTHROPIC_API_KEY", "sk-ant-company")
    assert main(["-w", str(ws), "llm-pin", "--save"]) == 0
    assert capsys.readouterr().out.strip().endswith(key_fingerprint("sk-ant-company"))
    config_text = Workspace(ws).path("config").read_text(encoding="utf-8")
    assert key_fingerprint("sk-ant-company") in config_text and "sk-ant-company" not in config_text.replace(key_fingerprint("sk-ant-company"), "")
