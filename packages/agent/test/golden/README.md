# Expected outputs (golden files)

Exported from the Python reference implementation on 2026-10-10 to check the TypeScript
port (PRD §3 R7, AC-22). Since PRD v1.4 (Q21) TypeScript is the standard: these files are
the expected behaviour and are edited here, with each intended change listed below.

| File | Cases | Content |
| --- | --- | --- |
| `redaction.json` | 25 | PII redaction (`redactPii`) |
| `parser.json` | 33 | Rule-based inquiry parser (25 exported cases + 8 added for R3) |
| `offer_price.json` | 14 | Applied and offer price per lot state |
| `money.json` | 11 | Money / distance formatting (half-even) |
| `constraints.json` | 17 | Inquiry × lot constraint decisions |
| `title.json` | 20 | `str.title()` behaviour used in messages |
| `message.json` | 4 | Customer messages (offer price only) |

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

`parser.json` was re-serialised by TypeScript, so whole-number floats such as `25000000.0` now read `25000000`; the values are unchanged.
