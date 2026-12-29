/**
 * Adversarial test suite for Trade & Order Book APIs (docs/trade-api.md).
 * Run once endpoints are implemented:
 *   bun run tests/trade.test.ts
 *
 * Uses unique throwaway users per test group so tests stay isolated.
 */
const BASE = process.env.API_URL ?? "http://localhost:8080/api";
const runId = Date.now();
const SOL_UNIT = 100_000_000n; // 1 coin with decimals = 8
const MAKER_FEE_BPS = 8n; // 0.08%
const TAKER_FEE_BPS = 10n; // 0.10%
const ceilFee = (amount: bigint, bps: bigint) => (amount * bps + 9_999n) / 10_000n;

type Result = { id: string; name: string; status: "PASS" | "FAIL"; detail: string };
const results: Result[] = [];

const record = (id: string, name: string, ok: boolean, detail: string) => {
  results.push({ id, name, status: ok ? "PASS" : "FAIL", detail });
};

function getCookie(res: Response): string {
  return res.headers.get("set-cookie")?.split(";")[0] ?? "";
}

async function req(path: string, opts: RequestInit = {}, cookie = "") {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(opts.headers as Record<string, string> | undefined),
  };
  if (cookie) headers["Cookie"] = cookie;
  const res = await fetch(`${BASE}${path}`, { ...opts, headers });
  let body: any = null;
  try {
    body = await res.json();
  } catch {
    body = await res.text().catch(() => null);
  }
  return { status: res.status, body, res };
}

async function createUser(tag: string) {
  const email = `trade_test_${runId}_${tag}@example.com`;
  const r = await req("/auth/signup", {
    method: "POST",
    body: JSON.stringify({ name: `Trade ${tag}`, email, password: "Password123!" }),
  });
  if (r.status !== 201) throw new Error(`Signup failed for ${tag}: ${r.status}`);
  return { cookie: getCookie(r.res), user: r.body.user, email };
}

async function depositUsd(cookie: string, cents: number) {
  const r = await req("/wallet", {
    method: "POST",
    body: JSON.stringify({ type: "USD", amount: cents }),
  }, cookie);
  if (r.status !== 200) throw new Error(`USD deposit failed: ${r.status} ${JSON.stringify(r.body)}`);
}

async function depositCoin(cookie: string, symbol: string, units: bigint) {
  const r = await req("/wallet", {
    method: "POST",
    body: JSON.stringify({ type: "COIN", symbol, quantity: units.toString() }),
  }, cookie);
  if (r.status !== 200) throw new Error(`Coin deposit failed: ${r.status} ${JSON.stringify(r.body)}`);
}

async function getWallet(cookie: string) {
  const r = await req("/wallet", {}, cookie);
  return r.body?.wallet;
}

function getCoinHolding(wallet: any, symbol: string) {
  const h = (wallet?.Holding ?? []).find((x: any) => x.Stock?.symbol === symbol);
  return {
    available: h ? BigInt(h.quantity) : 0n,
    locked: h?.lockedQuantity !== undefined ? BigInt(h.lockedQuantity) : 0n,
  };
}

async function placeOrder(cookie: string, payload: Record<string, unknown>) {
  return req("/orders", { method: "POST", body: JSON.stringify(payload) }, cookie);
}

async function cancelOrder(cookie: string, id: number | string) {
  return req(`/orders/${id}`, { method: "DELETE" }, cookie);
}

