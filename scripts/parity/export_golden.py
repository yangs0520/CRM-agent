"""Export golden outputs from the Python reference implementation (PRD §3 R7 parity).

    python3 scripts/parity/export_golden.py packages/agent/test/golden

The TypeScript port must reproduce these outputs exactly: redaction, rule-based
parsing, offer prices, money formatting and constraint decisions. Inputs include
the porting pitfalls named in the PRD - Hangul next to ASCII words (Python's \\w
and \\b are Unicode-aware), non-ASCII and astral digits, emoji before a keyword
window (Python counts code points, JavaScript UTF-16 units), Python-only whitespace
(U+0085 is \\s, U+FEFF is not), dotless ı under IGNORECASE, (?m)^ next to U+2028,
case mixes and .5 rounding ties.
"""

from __future__ import annotations

import json
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from crm_agent.llm import RuleBasedInquiryParser  # noqa: E402
from crm_agent.models import AgentConfig, Inquiry, Vehicle  # noqa: E402
from crm_agent.privacy import redact_pii  # noqa: E402
from crm_agent.models import Customer, ScoredVehicle  # noqa: E402
from crm_agent.targeting import applied_price, check_constraints, offer_price, render_message  # noqa: E402
from crm_agent.utils import fmt_km, fmt_money  # noqa: E402
from crm_agent.vectorize import FeatureSpace  # noqa: E402

NOW = datetime(2026, 10, 9, 10, 0, tzinfo=timezone.utc)

REDACTION_INPUTS = [
    "Looking for 5 units diesel SUV, Santa Fe or Sorento, 2018 or newer, under 100,000 km, budget up to 2500만원 each. Ship to Almaty.",
    "Need gasoline sedans Sonata / K5 2017-2020, max 120,000 km, budget $12,000 per car, 3 cars for Jordan.",
    "쏘렌토 13대 2019년식, 가솔린, 차주 월요일 출고 희망",
    "model name: Sorento, 2019-2021, +25% margin, lot 0123, 08.2019 registration",
    "Hello, my WhatsApp: +7 701 123 4567 2 units Sorento diesel 2019+.\nName: John Smith\nemail john.smith@example.com, tel 010-1234-5678, office 02-123-4567\n차량번호 12가3456, 서울12가 3456, 소유자: 홍길동 쏘렌토 2대\nVIN KNAPH81ABH7123456, card 1234 5678 9012 3456, 주민번호 900101-1234567\nbudget 2500만원, 100,000 km, ship to Almaty. Viber 7701234567",
    "call +82 10 9876 5432",
    "연락처010-1234-5678 로 연락 주세요",
    "연락처whatsapp 7701234567",
    "문의whatsapp: 7701234567",
    "PHONE: +971 50 123 4567, Telegram 79161234567",
    "OWNER: Kim Minsu, owner: kim minsu, NAME: Lee",
    "name: John Doe\n  contact person: Ali Hassan\n(name: Mary)",
    "vin knaph81abh7123456 and KMHJ381ABCD123456",
    "전화번호 ０１０-１２３４-５６７８",
    "phone +٩٧١ ٥٠ ١٢٣ ٤٥٦٧",
    "번호12가3456 서울 12 가 3456 경기1나2345",
    "id 900101-1234567 card 4111-1111-1111-1111",
    "Hyundai 2019 under 15만km, 3대, budget 1500만원",
    "이름: 김철수, 성명:박영희",
    "Name: John Smith\u2028name: Mary Jones",
    "whatsapp\x857701234567",
    "연락처\ufeff010-1234-5678",
    "mobıle 7701234567, MOBİLE 7701234568",
    "VIN knaph81abh7123456ı",
    "📱010-1234-5678📱 소유자: 홍길동🙂 VIN KNAPH81ABH7123456😀",
]

