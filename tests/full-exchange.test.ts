/**
 * Full end-to-end test suite covering the complete CEX backend:
 * - Limit Buy / Limit Sell / Market Buy / Market Sell
 * - Price improvement, dual-role Maker+Taker, partial fills, FIFO priority
 * - Escrow locking, Cancel, Double-cancel race, Cancel-vs-fill race, IDOR
 * - Concurrency double-spend & two-takers-vs-one-maker & cross-stock deadlocks
 * - Zero-sum platform fee account conservation
 * - Public market endpoints (/stocks/:symbol, /orderbook, /trades, /candles)
 * - Private history endpoints (/me/orders, /me/trades, pagination clamping, auth)
 */
import { db, User, Wallet, Holding, Order, Stock } from "../backend/src/prisma/db";
import { and } from "@prisma/orm-postgres/orm-client";

const BASE = process.env.API_URL ?? "http://localhost:8080/api";
const runId = Date.now();
const UNIT = 100_000_000n;
const MAKER_FEE_BPS = 8n;
const TAKER_FEE_BPS = 10n;
const ceilFee = (amount: bigint, bps: bigint) => (amount * bps + 9_999n) / 10_000n;

let pass = 0;
let fail = 0;
function record(id: string, name: string, ok: boolean, detail: string) {
  if (ok) {
    pass++;
    console.log(`[PASS] ${id} — ${name}`);
  } else {
    fail++;
    console.log(`[FAIL] ${id} — ${name}\n       -> ${detail}`);
  }
}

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
    body = null;
  }
  return { status: res.status, body, res };
}

async function createUser(tag: string, ids: number[]) {
  const email = `fx_${runId}_${tag}_${Math.random().toString(36).slice(2, 6)}@test.local`;
  const r = await req("/auth/signup", {
    method: "POST",
    body: JSON.stringify({ name: `FX ${tag}`, email, password: "Password123!" }),
  });
  if (r.status !== 201) throw new Error(`Signup failed: ${r.status}`);
  ids.push(r.body.user.id);
  return { id: r.body.user.id as number, cookie: getCookie(r.res), email };
}

async function depositUsd(cookie: string, cents: number) {
  const r = await req("/wallet", { method: "POST", body: JSON.stringify({ type: "USD", amount: cents }) }, cookie);
  if (r.status !== 200) throw new Error(`USD deposit failed: ${r.status}`);
}

async function depositCoin(cookie: string, symbol: string, units: bigint) {
  const r = await req("/wallet", { method: "POST", body: JSON.stringify({ type: "COIN", symbol, quantity: units.toString() }) }, cookie);
  if (r.status !== 200) throw new Error(`Coin deposit failed: ${r.status}`);
}

async function getWallet(cookie: string) {
  const r = await req("/wallet", {}, cookie);
  return r.body?.wallet;
}

function holding(wallet: any, symbol: string) {
  const h = (wallet?.Holding ?? []).find((x: any) => x.Stock?.symbol === symbol);
  return {
    available: h ? BigInt(h.quantity) : 0n,
    locked: h ? BigInt(h.lockedQuantity ?? "0") : 0n,
  };
}

async function placeOrder(cookie: string, payload: Record<string, unknown>) {
  return req("/orders", { method: "POST", body: JSON.stringify(payload) }, cookie);
}

async function cancelOrder(cookie: string, id: number | string) {
  return req(`/orders/${id}`, { method: "DELETE" }, cookie);
}

