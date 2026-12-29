import type { Request, Response } from "express";
import z from "zod";
import { and, or } from "@prisma/orm-postgres/orm-client";
import {
  createOrderSchema,
  orderIdParamSchema,
  type typeCreateLimitOrderSchema,
  type typeCreateMarketOrderSchema,
} from "../schema";
import { db } from "../prisma/db";
import { ensurePlatformFeeAccount, ensureWallet } from "./wallet.controller";

const MAKER_FEE_BPS = 8n; // 0.08%
const TAKER_FEE_BPS = 10n; // 0.10%
const MAX_DEADLOCK_RETRIES = 4;

// Exact cost in USD cents, rounded UP so buyers can never underpay via dust.
export function calcCostCents(
  qty: bigint,
  unitPriceCents: bigint,
  decimals: number,
): bigint {
  const scale = 10n ** BigInt(decimals);
  return (qty * unitPriceCents + scale - 1n) / scale;
}

// Exact payout in USD cents, rounded DOWN.
export function calcPayoutCents(
  qty: bigint,
  unitPriceCents: bigint,
  decimals: number,
): bigint {
  const scale = 10n ** BigInt(decimals);
  return (qty * unitPriceCents) / scale;
}

// Fee in basis points (1 bps = 1 / 10,000), always rounded UP.
export function calcFee(amount: bigint, bps: bigint): bigint {
  return (amount * bps + 9_999n) / 10_000n;
}

class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

function isRetryablePgError(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } } | null;
  const code = e?.code ?? e?.cause?.code;
  return code === "40P01" || code === "40001";
}

async function runWithDeadlockRetry<T>(fn: () => Promise<T>): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      if (isRetryablePgError(err) && attempt < MAX_DEADLOCK_RETRIES) {
        attempt++;
        const backoffMs = 15 * attempt + Math.floor(Math.random() * 20);
        await new Promise((r) => setTimeout(r, backoffMs));
        continue;
      }
      throw err;
    }
  }
}

type FillResponse = {
  id: number;
  role: "taker" | "maker";
  price: string;
  quantity: string;
  total: string;
  fee: string;
  feeAsset: string;
  createdAt: Date;
};

type OrderResponse = {
  id: number;
  symbol: string;
  side: "buy" | "sell";
  type: "limit" | "market";
  price: string | null;
  quantity: string;
  filledQuantity: string;
  status: "pending" | "partially_filled" | "filled" | "cancelled";
  createdAt: Date;
};

function handleOrderError(res: Response, label: string, err: unknown) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ message: err.message });
  }
  console.error(`${label} failed`, err);
  return res.status(500).json({ message: "Something went wrong!" });
}

function uniqueSorted(nums: number[]): number[] {
  return [...new Set(nums)].sort((a, b) => a - b);
}

/**
 * Ensures a Holding row exists for (walletId, stockId) inside a transaction.
 */
async function ensureHoldingInTx(
  tnx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  walletId: number,
  stockId: number,
): Promise<number> {
  await tnx.execute(
    tnx.raw.sql`
      INSERT INTO "Holding" ("walletId", "stockId", "quantity", "lockedQuantity", "updatedAt")
      VALUES (${walletId}, ${stockId}, ${"0"}::numeric, ${"0"}::numeric, NOW())
      ON CONFLICT ("walletId", "stockId") DO NOTHING`
      .affectedCount()
      .build(),
  );
  const h = await tnx.orm.public.Holding.where((x) =>
    and(x.walletId.eq(walletId), x.stockId.eq(stockId)),
  )
    .select("id")
    .first();
  if (!h) {
    throw new HttpError(500, "Failed to ensure holding");
  }
  return h.id;
}

/**
 * Shared BUY execution engine (handles both MARKET BUY and LIMIT BUY).
 */
