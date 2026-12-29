import type { Request, Response } from "express";
import z from "zod";
import { createOrderSchema, type typeCreateMarketOrderSchema } from "../schema";
import { ensureWallet } from "./wallet.controller";
import { db } from "../prisma/db";
import { and, or } from "@prisma/orm-postgres/orm-client";

const MAKER_FEE_BPS = 8n; // 0.08%
const TAKER_FEE_BPS = 10n; // 0.10%

// Exact cost in USD cents, rounded UP so buyers can never underpay via dust.
function calcCostCents(
  qty: bigint,
  unitPriceCents: bigint,
  decimals: number,
): bigint {
  const scale = 10n ** BigInt(decimals);
  return (qty * unitPriceCents + scale - 1n) / scale;
}

// Exact payout in USD cents, rounded DOWN.
function calcPayoutCents(
  qty: bigint,
  unitPriceCents: bigint,
  decimals: number,
): bigint {
  const scale = 10n ** BigInt(decimals);
  return (qty * unitPriceCents) / scale;
}

// Fee in basis points (1 bps = 1 / 10,000), always rounded UP.
function calcFee(amount: bigint, bps: bigint): bigint {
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

async function buyMarketOrder(
  req: Request,
  res: Response,
  input: typeCreateMarketOrderSchema,
) {
  try {
    const buyerId = req.user?.id!;
    await ensureWallet(buyerId);
    const result = await db.transaction(async (tnx) => {
      const { Wallet, Holding, Order, OrderFill, Stock } = tnx.orm.public;
      const { symbol, quantity: buyingQuantity } = input;
      // 1. Find stock for which order is created
      const stock = await Stock.where((stk) => stk.symbol.eq(symbol))
        .select("id", "name", "price", "symbol", "decimals")
        .first();
      if (stock == null) {
        throw new HttpError(404, "Stock not found!");
      }
      // 1. find selling order which is partially filled or pending sorted by price (lowest)
      let sellingOrders = await Order.where((od) =>
        and(
          od.stockId.eq(stock.id),
          od.userId.neq(buyerId),
          od.side.eq("sell"),
          or(od.status.eq("pending"), od.status.eq("partially_filled")),
        ),
      )
        .orderBy([(od) => od.price.asc(), (od) => od.id.asc()])
        .forUpdate()
        .all();

      let buyerWallet = await Wallet.where((w) => w.userId.eq(buyerId))
        .forUpdate()
        .select("balance", "id")
        .first();

      if (buyerWallet == null) {
        throw new HttpError(400, "Wallet not found!");
      }

      let remainingQuantity = buyingQuantity;
      let remainingBuyerWalletBalance = buyerWallet.balance;
      // Ensuring that Holder is present for the buyer
      await tnx.execute(
        tnx.raw.sql`
              INSERT INTO "Holding" ("walletId", "stockId", "quantity", "updatedAt")
              VALUES (${buyerWallet.id}, ${stock.id}, ${"0"}::numeric, NOW())
              ON CONFLICT ("walletId", "stockId") DO NOTHING`
          .affectedCount()
          .build(),
      );

      const buyerHolding = await Holding.where((hld) =>
        and(hld.walletId.eq(buyerWallet!.id), hld.stockId.eq(stock.id)),
      )
        .select("id")
        .first();
      const buyerHoldingId = buyerHolding?.id;

      if (buyerHoldingId == null) {
        throw new HttpError(400, "Holding not found!");
      }

      const buyerOrder = await Order.create({
        type: "market",
        side: "buy",
        quantity: buyingQuantity,
        filledQuantity: buyingQuantity,
        status: "filled",
        userId: buyerId,
        stockId: stock.id,
        holdingId: buyerHoldingId,
      });

      const fills: Array<{
        id: number;
        role: "taker";
        price: string;
        quantity: string;
        total: string;
        fee: string;
        feeAsset: string;
        createdAt: Date;
      }> = [];

      for (let sellingOrder of sellingOrders) {
        if (remainingQuantity === 0n) break;
        const availableSellingQuantity =
          sellingOrder.quantity - sellingOrder.filledQuantity;
        if (availableSellingQuantity <= 0n) continue;
        const fillQty =
          remainingQuantity < availableSellingQuantity
            ? remainingQuantity
            : availableSellingQuantity;
        const costCents = calcCostCents(
          fillQty,
          sellingOrder.price!,
          stock.decimals,
        );
        const payoutCents = calcPayoutCents(
          fillQty,
          sellingOrder.price!,
          stock.decimals,
        );
        const makerFee = calcFee(payoutCents, MAKER_FEE_BPS); // seller pays in USD
        const takerFee = calcFee(fillQty, TAKER_FEE_BPS); // buyer pays in COIN
        if (BigInt(remainingBuyerWalletBalance) < costCents) {
          throw new HttpError(400, "Insufficient balance!");
        }

        buyerWallet = await Wallet.where((wlt) => wlt.id.eq(buyerWallet!.id))
          .select("balance", "id")
          .updateFirst((wlt, { fns }) => ({
            balance: fns.raw`${wlt.balance} - ${costCents}`.returns(
              "pg/int4@1",
            ),
          }));
        remainingBuyerWalletBalance = buyerWallet?.balance!;

        await Holding.where((hld) =>
          and(hld.id.eq(buyerHoldingId), hld.stockId.eq(stock.id)),
        ).updateFirst((hld, { fns }) => ({
          quantity: fns.raw`${hld.quantity} + ${fillQty - takerFee}`.returns(
            "pg/unboundedint@1",
          ),
        }));

        await Wallet.where((wlt) =>
          wlt.userId.eq(sellingOrder.userId),
        ).updateFirst((wlt, { fns }) => ({
          balance: fns.raw`${wlt.balance} + ${payoutCents - makerFee}`.returns(
            "pg/int4@1",
          ),
        }));

        await Holding.where((hld) =>
          hld.id.eq(sellingOrder.holdingId),
        ).updateFirst((hld, { fns }) => ({
          lockedQuantity: fns.raw`${hld.lockedQuantity} - ${fillQty}`.returns(
            "pg/unboundedint@1",
          ),
        }));

        const takerFill = await OrderFill.create({
          orderId: buyerOrder.id,
          price: sellingOrder.price!,
          quantity: fillQty,
          fee: takerFee,
          feeAsset: stock.symbol,
          role: "taker",
        });

        await OrderFill.create({
          orderId: sellingOrder.id,
          price: sellingOrder.price!,
          quantity: fillQty,
          fee: makerFee,
          feeAsset: "USD",
          role: "maker",
        });

        const newFilled = sellingOrder.filledQuantity + fillQty;

        await Order.where((order) => order.id.eq(sellingOrder.id)).updateFirst({
          filledQuantity: newFilled,
          status:
            newFilled === sellingOrder.quantity ? "filled" : "partially_filled",
        });

        fills.push({
          id: takerFill.id,
          role: "taker",
          price: sellingOrder.price!.toString(),
          quantity: fillQty.toString(),
          total: costCents.toString(),
          fee: takerFee.toString(),
          feeAsset: stock.symbol,
          createdAt: takerFill.createdAt,
        });

        remainingQuantity = remainingQuantity - fillQty;
      }
      if (remainingQuantity > 0n) {
        throw new HttpError(400, "Insufficient liquidity in order book!");
      }

      return {
        order: {
          id: buyerOrder.id,
          symbol: stock.symbol,
          side: buyerOrder.side,
          type: buyerOrder.type,
          price: null,
          quantity: buyerOrder.quantity.toString(),
          filledQuantity: buyerOrder.filledQuantity.toString(),
          status: buyerOrder.status,
          createdAt: buyerOrder.createdAt,
        },
        fills,
      };
    });

    return res.status(201).json({
      message: "Order filled",
      order: result.order,
      fills: result.fills,
    });
  } catch (err) {
    if (err instanceof HttpError) {
      return res.status(err.status).json({ message: err.message });
    }
    console.error("buyMarketOrder failed", err);
    return res.status(500).json({ message: "Something went wrong!" });
  }
}

async function sellMarketOrder(req: Request, res: Response) {}

async function buyLimitOrder(req: Request, res: Response) {}

async function sellLimitOrder(req: Request, res: Response) {}

export async function createOrder(req: Request, res: Response) {
  try {
    const parsed = createOrderSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        message: "Invalid input",
        errors: z.flattenError(parsed.error).fieldErrors,
      });
    }
    if (parsed.data.type == "LIMIT") {
      if (parsed.data.side == "BUY") {
        return buyLimitOrder(req, res);
      } else if (parsed.data.side == "SELL") {
        return sellLimitOrder(req, res);
      }
    } else if (parsed.data.type == "MARKET") {
      if (parsed.data.side == "BUY") {
        return buyMarketOrder(req, res, parsed.data);
      } else if (parsed.data.side == "SELL") {
        return sellMarketOrder(req, res);
      }
    }
  } catch (err) {
    return res.status(500).json({ message: "Something went wrong!" });
  }
}
