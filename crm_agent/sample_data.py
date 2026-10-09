"""Deterministic synthetic dataset: a Korean used-car exporter with overseas dealers.

Five vehicle archetypes (diesel SUVs, gasoline sedans, commercial vans/trucks,
premium, city cars) and matching dealer archetypes by region, so that the
clusters produced by PROFILING and AUCTION ANALYSIS are meaningful.
"""

from __future__ import annotations

import random
from datetime import date, datetime, timedelta, timezone

from .models import Customer, FeedbackEvent, Inquiry, Purchase, Vehicle

VEHICLE_ARCHETYPES: dict[str, dict] = {
    "suv_diesel": {
        "models": [("hyundai", "santa fe", 2200), ("kia", "sorento", 2200), ("hyundai", "tucson", 2000), ("kia", "sportage", 2000), ("hyundai", "palisade", 2200), ("kia", "mohave", 3000)],
        "years": (2016, 2022), "price": (14_000_000, 36_000_000), "mileage": (40_000, 160_000), "fuel": "diesel", "body": "suv", "trans": "auto", "drive": ["2wd", "4wd"],
    },
    "sedan_gas": {
        "models": [("hyundai", "sonata", 2000), ("kia", "k5", 2000), ("hyundai", "grandeur", 2400), ("kia", "k7", 2400), ("hyundai", "avante", 1600), ("kia", "k3", 1600)],
        "years": (2015, 2022), "price": (7_000_000, 26_000_000), "mileage": (30_000, 170_000), "fuel": "gasoline", "body": "sedan", "trans": "auto", "drive": ["2wd"],
    },
    "commercial": {
        "models": [("kia", "carnival", 2200, "van"), ("hyundai", "starex", 2500, "van"), ("hyundai", "porter", 2500, "truck"), ("kia", "bongo", 2500, "truck"), ("hyundai", "staria", 2200, "van")],
        "years": (2015, 2022), "price": (6_000_000, 24_000_000), "mileage": (50_000, 220_000), "fuel": "diesel", "trans": ["auto", "manual"], "drive": ["2wd", "4wd"],
    },
    "premium": {
        "models": [("genesis", "g80", 3300), ("genesis", "gv80", 3000), ("genesis", "g70", 2000), ("bmw", "520d", 2000), ("mercedes", "e300", 2000), ("audi", "a6", 2000)],
        "years": (2017, 2023), "price": (28_000_000, 75_000_000), "mileage": (15_000, 110_000), "fuel": ["gasoline", "diesel"], "body": "sedan", "trans": "auto", "drive": ["2wd", "4wd"],
    },
    "city": {
        "models": [("kia", "morning", 1000), ("kia", "ray", 1000), ("chevrolet", "spark", 1000), ("hyundai", "kona", 1600), ("kia", "niro", 1600)],
        "years": (2016, 2022), "price": (4_000_000, 13_000_000), "mileage": (20_000, 130_000), "fuel": ["gasoline", "lpg", "hybrid"], "body": "hatchback", "trans": "auto", "drive": ["2wd"],
    },
}
ARCHETYPE_COUNTS = {"suv_diesel": 22, "sedan_gas": 20, "commercial": 16, "premium": 12, "city": 10}

AUCTION_HOUSES = ["Lotte Auto Auction", "Glovis Auction", "AJ Sellcar Auction", "Ohto Auction"]
COLORS = ["white", "black", "silver", "grey", "blue", "red", "pearl white"]
GRADES = ["A", "A", "B", "B", "B", "C"]