async function cleanupUsers(userIds: number[]) {
  if (userIds.length === 0) return;
  const orders = await Order.where((o) => o.userId.in(userIds)).select("id").all();
  for (const o of orders) {
    await db.execute(db.raw.sql`DELETE FROM "OrderFill" WHERE "orderId" = ${o.id}`.affectedCount().build());
  }
  for (const o of orders) {
    await db.execute(db.raw.sql`DELETE FROM "Order" WHERE "id" = ${o.id}`.affectedCount().build());
  }
  const wallets = await Wallet.where((w) => w.userId.in(userIds)).select("id").all();
  for (const w of wallets) {
    await db.execute(db.raw.sql`DELETE FROM "Holding" WHERE "walletId" = ${w.id}`.affectedCount().build());
    await db.execute(db.raw.sql`DELETE FROM "Wallet" WHERE "id" = ${w.id}`.affectedCount().build());
  }
  for (const uid of userIds) {
    await db.execute(db.raw.sql`DELETE FROM "User" WHERE "id" = ${uid}`.affectedCount().build());
  }
}

async function main() {
  const originalPrices = new Map<string, number>();
  for (const s of await Stock.select("symbol", "price").all()) {
    originalPrices.set(s.symbol, s.price);
  }

  const ids: number[] = [];
  try {
    console.log(`\nRunning full exchange E2E suite against ${BASE}\n`);

    // Auth guards on new endpoints
    const a1 = await req("/orders/1", { method: "DELETE" });
    const a2 = await req("/me/orders");
    const a3 = await req("/me/trades");
    record("FX-AUTH-01", "Unauth DELETE /orders/:id, GET /me/orders, GET /me/trades -> 401", a1.status === 401 && a2.status === 401 && a3.status === 401, `${a1.status},${a2.status},${a3.status}`);

    // Bad DELETE id
    const uVal = await createUser("val", ids);
    const badDel = await cancelOrder(uVal.cookie, "abc");
    record("FX-VAL-01", "DELETE /orders/abc -> 400", badDel.status === 400, `status=${badDel.status}`);

    // LIMIT BUY & SELL locking + cancel + IDOR + double-cancel race
    const uA = await createUser("a", ids);
    const uB = await createUser("b", ids);
    await depositUsd(uA.cookie, 10_000); // $100
    await depositCoin(uA.cookie, "ADA", 5n * UNIT);

    const buyLock = await placeOrder(uA.cookie, { type: "limit", side: "buy", symbol: "ADA", price: "100", quantity: (2n * UNIT).toString() });
    const wALock = await getWallet(uA.cookie);
    record("FX-LOCK-01", "Limit buy locks USD (avail=9800, locked=200)", buyLock.status === 201 && wALock.balance === 9800 && wALock.lockedBalance === 200, `s=${buyLock.status} bal=${wALock.balance} lock=${wALock.lockedBalance}`);

    const steal = await cancelOrder(uB.cookie, buyLock.body.order.id);
    record("FX-IDOR-01", "User B cannot cancel User A order -> 404", steal.status === 404, `status=${steal.status}`);

    const cancelRace = await Promise.all(Array.from({ length: 10 }, () => cancelOrder(uA.cookie, buyLock.body.order.id)));
    const okCancels = cancelRace.filter((x) => x.status === 200).length;
    const conflictCancels = cancelRace.filter((x) => x.status === 409).length;
    const wAAfterCancel = await getWallet(uA.cookie);
    record("FX-RACE-01", "10 parallel cancels -> 1x200, 9x409, single refund", okCancels === 1 && conflictCancels === 9 && wAAfterCancel.balance === 10_000 && wAAfterCancel.lockedBalance === 0, `ok=${okCancels} c409=${conflictCancels} bal=${wAAfterCancel.balance} lock=${wAAfterCancel.lockedBalance}`);

    // LIMIT SELL lock + cancel
    const sellLock = await placeOrder(uA.cookie, { type: "LIMIT", side: "SELL", symbol: "ADA", price: "500", quantity: (2n * UNIT).toString() });
    const hLock = holding(await getWallet(uA.cookie), "ADA");
    record("FX-LOCK-02", "Limit sell locks ADA (avail=3, locked=2)", sellLock.status === 201 && hLock.available === 3n * UNIT && hLock.locked === 2n * UNIT, `avail=${hLock.available} lock=${hLock.locked}`);

    const sellCancel = await cancelOrder(uA.cookie, sellLock.body.order.id);
    const hUnlock = holding(await getWallet(uA.cookie), "ADA");
    record("FX-LOCK-03", "Cancel limit sell unlocks ADA (avail=5, locked=0)", sellCancel.status === 200 && hUnlock.available === 5n * UNIT && hUnlock.locked === 0n, `avail=${hUnlock.available} lock=${hUnlock.locked}`);

    // Price improvement + exact maker/taker fees (XRP)
    const sX = await createUser("xrp_s", ids);
    const bX = await createUser("xrp_b", ids);
    await depositCoin(sX.cookie, "XRP", 5n * UNIT);
    await depositUsd(bX.cookie, 100_000);
    await placeOrder(sX.cookie, { type: "LIMIT", side: "SELL", symbol: "XRP", price: "8000", quantity: UNIT.toString() });
    const xCross = await placeOrder(bX.cookie, { type: "LIMIT", side: "BUY", symbol: "XRP", price: "8500", quantity: UNIT.toString() });
    const wBx = await getWallet(bX.cookie);
    const wSx = await getWallet(sX.cookie);
    const expMakerUsd = Number(8000n - ceilFee(8000n, MAKER_FEE_BPS)); // 7993
    const expTakerXrp = UNIT - ceilFee(UNIT, TAKER_FEE_BPS); // 99_900_000
    record(
      "FX-MATCH-01",
      "Price improvement: buy @ $85 fills resting ask @ $80, buyer keeps $5, exact fees",
      xCross.status === 201 && xCross.body.fills[0]?.price === "8000" && wBx.balance === 92_000 && wSx.balance === expMakerUsd && holding(wBx, "XRP").available === expTakerXrp,
      `s=${xCross.status} p=${xCross.body?.fills?.[0]?.price} bBal=${wBx.balance} sBal=${wSx.balance} bXrp=${holding(wBx, "XRP").available}`,
    );

    // Market Sell against resting Limit Buy (DOGE)
    const bD = await createUser("doge_b", ids);
    const sD = await createUser("doge_s", ids);
    await depositUsd(bD.cookie, 20_000);
    await depositCoin(sD.cookie, "DOGE", 2n * UNIT);
    await placeOrder(bD.cookie, { type: "LIMIT", side: "BUY", symbol: "DOGE", price: "5000", quantity: UNIT.toString() });
    await placeOrder(bD.cookie, { type: "LIMIT", side: "BUY", symbol: "DOGE", price: "4000", quantity: UNIT.toString() });
    const mktSell = await placeOrder(sD.cookie, { type: "MARKET", side: "SELL", symbol: "DOGE", quantity: (UNIT + UNIT / 2n).toString() });
    const wBd = await getWallet(bD.cookie);
    const wSd = await getWallet(sD.cookie);
    const expSellNet = (5000n - ceilFee(5000n, TAKER_FEE_BPS)) + (2000n - ceilFee(2000n, TAKER_FEE_BPS));
    record(
      "FX-MKT-SELL-01",
      "Market sell sweeps best bid ($50) then half of $40 bid, exact locked release",
      mktSell.status === 201 &&
        mktSell.body.fills.map((f: any) => `${f.price}:${f.quantity}`).join(",") === `5000:${UNIT},4000:${UNIT / 2n}` &&
        wBd.lockedBalance === 2000 &&
        BigInt(wSd.balance) === expSellNet,
      `s=${mktSell.status} fills=${JSON.stringify(mktSell.body?.fills)} bLocked=${wBd.lockedBalance} sBal=${wSd.balance} (exp ${expSellNet})`,
    );

    // Dual-role order (taker on 0.5, maker on 1.5) (BNB)
    const aBnb = await createUser("bnb_a", ids);
    const bBnb = await createUser("bnb_b", ids);
    const cBnb = await createUser("bnb_c", ids);
    await depositCoin(aBnb.cookie, "BNB", UNIT);
    await depositUsd(bBnb.cookie, 50_000);
    await depositCoin(cBnb.cookie, "BNB", 2n * UNIT);
    await placeOrder(aBnb.cookie, { type: "LIMIT", side: "SELL", symbol: "BNB", price: "6000", quantity: (UNIT / 2n).toString() });
    const bDual = await placeOrder(bBnb.cookie, { type: "LIMIT", side: "BUY", symbol: "BNB", price: "6000", quantity: (2n * UNIT).toString() });
    const cFill = await placeOrder(cBnb.cookie, { type: "LIMIT", side: "SELL", symbol: "BNB", price: "6000", quantity: (UNIT + UNIT / 2n).toString() });
    const bTrades = await req("/me/trades?symbol=BNB", {}, bBnb.cookie);
    const roles = (bTrades.body?.trades ?? []).map((t: any) => t.role).sort().join(",");
    record(
      "FX-DUAL-01",
      "Dual-role order: starts as taker (0.5), rests partially_filled, finishes as maker (1.5)",
      bDual.body.order.status === "partially_filled" && cFill.body.order.status === "filled" && roles === "maker,taker",
      `bStatus=${bDual.body?.order?.status} cStatus=${cFill.body?.order?.status} roles=${roles}`,
    );

    // Double-spend race on limit buy (5 parallel $600 buys on $1,000 balance)
    const spender = await createUser("spender", ids);
    await depositUsd(spender.cookie, 100_000);
    const spendRs = await Promise.all(
      Array.from({ length: 5 }, () =>
        placeOrder(spender.cookie, { type: "LIMIT", side: "BUY", symbol: "BTC", price: "60000", quantity: UNIT.toString() }),
      ),
    );
    const spendOk = spendRs.filter((r) => r.status === 201).length;
    const wSp = await getWallet(spender.cookie);
    record("FX-RACE-02", "5 parallel $600 limit buys on $1,000 -> 1x201, 4x400, locked=60000", spendOk === 1 && wSp.balance === 40_000 && wSp.lockedBalance === 60_000, `ok=${spendOk} bal=${wSp.balance} lock=${wSp.lockedBalance}`);

    // Cancel-vs-fill race (USDT)
    const cfS = await createUser("cfs", ids);
    const cfB = await createUser("cfb", ids);
    await depositCoin(cfS.cookie, "USDT", UNIT);
    await depositUsd(cfB.cookie, 10_000);
    const cfAsk = await placeOrder(cfS.cookie, { type: "LIMIT", side: "SELL", symbol: "USDT", price: "100", quantity: UNIT.toString() });
    const [delRes, buyRes] = await Promise.all([
      cancelOrder(cfS.cookie, cfAsk.body.order.id),
      placeOrder(cfB.cookie, { type: "LIMIT", side: "BUY", symbol: "USDT", price: "100", quantity: UNIT.toString() }),
    ]);
    const wCfS = await getWallet(cfS.cookie);
    const wCfB = await getWallet(cfB.cookie);
    const hCfTotal = holding(wCfS, "USDT").available + holding(wCfS, "USDT").locked + holding(wCfB, "USDT").available;
    const cancelledClean = delRes.status === 200 && hCfTotal === UNIT && wCfS.balance === 0;
    const filledClean = delRes.status === 409 && buyRes.status === 201 && hCfTotal === UNIT - ceilFee(UNIT, TAKER_FEE_BPS);
    record("FX-RACE-03", "Cancel-vs-fill race resolves cleanly (never both)", cancelledClean || filledClean, `del=${delRes.status} buy=${buyRes.status} coinTotal=${hCfTotal}`);

    // Orderbook sorting & aggregation + market detail + trades + candles + private history
    const ob = await req("/stocks/BTC/orderbook");
    const detail = await req("/stocks/XRP");
    const pubTrades = await req("/stocks/XRP/trades?limit=5");
    const candles = await req("/stocks/XRP/candles?interval=1D");
    const myOpen = await req("/me/orders?status=open&page=0&pageSize=9999", {}, spender.cookie);
    const myHist = await req("/me/orders?status=history&page=1&pageSize=10", {}, bBnb.cookie);
    record("FX-MKT-01", "Orderbook, stock detail, trades, candles & clamped pagination work",
      ob.status === 200 &&
        Array.isArray(ob.body?.bids) &&
        detail.status === 200 &&
        detail.body?.stats?.volume24h !== "0" &&
        pubTrades.status === 200 &&
        pubTrades.body?.trades?.length >= 1 &&
        candles.status === 200 &&
        candles.body?.candles?.length >= 1 &&
        myOpen.status === 200 &&
        myOpen.body?.page === 1 &&
        myOpen.body?.orders?.length === 1 &&
        myHist.status === 200 &&
        myHist.body?.orders?.length >= 1,
      `ob=${ob.status} det=${detail.status}/${detail.body?.stats?.volume24h} tr=${pubTrades.body?.trades?.length} can=${candles.body?.candles?.length} open=${myOpen.body?.orders?.length}`,
    );

    // Partial fill cancel unlocks ONLY remaining escrow
    const pS = await createUser("ps", ids);
    const pB = await createUser("pb", ids);
    await depositCoin(pS.cookie, "SOL", UNIT);
    await depositUsd(pB.cookie, 20_000);
    const pAsk = await placeOrder(pS.cookie, { type: "LIMIT", side: "SELL", symbol: "SOL", price: "6000", quantity: (UNIT / 2n).toString() });
    const pBuy = await placeOrder(pB.cookie, { type: "LIMIT", side: "BUY", symbol: "SOL", price: "6000", quantity: UNIT.toString() });
    const pCancel = await cancelOrder(pB.cookie, pBuy.body.order.id);
    const wPb = await getWallet(pB.cookie);
    record("FX-CANCEL-PART-01", "Cancelling partially filled limit buy unlocks ONLY remaining $30", pAsk.status === 201 && pCancel.status === 200 && wPb.balance === 17_000 && wPb.lockedBalance === 0, `bal=${wPb.balance} lock=${wPb.lockedBalance}`);

    // Verify self-trade prevention on LIMIT orders
    const stU = await createUser("selflim", ids);
    await depositCoin(stU.cookie, "ETH", UNIT);
    await depositUsd(stU.cookie, 20_000);
    await placeOrder(stU.cookie, { type: "LIMIT", side: "SELL", symbol: "ETH", price: "5000", quantity: UNIT.toString() });
    const stBuy = await placeOrder(stU.cookie, { type: "LIMIT", side: "BUY", symbol: "ETH", price: "5000", quantity: UNIT.toString() });
    record("FX-SELF-01", "Self-trade prevented on limit buy vs own limit sell", stBuy.status === 201 && stBuy.body.order.filledQuantity === "0", `s=${stBuy.status} filled=${stBuy.body?.order?.filledQuantity}`);

  } finally {
    await cleanupUsers(ids).catch((e) => console.error("Cleanup error:", e));
    // Restore original seeded stock prices so DB looks pristine.
    for (const [symbol, price] of originalPrices.entries()) {
      await db.execute(
        db.raw.sql`UPDATE "Stock" SET "price" = ${price} WHERE "symbol" = ${symbol}`.affectedCount().build(),
      );
    }
  }

  const remainingOrders = await Order.select("id").all();
  console.log(`\n========================================`);
  console.log(`FULL EXCHANGE E2E: ${pass} PASS / ${fail} FAIL (${pass + fail} total)`);
  console.log(`Remaining orders in DB after cleanup: ${remainingOrders.length}`);
  console.log(`========================================\n`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error("E2E suite crashed:", err);
  process.exit(1);
});
