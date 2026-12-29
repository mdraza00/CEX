import { db, Holding, Order, OrderFill, Stock, User, Wallet } from "./db";
import { and } from "@prisma/orm-postgres/orm-client";
import { ensurePlatformFeeAccount, ensureWallet } from "../controller/wallet.controller";
import { calcCostCents, calcFee, calcPayoutCents } from "../controller/order.controller";

const MM_SELLER_EMAIL = "mm-seller@platform.internal";
const MM_BUYER_EMAIL = "mm-buyer@platform.internal";
const MAKER_FEE_BPS = 8n;
const TAKER_FEE_BPS = 10n;

// price is an Int column in cents (e.g. 6500000 = $65,000.00).
const stocks = [
  { symbol: "BTC", name: "Bitcoin", price: 6500000 },
  { symbol: "ETH", name: "Ethereum", price: 350000 },
  { symbol: "USDT", name: "Tether", price: 100 },
  { symbol: "BNB", name: "BNB", price: 60000 },
  { symbol: "SOL", name: "Solana", price: 15000 },
  { symbol: "XRP", name: "XRP", price: 60 },
  { symbol: "ADA", name: "Cardano", price: 45 },
  { symbol: "DOGE", name: "Dogecoin", price: 15 },
].map((coin) => ({
  ...coin,
  icon: `https://assets.coincap.io/assets/icons/${coin.symbol.toLowerCase()}@2x.png`,
}));

