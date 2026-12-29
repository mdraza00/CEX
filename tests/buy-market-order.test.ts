/**
 * Comprehensive test suite for Buy Market Order (`POST /api/orders`, type="MARKET", side="BUY").
 *
 * Run from repo root:
 *   bun --env-file=backend/.env run tests/buy-market-order.test.ts
 *
 * Creates isolated throwaway users, wallets, holdings, and resting sell orders directly in
 * PostgreSQL (since sellLimitOrder is not implemented yet), executes real HTTP requests against
 * the running Express server, asserts HTTP + exact DB state, and cleans up all test rows.
 */
import { db, User, Stock, Wallet, Holding, Order, OrderFill } from "../backend/src/prisma/db";
import { and, inArray } from "@prisma/orm-postgres/orm-client";

const BASE = process.env.API_URL ?? "http://localhost:8080/api";
const runId = Date.now();
const UNIT = 100_000_000n; // decimals = 8
const MAKER_FEE_BPS = 8n; // 0.08%
const TAKER_FEE_BPS = 10n; // 0.10%

const ceilFee = (amount: bigint, bps: bigint) => (amount * bps + 9_999n) / 10_000n;
const calcCostCents = (qty: bigint, priceCents: bigint, decimals = 8) => {
  const scale = 10n ** BigInt(decimals);
  return (qty * priceCents + scale - 1n) / scale;
};
const calcPayoutCents = (qty: bigint, priceCents: bigint, decimals = 8) => {
  const scale = 10n ** BigInt(decimals);
  return (qty * priceCents) / scale;
};

type Result = { id: string; name: string; status: "PASS" | "FAIL"; detail: string };
const results: Result[] = [];
const record = (id: string, name: string, ok: boolean, detail: string) => {
  results.push({ id, name, status: ok ? "PASS" : "FAIL", detail });
  const tag = ok ? "PASS" : "FAIL";
  console.log(`[${tag}] ${id} — ${name}${ok ? "" : `\n       -> ${detail}`}`);
};

type TestUser = { id: number; email: string; cookie: string };

const stockCache = new Map<string, { id: number; symbol: string; decimals: number; price: number }>();

async function getStock(symbol: string) {
  const cached = stockCache.get(symbol);
  if (cached) return cached;
  const s = await Stock.where({ symbol }).select("id", "symbol", "decimals", "price").first();
  if (!s) throw new Error(`Stock ${symbol} not found in DB`);
  stockCache.set(symbol, s);
  return s;
}

function getCookie(res: Response): string {
  return res.headers.get("set-cookie")?.split(";")[0] ?? "";
}

async function httpReq(path: string, opts: RequestInit = {}, cookie = "") {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(opts.headers as Record<string, string> | undefined),
  };
  if (cookie) headers["Cookie"] = cookie;
  const res = await fetch(`${BASE}${path}`, { ...opts, headers });
  let body: any = null;
  const text = await res.text();
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: res.status, body, res };
}

async function createTestUser(tag: string, tracker: number[]): Promise<TestUser> {
  const email = `bmo_${runId}_${tag}_${Math.random().toString(36).slice(2, 7)}@test.local`;
  const r = await httpReq("/auth/signup", {
    method: "POST",
    body: JSON.stringify({ name: `BMO ${tag}`, email, password: "Password123!" }),
  });
  if (r.status !== 201) {
    throw new Error(`Signup failed for ${tag}: ${r.status} ${JSON.stringify(r.body)}`);
  }
  const id: number = r.body.user.id;
  tracker.push(id);
  return { id, email, cookie: getCookie(r.res) };
}

async function ensureDbWallet(userId: number, balanceCents = 0) {
  await db.execute(
    db.raw
      .sql`INSERT INTO "Wallet" ("userId", "balance", "lockedBalance", "updatedAt")
          VALUES (${userId}, ${balanceCents}, 0, NOW())
          ON CONFLICT ("userId") DO UPDATE SET "balance" = ${balanceCents}, "lockedBalance" = 0, "updatedAt" = NOW()`
      .affectedCount()
      .build(),
  );
  const w = await Wallet.where({ userId }).select("id", "balance", "lockedBalance").first();
  if (!w) throw new Error(`Wallet missing for user ${userId}`);
  return w;
}

async function ensureDbHolding(walletId: number, stockId: number, quantity: bigint, lockedQuantity: bigint) {
  await db.execute(
    db.raw
      .sql`INSERT INTO "Holding" ("walletId", "stockId", "quantity", "lockedQuantity", "updatedAt")
          VALUES (${walletId}, ${stockId}, ${quantity.toString()}::numeric, ${lockedQuantity.toString()}::numeric, NOW())
          ON CONFLICT ("walletId", "stockId") DO UPDATE
            SET "quantity" = ${quantity.toString()}::numeric,
                "lockedQuantity" = ${lockedQuantity.toString()}::numeric,
                "updatedAt" = NOW()`
      .affectedCount()
      .build(),
  );
  const h = await Holding.where((x) => and(x.walletId.eq(walletId), x.stockId.eq(stockId)))
    .select("id", "quantity", "lockedQuantity")
    .first();
  if (!h) throw new Error(`Holding missing for wallet=${walletId} stock=${stockId}`);
  return h;
}