PARSER_INPUTS = [
    "Looking for 5 units diesel SUV, Santa Fe or Sorento, 2018 or newer, under 100,000 km, budget up to 2500만원 each. Ship to Almaty.",
    "Need gasoline sedans Sonata / K5 2017-2020, max 120,000 km, budget $12,000 per car, 3 cars for Jordan.",
    "Carnival or Starex diesel van 2016 이상 주행 15만km 이하 예산 1500만원 2대 필리핀 선적",
    "예산 2천만원 이상 3천만원 이하 쏘렌토 디젤 2019년식 이상 주행 10만km 이하 3대 러시아",
    "between $10,000 and $15,000, Sonata 2018, automatic, 100k km max",
    "Genesis G80 or GV80 2019+ under 60,000 km, budget 5000만원, Dubai.",
    "현대 투싼 가솔린 오토 2020년 이하",
    "Kia Sorento 2019 diesel 2000만원",
    "Need 2 units Sorento 2019-2021 budget $15k, Bishkek",
    "budget 25 million won for Palisade or Mohave 4wd",
    "예산 1억 이하 GV80 2021년식 이상 1대",
    "Sportage LPG 2017 under 80k km budget around $9,500 Tashkent uzbekistan",
    "Нужен Sorento дизель 2019+, пробег до 100 000 км, бюджет $14000",
    "１５００만원 쏘렌토 ２０１９년식 이상",
    "Porter 2 or Bongo truck manual, 2015 or older, budget from 800만원, Mongolia",
    "need ev6 or ioniq electric 2022+ budget usd 25000",
    "Grandeur hybrid 2020, at least $13000 no more than $16000, Chile",
    "Sonata 2018 budget 1500 dollars",
    "이후 😀😀😀😀😀😀😀😀😀😀😀😀 2019 sorento",
    "from 🚗🚗🚗🚗🚗🚗🚗🚗🚗🚗🚗🚗🚗🚗 2000만원 sorento",
    "Sorento 𝟐𝟎𝟏𝟗 budget 𝟐𝟎𝟎𝟎만원",
    "Need 3 unıts Sonata 2018 budget 15 mıllıon",
    "Sorento 2019 budget 2500\ufeff만원",
    "Sorento 2019 budget 2500\x85만원 3\x85대",
    "Kia 😀 2019-2021 ٢٥٠٠만원 150٬000 km",
]

OFFER_CASES = [
    dict(price=20_000_000),
    dict(price=17_000_000, hammer_price=18_370_000, auction_result="won"),
    dict(auction_result="won"),
    dict(price=17_000_000, reserve_price=16_000_000, auction_result="passed"),
    dict(auction_result="passed"),
    dict(hammer_price=18_000_000, auction_result="sold_other"),
    dict(price=19_000_000, transaction_price=17_600_000, auction_result="purchased"),
    dict(auction_result="purchased"),
    dict(price=19_000_000, transaction_price=21_000_000, auction_result="sold"),
    dict(price=10_001, currency="USD"),
    dict(price=17_300_000),
    dict(price=12_345_678),
    dict(price=99_999, currency="EUR"),
]

MONEY_INPUTS = [0, 9_999, 10_000, 15_805_000, 22_965_000, 25_000_000, 1_234_567_890, 12_500, 0.5, 1.5, 2.5]


def base_vehicle(**kw) -> dict:
    d = dict(vehicle_id="V1", make="hyundai", model="santa fe", year=2019, mileage_km=80_000, price=20_000_000, fuel="diesel", body_type="suv")
    d.update(kw)
    return d


CONSTRAINT_CASES = [
    (dict(budget_max=25_000_000), base_vehicle(price=20_000_000)),
    (dict(budget_max=25_000_000), base_vehicle(price=22_000_000)),
    (dict(budget_max=25_000_000), base_vehicle(price=24_000_000)),
    (dict(budget_min=20_000_000), base_vehicle(price=15_000_000)),
    (dict(budget_min=20_000_000, budget_max=30_000_000), base_vehicle(price=17_000_000)),
    (dict(budget_max=20_000, currency="USD"), base_vehicle(price=20_000_000)),
    (dict(budget_max=15_000, currency="USD"), base_vehicle(price=20_000_000)),
    (dict(year_min=2018, year_max=2020), base_vehicle(year=2021)),
    (dict(year_min=2018), base_vehicle(year=2016)),
    (dict(mileage_max=70_000), base_vehicle(mileage_km=80_000)),
    (dict(mileage_max=60_000), base_vehicle(mileage_km=80_000)),
    (dict(makes=["Hyundai"], body_types=["SUV"], fuels=["diesel"]), base_vehicle()),
    (dict(makes=["kia"]), base_vehicle()),
    (dict(fuels=["gasoline"]), base_vehicle()),
    (dict(budget_max=30_000_000), base_vehicle(hammer_price=18_000_000, auction_result="sold_other")),
    (dict(), base_vehicle(auction_result="passed")),
    (dict(budget_max=30_000_000, year_min=2019, mileage_max=100_000), base_vehicle(price=19_000_000, transaction_price=17_600_000, auction_result="purchased")),
]