async function executeBuyOrder(
  buyerId: number,
  input:
    | { type: "market"; symbol: string; quantity: bigint }
    | { type: "limit"; symbol: string; quantity: bigint; price: bigint },
): Promise<{ order: OrderResponse; fills: FillResponse[] }> {
  await ensureWallet(buyerId);
  const feeAccount = await ensurePlatformFeeAccount();

  return runWithDeadlockRetry(() =>
    db.transaction(async (tnx) => {
      const { Wallet, Holding, Order, OrderFill, Stock } = tnx.orm.public;

      const stock = await Stock.where((s) => s.symbol.eq(input.symbol))
        .select("id", "name", "price", "symbol", "decimals")
        .first();
      if (!stock) {
        throw new HttpError(404, "Stock not found!");
      }

      // 1. Lock matching resting LIMIT SELL orders in price-time (FIFO) order.
      const candidateAsks = await Order.where((od) => {
        const base = and(
          od.stockId.eq(stock.id),
          od.userId.neq(buyerId),
          od.side.eq("sell"),
          od.type.eq("limit"),
          od.price.isNotNull(),
          or(od.status.eq("pending"), od.status.eq("partially_filled")),
        );
        return input.type === "limit" ? and(base, od.price.lte(input.price)) : base;
      })
        .orderBy([(od) => od.price.asc(), (od) => od.id.asc()])
        .forUpdate()
        .all();

      // 2. Canonical lock ordering for ALL wallets involved (prevents 40P01 deadlocks).
      const userIds = uniqueSorted([
        buyerId,
        feeAccount.userId,
        ...candidateAsks.map((o) => o.userId),
      ]);
      const lockedWallets = await Wallet.where((w) => w.userId.in(userIds))
        .orderBy([(w) => w.id.asc()])
        .forUpdate()
        .select("id", "userId", "balance", "lockedBalance")
        .all();

      const walletByUser = new Map(lockedWallets.map((w) => [w.userId, w]));
      const buyerWallet = walletByUser.get(buyerId);
      const feeWallet = walletByUser.get(feeAccount.userId);
      if (!buyerWallet || !feeWallet) {
        throw new HttpError(400, "Wallet not found!");
      }

      // 3. Ensure buyer & fee account holdings exist, then lock ALL holdings in ascending ID order.
      const buyerHoldingId = await ensureHoldingInTx(tnx, buyerWallet.id, stock.id);
      const feeHoldingId = await ensureHoldingInTx(tnx, feeWallet.id, stock.id);
      const holdingIds = uniqueSorted([
        buyerHoldingId,
        feeHoldingId,
        ...candidateAsks.map((o) => o.holdingId),
      ]);
      await Holding.where((h) => h.id.in(holdingIds))
        .orderBy([(h) => h.id.asc()])
        .forUpdate()
        .select("id")
        .all();

      // Pre-check buyer can afford the worst-case limit escrow before touching any rows.
      if (input.type === "limit") {
        const worstCaseCost = calcCostCents(input.quantity, input.price, stock.decimals);
        if (BigInt(buyerWallet.balance) < worstCaseCost) {
          throw new HttpError(400, "Insufficient balance!");
        }
      }

      // Track running deltas in memory so we flush cleanly once per entity.
      let buyerUsdDelta = 0n;
      let buyerCoinDelta = 0n;
      let feeUsdDelta = 0n;
      let feeCoinDelta = 0n;
      const sellerUsdDelta = new Map<number, bigint>(); // walletId -> delta
      const sellerLockedCoinDelta = new Map<number, bigint>(); // holdingId -> delta (negative)

      let remainingQty = input.quantity;
      let filledQty = 0n;
      let lastFillPrice: bigint | null = null;
      let availUsd = BigInt(buyerWallet.balance);

      type PlannedFill = {
        ask: (typeof candidateAsks)[number];
        fillQty: bigint;
        price: bigint;
        costCents: bigint;
        takerFeeCoin: bigint;
        makerFeeUsd: bigint;
      };
      const plannedFills: PlannedFill[] = [];

      for (const ask of candidateAsks) {
        if (remainingQty === 0n) break;
        const askRemaining = ask.quantity - ask.filledQuantity;
        if (askRemaining <= 0n || ask.price === null) continue;

        const fillQty = remainingQty < askRemaining ? remainingQty : askRemaining;
        const costCents = calcCostCents(fillQty, ask.price, stock.decimals);
        const payoutCents = calcPayoutCents(fillQty, ask.price, stock.decimals);
        const makerFeeUsd = calcFee(payoutCents, MAKER_FEE_BPS); // seller pays in USD
        const takerFeeCoin = calcFee(fillQty, TAKER_FEE_BPS); // buyer pays in coin
        const roundingSpread = costCents - payoutCents; // >= 0n, keeps system strictly zero-sum

        if (availUsd < costCents) {
          throw new HttpError(400, "Insufficient balance!");
        }

        const sellerWallet = walletByUser.get(ask.userId);
        if (!sellerWallet) {
          throw new HttpError(400, "Counterparty wallet not found!");
        }

        availUsd -= costCents;
        buyerUsdDelta -= costCents;
        buyerCoinDelta += fillQty - takerFeeCoin;
        feeUsdDelta += makerFeeUsd + roundingSpread;
        feeCoinDelta += takerFeeCoin;

        sellerUsdDelta.set(
          sellerWallet.id,
          (sellerUsdDelta.get(sellerWallet.id) ?? 0n) + (payoutCents - makerFeeUsd),
        );
        sellerLockedCoinDelta.set(
          ask.holdingId,
          (sellerLockedCoinDelta.get(ask.holdingId) ?? 0n) - fillQty,
        );

        plannedFills.push({
          ask,
          fillQty,
          price: ask.price,
          costCents,
          takerFeeCoin,
          makerFeeUsd,
        });

        remainingQty -= fillQty;
        filledQty += fillQty;
        lastFillPrice = ask.price;
      }

      if (input.type === "market" && remainingQty > 0n) {
        throw new HttpError(400, "Insufficient liquidity in order book!");
      }

      const buyerLockUsd =
        input.type === "limit" && remainingQty > 0n
          ? calcCostCents(remainingQty, input.price, stock.decimals)
          : 0n;

      if (buyerLockUsd > 0n && availUsd < buyerLockUsd) {
        throw new HttpError(400, "Insufficient balance!");
      }

      const status: OrderResponse["status"] =
        remainingQty === 0n
          ? "filled"
          : filledQty > 0n
            ? "partially_filled"
            : "pending";

      const buyerOrder = await Order.create({
        type: input.type,
        side: "buy",
        price: input.type === "limit" ? input.price : null,
        quantity: input.quantity,
        filledQuantity: filledQty,
        status,
        userId: buyerId,
        stockId: stock.id,
        holdingId: buyerHoldingId,
      });

      // Apply wallet updates in ascending wallet ID order.
      const totalBuyerUsdDebit = buyerUsdDelta - buyerLockUsd;
      if (totalBuyerUsdDebit !== 0n || buyerLockUsd !== 0n) {
        await Wallet.where((w) => w.id.eq(buyerWallet.id)).updateFirst(
          (w, { fns }) => ({
            balance: fns.raw`${w.balance} + ${totalBuyerUsdDebit}`.returns("pg/int4@1"),
            lockedBalance: fns.raw`${w.lockedBalance} + ${buyerLockUsd}`.returns("pg/int4@1"),
          }),
        );
      }

      for (const [walletId, delta] of [...sellerUsdDelta.entries()].sort((a, b) => a[0] - b[0])) {
        if (delta === 0n) continue;
        await Wallet.where((w) => w.id.eq(walletId)).updateFirst((w, { fns }) => ({
          balance: fns.raw`${w.balance} + ${delta}`.returns("pg/int4@1"),
        }));
      }

      if (feeUsdDelta !== 0n) {
        await Wallet.where((w) => w.id.eq(feeWallet.id)).updateFirst((w, { fns }) => ({
          balance: fns.raw`${w.balance} + ${feeUsdDelta}`.returns("pg/int4@1"),
        }));
      }

      // Apply holding updates.
      if (buyerCoinDelta !== 0n) {
        await Holding.where((h) => h.id.eq(buyerHoldingId)).updateFirst((h, { fns }) => ({
          quantity: fns.raw`${h.quantity} + ${buyerCoinDelta}`.returns("pg/unboundedint@1"),
        }));
      }

      for (const [holdingId, delta] of [...sellerLockedCoinDelta.entries()].sort((a, b) => a[0] - b[0])) {
        if (delta === 0n) continue;
        await Holding.where((h) => h.id.eq(holdingId)).updateFirst((h, { fns }) => ({
          lockedQuantity: fns.raw`${h.lockedQuantity} + ${delta}`.returns("pg/unboundedint@1"),
        }));
      }

      if (feeCoinDelta !== 0n) {
        await Holding.where((h) => h.id.eq(feeHoldingId)).updateFirst((h, { fns }) => ({
          quantity: fns.raw`${h.quantity} + ${feeCoinDelta}`.returns("pg/unboundedint@1"),
        }));
      }

      // Record fills & update resting ask orders.
      const fills: FillResponse[] = [];
      for (const pf of plannedFills) {
        const takerFill = await OrderFill.create({
          orderId: buyerOrder.id,
          price: pf.price,
          quantity: pf.fillQty,
          fee: pf.takerFeeCoin,
          feeAsset: stock.symbol,
          role: "taker",
        });

        await OrderFill.create({
          orderId: pf.ask.id,
          price: pf.price,
          quantity: pf.fillQty,
          fee: pf.makerFeeUsd,
          feeAsset: "USD",
          role: "maker",
        });

        const newFilled = pf.ask.filledQuantity + pf.fillQty;
        await Order.where((o) => o.id.eq(pf.ask.id)).updateFirst({
          filledQuantity: newFilled,
          status: newFilled === pf.ask.quantity ? "filled" : "partially_filled",
        });

        fills.push({
          id: takerFill.id,
          role: "taker",
          price: pf.price.toString(),
          quantity: pf.fillQty.toString(),
          total: pf.costCents.toString(),
          fee: pf.takerFeeCoin.toString(),
          feeAsset: stock.symbol,
          createdAt: takerFill.createdAt,
        });
      }

      // Keep Stock.price in sync with the latest matched trade.
      if (lastFillPrice !== null && lastFillPrice <= 2_147_483_647n) {
        await Stock.where((s) => s.id.eq(stock.id)).updateFirst({
          price: Number(lastFillPrice),
        });
      }

      return {
        order: {
          id: buyerOrder.id,
          symbol: stock.symbol,
          side: buyerOrder.side,
          type: buyerOrder.type,
          price: buyerOrder.price !== null ? buyerOrder.price.toString() : null,
          quantity: buyerOrder.quantity.toString(),
          filledQuantity: buyerOrder.filledQuantity.toString(),
          status: buyerOrder.status,
          createdAt: buyerOrder.createdAt,
        },
        fills,
      };
    }),
  );
}