async function seedSellOrder(opts: {
  userId: number;
  symbol: string;
  priceCents: bigint | null;
  quantity: bigint;
  filledQuantity?: bigint;
  status?: "pending" | "partially_filled" | "filled" | "cancelled";
  type?: "limit" | "market";
  side?: "buy" | "sell";
  lockInHolding?: boolean;
}) {
  const stock = await getStock(opts.symbol);
  const wallet = await Wallet.where({ userId: opts.userId }).select("id").first()
    ?? (await ensureDbWallet(opts.userId, 0));
  const filled = opts.filledQuantity ?? 0n;
  const remaining = opts.quantity - filled;
  const shouldLock = opts.lockInHolding ?? (opts.status !== "filled" && opts.status !== "cancelled" && (opts.side ?? "sell") === "sell");

  // Add to existing lockedQuantity so a seller can have multiple open orders cleanly.
  const existing = await Holding.where((x) => and(x.walletId.eq(wallet.id), x.stockId.eq(stock.id)))
    .select("id", "quantity", "lockedQuantity")
    .first();
  const nextAvail = existing?.quantity ?? 0n;
  const nextLocked = (existing?.lockedQuantity ?? 0n) + (shouldLock ? remaining : 0n);
  const holding = await ensureDbHolding(wallet.id, stock.id, nextAvail, nextLocked);

  const order = await Order.create({
    type: opts.type ?? "limit",
    side: opts.side ?? "sell",
    price: opts.priceCents,
    quantity: opts.quantity,
    filledQuantity: filled,
    status: opts.status ?? "pending",
    userId: opts.userId,
    stockId: stock.id,
    holdingId: holding.id,
  });
  return { order, stock, wallet, holding };
}

async function getDbWallet(userId: number) {
  return Wallet.where({ userId }).select("id", "balance", "lockedBalance").first();
}

async function getDbHolding(userId: number, symbol: string) {
  const w = await getDbWallet(userId);
  if (!w) return null;
  const s = await getStock(symbol);
  return Holding.where((x) => and(x.walletId.eq(w.id), x.stockId.eq(s.id)))
    .select("id", "quantity", "lockedQuantity")
    .first();
}

async function getDbOrders(userIds: number[]) {
  if (userIds.length === 0) return [];
  return Order.where((o) => o.userId.in(userIds))
    .orderBy([(o) => o.id.asc()])
    .all();
}

async function getDbFills(orderIds: number[]) {
  if (orderIds.length === 0) return [];
  return OrderFill.where((f) => f.orderId.in(orderIds))
    .orderBy([(f) => f.id.asc()])
    .all();
}

async function placeMarketBuy(cookie: string, symbol: string, quantity: string, extra: Record<string, unknown> = {}) {
  return httpReq(
    "/orders",
    {
      method: "POST",
      body: JSON.stringify({ type: "MARKET", side: "BUY", symbol, quantity, ...extra }),
    },
    cookie,
  );
}

async function cleanupUsers(userIds: number[]) {
  if (userIds.length === 0) return;
  const orders = await Order.where((o) => o.userId.in(userIds)).select("id").all();
  for (const o of orders) {
    await db.execute(
      db.raw.sql`DELETE FROM "OrderFill" WHERE "orderId" = ${o.id}`.affectedCount().build(),
    );
  }
  for (const o of orders) {
    await db.execute(
      db.raw.sql`DELETE FROM "Order" WHERE "id" = ${o.id}`.affectedCount().build(),
    );
  }
  const wallets = await Wallet.where((w) => w.userId.in(userIds)).select("id").all();
  for (const w of wallets) {
    await db.execute(
      db.raw.sql`DELETE FROM "Holding" WHERE "walletId" = ${w.id}`.affectedCount().build(),
    );
    await db.execute(
      db.raw.sql`DELETE FROM "Wallet" WHERE "id" = ${w.id}`.affectedCount().build(),
    );
  }
  for (const uid of userIds) {
    await db.execute(
      db.raw.sql`DELETE FROM "User" WHERE "id" = ${uid}`.affectedCount().build(),
    );
  }
}

async function withIsolatedUsers(fn: (userIds: number[]) => Promise<void>) {
  const userIds: number[] = [];
  try {
    await fn(userIds);
  } finally {
    await cleanupUsers(userIds).catch((e) => console.error("Cleanup error:", e));
  }
}

