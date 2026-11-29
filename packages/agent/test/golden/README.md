# Expected outputs (golden files)

Exported from the Python reference implementation on 2026-10-10 to check the TypeScript
port (PRD §3 R7, AC-22). Since PRD v1.4 (Q21) TypeScript is the standard: these files are
the expected behaviour and are edited here, with each intended change listed below.

| File | Cases | Content |
| --- | --- | --- |
| `redaction.json` | 25 | PII redaction (`redactPii`) |
| `parser.json` | 35 | Rule-based inquiry parser (25 exported cases + 8 added for R3 + 2 added for Q32) |
| `offer_price.json` | 14 | Applied and offer price per lot state |
| `money.json` | 11 | Money / distance formatting (half-even) |
| `constraints.json` | 17 | Inquiry × lot constraint decisions |
| `title.json` | 20 | `str.title()` behaviour used in messages |
| `message.json` | 4 | Customer messages grouped 차종·세대 > 하위군: the 9 vehicle details and the offer price only |

## Changes since the Python export

| Date | File | Case | Change | Reason |
| --- | --- | --- | --- | --- |
| 2026-10-10 | `parser.json` | `Kia Sorento 2019 diesel 2000만원` | `year_min` 2000 → 2019 | Number tables: an amount is never a year (PRD §3 D8) |
| 2026-10-10 | `parser.json` | `from 🚗… 2000만원 sorento` | `year_min` 2000 → null | Same |
| 2026-10-10 | `parser.json` | `Kia 😀 2019-2021 ٢٥٠٠만원 150٬000 km` | `mileage_max` 0 → 150000 | Separator filter: Arabic thousands separator (PRD §3 D8) |
| 2026-10-10 | `money.json` | all 11 | EUR `1,234 EUR` → `€1,234` | Customer quotes in EUR (PRD Q24, §3 D11) |
| 2026-10-10 | `parser.json` | `Нужен Sorento дизель 2019+ …` | `fuels` [] → [diesel] | Cyrillic fuel, transmission, make and model aliases |
| 2026-10-10 | `parser.json` | `Нужен Sorento дизель 2019+ …` | `mileage_max` null → 100000 | Space-grouped thousands next to a unit (`100 000`) and the км unit |
| 2026-10-10 | `parser.json` | 8 new cases (26-33): `쏘렌토 MQ4 오로라블랙펄 7인승 …`, `Need Carnival 9 seater white only …`, `그랜저 IG 흰색 말고 …`, `스타렉스 12인승 이상 외판 2판 …`, `Нужен Sorento 7 мест …`, `포터2 무사고 아니어도 됩니다 …`, `K5 완전무사고 화이트펄 …`, `Tucson 2020 accident free …` | added | Structured conditions (R3, encoding-design §6): colour groups (hue beats pearl, 블랙박스 is no colour, 만 / only / 말고 / not), options with codebook codes and need words, seats, accident policies (무사고, 도장 n판, 외판 n판, 완전무사고, 단순교환 OK, waived = any, flood). The fields are optional with no default, so the 25 exported cases are unchanged |
| 2026-10-11 | `parser.json` | `쏘렌토 MQ4 … 무사고`, `Need Carnival … no accident`, `Нужен Sorento … без аварий` | `accident.policy` no_accident → no_judgment | The user's 외판·골격 판정 keys (G2, AAA_SEARCH_CONTRACT §4.4): 무사고 = 판정 값 전무 |
| 2026-10-11 | `parser.json` | `스타렉스 12인승 이상 외판 2판 이하 …` | `accident.policy` panels_max → paint_max (n 2, term "외판 2판" kept for the approver) | 외판 n판 is no key of its own: 판정 n판 (PRD §3 D14, Q32) |
| 2026-10-11 | `parser.json` | `K5 완전무사고 화이트펄 …` | `accident` {policy no_paint} → {policy paint_max, n 0} | 도장 이력 없음 / 완전무사고 = 판정 0판 |
| 2026-10-11 | `parser.json` | `Tucson 2020 accident free, simple replacement ok …` | `accident.policy` legal_no_accident → frame_clean | 단순교환 OK / 법정 무사고 = 차대·골격 사고 없음 |
| 2026-10-11 | `parser.json` | `쏘렌토 MQ4 오로라블랙펄 …`, `그랜저 IG 흰색 말고 …` | `generations` added: MQ4 (4 collector 세대 strings, 2020-) and IG (4 strings, 2016-2022) | 차종·세대 scope (G2): a generation code next to its family names every phase and fuel variant of that generation. The 25 exported cases are unchanged (no generation, hierarchy key or accident word in them) |
| 2026-10-11 | `message.json` | all 4 | bodies grouped 차종·세대 > 하위군 (■ node header, ▸ 하위군 line when a node has more than one among the picks), each car with the 9 vehicle details and the offer price, one numbering in display order; the auction house, lot number and date are gone; vehicles V1, V3, V4 gain the 9-detail fields and a stored group (V4 with an unknown 세대, V3 recomputed), new V5 (a second 하위군 of V1's node) in the ko and en picks | Grouped customer output (G3, PRD §3 D14): no auction house / lot / date in customer text, the user's 정의 1 hierarchy |
| 2026-10-11 | `parser.json` | `K5 완전무사고 화이트펄, 스마트키 필수 …` | `accident` {policy paint_max, n 0} → {policy no_judgment} (term "완전무사고") | 도장 이력 없음 is now 외판 0판 도장 and lets an exchange pass (PRD §3 D15, Q32); 완전무사고 (무사고 with no paint either) keeps the 판정 값 전무 predicate it had |
| 2026-10-11 | `parser.json` | `스타렉스 12인승 이상 외판 2판 이하 …` | none (paint_max n 2, term "외판 2판") | Same output, new meaning: 외판 n판 = 외판 n판 도장, the outer positions with 도장 or 판금·용접 (Q32), an exact key - no longer the ambiguous 판정 n판 |
| 2026-10-11 | `parser.json` | new case 34: `아반떼 CN7 2021년식, 외판 1판 도장 이하, 외판 교환 2판까지 OK` | added: paint_max n 1 (term "외판 1판 도장"), year 2021 | Q32: "외판 n판 도장" is the paint count; "외판 교환 n판" is no key (blanked, the approver sees "not checked: 외판 교환 2판"); a panel count's 이하 / 까지 is never read as the year's (before: year_max 2021 only) |
| 2026-10-11 | `parser.json` | new case 35: `Grandeur 2019, max 2 outer panels painted, no frame damage …` | added: paint_max n 2 with frame_clean | Q31 / Q32: the English paint count next to a frame-clean phrase keeps both keys (외판 2판 도장 이하 · 차대·골격 사고 없음 = 법정 무사고) |
| 2026-10-11 | `parser.json` | none (all 35 unchanged) | — | Review fixes of the same round, covered by `parser.test.ts` / `methods.test.ts` instead: "도장 2판 교환 1판" keeps each number, "교환 외판 n판" is an exchange count, 단순교환 OK + 외판 n판 도장 keeps both keys, "골격 판금 · 수리 · 용접 없는" is frame_clean, a stored v1.8 `no_paint` (the 완전무사고 of the row above dated 2026-10-11) now reads as no_judgment, not paint_max 0 |

`parser.json` and `message.json` were re-serialised by TypeScript, so whole-number floats such as `25000000.0` now read `25000000`; the values are unchanged.