/**
 * Shared SELL execution engine (handles both MARKET SELL and LIMIT SELL).
 */
async function executeSellOrder(
  sellerId: number,
  input:
    | { type: "market"; symbol: string; quantity: bigint }
    | { type: "limit"; symbol: string; quantity: bigint; price: bigint },
): Promise<{ order: OrderResponse; fills: FillResponse[] }> {
  await ensureWallet(sellerId);
  const feeAccount = await ensurePlatformFeeAccount();

  return runWithDeadlockRetry(() =>
    db.transaction(async (tnx) => {
      const { Wallet, Holding, Order, OrderFill, Stock } = tnx.orm.public;

      const stock = await Stock.where((s) => s.symbol.eq(input.symbol))
        .select("id", "name", "price", "symbol", "decimals")
        .first();
      if (!stock) {
        throw new HttpError(404, "Stock not found!");
      }

      // 1. Lock matching resting LIMIT BUY orders in price-time (FIFO) order (highest bid first).
      const candidateBids = await Order.where((od) => {
        const base = and(
          od.stockId.eq(stock.id),
          od.userId.neq(sellerId),
          od.side.eq("buy"),
          od.type.eq("limit"),
          od.price.isNotNull(),
          or(od.status.eq("pending"), od.status.eq("partially_filled")),
        );
        return input.type === "limit" ? and(base, od.price.gte(input.price)) : base;
      })
        .orderBy([(od) => od.price.desc(), (od) => od.id.asc()])
        .forUpdate()
        .all();

      // 2. Canonical ascending lock order for ALL wallets.
      const userIds = uniqueSorted([
        sellerId,
        feeAccount.userId,
        ...candidateBids.map((o) => o.userId),
      ]);
      const lockedWallets = await Wallet.where((w) => w.userId.in(userIds))
        .orderBy([(w) => w.id.asc()])
        .forUpdate()
        .select("id", "userId", "balance", "lockedBalance")
        .all();

      const walletByUser = new Map(lockedWallets.map((w) => [w.userId, w]));
      const sellerWallet = walletByUser.get(sellerId);
      const feeWallet = walletByUser.get(feeAccount.userId);
      if (!sellerWallet || !feeWallet) {
        throw new HttpError(400, "Wallet not found!");
      }

      // 3. Ensure seller & fee holdings exist, then lock ALL holdings in ascending ID order.
      const sellerHoldingId = await ensureHoldingInTx(tnx, sellerWallet.id, stock.id);
      const feeHoldingId = await ensureHoldingInTx(tnx, feeWallet.id, stock.id);
      const holdingIds = uniqueSorted([
        sellerHoldingId,
        feeHoldingId,
        ...candidateBids.map((o) => o.holdingId),
      ]);
      const lockedHoldings = await Holding.where((h) => h.id.in(holdingIds))
        .orderBy([(h) => h.id.asc()])
        .forUpdate()
        .select("id", "quantity", "lockedQuantity")
        .all();

      const holdingById = new Map(lockedHoldings.map((h) => [h.id, h]));
      const sellerHolding = holdingById.get(sellerHoldingId);
      if (!sellerHolding || sellerHolding.quantity < input.quantity) {
        throw new HttpError(400, "Insufficient holding!");
      }

      let sellerUsdDelta = 0n;
      let feeUsdDelta = 0n;
      let feeCoinDelta = 0n;
      const buyerLockedUsdDelta = new Map<number, bigint>(); // walletId -> negative delta
      const buyerCoinDelta = new Map<number, bigint>(); // holdingId -> positive delta

      let remainingQty = input.quantity;
      let filledQty = 0n;
      let lastFillPrice: bigint | null = null;

      type PlannedFill = {
        bid: (typeof candidateBids)[number];
        fillQty: bigint;
        price: bigint;
        releasedEscrow: bigint;
        payoutCents: bigint;
        takerFeeUsd: bigint;
        makerFeeCoin: bigint;
      };
      const plannedFills: PlannedFill[] = [];

      for (const bid of candidateBids) {
        if (remainingQty === 0n) break;
        const bidRemaining = bid.quantity - bid.filledQuantity;
        if (bidRemaining <= 0n || bid.price === null) continue;

        const fillQty = remainingQty < bidRemaining ? remainingQty : bidRemaining;
        const remainingAfter = bidRemaining - fillQty;

        // Telescopic escrow release guarantees lockedBalance reaches EXACTLY 0 on full fill/cancel.
        const lockedBefore = calcCostCents(bidRemaining, bid.price, stock.decimals);
        const lockedAfter = calcCostCents(remainingAfter, bid.price, stock.decimals);
        const releasedEscrow = lockedBefore - lockedAfter;

        const payoutCents = calcPayoutCents(fillQty, bid.price, stock.decimals);
        const makerFeeCoin = calcFee(fillQty, MAKER_FEE_BPS); // resting buyer pays in coin
        const takerFeeUsd = calcFee(payoutCents, TAKER_FEE_BPS); // incoming seller pays in USD
        const roundingSpread = releasedEscrow - payoutCents; // >= 0n mathematically guaranteed

        const buyerWallet = walletByUser.get(bid.userId);
        if (!buyerWallet) {
          throw new HttpError(400, "Counterparty wallet not found!");
        }

        sellerUsdDelta += payoutCents - takerFeeUsd;
        feeUsdDelta += takerFeeUsd + roundingSpread;
        feeCoinDelta += makerFeeCoin;

        buyerLockedUsdDelta.set(
          buyerWallet.id,
          (buyerLockedUsdDelta.get(buyerWallet.id) ?? 0n) - releasedEscrow,
        );
        buyerCoinDelta.set(
          bid.holdingId,
          (buyerCoinDelta.get(bid.holdingId) ?? 0n) + (fillQty - makerFeeCoin),
        );

        plannedFills.push({
          bid,
          fillQty,
          price: bid.price,
          releasedEscrow,
          payoutCents,
          takerFeeUsd,
          makerFeeCoin,
        });

        remainingQty -= fillQty;
        filledQty += fillQty;
        lastFillPrice = bid.price;
      }

      if (input.type === "market" && remainingQty > 0n) {
        throw new HttpError(400, "Insufficient liquidity in order book!");
      }

      const sellerLockCoin = input.type === "limit" ? remainingQty : 0n;
      const status: OrderResponse["status"] =
        remainingQty === 0n
          ? "filled"
          : filledQty > 0n
            ? "partially_filled"
            : "pending";

      const sellerOrder = await Order.create({
        type: input.type,
        side: "sell",
        price: input.type === "limit" ? input.price : null,
        quantity: input.quantity,
        filledQuantity: filledQty,
        status,
        userId: sellerId,
        stockId: stock.id,
        holdingId: sellerHoldingId,
      });

      // Apply wallet updates.
      if (sellerUsdDelta !== 0n) {
        await Wallet.where((w) => w.id.eq(sellerWallet.id)).updateFirst((w, { fns }) => ({
          balance: fns.raw`${w.balance} + ${sellerUsdDelta}`.returns("pg/int4@1"),
        }));
      }

      for (const [walletId, delta] of [...buyerLockedUsdDelta.entries()].sort((a, b) => a[0] - b[0])) {
        if (delta === 0n) continue;
        await Wallet.where((w) => w.id.eq(walletId)).updateFirst((w, { fns }) => ({
          lockedBalance: fns.raw`${w.lockedBalance} + ${delta}`.returns("pg/int4@1"),
        }));
      }

      if (feeUsdDelta !== 0n) {
        await Wallet.where((w) => w.id.eq(feeWallet.id)).updateFirst((w, { fns }) => ({
          balance: fns.raw`${w.balance} + ${feeUsdDelta}`.returns("pg/int4@1"),
        }));
      }

      // Apply holding updates.
      await Holding.where((h) => h.id.eq(sellerHoldingId)).updateFirst((h, { fns }) => ({
        quantity: fns.raw`${h.quantity} - ${input.quantity}`.returns("pg/unboundedint@1"),
        lockedQuantity: fns.raw`${h.lockedQuantity} + ${sellerLockCoin}`.returns("pg/unboundedint@1"),
      }));

      for (const [holdingId, delta] of [...buyerCoinDelta.entries()].sort((a, b) => a[0] - b[0])) {
        if (delta === 0n) continue;
        await Holding.where((h) => h.id.eq(holdingId)).updateFirst((h, { fns }) => ({
          quantity: fns.raw`${h.quantity} + ${delta}`.returns("pg/unboundedint@1"),
        }));
      }

      if (feeCoinDelta !== 0n) {
        await Holding.where((h) => h.id.eq(feeHoldingId)).updateFirst((h, { fns }) => ({
          quantity: fns.raw`${h.quantity} + ${feeCoinDelta}`.returns("pg/unboundedint@1"),
        }));
      }

      // Record fills & update resting bid orders.
      const fills: FillResponse[] = [];
      for (const pf of plannedFills) {
        const takerFill = await OrderFill.create({
          orderId: sellerOrder.id,
          price: pf.price,
          quantity: pf.fillQty,
          fee: pf.takerFeeUsd,
          feeAsset: "USD",
          role: "taker",
        });

        await OrderFill.create({
          orderId: pf.bid.id,
          price: pf.price,
          quantity: pf.fillQty,
          fee: pf.makerFeeCoin,
          feeAsset: stock.symbol,
          role: "maker",
        });

        const newFilled = pf.bid.filledQuantity + pf.fillQty;
        await Order.where((o) => o.id.eq(pf.bid.id)).updateFirst({
          filledQuantity: newFilled,
          status: newFilled === pf.bid.quantity ? "filled" : "partially_filled",
        });

        fills.push({
          id: takerFill.id,
          role: "taker",
          price: pf.price.toString(),
          quantity: pf.fillQty.toString(),
          total: pf.payoutCents.toString(),
          fee: pf.takerFeeUsd.toString(),
          feeAsset: "USD",
          createdAt: takerFill.createdAt,
        });
      }

      if (lastFillPrice !== null && lastFillPrice <= 2_147_483_647n) {
        await Stock.where((s) => s.id.eq(stock.id)).updateFirst({
          price: Number(lastFillPrice),
        });
      }

      return {
        order: {
          id: sellerOrder.id,
          symbol: stock.symbol,
          side: sellerOrder.side,
          type: sellerOrder.type,
          price: sellerOrder.price !== null ? sellerOrder.price.toString() : null,
          quantity: sellerOrder.quantity.toString(),
          filledQuantity: sellerOrder.filledQuantity.toString(),
          status: sellerOrder.status,
          createdAt: sellerOrder.createdAt,
        },
        fills,
      };
    }),
  );
}