TITLE_INPUTS = ["santa fe", "mercedes-benz", "gv80", "k5x", "o'neil", "쏘렌토abc", "straße", "ßx", "ǆemal", "ﬁat", "ΣΑΣ ΟΔΟΣ", "İstanbul", "ⓐbc", "ǅx", "ᾳb", "ɤx", "ƛ", "ა", "MOHAVE", "x-ray_2nd"]

MESSAGE_VEHICLES = [
    base_vehicle(vehicle_id="V1", model="santa fe", price=17_300_000, transmission="auto", auction_house="Glovis", lot_no="0123", auction_date="2026-10-11"),
    base_vehicle(vehicle_id="V2", make="mercedes-benz", model="gle 300d", hammer_price=18_370_000, auction_result="won", fuel=None, lot_no="77"),
    base_vehicle(vehicle_id="V3", make="kia", model="k5", reserve_price=None, auction_result="passed", auction_house="Lotte"),
    base_vehicle(vehicle_id="V4", make="genesis", model="gv80", price=10_001, currency="USD", mileage_km=12_345.5),
]
MESSAGE_CASES = [
    ("ko", ["V1", "V2", "missing", "V3", "V4"]),
    ("en", ["V4", "V1", "V2"]),
    ("KO-kr", []),
    ("", ["V3"]),
]


def main(out_dir: str) -> None:
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    cfg = AgentConfig()

    redaction = [{"input": t, **(lambda r: {"text": r.text, "counts": r.counts})(redact_pii(t))} for t in REDACTION_INPUTS]

    parser = RuleBasedInquiryParser()
    parsed = []
    for t in PARSER_INPUTS:
        q = parser.parse(t, "C1", inquiry_id="Q1", now=NOW).model_dump(mode="json")
        q.pop("inquiry_id"), q.pop("created_at")
        parsed.append({"input": t, "inquiry": q})

    offers = []
    for kw in OFFER_CASES:
        v = Vehicle(**base_vehicle(**kw))
        offers.append({"vehicle": v.model_dump(mode="json"), "applied_price": applied_price(v), "offer_price": offer_price(v, cfg)})
    offers_13 = [{"vehicle": Vehicle(**base_vehicle(price=20_000_000)).model_dump(mode="json"), "markup": 1.3,
                  "offer_price": offer_price(Vehicle(**base_vehicle(price=20_000_000)), AgentConfig(offer_markup=1.3))}]

    money = [{"amount": a, "KRW": fmt_money(a, "KRW"), "USD": fmt_money(a, "USD"), "EUR": fmt_money(a, "EUR"), "km": fmt_km(a)} for a in MONEY_INPUTS]

    space = FeatureSpace(fx_rates=cfg.fx_rates)
    constraints = []
    for qkw, vkw in CONSTRAINT_CASES:
        q = Inquiry(inquiry_id="Q1", customer_id="C1", created_at=NOW, **qkw)
        v = Vehicle(**vkw)
        constraints.append({"inquiry": q.model_dump(mode="json"), "vehicle": v.model_dump(mode="json"), "reasons": check_constraints(q, v, cfg, space)})

    by_id = {v["vehicle_id"]: Vehicle(**v) for v in MESSAGE_VEHICLES}
    messages = []
    for lang, ids in MESSAGE_CASES:
        customer = Customer(customer_id="C1", name="Almaty Motors", language=lang)
        picks = [ScoredVehicle(vehicle_id=i, cluster_id=None, label="", price=0.0, similarity=1.0, score=1.0) for i in ids]
        subject, body = render_message(Inquiry(inquiry_id="Q7", customer_id="C1", created_at=NOW), customer, picks, by_id, cfg)
        messages.append({"language": lang, "picks": ids, "subject": subject, "body": body})

    files = {
        "redaction.json": redaction,
        "parser.json": parsed,
        "offer_price.json": offers + offers_13,
        "money.json": money,
        "constraints.json": {"config": cfg.model_dump(mode="json"), "cases": constraints},
        "title.json": [{"input": t, "title": t.title()} for t in TITLE_INPUTS],
        "message.json": {"vehicles": [by_id[v["vehicle_id"]].model_dump(mode="json") for v in MESSAGE_VEHICLES], "cases": messages},
    }
    for name, data in files.items():
        (out / name).write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        print(f"{name}: {len(data) if isinstance(data, list) else len(data['cases'])} cases")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "packages/agent/test/golden")