CUSTOMER_ARCHETYPES: list[dict] = [
    # CIS - diesel SUV dealers
    {"name": "Vladivostok Auto Trade", "country": "RU", "lang": "en", "prefers": "suv_diesel", "channel": "email", "tier": "A"},
    {"name": "Almaty Motors", "country": "KZ", "lang": "en", "prefers": "suv_diesel", "channel": "whatsapp", "tier": "A"},
    {"name": "Bishkek Car Import", "country": "KG", "lang": "en", "prefers": "suv_diesel", "channel": "whatsapp", "tier": "B"},
    {"name": "Tashkent Trading", "country": "UZ", "lang": "en", "prefers": "suv_diesel", "channel": "email", "tier": "B"},
    {"name": "Ulaanbaatar Wheels", "country": "MN", "lang": "en", "prefers": "suv_diesel", "channel": "email", "tier": "C"},
    # Middle East / N. Africa - gasoline sedans
    {"name": "Amman Auto Gallery", "country": "JO", "lang": "en", "prefers": "sedan_gas", "channel": "email", "tier": "A"},
    {"name": "Cairo Car Center", "country": "EG", "lang": "en", "prefers": "sedan_gas", "channel": "whatsapp", "tier": "B"},
    {"name": "Tripoli Motors", "country": "LY", "lang": "en", "prefers": "sedan_gas", "channel": "whatsapp", "tier": "B"},
    {"name": "Baghdad Auto Hub", "country": "IQ", "lang": "en", "prefers": "sedan_gas", "channel": "email", "tier": "C"},
    # SE Asia / LatAm - commercial
    {"name": "Manila Fleet Supply", "country": "PH", "lang": "en", "prefers": "commercial", "channel": "email", "tier": "A"},
    {"name": "Hanoi Logistics Cars", "country": "VN", "lang": "en", "prefers": "commercial", "channel": "whatsapp", "tier": "B"},
    {"name": "Phnom Penh Trucks", "country": "KH", "lang": "en", "prefers": "commercial", "channel": "whatsapp", "tier": "B"},
    {"name": "Santo Domingo Vans", "country": "DO", "lang": "en", "prefers": "commercial", "channel": "email", "tier": "C"},
    {"name": "Lima Comercial Autos", "country": "PE", "lang": "en", "prefers": "commercial", "channel": "email", "tier": "B"},
    # premium
    {"name": "Dubai Prestige Cars", "country": "AE", "lang": "en", "prefers": "premium", "channel": "whatsapp", "tier": "A"},
    {"name": "Tbilisi Luxury Import", "country": "GE", "lang": "en", "prefers": "premium", "channel": "email", "tier": "B"},
    {"name": "Santiago Premium Autos", "country": "CL", "lang": "en", "prefers": "premium", "channel": "email", "tier": "B"},
    # city cars
    {"name": "Accra Compact Cars", "country": "GH", "lang": "en", "prefers": "city", "channel": "whatsapp", "tier": "C"},
    {"name": "Yangon City Motors", "country": "MM", "lang": "en", "prefers": "city", "channel": "email", "tier": "C"},
    # Korean-speaking domestic forwarder + cold-start customers
    {"name": "부산 수출상사", "country": "KR", "lang": "ko", "prefers": "suv_diesel", "channel": "email", "tier": "B"},
    {"name": "New Dealer Georgia", "country": "GE", "lang": "en", "prefers": None, "channel": "email", "tier": None},
    {"name": "New Dealer Nigeria", "country": "NG", "lang": "en", "prefers": None, "channel": "whatsapp", "tier": None},
]

PENDING_TEXTS = {
    "suv_diesel": "Looking for 5 units diesel SUV, Santa Fe or Sorento, 2018 or newer, under 100,000 km, budget up to 2500만원 each. Ship to Almaty.",
    "sedan_gas": "Need gasoline sedans Sonata / K5 2017-2020, max 120,000 km, budget $12,000 per car, 3 cars for Jordan.",
    "commercial": "Carnival or Starex diesel van 2016 이상 주행 15만km 이하 예산 1500만원 2대 필리핀 선적",
    "premium": "Genesis G80 or GV80 2019+ under 60,000 km, budget 5000만원, Dubai.",
    "city": "Kia Morning or Ray 2018 or newer under 90k km, budget 800만원, 4 units Ghana.",
}


def _pick(rng: random.Random, value):
    return rng.choice(value) if isinstance(value, list) else value


