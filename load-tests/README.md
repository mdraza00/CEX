# Load Testing (k6) — Benchmark Log

Goal: Measure the exact performance impact of **one optimization per run** against the same AWS setup (`EC2` + `RDS PostgreSQL 18.7` + `Nginx`).

---

## Install k6 (Windows)
```powershell
winget install k6.k6 --source winget
```
*(Restart your terminal after installing so `k6` is on `PATH`.)*

---

## Experiment plan

| Run | Name | What changed |
|---|---|---|
| 1 | `01-baseline` | Current code + `50,000` seeded `SOL` fills, no extra indexes, no Redis |
| 2 | `02-pg-indexes` | Composite indexes added on `Order` & `OrderFill` |
| 3 | `03-sql-queries` | Filtering/pagination moved from JS into SQL (`WHERE` / `LIMIT` / `OFFSET`) |
| 4 | `04-redis-cache` | Redis cache for `/stocks/:symbol`, `/orderbook`, `/trades`, `/candles` |

---

## How to run

```powershell
# Run from repo root (C:\Learning\CEX)
k6 run -e BASE_URL=http://13.233.255.182/api -e SYMBOL=SOL -e RUN_NAME=01-baseline load-tests/market-read.js
```

Each run prints a summary table in the terminal **and** saves raw JSON to `load-tests/results/<RUN_NAME>.json`.

---

## Results comparison

*(Updated after every run.)*

| Run | Total Reqs | RPS | Err % | Overall p50 | Overall p95 | `/stocks/SOL` p95 | `/orderbook` p95 | `/trades` p95 | `/candles` p95 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `01-baseline` | 131 | 1.10 | 30.53% | 18,354.5 ms | 60,000.5 ms | 60,001.3 ms | 41,462.4 ms | 60,000.8 ms | 42,891.4 ms |
| `02-pg-indexes` | 124 | 1.03 | 34.68% | 22,712.9 ms | 60,000.6 ms | 60,000.9 ms | 53,598.3 ms | 60,000.7 ms | 57,639.3 ms |
| `03-sql-queries` | — | — | — | — | — | — | — | — | — |
| `04-redis-cache` | — | — | — | — | — | — | — | — | — |