async function buyMarketOrder(
  req: Request,
  res: Response,
  input: typeCreateMarketOrderSchema,
) {
  try {
    const result = await executeBuyOrder(req.user!.id, {
      type: "market",
      symbol: input.symbol,
      quantity: input.quantity,
    });
    return res.status(201).json({
      message: "Order filled",
      order: result.order,
      fills: result.fills,
    });
  } catch (err) {
    return handleOrderError(res, "buyMarketOrder", err);
  }
}

async function sellMarketOrder(
  req: Request,
  res: Response,
  input: typeCreateMarketOrderSchema,
) {
  try {
    const result = await executeSellOrder(req.user!.id, {
      type: "market",
      symbol: input.symbol,
      quantity: input.quantity,
    });
    return res.status(201).json({
      message: "Order filled",
      order: result.order,
      fills: result.fills,
    });
  } catch (err) {
    return handleOrderError(res, "sellMarketOrder", err);
  }
}

async function buyLimitOrder(
  req: Request,
  res: Response,
  input: typeCreateLimitOrderSchema,
) {
  try {
    const result = await executeBuyOrder(req.user!.id, {
      type: "limit",
      symbol: input.symbol,
      quantity: input.quantity,
      price: input.price,
    });
    return res.status(201).json({
      message: result.order.status === "filled" ? "Order filled" : "Order placed",
      order: result.order,
      fills: result.fills,
    });
  } catch (err) {
    return handleOrderError(res, "buyLimitOrder", err);
  }
}

