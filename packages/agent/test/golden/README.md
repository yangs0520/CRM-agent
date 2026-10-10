# Expected outputs (golden files)

Exported from the Python reference implementation on 2026-10-10 to check the TypeScript
port (PRD §3 R7, AC-22). Since PRD v1.4 (Q21) TypeScript is the standard: these files are
the expected behaviour and are edited here, with each intended change listed below.

| File | Cases | Content |
| --- | --- | --- |
| `redaction.json` | 25 | PII redaction (`redactPii`) |
| `parser.json` | 25 | Rule-based inquiry parser |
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

`parser.json` was re-serialised by TypeScript, so whole-number floats such as `25000000.0` now read `25000000`; the values are unchanged.
