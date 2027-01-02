import http from "k6/http";
import { check, group, sleep } from "k6";
import { Trend, Rate } from "k6/metrics";

/**
 * Simulates traders browsing /trade/:symbol and polling live market data.
 *
 * Run example:
 *   k6 run -e BASE_URL=http://13.233.255.182/api -e SYMBOL=SOL -e RUN_NAME=01-baseline load-tests/market-read.js
 */
const BASE_URL = (__ENV.BASE_URL || "http://13.233.255.182/api").replace(/\/$/, "");
const SYMBOL = (__ENV.SYMBOL || "SOL").toUpperCase();
const RUN_NAME = __ENV.RUN_NAME || "baseline";

// Per-endpoint latency trends (milliseconds)
const stocksMs = new Trend("ep_stocks_ms", true);
const detailMs = new Trend("ep_stock_detail_ms", true);
const orderbookMs = new Trend("ep_orderbook_ms", true);
const tradesMs = new Trend("ep_trades_ms", true);
const candlesMs = new Trend("ep_candles_ms", true);
const errorRate = new Rate("ep_error_rate");

export const options = {
  stages: [
    { duration: "15s", target: 10 }, // warm-up
    { duration: "30s", target: 30 }, // steady load
    { duration: "30s", target: 50 }, // peak load
    { duration: "15s", target: 0 },  // ramp down
  ],
  thresholds: {
    ep_error_rate: ["rate<0.05"],
  },
};

function hit(name, url, trend) {
  const res = http.get(url, { tags: { endpoint: name } });
  trend.add(res.timings.duration);
  const ok = check(res, {
    [`${name} status 200`]: (r) => r.status === 200,
  });
  errorRate.add(!ok);
  return res;
}

export default function () {
  group("market-read", () => {
    hit("stocks", `${BASE_URL}/stocks`, stocksMs);
    hit("stock_detail", `${BASE_URL}/stocks/${SYMBOL}`, detailMs);
    hit("orderbook", `${BASE_URL}/stocks/${SYMBOL}/orderbook`, orderbookMs);
    hit("trades", `${BASE_URL}/stocks/${SYMBOL}/trades?limit=20`, tradesMs);
    hit("candles_1D", `${BASE_URL}/stocks/${SYMBOL}/candles?interval=1D`, candlesMs);
  });

  // Short think time so 50 VUs generate steady concurrent pressure without artificial bursts.
  sleep(0.5);
}

function fmt(m, key) {
  const v = m?.values?.[key];
  return typeof v === "number" ? v.toFixed(1) : "n/a";
}

export function handleSummary(data) {
  const m = data.metrics;
  const endpoints = [
    ["GET /stocks", "ep_stocks_ms"],
    [`GET /stocks/${SYMBOL}`, "ep_stock_detail_ms"],
    [`GET /stocks/${SYMBOL}/orderbook`, "ep_orderbook_ms"],
    [`GET /stocks/${SYMBOL}/trades`, "ep_trades_ms"],
    [`GET /stocks/${SYMBOL}/candles?interval=1D`, "ep_candles_ms"],
  ];

  const totalReqs = m.http_reqs?.values?.count ?? 0;
  const rps = m.http_reqs?.values?.rate ?? 0;
  const errPct = ((m.ep_error_rate?.values?.rate ?? 0) * 100).toFixed(2);

  const lines = [
    `\n=== k6 Benchmark: ${RUN_NAME} ===`,
    `Target:   ${BASE_URL} (symbol: ${SYMBOL})`,
    `Requests: ${totalReqs}  |  RPS: ${rps.toFixed(2)}  |  Error rate: ${errPct}%`,
    `Overall:  avg=${fmt(m.http_req_duration, "avg")}ms  p50=${fmt(m.http_req_duration, "med")}ms  p95=${fmt(m.http_req_duration, "p(95)")}ms  p99=${fmt(m.http_req_duration, "p(99)")}ms`,
    "",
    "Endpoint                                   avg(ms)   p50(ms)   p95(ms)   max(ms)",
    "--------------------------------------------------------------------------------",
    ...endpoints.map(([label, key]) => {
      const metric = m[key];
      return `${label.padEnd(42)} ${fmt(metric, "avg").padStart(7)}   ${fmt(metric, "med").padStart(7)}   ${fmt(metric, "p(95)").padStart(7)}   ${fmt(metric, "max").padStart(7)}`;
    }),
    "",
  ];

  const summary = {
    runName: RUN_NAME,
    timestamp: new Date().toISOString(),
    target: BASE_URL,
    symbol: SYMBOL,
    totalRequests: totalReqs,
    rps: Number(rps.toFixed(2)),
    errorRatePct: Number(errPct),
    overall: {
      avgMs: m.http_req_duration?.values?.avg ?? null,
      p50Ms: m.http_req_duration?.values?.med ?? null,
      p95Ms: m.http_req_duration?.values?.["p(95)"] ?? null,
      p99Ms: m.http_req_duration?.values?.["p(99)"] ?? null,
      maxMs: m.http_req_duration?.values?.max ?? null,
    },
    endpoints: Object.fromEntries(
      endpoints.map(([label, key]) => [
        label,
        {
          avgMs: m[key]?.values?.avg ?? null,
          p50Ms: m[key]?.values?.med ?? null,
          p95Ms: m[key]?.values?.["p(95)"] ?? null,
          maxMs: m[key]?.values?.max ?? null,
        },
      ]),
    ),
  };

  return {
    stdout: lines.join("\n"),
    [`load-tests/results/${RUN_NAME}.json`]: JSON.stringify(summary, null, 2),
  };
}
