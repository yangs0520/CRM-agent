# AUTO AUCTION ANALYSIS file fixtures (made-up data)

These files have the exact format of the encoder outputs that AUTO AUCTION ANALYSIS
uploads to `gs://g9-g9auto-data/norm/`. The CRM trial console (`crm trial`) reads
that format. **None of it is real auction data.**

| File | What it is |
| --- | --- |
| `canon_2026-10-06.json` | 25 made-up canon rows (the encoder's input format). VINs are a public manufacturer prefix followed by made-up characters and a `TEST` serial. No plate numbers. |
| `norm/dashboard_2026-10-06.json` | `dashboard.v = 3`, produced by the encoder from the rows above |
| `norm/lot_norm_2026-10-06_6.0.0.jsonl.gz` | normalized ledger rows with `lot400` (T ⊕ N ⊕ S) and the 32-hex node chain |
| `norm/nodes_2026-10-06_6.0.0.jsonl.gz` | W/D/I/C/O node prefix vectors (O = 176 values) |

The rows cover the cases the trial maps:

| Case | Rows |
| --- | --- |
| Sold with an exact hammer price | 쏘나타, 쏘렌토, K5 and 그랜저 lots |
| Sold with the amount hidden (`낙찰·금액 비공개`) | K Car 쏘나타 1002, KOLON 카니발 1005 |
| 상담체결 | 제네시스 G80 |
| Passed, with and without a 희망가 | 그랜저 0102 and 포터2 0105 (with); K Car 쏘나타 1003 (without) |
| Cancelled | 싼타페 2011 |
| Before the auction, with an estimate | 쏘렌토, K5, 그랜저, 포터2, 렉스턴 스포츠 and imported lots |
| No VIN, so the shared missing W/D/I chain | all KOLON lots |
| Missing model year | 아반떼 4001 |
| Mileage 0 and start price 0 | 모닝 4002 |
| Provisional KOLON round id (`D20261006`) duplicating round 1396 | 카니발 1004 |
| Data anomaly (`KM_IMPLAUSIBLE`) | 아반떼 4003 |
| Maker spelled `KG모빌리티` | 렉스턴 스포츠 |

## How they were produced

The encoder came from the AUTO_AUCTION_ANALYSIS repository at commit `b4b4cad` (encoder
enc-2.1.0, codebook 6.0.0). It ran without the text model, so T is absent
(`blocks_present.T = false`):

```bash
cd AUTO_AUCTION_ANALYSIS
G9_ROOT=/tmp/fx G9_ENCODER_DATA=/tmp/fx G9_CODEBOOK_DIR=$PWD/vectorbook PYTHONPATH=encoder \
  python3 -m g9_encoder encode --canon <CRM-agent>/packages/agent/test/fixtures/aaa/canon_2026-10-06.json \
  --no-embed --dashboard --out-dir <CRM-agent>/packages/agent/test/fixtures/aaa/norm
```

The `hist/` folder the encoder also writes is not kept.