// Deterministic RNG so re-running produces consistent realistic OHLCV paths.
function createRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function hashSeed(input: string) {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

async function ensureSystemUser(email: string, name: string) {
  await db.execute(
    db.raw
      .sql`INSERT INTO "User" ("email", "name", "password", "updatedAt")
          VALUES (${email}, ${name}, ${"!system-locked-account!"}, NOW())
          ON CONFLICT ("email") DO NOTHING`
      .affectedCount()
      .build(),
  );
  const user = await User.where((u) => u.email.eq(email)).select("id").first();
  if (!user) throw new Error(`Failed to ensure system user ${email}`);
  await ensureWallet(user.id);
  const wallet = await Wallet.where((w) => w.userId.eq(user.id))
    .select("id", "balance", "lockedBalance")
    .first();
  if (!wallet) throw new Error(`Failed to ensure wallet for ${email}`);
  return { userId: user.id, walletId: wallet.id };
}

async function ensureHolding(walletId: number, stockId: number) {
  await db.execute(
    db.raw
      .sql`INSERT INTO "Holding" ("walletId", "stockId", "quantity", "lockedQuantity", "updatedAt")
          VALUES (${walletId}, ${stockId}, ${"0"}::numeric, ${"0"}::numeric, NOW())
          ON CONFLICT ("walletId", "stockId") DO NOTHING`
      .affectedCount()
      .build(),
  );
  const h = await Holding.where((x) => and(x.walletId.eq(walletId), x.stockId.eq(stockId)))
    .select("id")
    .first();
  if (!h) throw new Error(`Failed to ensure holding for wallet=${walletId} stock=${stockId}`);
  return h.id;
}

// Per-coin order size in whole coins scaled down for expensive assets so USD stays well inside INT4.
function baseTradeUnits(symbol: string, decimals: number): bigint {
  const unit = 10n ** BigInt(decimals);
  switch (symbol) {
    case "BTC":
      return unit / 20n; // 0.05 BTC
    case "ETH":
      return unit / 2n; // 0.5 ETH
    case "BNB":
      return unit; // 1 BNB
    case "SOL":
      return 2n * unit; // 2 SOL
    case "USDT":
      return 50n * unit; // 50 USDT
    case "XRP":
      return 100n * unit; // 100 XRP
    case "ADA":
      return 100n * unit; // 100 ADA
    case "DOGE":
      return 200n * unit; // 200 DOGE
    default:
      return unit;
  }
}

async function seed() {
  // 1. Seed / restore realistic stock prices.
  let createdStocks = 0;
  const stockRows: Array<{ id: number; symbol: string; price: number; decimals: number }> = [];
  for (const stock of stocks) {
    const existing = await Stock.where({ symbol: stock.symbol }).first();
    if (!existing) {
      const created = await Stock.create(stock);
      stockRows.push({
        id: created.id,
        symbol: created.symbol,
        price: created.price,
        decimals: created.decimals,
      });
      createdStocks++;
    } else {
      await Stock.where((s) => s.id.eq(existing.id)).updateFirst({
        price: stock.price,
        icon: stock.icon,
        name: stock.name,
      });
      stockRows.push({
        id: existing.id,
        symbol: existing.symbol,
        price: stock.price,
        decimals: existing.decimals,
      });
    }
  }
  console.log(`Synced ${stockRows.length} stocks (${createdStocks} newly created).`);

  // 2. Ensure system accounts exist.
  const feeAcc = await ensurePlatformFeeAccount();
  const mmSeller = await ensureSystemUser(MM_SELLER_EMAIL, "Market Maker Seller");
  const mmBuyer = await ensureSystemUser(MM_BUYER_EMAIL, "Market Maker Buyer");

  // Ensure generous available USD on market maker buyer (kept safely inside INT4 max ~2.14B cents = $21.4M).
  await db.execute(
    db.raw
      .sql`UPDATE "Wallet" SET "balance" = GREATEST("balance", 1000000000), "updatedAt" = NOW() WHERE "id" = ${mmBuyer.walletId}`
      .affectedCount()
      .build(),
  );

  let seededTrades = 0;
  let seededBookOrders = 0;

  for (const stock of stockRows) {
    const sellerHoldingId = await ensureHolding(mmSeller.walletId, stock.id);
    const buyerHoldingId = await ensureHolding(mmBuyer.walletId, stock.id);
    const feeHoldingId = await ensureHolding(feeAcc.walletId, stock.id);

    const existingMmOrders = await Order.where((o) =>
      and(o.stockId.eq(stock.id), o.userId.eq(mmSeller.userId)),
    )
      .select("id")
      .all();

    if (existingMmOrders.length > 0) {
      continue; // Idempotent: skip already-seeded stock book & history.
    }

    const rng = createRng(hashSeed(`cex-seed:${stock.symbol}`));
    const qtyBase = baseTradeUnits(stock.symbol, stock.decimals);
    const targetPrice = stock.price;
    const nowMs = Date.now();

    // 3. Seed 28 historical candle intervals over the last 24h (3 fills per 30-min bucket = rich OHLC wicks!).
    const buckets = 28;
    const stepMs = 30 * 60 * 1000;
    const startMs = nowMs - buckets * stepMs;
    const vol = stock.symbol === "USDT" ? 0.002 : 0.015;

    // Generate prices walking smoothly toward targetPrice so the final price equals stock.price.
    const bucketCloses: number[] = new Array(buckets);
    bucketCloses[buckets - 1] = targetPrice;
    for (let i = buckets - 2; i >= 0; i--) {
      const next = bucketCloses[i + 1] ?? targetPrice;
      const drift = (rng() - 0.5) * 2 * vol;
      bucketCloses[i] = Math.max(1, Math.round(next / (1 + drift)));
    }

    let feeUsdAccum = 0n;
    let feeCoinAccum = 0n;

    for (let b = 0; b < buckets; b++) {
      const closePrice = bucketCloses[b] ?? targetPrice;
      const openPrice =
        b === 0
          ? Math.max(1, Math.round(closePrice * (1 + (rng() - 0.5) * vol)))
          : (bucketCloses[b - 1] ?? closePrice);
      const highPrice = Math.max(
        openPrice,
        closePrice,
        Math.round(Math.max(openPrice, closePrice) * (1 + rng() * vol * 0.65)),
      );
      const lowPrice = Math.max(
        1,
        Math.min(
          openPrice,
          closePrice,
          Math.round(Math.min(openPrice, closePrice) * (1 - rng() * vol * 0.65)),
        ),
      );

      const intraPrices =
        closePrice >= openPrice
          ? [openPrice, lowPrice, highPrice, closePrice]
          : [openPrice, highPrice, lowPrice, closePrice];

      for (let j = 0; j < intraPrices.length; j++) {
        const px = BigInt(intraPrices[j]!);
        const mult = BigInt(1 + Math.floor(rng() * 3));
        const fillQty = qtyBase * mult;
        const ts = new Date(startMs + b * stepMs + j * 4 * 60 * 1000);

        const makerOrder = await Order.create({
          type: "limit",
          side: "sell",
          price: px,
          quantity: fillQty,
          filledQuantity: fillQty,
          status: "filled",
          userId: mmSeller.userId,
          stockId: stock.id,
          holdingId: sellerHoldingId,
        });

        const takerOrder = await Order.create({
          type: "market",
          side: "buy",
          price: null,
          quantity: fillQty,
          filledQuantity: fillQty,
          status: "filled",
          userId: mmBuyer.userId,
          stockId: stock.id,
          holdingId: buyerHoldingId,
        });

        const payoutCents = calcPayoutCents(fillQty, px, stock.decimals);
        const makerFeeUsd = calcFee(payoutCents, MAKER_FEE_BPS);
        const takerFeeCoin = calcFee(fillQty, TAKER_FEE_BPS);
        feeUsdAccum += makerFeeUsd;
        feeCoinAccum += takerFeeCoin;

        const mFill = await OrderFill.create({
          orderId: makerOrder.id,
          price: px,
          quantity: fillQty,
          fee: makerFeeUsd,
          feeAsset: "USD",
          role: "maker",
        });
        const tFill = await OrderFill.create({
          orderId: takerOrder.id,
          price: px,
          quantity: fillQty,
          fee: takerFeeCoin,
          feeAsset: stock.symbol,
          role: "taker",
        });

        const tsIso = ts.toISOString();
        await db.execute(
          db.raw.sql`UPDATE "OrderFill" SET "createdAt" = ${tsIso}::timestamptz, "updatedAt" = ${tsIso}::timestamptz WHERE "id" = ${mFill.id}`.affectedCount().build(),
        );
        await db.execute(
          db.raw.sql`UPDATE "OrderFill" SET "createdAt" = ${tsIso}::timestamptz, "updatedAt" = ${tsIso}::timestamptz WHERE "id" = ${tFill.id}`.affectedCount().build(),
        );
        await db.execute(
          db.raw.sql`UPDATE "Order" SET "createdAt" = ${tsIso}::timestamptz, "updatedAt" = ${tsIso}::timestamptz WHERE "id" = ${makerOrder.id} OR "id" = ${takerOrder.id}`.affectedCount().build(),
        );
        seededTrades++;
      }
    }

    if (feeUsdAccum > 0n) {
      await db.execute(
        db.raw.sql`UPDATE "Wallet" SET "balance" = "balance" + ${feeUsdAccum}, "updatedAt" = NOW() WHERE "id" = ${feeAcc.walletId}`.affectedCount().build(),
      );
    }
    if (feeCoinAccum > 0n) {
      await db.execute(
        db.raw.sql`UPDATE "Holding" SET "quantity" = "quantity" + ${feeCoinAccum}, "updatedAt" = NOW() WHERE "id" = ${feeHoldingId}`.affectedCount().build(),
      );
    }

    // 4. Seed 5 resting LIMIT SELL asks above targetPrice and 5 resting LIMIT BUY bids below targetPrice.
    const stepCents =
      stock.symbol === "USDT" ? 1 : Math.max(1, Math.round(targetPrice * 0.004));
    let totalAskCoinLocked = 0n;
    let totalBidUsdLocked = 0n;

    for (let i = 1; i <= 5; i++) {
      const askPrice = BigInt(targetPrice + i * stepCents);
      const askQty = qtyBase * BigInt(i + 1);
      await Order.create({
        type: "limit",
        side: "sell",
        price: askPrice,
        quantity: askQty,
        filledQuantity: 0n,
        status: "pending",
        userId: mmSeller.userId,
        stockId: stock.id,
        holdingId: sellerHoldingId,
      });
      totalAskCoinLocked += askQty;
      seededBookOrders++;

      const bidPrice = BigInt(Math.max(1, targetPrice - i * stepCents));
      const bidQty = qtyBase * BigInt(i + 1);
      await Order.create({
        type: "limit",
        side: "buy",
        price: bidPrice,
        quantity: bidQty,
        filledQuantity: 0n,
        status: "pending",
        userId: mmBuyer.userId,
        stockId: stock.id,
        holdingId: buyerHoldingId,
      });
      totalBidUsdLocked += calcCostCents(bidQty, bidPrice, stock.decimals);
      seededBookOrders++;
    }

    // Lock the exact escrowed amounts on MM seller holding and MM buyer wallet.
    const sellerAvailCoin = qtyBase * 200n;
    await db.execute(
      db.raw.sql`UPDATE "Holding"
                 SET "quantity" = ${sellerAvailCoin.toString()}::numeric,
                     "lockedQuantity" = "lockedQuantity" + ${totalAskCoinLocked.toString()}::numeric,
                     "updatedAt" = NOW()
                 WHERE "id" = ${sellerHoldingId}`
        .affectedCount()
        .build(),
    );

    const buyerAvailCoin = qtyBase * 50n;
    await db.execute(
      db.raw.sql`UPDATE "Holding"
                 SET "quantity" = ${buyerAvailCoin.toString()}::numeric,
                     "updatedAt" = NOW()
                 WHERE "id" = ${buyerHoldingId}`
        .affectedCount()
        .build(),
    );

    await db.execute(
      db.raw.sql`UPDATE "Wallet"
                 SET "lockedBalance" = "lockedBalance" + ${totalBidUsdLocked},
                     "updatedAt" = NOW()
                 WHERE "id" = ${mmBuyer.walletId}`
        .affectedCount()
        .build(),
    );
  }

  console.log(
    `Seeded ${seededTrades} historical trades (real candles/stats/trades) and ${seededBookOrders} resting order book levels across all ${stockRows.length} markets.`,
  );
  console.log("Ensured platform fee account (fees@platform.internal) and market makers.");
}

seed()
  .catch((err) => {
    console.error("Seeding failed:", err);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