async function main() {
  const check = await req("/stocks");
  if (check.status !== 200) {
    console.error("Server not reachable at", BASE);
    process.exit(1);
  }

  // 1. AUTH & VALIDATION
  {
    const r1 = await req("/orders", { method: "POST", body: JSON.stringify({}) });
    record("ORD-AUTH-01", "POST /api/orders without cookie -> 401", r1.status === 401, `status=${r1.status}`);
    const r2 = await req("/orders/1", { method: "DELETE" });
    record("ORD-AUTH-02", "DELETE /api/orders/:id without cookie -> 401", r2.status === 401, `status=${r2.status}`);
    const r3 = await req("/me/orders");
    const r4 = await req("/me/trades");
    record("ORD-AUTH-03", "GET /api/me/orders & /trades without cookie -> 401", r3.status === 401 && r4.status === 401, `orders=${r3.status} trades=${r4.status}`);
  }

  const valUser = await createUser("val");
  await depositUsd(valUser.cookie, 100_000);
  await depositCoin(valUser.cookie, "SOL", 5n * SOL_UNIT);

  for (const [id, name, payload, expected] of [
    ["ORD-VAL-01a", "Negative limit price -> 400", { symbol: "SOL", side: "buy", type: "limit", price: -100, quantity: "1000000" }, 400],
    ["ORD-VAL-01b", "Float limit price -> 400", { symbol: "SOL", side: "buy", type: "limit", price: 50.5, quantity: "1000000" }, 400],
    ["ORD-VAL-01c", "Missing limit price -> 400", { symbol: "SOL", side: "buy", type: "limit", quantity: "1000000" }, 400],
    ["ORD-VAL-02a", "Zero quantity -> 400", { symbol: "SOL", side: "buy", type: "limit", price: 5000, quantity: "0" }, 400],
    ["ORD-VAL-02b", "Decimal string quantity -> 400", { symbol: "SOL", side: "buy", type: "limit", price: 5000, quantity: "1.5" }, 400],
    ["ORD-VAL-02c", "Number quantity instead of string -> 400", { symbol: "SOL", side: "buy", type: "limit", price: 5000, quantity: 1000 }, 400],
    ["ORD-VAL-03", "Invalid side/type -> 400", { symbol: "SOL", side: "long", type: "stop", price: 5000, quantity: "1000" }, 400],
    ["ORD-VAL-04", "Unknown symbol -> 404", { symbol: "SCAM", side: "buy", type: "limit", price: 5000, quantity: "1000" }, 404],
  ] as const) {
    const r = await placeOrder(valUser.cookie, payload);
    record(id, name, r.status === expected, `status=${r.status} body=${JSON.stringify(r.body)}`);
  }

  {
    const r = await cancelOrder(valUser.cookie, "abc");
    record("ORD-VAL-06", "Non-integer order id on DELETE -> 400", r.status === 400, `status=${r.status}`);
  }

  // 2. LOCKING, CANCEL & IDOR (use extreme prices unlikely to cross other tests)
  const lockA = await createUser("lock_a");
  const lockB = await createUser("lock_b");
  await depositUsd(lockA.cookie, 10_000); // $100
  await depositCoin(lockA.cookie, "ADA", 5n * SOL_UNIT);

  {
    const buy = await placeOrder(lockA.cookie, {
      symbol: "ADA",
      side: "buy",
      type: "limit",
      price: 100, // $1.00
      quantity: (2n * SOL_UNIT).toString(), // locks $2.00 = 200 cents
    });
    const wAfter = await getWallet(lockA.cookie);
    record(
      "LOCK-01",
      "Limit buy locks USD (balance 9800, locked 200)",
      buy.status === 201 && wAfter?.balance === 9800 && Number(wAfter?.lockedBalance ?? -1) === 200,
      `status=${buy.status} bal=${wAfter?.balance} locked=${wAfter?.lockedBalance}`,
    );

    const orderId = buy.body?.order?.id;
    if (orderId) {
      const steal = await cancelOrder(lockB.cookie, orderId);
      record("ORD-IDOR-01", "User B cannot cancel User A's order", steal.status === 404 || steal.status === 403, `status=${steal.status}`);

      // Double-cancel race (10 parallel cancels!)
      const cancels = await Promise.all(Array.from({ length: 10 }, () => cancelOrder(lockA.cookie, orderId)));
      const okCount = cancels.filter((x) => x.status === 200).length;
      const conflictCount = cancels.filter((x) => x.status === 409).length;
      const wFinal = await getWallet(lockA.cookie);
      record(
        "RACE-ORD-03",
        "10 parallel cancels -> 1x200, 9x409, single refund only",
        okCount === 1 && conflictCount === 9 && wFinal?.balance === 10_000 && Number(wFinal?.lockedBalance ?? -1) === 0,
        `ok=${okCount} conflict=${conflictCount} bal=${wFinal?.balance} locked=${wFinal?.lockedBalance}`,
      );
    }
  }

  {
    const r = await placeOrder(lockA.cookie, {
      symbol: "ADA",
      side: "buy",
      type: "limit",
      price: 10_001, // $100.01 > $100
      quantity: SOL_UNIT.toString(),
    });
    record("LOCK-03", "Insufficient USD rejected -> 400", r.status === 400, `status=${r.status}`);
  }

  // 3. MATCHING ENGINE — PRICE IMPROVEMENT, FIFO, PARTIAL FILL (use XRP)
  const seller1 = await createUser("xrp_s1");
  const seller2 = await createUser("xrp_s2");
  const buyer = await createUser("xrp_b");
  await depositCoin(seller1.cookie, "XRP", 10n * SOL_UNIT);
  await depositCoin(seller2.cookie, "XRP", 10n * SOL_UNIT);
  await depositUsd(buyer.cookie, 100_000); // $1,000

  // Use unique high prices on XRP for deterministic matching
  await placeOrder(seller2.cookie, { symbol: "XRP", side: "sell", type: "limit", price: 9000, quantity: SOL_UNIT.toString() });
  const cheapAsk = await placeOrder(seller1.cookie, { symbol: "XRP", side: "sell", type: "limit", price: 8000, quantity: SOL_UNIT.toString() });
  {
    // Inject zero fees to ensure server ignores client-supplied fee fields (FEE-05)
    const taker = await placeOrder(buyer.cookie, {
      symbol: "XRP",
      side: "buy",
      type: "limit",
      price: 8500,
      quantity: SOL_UNIT.toString(),
      makerFee: 0,
      takerFee: 0,
      feeBps: 0,
    });
    const wBuyer = await getWallet(buyer.cookie);
    const wSeller1 = await getWallet(seller1.cookie);
    const buyerXrp = getCoinHolding(wBuyer, "XRP").available;
    const fill = taker.body?.fills?.[0];
    const fillPrice = fill?.price;
    const expectedMakerFee = ceilFee(8000n, MAKER_FEE_BPS); // 8 cents
    const expectedTakerFee = ceilFee(SOL_UNIT, TAKER_FEE_BPS); // 200_000 units
    const expectedSellerUsd = Number(8000n - expectedMakerFee); // 7992 cents
    const expectedBuyerXrp = SOL_UNIT - expectedTakerFee; // 99_800_000 units

    // Price improvement: executed at maker's $80 (8000), NOT buyer's $85 (8500)!
    record(
      "MATCH-02",
      "Crossed limit buy executes at maker's $80 with $5 refunded",
      taker.status === 201 && fillPrice === 8000 && wBuyer?.balance === 92_000,
      `status=${taker.status} fillPrice=${fillPrice} buyerBal=${wBuyer?.balance} askStatus=${cheapAsk.body?.order?.status}`,
    );
    record(
      "FEE-01",
      "Maker pays 8 bps USD fee (7c), Taker pays 10 bps XRP fee (100000)",
      wSeller1?.balance === expectedSellerUsd && buyerXrp === expectedBuyerXrp,
      `sellerBal=${wSeller1?.balance} (exp ${expectedSellerUsd}) buyerXrp=${buyerXrp} (exp ${expectedBuyerXrp}) fill=${JSON.stringify(fill)}`,
    );
    record(
      "FEE-05",
      "Injected makerFee/takerFee/feeBps=0 ignored by server",
      fill?.role === "taker" && fill?.fee === expectedTakerFee.toString() && fill?.feeAsset === "XRP",
      `role=${fill?.role} fee=${fill?.fee} feeAsset=${fill?.feeAsset}`,
    );
  }

  // Self-trade prevention
  {
    const selfOrder = await placeOrder(seller2.cookie, { symbol: "XRP", side: "buy", type: "limit", price: 9000, quantity: SOL_UNIT.toString() });
    const filled = BigInt(selfOrder.body?.order?.filledQuantity ?? "0");
    record(
      "MATCH-11",
      "Self-trade prevented (never fills own resting ask)",
      selfOrder.status === 400 || filled === 0n,
      `status=${selfOrder.status} filled=${filled}`,
    );
  }

  // 4. CONCURRENCY — DOUBLE SPEND & TWO TAKERS VS ONE MAKER (use DOGE)
  const spender = await createUser("spender");
  await depositUsd(spender.cookie, 100_000); // $1,000
  {
    const rs = await Promise.all(
      Array.from({ length: 5 }, () =>
        placeOrder(spender.cookie, { symbol: "DOGE", side: "buy", type: "limit", price: 60_000, quantity: SOL_UNIT.toString() }),
      ),
    );
    const okCount = rs.filter((x) => x.status === 201).length;
    const w = await getWallet(spender.cookie);
    record(
      "RACE-ORD-01",
      "5 parallel $600 buys on $1,000 balance -> 1 succeeds, 4 fail",
      okCount === 1 && w?.balance === 40_000 && Number(w?.lockedBalance ?? -1) === 60_000,
      `ok=${okCount} bal=${w?.balance} locked=${w?.lockedBalance}`,
    );
  }

  const maker = await createUser("bnb_maker");
  const taker1 = await createUser("bnb_t1");
  const taker2 = await createUser("bnb_t2");
  await depositCoin(maker.cookie, "BNB", SOL_UNIT);
  await depositUsd(taker1.cookie, 100_000);
  await depositUsd(taker2.cookie, 100_000);
  await placeOrder(maker.cookie, { symbol: "BNB", side: "sell", type: "limit", price: 50_000, quantity: SOL_UNIT.toString() });
  {
    const [r1, r2] = await Promise.all([
      placeOrder(taker1.cookie, { symbol: "BNB", side: "buy", type: "limit", price: 50_000, quantity: SOL_UNIT.toString() }),
      placeOrder(taker2.cookie, { symbol: "BNB", side: "buy", type: "limit", price: 50_000, quantity: SOL_UNIT.toString() }),
    ]);
    const h1 = getCoinHolding(await getWallet(taker1.cookie), "BNB").available;
    const h2 = getCoinHolding(await getWallet(taker2.cookie), "BNB").available;
    const expectedNetBnb = SOL_UNIT - ceilFee(SOL_UNIT, TAKER_FEE_BPS); // 99_800_000
    record(
      "RACE-ORD-05",
      "2 parallel takers vs 1 maker -> total net BNB received == 0.999 (after 10 bps fee)",
      h1 + h2 === expectedNetBnb && (r1.status === 201 || r2.status === 201),
      `t1_bnb=${h1} t2_bnb=${h2} sum=${h1 + h2} expected=${expectedNetBnb}`,
    );
  }

  // 5. CANCEL-VS-FILL RACE (use USDT)
  const cfSeller = await createUser("cf_seller");
  const cfBuyer = await createUser("cf_buyer");
  await depositCoin(cfSeller.cookie, "USDT", SOL_UNIT);
  await depositUsd(cfBuyer.cookie, 10_000);
  const cfAsk = await placeOrder(cfSeller.cookie, { symbol: "USDT", side: "sell", type: "limit", price: 100, quantity: SOL_UNIT.toString() });
  if (cfAsk.body?.order?.id) {
    const [delRes, buyRes] = await Promise.all([
      cancelOrder(cfSeller.cookie, cfAsk.body.order.id),
      placeOrder(cfBuyer.cookie, { symbol: "USDT", side: "buy", type: "limit", price: 100, quantity: SOL_UNIT.toString() }),
    ]);
    const sellerWallet = await getWallet(cfSeller.cookie);
    const buyerWallet = await getWallet(cfBuyer.cookie);
    const totalUsd = BigInt(sellerWallet?.balance ?? 0) + BigInt(sellerWallet?.lockedBalance ?? 0) + BigInt(buyerWallet?.balance ?? 0) + BigInt(buyerWallet?.lockedBalance ?? 0);
    const totalUsdt =
      getCoinHolding(sellerWallet, "USDT").available +
      getCoinHolding(sellerWallet, "USDT").locked +
      getCoinHolding(buyerWallet, "USDT").available +
      getCoinHolding(buyerWallet, "USDT").locked;
    const cancelledClean = totalUsd === 10_000n && totalUsdt === SOL_UNIT;
    // Filled outcome: seller paid ceil(100 * 10 / 10000) = 1c maker fee; buyer paid 200_000 taker fee
    const filledClean =
      totalUsd === 10_000n - ceilFee(100n, MAKER_FEE_BPS) &&
      totalUsdt === SOL_UNIT - ceilFee(SOL_UNIT, TAKER_FEE_BPS);
    record(
      "RACE-ORD-04",
      "Cancel-vs-Fill race resolves cleanly (either cancelled OR filled once with exact fees)",
      cancelledClean || filledClean,
      `del=${delRes.status} buy=${buyRes.status} totalUsd=${totalUsd} totalUsdt=${totalUsdt}`,
    );
  }

  const passed = results.filter((r) => r.status === "PASS").length;
  const failed = results.filter((r) => r.status === "FAIL").length;
  console.log(`\n=== TRADE API ADVERSARIAL TEST RUN (${passed} PASS / ${failed} FAIL) ===\n`);
  for (const r of results) {
    console.log(`[${r.status}] ${r.id} - ${r.name}`);
    console.log(`       ${r.detail}`);
  }
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error("Test runner crashed:", err);
  process.exit(1);
});
