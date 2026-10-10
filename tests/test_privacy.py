import pytest

from crm_agent.privacy import redact_pii

PURCHASE_TEXTS = [
    "Looking for 5 units diesel SUV, Santa Fe or Sorento, 2018 or newer, under 100,000 km, budget up to 2500만원 each. Ship to Almaty.",
    "Need gasoline sedans Sonata / K5 2017-2020, max 120,000 km, budget $12,000 per car, 3 cars for Jordan.",
    "Carnival or Starex diesel van 2016 이상 주행 15만km 이하 예산 1500만원 2대 필리핀 선적",
    "예산 2천만원 이상 3천만원 이하 쏘렌토 디젤 2019년식 이상 주행 10만km 이하 3대 러시아",
    "between $10,000 and $15,000, Sonata 2018, automatic, 100k km max",
    "Genesis G80 or GV80 2019+ under 60,000 km, budget 5000만원, Dubai.",
    "쏘렌토 13대 2019년식, 가솔린, 차주 월요일 출고 희망",  # 차주 = next week here, not an owner label
    "model name: Sorento, 2019-2021, +25% margin, lot 0123, 08.2019 registration",
]


@pytest.mark.parametrize("text", PURCHASE_TEXTS)
def test_purchase_details_are_left_alone(text):
    r = redact_pii(text)
    assert r.text == text and r.total == 0


def test_personal_data_is_removed_and_counted():
    text = (
        "Hello, my WhatsApp: +7 701 123 4567 2 units Sorento diesel 2019+.\n"
        "Name: John Smith\n"
        "email john.smith@example.com, tel 010-1234-5678, office 02-123-4567\n"
        "차량번호 12가3456, 서울12가 3456, 소유자: 홍길동 쏘렌토 2대\n"
        "VIN KNAPH81ABH7123456, card 1234 5678 9012 3456, 주민번호 900101-1234567\n"
        "budget 2500만원, 100,000 km, ship to Almaty. Viber 7701234567"
    )
    r = redact_pii(text)
    for secret in ("701 123 4567", "John Smith", "john.smith@example.com", "010-1234-5678", "02-123-4567",
                   "12가3456", "12가 3456", "홍길동", "7123456", "9012 3456", "900101-1234567", "7701234567"):
        assert secret not in r.text, secret
    # VIN keeps positions 1-11 only
    assert "KNAPH81ABH7******" in r.text
    # what the parser needs survives
    for kept in ("2 units", "Sorento diesel 2019+", "쏘렌토 2대", "2500만원", "100,000 km", "Almaty"):
        assert kept in r.text, kept
    assert r.counts == {"email": 1, "id_number": 1, "card": 1, "vin_12_17": 1, "plate": 2, "phone": 4, "name": 2}


def test_counts_never_carry_values():
    r = redact_pii("call +82 10 9876 5432")
    assert r.text == "call [PHONE]" and r.counts == {"phone": 1}