async function sellLimitOrder(
  req: Request,
  res: Response,
  input: typeCreateLimitOrderSchema,
) {
  try {
    const result = await executeSellOrder(req.user!.id, {
      type: "limit",
      symbol: input.symbol,
      quantity: input.quantity,
      price: input.price,
    });
    return res.status(201).json({
      message: result.order.status === "filled" ? "Order filled" : "Order placed",
      order: result.order,
      fills: result.fills,
    });
  } catch (err) {
    return handleOrderError(res, "sellLimitOrder", err);
  }
}

export async function createOrder(req: Request, res: Response) {
  try {
    const parsed = createOrderSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        message: "Invalid input",
        errors: z.flattenError(parsed.error).fieldErrors,
      });
    }
    if (parsed.data.type === "LIMIT") {
      return parsed.data.side === "BUY"
        ? buyLimitOrder(req, res, parsed.data)
        : sellLimitOrder(req, res, parsed.data);
    }
    return parsed.data.side === "BUY"
      ? buyMarketOrder(req, res, parsed.data)
      : sellMarketOrder(req, res, parsed.data);
  } catch (err) {
    return res.status(500).json({ message: "Something went wrong!" });
  }
}

export async function cancelOrder(req: Request, res: Response) {
  const parsedId = orderIdParamSchema.safeParse(req.params.id);
  if (!parsedId.success) {
    return res.status(400).json({ message: "Invalid order ID" });
  }
  const orderId = parsedId.data;
  const userId = req.user!.id;

  try {
    const cancelled = await runWithDeadlockRetry(() =>
      db.transaction(async (tnx) => {
        const { Order, Wallet, Holding, Stock } = tnx.orm.public;

        // Lock order row first to prevent cancel-vs-fill double-refund race.
        const order = await Order.where((o) => o.id.eq(orderId))
          .forUpdate()
          .first();

        if (!order || order.userId !== userId) {
          throw new HttpError(404, "Order not found");
        }

        if (order.status === "filled" || order.status === "cancelled") {
          throw new HttpError(409, `Order is already ${order.status}`);
        }

        const remaining = order.quantity - order.filledQuantity;
        const stock = await Stock.where((s) => s.id.eq(order.stockId))
          .select("id", "symbol", "decimals")
          .first();
        if (!stock) {
          throw new HttpError(404, "Stock not found");
        }

        if (order.side === "buy" && order.type === "limit" && order.price !== null) {
          const unlockUsd = calcCostCents(remaining, order.price, stock.decimals);
          if (unlockUsd > 0n) {
            const lockedWallet = await Wallet.where((w) => w.userId.eq(userId))
              .forUpdate()
              .select("id")
              .first();
            if (lockedWallet) {
              await Wallet.where((w) => w.id.eq(lockedWallet.id)).updateFirst(
                (w, { fns }) => ({
                  lockedBalance: fns.raw`${w.lockedBalance} - ${unlockUsd}`.returns("pg/int4@1"),
                  balance: fns.raw`${w.balance} + ${unlockUsd}`.returns("pg/int4@1"),
                }),
              );
            }
          }
        } else if (order.side === "sell" && remaining > 0n) {
          const lockedHolding = await Holding.where((h) => h.id.eq(order.holdingId))
            .forUpdate()
            .select("id")
            .first();
          if (lockedHolding) {
            await Holding.where((h) => h.id.eq(lockedHolding.id)).updateFirst(
              (h, { fns }) => ({
                lockedQuantity: fns.raw`${h.lockedQuantity} - ${remaining}`.returns("pg/unboundedint@1"),
                quantity: fns.raw`${h.quantity} + ${remaining}`.returns("pg/unboundedint@1"),
              }),
            );
          }
        }

        const updated = await Order.where((o) => o.id.eq(order.id)).updateFirst({
          status: "cancelled",
        });

        return {
          id: order.id,
          symbol: stock.symbol,
          status: updated?.status ?? "cancelled",
          filledQuantity: order.filledQuantity.toString(),
        };
      }),
    );

    return res.status(200).json({
      message: "Order cancelled",
      order: cancelled,
    });
  } catch (err) {
    return handleOrderError(res, "cancelOrder", err);
  }
}