def generate(seed: int = 7, today: date | None = None) -> dict[str, list]:
    rng = random.Random(seed)
    today = today or date(2026, 10, 9)
    now = datetime(today.year, today.month, today.day, 9, 0, tzinfo=timezone.utc)

    # ---- vehicles -----------------------------------------------------------
    vehicles: list[Vehicle] = []
    vid = 1
    archetype_of: dict[str, str] = {}
    for arch, n in ARCHETYPE_COUNTS.items():
        spec = VEHICLE_ARCHETYPES[arch]
        for _ in range(n):
            entry = rng.choice(spec["models"])
            make, model, cc = entry[0], entry[1], entry[2]
            body = entry[3] if len(entry) > 3 else spec["body"]
            year = rng.randint(*spec["years"])
            age = max(0, today.year - year)
            lo, hi = spec["mileage"]
            mileage = float(min(hi, max(lo, rng.gauss(18_000 * age + 15_000, 25_000))))
            plo, phi = spec["price"]
            price_t = (phi - plo) * max(0.08, 1 - age / 9) * rng.uniform(0.75, 1.1)
            price = float(round(min(phi, max(plo, plo + price_t)), -5))
            auction_date = today + timedelta(days=rng.randint(1, 14))
            v = Vehicle(
                vehicle_id=f"V{vid:04d}",
                make=make,
                model=model,
                year=year,
                mileage_km=round(mileage, -2),
                price=price,
                currency="KRW",
                fuel=_pick(rng, spec["fuel"]),
                transmission=_pick(rng, spec["trans"]),
                body_type=body,
                displacement_cc=float(cc),
                color=rng.choice(COLORS),
                drive=rng.choice(spec["drive"]),
                grade=rng.choice(GRADES),
                auction_house=rng.choice(AUCTION_HOUSES),
                lot_no=str(rng.randint(1000, 9999)),
                auction_date=auction_date,
                tags=[arch.replace("_", " "), "export"],
            )
            vehicles.append(v)
            archetype_of[v.vehicle_id] = arch
            vid += 1

    # ---- customers ----------------------------------------------------------
    customers: list[Customer] = []
    for i, spec in enumerate(CUSTOMER_ARCHETYPES, 1):
        cid = f"C{i:03d}"
        customers.append(
            Customer(
                customer_id=cid,
                name=spec["name"],
                company=spec["name"],
                country=spec["country"],
                email=f"{cid.lower()}@example.com",
                phone=f"+{rng.randint(10, 99)}{rng.randint(100000000, 999999999)}",
                channel=spec["channel"],
                language=spec["lang"],
                tier=spec["tier"],
                created_at=now - timedelta(days=rng.randint(200, 900)),
            )
        )

    # ---- inquiries & purchases ----------------------------------------------
    inquiries: list[Inquiry] = []
    purchases: list[Purchase] = []
    feedback: list[FeedbackEvent] = []
    qid = pid = fid = 1
    by_arch: dict[str, list[Vehicle]] = {}
    for v in vehicles:
        by_arch.setdefault(archetype_of[v.vehicle_id], []).append(v)

    for cust, spec in zip(customers, CUSTOMER_ARCHETYPES):
        arch = spec["prefers"]
        if arch is None:
            continue  # cold-start customers have no history
        vspec = VEHICLE_ARCHETYPES[arch]
        n_inq = {"A": 5, "B": 3, "C": 2}[spec["tier"]]
        for j in range(n_inq):
            days_ago = rng.randint(5, 180)
            entry = rng.choice(vspec["models"])
            ymin = rng.randint(vspec["years"][0], vspec["years"][1] - 2)
            plo, phi = vspec["price"]
            bmax = float(round(rng.uniform(plo * 1.3, phi), -5))
            body = entry[3] if len(entry) > 3 else vspec["body"]
            fuel = _pick(rng, vspec["fuel"])
            inquiries.append(
                Inquiry(
                    inquiry_id=f"Q{qid:04d}",
                    customer_id=cust.customer_id,
                    created_at=now - timedelta(days=days_ago, hours=rng.randint(0, 20)),
                    makes=[entry[0]] if rng.random() < 0.7 else [],
                    models=[entry[1]] if rng.random() < 0.5 else [],
                    year_min=ymin,
                    year_max=None if rng.random() < 0.6 else ymin + 3,
                    budget_max=bmax,
                    currency="KRW",
                    mileage_max=float(rng.choice([80_000, 100_000, 120_000, 150_000, 200_000])),
                    fuels=[fuel] if rng.random() < 0.8 else [],
                    body_types=[body],
                    quantity=rng.randint(1, 5),
                    destination_country=cust.country,
                    source=rng.choice(["email", "whatsapp", "web"]),
                    status="processed",
                )
            )
            qid += 1
        # purchases: tier A -> 3, B -> 1-2, C -> 0-1 from the preferred archetype
        n_pur = {"A": 3, "B": rng.randint(1, 2), "C": rng.randint(0, 1)}[spec["tier"]]
        pool = [v for v in by_arch[arch] if v.status == "available"]
        for _ in range(min(n_pur, len(pool) - 6)):  # keep most lots available for targeting
            v = pool.pop(rng.randrange(len(pool)))
            v.status = "sold"
            when = now - timedelta(days=rng.randint(10, 170))
            purchases.append(Purchase(purchase_id=f"P{pid:04d}", customer_id=cust.customer_id, vehicle_id=v.vehicle_id, price=v.price * rng.uniform(0.97, 1.05), purchased_at=when))
            feedback.append(FeedbackEvent(event_id=f"F{fid:04d}", customer_id=cust.customer_id, outcome="purchased", vehicle_id=v.vehicle_id, created_at=when))
            pid += 1
            fid += 1
        # a couple of soft signals
        if rng.random() < 0.5:
            other_arch = rng.choice([a for a in VEHICLE_ARCHETYPES if a != arch])
            v = rng.choice(by_arch[other_arch])
            feedback.append(FeedbackEvent(event_id=f"F{fid:04d}", customer_id=cust.customer_id, outcome="rejected", vehicle_id=v.vehicle_id, note="not our segment", created_at=now - timedelta(days=rng.randint(3, 60))))
            fid += 1
        if rng.random() < 0.5:
            v = rng.choice([x for x in by_arch[arch] if x.status == "available"])
            feedback.append(FeedbackEvent(event_id=f"F{fid:04d}", customer_id=cust.customer_id, outcome=rng.choice(["replied", "quoted", "opened"]), vehicle_id=v.vehicle_id, created_at=now - timedelta(days=rng.randint(1, 30))))
            fid += 1

    # ---- pending (new) inquiries: one per archetype + one in Korean ----------
    pending_owner = {"suv_diesel": "C002", "sedan_gas": "C006", "commercial": "C010", "premium": "C015", "city": "C018"}
    for arch, cid in pending_owner.items():
        from .llm import RuleBasedInquiryParser  # local import to avoid a cycle at module load

        q = RuleBasedInquiryParser().parse(PENDING_TEXTS[arch], cid, inquiry_id=f"Q{qid:04d}", now=now - timedelta(hours=2), currency="KRW")
        q.source = "email"
        q.status = "new"
        inquiries.append(q)
        qid += 1
    # a cold-start customer asking in free text
    from .llm import RuleBasedInquiryParser

    q = RuleBasedInquiryParser().parse("Hyundai Tucson or Kia Sportage diesel 2017-2020 under 120,000 km, budget 1800만원, 2 units for Georgia", "C021", inquiry_id=f"Q{qid:04d}", now=now - timedelta(hours=1), currency="KRW")
    q.source = "web"
    q.status = "new"
    inquiries.append(q)

    return {"customers": customers, "vehicles": vehicles, "inquiries": inquiries, "purchases": purchases, "feedback": feedback}


def write_sample(root, seed: int = 7, today: date | None = None) -> dict[str, int]:
    from .models import AgentConfig
    from .storage import Workspace

    ws = Workspace(root)
    ws.init(AgentConfig(), overwrite=True)
    data = generate(seed=seed, today=today)
    ws.save_customers(data["customers"])
    ws.save_vehicles(data["vehicles"])
    ws.save_inquiries(data["inquiries"])
    ws.save_purchases(data["purchases"])
    ws.save_feedback(data["feedback"])
    return {k: len(v) for k, v in data.items()}


__all__ = ["generate", "write_sample", "PENDING_TEXTS"]