async function main() {
  const health = await httpReq("/stocks");
  if (health.status !== 200) {
    console.error(`Server not reachable at ${BASE} (status=${health.status})`);
    process.exit(1);
  }

  // Ensure DB has no pre-existing open sell orders that could interfere with test isolation.
  const preExistingOrders = await Order.select("id").all();
  if (preExistingOrders.length > 0) {
    console.warn(`WARNING: DB already contains ${preExistingOrders.length} orders; tests may interact with them.`);
  }

  console.log(`\nRunning Buy Market Order test suite against ${BASE} (runId=${runId})\n`);

  // =========================================================================
  // 1. AUTH & INPUT VALIDATION
  // =========================================================================
  {
    const r1 = await httpReq("/orders", {
      method: "POST",
      body: JSON.stringify({ type: "MARKET", side: "BUY", symbol: "SOL", quantity: UNIT.toString() }),
    });
    record("BMO-AUTH-01", "POST /api/orders without cookie -> 401", r1.status === 401, `status=${r1.status}`);

    const r2 = await httpReq(
      "/orders",
      {
        method: "POST",
        body: JSON.stringify({ type: "MARKET", side: "BUY", symbol: "SOL", quantity: UNIT.toString() }),
      },
      "auth_token=invalid.jwt.token",
    );
    record("BMO-AUTH-02", "POST /api/orders with invalid cookie -> 401", r2.status === 401, `status=${r2.status}`);
  }

  await withIsolatedUsers(async (ids) => {
    const u = await createTestUser("val", ids);
    await ensureDbWallet(u.id, 100_000);

    // BMO-VAL-05: lowercase side/type normalized cleanly
    const valS0 = await createTestUser("val_s0", ids);
    await ensureDbWallet(valS0.id, 0);
    await seedSellOrder({ userId: valS0.id, symbol: "SOL", priceCents: 1000n, quantity: UNIT });
    const cases: Array<[string, string, Record<string, unknown>, number]> = [
      ["BMO-VAL-01a", "Missing quantity -> 400", { type: "MARKET", side: "BUY", symbol: "SOL" }, 400],
      ["BMO-VAL-01b", "Zero quantity -> 400", { type: "MARKET", side: "BUY", symbol: "SOL", quantity: "0" }, 400],
      ["BMO-VAL-01c", "Negative quantity -> 400", { type: "MARKET", side: "BUY", symbol: "SOL", quantity: "-100" }, 400],
      ["BMO-VAL-01d", "Decimal string quantity -> 400", { type: "MARKET", side: "BUY", symbol: "SOL", quantity: "1.5" }, 400],
      ["BMO-VAL-01e", "Number quantity instead of string -> 400", { type: "MARKET", side: "BUY", symbol: "SOL", quantity: 100000000 }, 400],
      ["BMO-VAL-01f", "Overlong quantity (31 digits) -> 400", { type: "MARKET", side: "BUY", symbol: "SOL", quantity: "1".repeat(31) }, 400],
      ["BMO-VAL-02", "Whitespace-only symbol -> 400", { type: "MARKET", side: "BUY", symbol: "   ", quantity: UNIT.toString() }, 400],
      ["BMO-VAL-03", "Unknown symbol -> 404", { type: "MARKET", side: "BUY", symbol: "SCAM", quantity: UNIT.toString() }, 404],
      ["BMO-VAL-05", "Spec contract: lowercase side='buy' & type='market' (docs/trade-api.md)", { type: "market", side: "buy", symbol: "SOL", quantity: UNIT.toString() }, 201],
    ];

    for (const [id, name, payload, expected] of cases) {
      const r = await httpReq("/orders", { method: "POST", body: JSON.stringify(payload) }, u.cookie);
      record(id, name, r.status === expected, `status=${r.status} expected=${expected} body=${JSON.stringify(r.body)}`);
    }

    // BMO-VAL-04: padded/lowercase symbol + padded quantity
    const seller = await createTestUser("val_s", ids);
    await ensureDbWallet(seller.id, 0);
    await seedSellOrder({ userId: seller.id, symbol: "SOL", priceCents: 1000n, quantity: UNIT });
    const rPad = await placeMarketBuy(u.cookie, " sol ", ` ${UNIT.toString()} `);
    record(
      "BMO-VAL-04",
      "Lowercase/padded symbol ' sol ' & padded quantity accepted -> 201",
      rPad.status === 201 && rPad.body?.order?.symbol === "SOL",
      `status=${rPad.status} body=${JSON.stringify(rPad.body)}`,
    );

    // BMO-VAL-06: client tampering fields ignored
    const seller2 = await createTestUser("val_s2", ids);
    await ensureDbWallet(seller2.id, 0);
    await seedSellOrder({ userId: seller2.id, symbol: "SOL", priceCents: 2000n, quantity: UNIT });
    const rTamper = await placeMarketBuy(u.cookie, "SOL", UNIT.toString(), {
      userId: seller2.id,
      price: 1,
      status: "pending",
      filledQuantity: "0",
      makerFee: 0,
      takerFee: 0,
      feeBps: 0,
    });
    const fill = rTamper.body?.fills?.[0];
    const buyerHolding = await getDbHolding(u.id, "SOL");
    const expectedTakerFee = ceilFee(UNIT, TAKER_FEE_BPS);
    const dbOrders = await getDbOrders([u.id]);
    record(
      "BMO-VAL-06",
      "Tampering fields (userId, price, status, fees) ignored by server",
      rTamper.status === 201 &&
        rTamper.body?.order?.price === null &&
        rTamper.body?.order?.status === "filled" &&
        fill?.price === "2000" &&
        fill?.fee === expectedTakerFee.toString() &&
        dbOrders.every((o) => o.userId === u.id) &&
        buyerHolding !== null,
      `status=${rTamper.status} order=${JSON.stringify(rTamper.body?.order)} fill=${JSON.stringify(fill)}`,
    );
  });

  // =========================================================================
  // 2. CORE HAPPY PATH, ARITHMETIC, PRIORITY & ISOLATION
  // =========================================================================
  await withIsolatedUsers(async (ids) => {
    // BMO-CORE-01: Single exact fill
    const seller = await createTestUser("c1_s", ids);
    const buyer = await createTestUser("c1_b", ids);
    await ensureDbWallet(seller.id, 0);
    await ensureDbWallet(buyer.id, 10_000); // $100
    const { order: ask } = await seedSellOrder({ userId: seller.id, symbol: "SOL", priceCents: 6000n, quantity: UNIT });

    const r = await placeMarketBuy(buyer.cookie, "SOL", UNIT.toString());
    const wB = await getDbWallet(buyer.id);
    const wS = await getDbWallet(seller.id);
    const hB = await getDbHolding(buyer.id, "SOL");
    const hS = await getDbHolding(seller.id, "SOL");
    const orders = await getDbOrders([buyer.id, seller.id]);
    const buyerOrder = orders.find((o) => o.userId === buyer.id);
    const sellerOrder = orders.find((o) => o.id === ask.id);
    const fills = await getDbFills(orders.map((o) => o.id));
    const takerFill = fills.find((f) => f.role === "taker");
    const makerFill = fills.find((f) => f.role === "maker");

    const expMakerFee = ceilFee(6000n, MAKER_FEE_BPS); // 5 cents
    const expTakerFee = ceilFee(UNIT, TAKER_FEE_BPS); // 100_000
    const ok =
      r.status === 201 &&
      r.body?.order?.status === "filled" &&
      r.body?.order?.price === null &&
      r.body?.fills?.length === 1 &&
      wB?.balance === 4000 &&
      wS?.balance === Number(6000n - expMakerFee) &&
      hB?.quantity === UNIT - expTakerFee &&
      hB?.lockedQuantity === 0n &&
      hS?.lockedQuantity === 0n &&
      buyerOrder?.status === "filled" &&
      buyerOrder?.filledQuantity === UNIT &&
      sellerOrder?.status === "filled" &&
      sellerOrder?.filledQuantity === UNIT &&
      takerFill?.fee === expTakerFee &&
      takerFill?.feeAsset === "SOL" &&
      takerFill?.price === 6000n &&
      makerFill?.fee === expMakerFee &&
      makerFill?.feeAsset === "USD" &&
      makerFill?.price === 6000n;

    record(
      "BMO-CORE-01",
      "Exact single fill: balances, holdings, statuses & maker/taker fills",
      ok,
      `status=${r.status} wB=${wB?.balance} wS=${wS?.balance} hB=${hB?.quantity} hS.locked=${hS?.lockedQuantity} takerFee=${takerFill?.fee} makerFee=${makerFill?.fee}`,
    );
  });

  await withIsolatedUsers(async (ids) => {
    // BMO-CORE-02: Brand-new buyer with NO Wallet row at all (ensureWallet runs, 0 balance -> 400 not 500)
    const seller = await createTestUser("c2_s", ids);
    const buyer = await createTestUser("c2_b", ids);
    await ensureDbWallet(seller.id, 0);
    await seedSellOrder({ userId: seller.id, symbol: "SOL", priceCents: 1000n, quantity: UNIT });

    const r = await placeMarketBuy(buyer.cookie, "SOL", UNIT.toString());
    const wB = await getDbWallet(buyer.id);
    record(
      "BMO-CORE-02",
      "Buyer with no prior Wallet row gets clean 400 Insufficient balance (not 500)",
      r.status === 400 && wB !== null && wB.balance === 0,
      `status=${r.status} body=${JSON.stringify(r.body)} walletExists=${wB !== null}`,
    );
  });

  await withIsolatedUsers(async (ids) => {
    // BMO-CORE-03: Partial fill of resting maker order
    const seller = await createTestUser("c3_s", ids);
    const buyer = await createTestUser("c3_b", ids);
    await ensureDbWallet(seller.id, 0);
    await ensureDbWallet(buyer.id, 10_000);
    const { order: ask } = await seedSellOrder({ userId: seller.id, symbol: "SOL", priceCents: 6000n, quantity: UNIT });

    const buyQty = (UNIT * 3n) / 10n; // 0.3 SOL
    const r = await placeMarketBuy(buyer.cookie, "SOL", buyQty.toString());
    const updatedAsk = await Order.where({ id: ask.id }).first();
    const hS = await getDbHolding(seller.id, "SOL");
    const wB = await getDbWallet(buyer.id);
    const wS = await getDbWallet(seller.id);
    const expCost = calcCostCents(buyQty, 6000n); // 1800
    const expMakerFee = ceilFee(calcPayoutCents(buyQty, 6000n), MAKER_FEE_BPS); // 2

    record(
      "BMO-CORE-03",
      "Partial fill of maker ask (0.3 of 1.0) -> maker partially_filled, 0.7 locked",
      r.status === 201 &&
        updatedAsk?.status === "partially_filled" &&
        updatedAsk?.filledQuantity === buyQty &&
        hS?.lockedQuantity === UNIT - buyQty &&
        wB?.balance === 10_000 - Number(expCost) &&
        wS?.balance === Number(calcPayoutCents(buyQty, 6000n) - expMakerFee),
      `status=${r.status} askStatus=${updatedAsk?.status} askFilled=${updatedAsk?.filledQuantity} hS.locked=${hS?.lockedQuantity} wB=${wB?.balance} wS=${wS?.balance}`,
    );
  });

  await withIsolatedUsers(async (ids) => {
    // BMO-CORE-04: Price-time priority (FIFO) multi-level sweep
    const sHigh = await createTestUser("c4_hi", ids);
    const sMidOld = await createTestUser("c4_m1", ids);
    const sMidNew = await createTestUser("c4_m2", ids);
    const sLow = await createTestUser("c4_lo", ids);
    const buyer = await createTestUser("c4_b", ids);
    for (const s of [sHigh, sMidOld, sMidNew, sLow]) await ensureDbWallet(s.id, 0);
    await ensureDbWallet(buyer.id, 50_000);

    const half = UNIT / 2n;
    const { order: oHigh } = await seedSellOrder({ userId: sHigh.id, symbol: "SOL", priceCents: 6200n, quantity: half });
    const { order: oMidOld } = await seedSellOrder({ userId: sMidOld.id, symbol: "SOL", priceCents: 6000n, quantity: half });
    const { order: oMidNew } = await seedSellOrder({ userId: sMidNew.id, symbol: "SOL", priceCents: 6000n, quantity: half });
    const { order: oLow } = await seedSellOrder({ userId: sLow.id, symbol: "SOL", priceCents: 5800n, quantity: half });

    // Buy 1.25 SOL -> fills 0.5 @ 5800, 0.5 @ 6000 (old), 0.25 @ 6000 (new); 6200 untouched.
    const quarter = UNIT / 4n;
    const buyQty = half + half + quarter;
    const r = await placeMarketBuy(buyer.cookie, "SOL", buyQty.toString());
    const dbHigh = await Order.where({ id: oHigh.id }).first();
    const dbMidOld = await Order.where({ id: oMidOld.id }).first();
    const dbMidNew = await Order.where({ id: oMidNew.id }).first();
    const dbLow = await Order.where({ id: oLow.id }).first();
    const fills: any[] = r.body?.fills ?? [];
    const fillSeq = fills.map((f) => `${f.price}:${f.quantity}`);

    record(
      "BMO-CORE-04",
      "Price-time (FIFO) sweep: fills $58 -> $60(old) -> $60(new 0.25), leaves $62 untouched",
      r.status === 201 &&
        fillSeq.join(",") === `5800:${half},6000:${half},6000:${quarter}` &&
        dbLow?.status === "filled" &&
        dbMidOld?.status === "filled" &&
        dbMidNew?.status === "partially_filled" &&
        dbMidNew?.filledQuantity === quarter &&
        dbHigh?.status === "pending" &&
        dbHigh?.filledQuantity === 0n,
      `status=${r.status} seq=${fillSeq.join(",")} high=${dbHigh?.status} midOld=${dbMidOld?.status} midNew=${dbMidNew?.status}(${dbMidNew?.filledQuantity}) low=${dbLow?.status}`,
    );
  });

  await withIsolatedUsers(async (ids) => {
    // BMO-CORE-05: Ignores filled, cancelled, buy orders; fills partially_filled + pending
    const seller = await createTestUser("c5_s", ids);
    const otherBuyer = await createTestUser("c5_ob", ids);
    const buyer = await createTestUser("c5_b", ids);
    for (const u of [seller, otherBuyer]) await ensureDbWallet(u.id, 0);
    await ensureDbWallet(buyer.id, 50_000);

    const { order: oFilled } = await seedSellOrder({ userId: seller.id, symbol: "SOL", priceCents: 100n, quantity: UNIT, filledQuantity: UNIT, status: "filled", lockInHolding: false });
    const { order: oCancelled } = await seedSellOrder({ userId: seller.id, symbol: "SOL", priceCents: 200n, quantity: UNIT, status: "cancelled", lockInHolding: false });
    const { order: oBuy } = await seedSellOrder({ userId: otherBuyer.id, symbol: "SOL", side: "buy", priceCents: 300n, quantity: UNIT, status: "pending", lockInHolding: false });
    const { order: oPart } = await seedSellOrder({ userId: seller.id, symbol: "SOL", priceCents: 5000n, quantity: UNIT, filledQuantity: UNIT / 2n, status: "partially_filled" });
    const { order: oPend } = await seedSellOrder({ userId: seller.id, symbol: "SOL", priceCents: 5500n, quantity: UNIT / 2n, status: "pending" });

    const r = await placeMarketBuy(buyer.cookie, "SOL", UNIT.toString());
    const fills: any[] = r.body?.fills ?? [];
    const fillSeq = fills.map((f) => `${f.price}:${f.quantity}`).join(",");
    const [dbF, dbC, dbB, dbP, dbN] = await Promise.all([
      Order.where({ id: oFilled.id }).first(),
      Order.where({ id: oCancelled.id }).first(),
      Order.where({ id: oBuy.id }).first(),
      Order.where({ id: oPart.id }).first(),
      Order.where({ id: oPend.id }).first(),
    ]);

    record(
      "BMO-CORE-05",
      "Ignores filled/cancelled/buy orders; sweeps partially_filled + pending",
      r.status === 201 &&
        fillSeq === `5000:${UNIT / 2n},5500:${UNIT / 2n}` &&
        dbF?.status === "filled" &&
        dbC?.status === "cancelled" &&
        dbB?.status === "pending" &&
        dbP?.status === "filled" &&
        dbN?.status === "filled",
      `status=${r.status} seq=${fillSeq} part=${dbP?.status} pend=${dbN?.status}`,
    );
  });

  await withIsolatedUsers(async (ids) => {
    // BMO-CORE-06: Cross-symbol isolation
    const seller = await createTestUser("c6_s", ids);
    const buyer = await createTestUser("c6_b", ids);
    await ensureDbWallet(seller.id, 0);
    await ensureDbWallet(buyer.id, 50_000);
    const { order: ethAsk } = await seedSellOrder({ userId: seller.id, symbol: "ETH", priceCents: 1000n, quantity: UNIT });

    const r = await placeMarketBuy(buyer.cookie, "SOL", UNIT.toString());
    const dbAsk = await Order.where({ id: ethAsk.id }).first();
    record(
      "BMO-CORE-06",
      "Cross-symbol isolation: ETH ask does NOT fill SOL buy -> 400",
      r.status === 400 && dbAsk?.status === "pending",
      `status=${r.status} ethAsk=${dbAsk?.status}`,
    );
  });

  await withIsolatedUsers(async (ids) => {
    // BMO-CORE-07 & 08: Exact balance boundary vs 1 cent short
    const seller = await createTestUser("c7_s", ids);
    const bExact = await createTestUser("c7_ex", ids);
    const bShort = await createTestUser("c7_sh", ids);
    await ensureDbWallet(seller.id, 0);
    await ensureDbWallet(bExact.id, 6000);
    await ensureDbWallet(bShort.id, 5999);
    const { order: ask } = await seedSellOrder({ userId: seller.id, symbol: "SOL", priceCents: 6000n, quantity: UNIT });

    const rShort = await placeMarketBuy(bShort.cookie, "SOL", UNIT.toString());
    const dbAskAfterShort = await Order.where({ id: ask.id }).first();
    const wShortAfter = await getDbWallet(bShort.id);
    const shortOrders = await getDbOrders([bShort.id]);
    record(
      "BMO-CORE-08",
      "1 cent short (5999 vs 6000) -> 400 & full rollback",
      rShort.status === 400 && dbAskAfterShort?.status === "pending" && wShortAfter?.balance === 5999 && shortOrders.length === 0,
      `status=${rShort.status} ask=${dbAskAfterShort?.status} bal=${wShortAfter?.balance} orders=${shortOrders.length}`,
    );

    const rExact = await placeMarketBuy(bExact.cookie, "SOL", UNIT.toString());
    const wExactAfter = await getDbWallet(bExact.id);
    record(
      "BMO-CORE-07",
      "Exact balance boundary (6000 == 6000) -> 201 & balance = 0",
      rExact.status === 201 && wExactAfter?.balance === 0,
      `status=${rExact.status} bal=${wExactAfter?.balance}`,
    );
  });

  await withIsolatedUsers(async (ids) => {
    // BMO-CORE-09: Same seller owns multiple swept asks
    const seller = await createTestUser("c9_s", ids);
    const buyer = await createTestUser("c9_b", ids);
    await ensureDbWallet(seller.id, 0);
    await ensureDbWallet(buyer.id, 50_000);
    await seedSellOrder({ userId: seller.id, symbol: "SOL", priceCents: 1000n, quantity: UNIT });
    await seedSellOrder({ userId: seller.id, symbol: "SOL", priceCents: 2000n, quantity: UNIT });

    const r = await placeMarketBuy(buyer.cookie, "SOL", (2n * UNIT).toString());
    const wS = await getDbWallet(seller.id);
    const hS = await getDbHolding(seller.id, "SOL");
    const expSellerNet = (1000n - ceilFee(1000n, MAKER_FEE_BPS)) + (2000n - ceilFee(2000n, MAKER_FEE_BPS));
    record(
      "BMO-CORE-09",
      "Sweeping 2 asks owned by the same seller accumulates payout & unlocks both",
      r.status === 201 && BigInt(wS?.balance ?? -1) === expSellerNet && hS?.lockedQuantity === 0n,
      `status=${r.status} wS=${wS?.balance} (exp ${expSellerNet}) hS.locked=${hS?.lockedQuantity}`,
    );
  });

  // =========================================================================
  // 3. ROLLBACK INTEGRITY, EDGE CASES & ADVERSARIAL CHECKS
  // =========================================================================
  await withIsolatedUsers(async (ids) => {
    // BMO-EDGE-01: Empty book
    const buyer = await createTestUser("e1_b", ids);
    await ensureDbWallet(buyer.id, 10_000);
    const r = await placeMarketBuy(buyer.cookie, "SOL", UNIT.toString());
    const orders = await getDbOrders([buyer.id]);
    record(
      "BMO-EDGE-01",
      "Empty order book -> 400 & zero orders committed",
      r.status === 400 && orders.length === 0,
      `status=${r.status} orders=${orders.length} body=${JSON.stringify(r.body)}`,
    );
  });

  await withIsolatedUsers(async (ids) => {
    // BMO-EDGE-02: Partial liquidity full rollback
    const seller = await createTestUser("e2_s", ids);
    const buyer = await createTestUser("e2_b", ids);
    await ensureDbWallet(seller.id, 0);
    await ensureDbWallet(buyer.id, 50_000);
    const { order: ask } = await seedSellOrder({ userId: seller.id, symbol: "SOL", priceCents: 6000n, quantity: UNIT / 2n });

    const r = await placeMarketBuy(buyer.cookie, "SOL", UNIT.toString());
    const [dbAsk, wB, wS, hB, hS, buyerOrders, askFills] = await Promise.all([
      Order.where({ id: ask.id }).first(),
      getDbWallet(buyer.id),
      getDbWallet(seller.id),
      getDbHolding(buyer.id, "SOL"),
      getDbHolding(seller.id, "SOL"),
      getDbOrders([buyer.id]),
      getDbFills([ask.id]),
    ]);
    record(
      "BMO-EDGE-02",
      "Insufficient liquidity (0.5 vs 1.0) -> 400 & FULL rollback of ask/wallets/holdings/fills",
      r.status === 400 &&
        dbAsk?.status === "pending" &&
        dbAsk?.filledQuantity === 0n &&
        wB?.balance === 50_000 &&
        wS?.balance === 0 &&
        (hB?.quantity ?? 0n) === 0n &&
        hS?.lockedQuantity === UNIT / 2n &&
        buyerOrders.length === 0 &&
        askFills.length === 0,
      `status=${r.status} ask=${dbAsk?.status}/${dbAsk?.filledQuantity} wB=${wB?.balance} wS=${wS?.balance} hS.locked=${hS?.lockedQuantity} bOrders=${buyerOrders.length} fills=${askFills.length}`,
    );
  });

  await withIsolatedUsers(async (ids) => {
    // BMO-EDGE-03 & 04: Self-trade prevention
    const uA = await createTestUser("e3_a", ids);
    const uB = await createTestUser("e3_b", ids);
    await ensureDbWallet(uA.id, 50_000);
    await ensureDbWallet(uB.id, 0);
    const { order: ownAsk } = await seedSellOrder({ userId: uA.id, symbol: "SOL", priceCents: 5000n, quantity: UNIT });

    const rSelf = await placeMarketBuy(uA.cookie, "SOL", UNIT.toString());
    record(
      "BMO-EDGE-03",
      "Self-trade only (own ask is sole liquidity) -> 400, never matches self",
      rSelf.status === 400,
      `status=${rSelf.status} body=${JSON.stringify(rSelf.body)}`,
    );

    const { order: otherAsk } = await seedSellOrder({ userId: uB.id, symbol: "SOL", priceCents: 6000n, quantity: UNIT });
    const rSkip = await placeMarketBuy(uA.cookie, "SOL", UNIT.toString());
    const [dbOwn, dbOther] = await Promise.all([
      Order.where({ id: ownAsk.id }).first(),
      Order.where({ id: otherAsk.id }).first(),
    ]);
    record(
      "BMO-EDGE-04",
      "Skips own cheaper $50 ask and fills other user's $60 ask",
      rSkip.status === 201 &&
        rSkip.body?.fills?.[0]?.price === "6000" &&
        dbOwn?.status === "pending" &&
        dbOther?.status === "filled",
      `status=${rSkip.status} fillPrice=${rSkip.body?.fills?.[0]?.price} own=${dbOwn?.status} other=${dbOther?.status}`,
    );
  });

  await withIsolatedUsers(async (ids) => {
    // BMO-EDGE-05: Mid-sweep rollback (fill 1 succeeds, fill 2 fails balance)
    const s1 = await createTestUser("e5_s1", ids);
    const s2 = await createTestUser("e5_s2", ids);
    const buyer = await createTestUser("e5_b", ids);
    await ensureDbWallet(s1.id, 0);
    await ensureDbWallet(s2.id, 0);
    await ensureDbWallet(buyer.id, 4000); // $40
    const { order: a1 } = await seedSellOrder({ userId: s1.id, symbol: "SOL", priceCents: 5000n, quantity: UNIT / 2n }); // $25
    const { order: a2 } = await seedSellOrder({ userId: s2.id, symbol: "SOL", priceCents: 10000n, quantity: UNIT / 2n }); // $50

    const r = await placeMarketBuy(buyer.cookie, "SOL", UNIT.toString());
    const [db1, db2, wB, w1, w2, h1, fills] = await Promise.all([
      Order.where({ id: a1.id }).first(),
      Order.where({ id: a2.id }).first(),
      getDbWallet(buyer.id),
      getDbWallet(s1.id),
      getDbWallet(s2.id),
      getDbHolding(s1.id, "SOL"),
      getDbFills([a1.id, a2.id]),
    ]);
    record(
      "BMO-EDGE-05",
      "Mid-sweep insufficient balance rolls back earlier fill cleanly",
      r.status === 400 &&
        db1?.status === "pending" &&
        db2?.status === "pending" &&
        wB?.balance === 4000 &&
        w1?.balance === 0 &&
        w2?.balance === 0 &&
        h1?.lockedQuantity === UNIT / 2n &&
        fills.length === 0,
      `status=${r.status} a1=${db1?.status} a2=${db2?.status} wB=${wB?.balance} w1=${w1?.balance} fills=${fills.length}`,
    );
  });

  await withIsolatedUsers(async (ids) => {
    // BMO-EDGE-06: Ceil rounding on maker fee (100 cents * 8 bps = 0.08c -> 1c)
    const seller = await createTestUser("e6_s", ids);
    const buyer = await createTestUser("e6_b", ids);
    await ensureDbWallet(seller.id, 0);
    await ensureDbWallet(buyer.id, 1000);
    await seedSellOrder({ userId: seller.id, symbol: "SOL", priceCents: 100n, quantity: UNIT });

    const r = await placeMarketBuy(buyer.cookie, "SOL", UNIT.toString());
    const wS = await getDbWallet(seller.id);
    const orders = await getDbOrders([seller.id]);
    const fills = await getDbFills(orders.map((o) => o.id));
    record(
      "BMO-EDGE-06",
      "Maker fee ceil rounding on $1.00 trade -> fee = 1 cent, seller nets 99 cents",
      r.status === 201 && wS?.balance === 99 && fills[0]?.fee === 1n,
      `status=${r.status} wS=${wS?.balance} fee=${fills[0]?.fee}`,
    );
  });

  await withIsolatedUsers(async (ids) => {
    // BMO-EDGE-07: Dust rounding (1 smallest unit @ 59 cents)
    const seller = await createTestUser("e7_s", ids);
    const buyer = await createTestUser("e7_b", ids);
    await ensureDbWallet(seller.id, 0);
    await ensureDbWallet(buyer.id, 100);
    await seedSellOrder({ userId: seller.id, symbol: "SOL", priceCents: 59n, quantity: 1n });

    const r = await placeMarketBuy(buyer.cookie, "SOL", "1");
    const wB = await getDbWallet(buyer.id);
    const wS = await getDbWallet(seller.id);
    const hB = await getDbHolding(buyer.id, "SOL");
    record(
      "BMO-EDGE-07",
      "Dust trade (1 unit @ 59c): buyer pays 1c (ceil), gets 0 coin (fee=1); seller gets 0c (floor)",
      r.status === 201 && wB?.balance === 99 && wS?.balance === 0 && hB?.quantity === 0n,
      `status=${r.status} wB=${wB?.balance} wS=${wS?.balance} hB=${hB?.quantity}`,
    );
  });

  await withIsolatedUsers(async (ids) => {
    // BMO-EDGE-08: Zero-sum / Platform fee wallet credit check (docs/trade-api.md)
    const seller = await createTestUser("e8_s", ids);
    const buyer = await createTestUser("e8_b", ids);
    await ensureDbWallet(seller.id, 0);
    await ensureDbWallet(buyer.id, 10_000);
    await seedSellOrder({ userId: seller.id, symbol: "SOL", priceCents: 10_000n, quantity: UNIT });

    const feeBeforeUser = await User.where({ email: "fees@platform.internal" }).first();
    const feeBeforeUsd = feeBeforeUser ? BigInt((await getDbWallet(feeBeforeUser.id))?.balance ?? 0) : 0n;
    const feeBeforeSol = feeBeforeUser ? ((await getDbHolding(feeBeforeUser.id, "SOL"))?.quantity ?? 0n) : 0n;

    const r = await placeMarketBuy(buyer.cookie, "SOL", UNIT.toString());
    const feeAccount = await User.where({ email: "fees@platform.internal" }).first();
    const feeAfterUsd = feeAccount ? BigInt((await getDbWallet(feeAccount.id))?.balance ?? 0) : 0n;
    const feeAfterSol = feeAccount ? ((await getDbHolding(feeAccount.id, "SOL"))?.quantity ?? 0n) : 0n;
    const feeDeltaUsd = feeAfterUsd - feeBeforeUsd;
    const feeDeltaSol = feeAfterSol - feeBeforeSol;

    const wB = await getDbWallet(buyer.id);
    const wS = await getDbWallet(seller.id);
    const hB = await getDbHolding(buyer.id, "SOL");
    const totalUsd = BigInt(wB?.balance ?? 0) + BigInt(wS?.balance ?? 0) + feeDeltaUsd;
    const totalCoin = (hB?.quantity ?? 0n) + feeDeltaSol;
    record(
      "BMO-EDGE-08",
      "Platform fee account credited (zero-sum USD & coin conservation per docs/trade-api.md)",
      r.status === 201 &&
        feeAccount !== null &&
        feeDeltaUsd === 8n &&
        feeDeltaSol === 100_000n &&
        totalUsd === 10_000n &&
        totalCoin === UNIT,
      `status=${r.status} feeAccount=${feeAccount ? "exists" : "MISSING"} feeDeltaUsd=${feeDeltaUsd} feeDeltaSol=${feeDeltaSol} totalUsd=${totalUsd} totalCoin=${totalCoin}`,
    );
  });

  await withIsolatedUsers(async (ids) => {
    // BMO-EDGE-09: Corrupt resting sell order with price=null / type='market' should not crash with 500
    const seller = await createTestUser("e9_s", ids);
    const buyer = await createTestUser("e9_b", ids);
    await ensureDbWallet(seller.id, 0);
    await ensureDbWallet(buyer.id, 10_000);
    await seedSellOrder({ userId: seller.id, symbol: "SOL", priceCents: null, type: "market", quantity: UNIT });

    const r = await placeMarketBuy(buyer.cookie, "SOL", UNIT.toString());
    record(
      "BMO-EDGE-09",
      "Resting sell order with price=NULL & type='market' ignored cleanly (400, not 500)",
      r.status === 400,
      `status=${r.status} body=${JSON.stringify(r.body)}`,
    );
  });

  // =========================================================================
  // 4. CONCURRENCY & RACE CONDITIONS
  // =========================================================================
  await withIsolatedUsers(async (ids) => {
    // BMO-RACE-01: Two buyers race for 1 resting sell order
    const seller = await createTestUser("r1_s", ids);
    const b1 = await createTestUser("r1_b1", ids);
    const b2 = await createTestUser("r1_b2", ids);
    await ensureDbWallet(seller.id, 0);
    await ensureDbWallet(b1.id, 10_000);
    await ensureDbWallet(b2.id, 10_000);
    await seedSellOrder({ userId: seller.id, symbol: "SOL", priceCents: 6000n, quantity: UNIT });

    const [r1, r2] = await Promise.all([
      placeMarketBuy(b1.cookie, "SOL", UNIT.toString()),
      placeMarketBuy(b2.cookie, "SOL", UNIT.toString()),
    ]);
    const okCount = [r1, r2].filter((x) => x.status === 201).length;
    const failCount = [r1, r2].filter((x) => x.status === 400).length;
    const [h1, h2] = await Promise.all([getDbHolding(b1.id, "SOL"), getDbHolding(b2.id, "SOL")]);
    const totalCoin = (h1?.quantity ?? 0n) + (h2?.quantity ?? 0n);
    const expCoin = UNIT - ceilFee(UNIT, TAKER_FEE_BPS);
    record(
      "BMO-RACE-01",
      "2 parallel buyers vs 1 ask -> exactly 1x201, 1x400, exact net coin received",
      okCount === 1 && failCount === 1 && totalCoin === expCoin,
      `r1=${r1.status} r2=${r2.status} totalCoin=${totalCoin} (exp ${expCoin})`,
    );
  });

  await withIsolatedUsers(async (ids) => {
    // BMO-RACE-02: Same buyer double-spend race
    const seller = await createTestUser("r2_s", ids);
    const buyer = await createTestUser("r2_b", ids);
    await ensureDbWallet(seller.id, 0);
    await ensureDbWallet(buyer.id, 8000); // $80 — enough for only ONE $60 order
    await seedSellOrder({ userId: seller.id, symbol: "SOL", priceCents: 6000n, quantity: UNIT });
    await seedSellOrder({ userId: seller.id, symbol: "SOL", priceCents: 6000n, quantity: UNIT });

    const [r1, r2] = await Promise.all([
      placeMarketBuy(buyer.cookie, "SOL", UNIT.toString()),
      placeMarketBuy(buyer.cookie, "SOL", UNIT.toString()),
    ]);
    const okCount = [r1, r2].filter((x) => x.status === 201).length;
    const failCount = [r1, r2].filter((x) => x.status === 400).length;
    const wB = await getDbWallet(buyer.id);
    record(
      "BMO-RACE-02",
      "Same buyer fires 2 parallel $60 buys with $80 -> 1x201, 1x400, balance=$20",
      okCount === 1 && failCount === 1 && wB?.balance === 2000,
      `r1=${r1.status} r2=${r2.status} wB=${wB?.balance}`,
    );
  });

  await withIsolatedUsers(async (ids) => {
    // BMO-RACE-03: Mutual cross-stock buys (deadlock test)
    const uA = await createTestUser("r3_a", ids);
    const uB = await createTestUser("r3_b", ids);
    await ensureDbWallet(uA.id, 10_000);
    await ensureDbWallet(uB.id, 10_000);
    await seedSellOrder({ userId: uA.id, symbol: "SOL", priceCents: 5000n, quantity: UNIT });
    await seedSellOrder({ userId: uB.id, symbol: "ETH", priceCents: 5000n, quantity: UNIT });

    const [rA, rB] = await Promise.all([
      placeMarketBuy(uA.cookie, "ETH", UNIT.toString()),
      placeMarketBuy(uB.cookie, "SOL", UNIT.toString()),
    ]);
    record(
      "BMO-RACE-03",
      "Mutual cross-stock buys (A buys B's ETH, B buys A's SOL) -> both 201, no deadlock",
      rA.status === 201 && rB.status === 201,
      `rA=${rA.status} (${JSON.stringify(rA.body?.message)}) rB=${rB.status} (${JSON.stringify(rB.body?.message)})`,
    );
  });

  // Final check: verify zero stray test orders left behind
  const leftOrders = await Order.select("id").all();
  const passed = results.filter((r) => r.status === "PASS").length;
  const failed = results.filter((r) => r.status === "FAIL").length;
  console.log(`\n========================================`);
  console.log(`SUMMARY: ${passed} PASS / ${failed} FAIL (${results.length} total)`);
  console.log(`Remaining orders in DB after cleanup: ${leftOrders.length}`);
  console.log(`========================================\n`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error("Test runner crashed:", err);
  process.exit(1);
});
