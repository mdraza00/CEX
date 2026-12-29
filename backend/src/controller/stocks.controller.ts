import type { Request, Response } from "express";
import { and, or } from "@prisma/orm-postgres/orm-client";
import { Order, OrderFill, Stock } from "../prisma/db";
import { calcPayoutCents } from "./order.controller";

const INTERVAL_CONFIG: Record<string, { bucketSec: number; lookbackSec: number }> = {
  "1D": { bucketSec: 1800, lookbackSec: 86_400 },
  "5D": { bucketSec: 7200, lookbackSec: 5 * 86_400 },
  "1M": { bucketSec: 43_200, lookbackSec: 30 * 86_400 },
  "3M": { bucketSec: 129_600, lookbackSec: 90 * 86_400 },
  "6M": { bucketSec: 259_200, lookbackSec: 180 * 86_400 },
  "1Y": { bucketSec: 492_000, lookbackSec: 365 * 86_400 },
  All: { bucketSec: 864_000, lookbackSec: 10 * 365 * 86_400 },
};

function normalizeSymbol(raw: unknown): string {
  return typeof raw === "string" ? raw.trim().toUpperCase() : "";
}

export async function getStocks(req: Request, res: Response) {
  try {
    const stocks = await Stock.where({}).orderBy([(s) => s.id.asc()]).all();
    return res
      .status(200)
      .json({ message: "stocks found successfully", stocks });
  } catch (err) {
    console.error("getStocks failed", err);
    return res.status(500).json({ message: "Something went wrong" });
  }
}

export async function getStockBySymbol(req: Request, res: Response) {
  const symbol = normalizeSymbol(req.params.symbol);
  if (!symbol) {
    return res.status(400).json({ message: "Symbol is required" });
  }

  try {
    const stock = await Stock.where((s) => s.symbol.eq(symbol)).first();
    if (!stock) {
      return res.status(404).json({ message: "Market not found" });
    }

    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const orders = await Order.where((o) => o.stockId.eq(stock.id))
      .select("id")
      .all();

    let change = 0;
    let changePercent = 0;
    let high24h = stock.price;
    let low24h = stock.price;
    let volume24h = 0n;

    if (orders.length > 0) {
      const orderIds = orders.map((o) => o.id);
      const fills = await OrderFill.where((f) =>
        and(f.orderId.in(orderIds), f.role.eq("taker")),
      )
        .orderBy([(f) => f.createdAt.asc(), (f) => f.id.asc()])
        .all();

      const recentFills = fills.filter((f) => f.createdAt >= since);
      if (recentFills.length > 0) {
        const firstPrice = Number(recentFills[0]!.price);
        const lastPrice = Number(recentFills[recentFills.length - 1]!.price);
        change = lastPrice - firstPrice;
        changePercent = firstPrice > 0 ? Number(((change / firstPrice) * 100).toFixed(2)) : 0;
        high24h = Math.max(...recentFills.map((f) => Number(f.price)));
        low24h = Math.min(...recentFills.map((f) => Number(f.price)));
        volume24h = recentFills.reduce(
          (acc, f) => acc + calcPayoutCents(f.quantity, f.price, stock.decimals),
          0n,
        );
      }
    }

    return res.status(200).json({
      stock,
      stats: {
        change,
        changePercent,
        high24h,
        low24h,
        volume24h: volume24h.toString(),
      },
    });
  } catch (err) {
    console.error("getStockBySymbol failed", err);
    return res.status(500).json({ message: "Something went wrong" });
  }
}

export async function getStockOrderBook(req: Request, res: Response) {
  const symbol = normalizeSymbol(req.params.symbol);
  if (!symbol) {
    return res.status(400).json({ message: "Symbol is required" });
  }

  try {
    const stock = await Stock.where((s) => s.symbol.eq(symbol))
      .select("id", "symbol")
      .first();
    if (!stock) {
      return res.status(404).json({ message: "Market not found" });
    }

    const openOrders = await Order.where((o) =>
      and(
        o.stockId.eq(stock.id),
        o.type.eq("limit"),
        o.price.isNotNull(),
        or(o.status.eq("pending"), o.status.eq("partially_filled")),
      ),
    )
      .select("side", "price", "quantity", "filledQuantity")
      .all();

    const bidLevels = new Map<bigint, bigint>();
    const askLevels = new Map<bigint, bigint>();

    for (const o of openOrders) {
      if (o.price === null) continue;
      const rem = o.quantity - o.filledQuantity;
      if (rem <= 0n) continue;
      const map = o.side === "buy" ? bidLevels : askLevels;
      map.set(o.price, (map.get(o.price) ?? 0n) + rem);
    }

    const bids = [...bidLevels.entries()]
      .sort((a, b) => (a[0] > b[0] ? -1 : a[0] < b[0] ? 1 : 0)) // highest first
      .map(([price, qty]) => ({ price: price.toString(), quantity: qty.toString() }));

    const asks = [...askLevels.entries()]
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)) // lowest first
      .map(([price, qty]) => ({ price: price.toString(), quantity: qty.toString() }));

    return res.status(200).json({
      symbol: stock.symbol,
      bids,
      asks,
    });
  } catch (err) {
    console.error("getStockOrderBook failed", err);
    return res.status(500).json({ message: "Something went wrong" });
  }
}

export async function getStockTrades(req: Request, res: Response) {
  const symbol = normalizeSymbol(req.params.symbol);
  if (!symbol) {
    return res.status(400).json({ message: "Symbol is required" });
  }

  const rawLimit = Number(req.query.limit ?? 20);
  const limit = Number.isFinite(rawLimit)
    ? Math.max(1, Math.min(100, Math.floor(rawLimit)))
    : 20;

  try {
    const stock = await Stock.where((s) => s.symbol.eq(symbol))
      .select("id", "symbol")
      .first();
    if (!stock) {
      return res.status(404).json({ message: "Market not found" });
    }

    const stockOrders = await Order.where((o) => o.stockId.eq(stock.id))
      .select("id", "side")
      .all();
    if (stockOrders.length === 0) {
      return res.status(200).json({ trades: [] });
    }

    const sideByOrderId = new Map(stockOrders.map((o) => [o.id, o.side]));
    const orderIds = stockOrders.map((o) => o.id);

    const fills = (
      await OrderFill.where((f) =>
        and(f.orderId.in(orderIds), f.role.eq("taker")),
      )
        .orderBy([(f) => f.createdAt.desc(), (f) => f.id.desc()])
        .all()
    ).slice(0, limit);

    const trades = fills.map((f) => ({
      id: f.id,
      side: sideByOrderId.get(f.orderId) ?? "buy",
      price: f.price.toString(),
      quantity: f.quantity.toString(),
      createdAt: f.createdAt,
    }));

    return res.status(200).json({ trades });
  } catch (err) {
    console.error("getStockTrades failed", err);
    return res.status(500).json({ message: "Something went wrong" });
  }
}

export async function getStockCandles(req: Request, res: Response) {
  const symbol = normalizeSymbol(req.params.symbol);
  if (!symbol) {
    return res.status(400).json({ message: "Symbol is required" });
  }

  const rawInterval = typeof req.query.interval === "string" ? req.query.interval.trim() : "1D";
  const cfg = INTERVAL_CONFIG[rawInterval] ?? INTERVAL_CONFIG["1D"]!;

  try {
    const stock = await Stock.where((s) => s.symbol.eq(symbol))
      .select("id", "symbol", "decimals", "price")
      .first();
    if (!stock) {
      return res.status(404).json({ message: "Market not found" });
    }

    const stockOrders = await Order.where((o) => o.stockId.eq(stock.id))
      .select("id")
      .all();
    if (stockOrders.length === 0) {
      return res.status(200).json({ candles: [] });
    }

    const since = new Date(Date.now() - cfg.lookbackSec * 1000);
    const orderIds = stockOrders.map((o) => o.id);
    const fills = await OrderFill.where((f) =>
      and(f.orderId.in(orderIds), f.role.eq("taker")),
    )
      .orderBy([(f) => f.createdAt.asc(), (f) => f.id.asc()])
      .all();

    const relevant = fills.filter((f) => f.createdAt >= since);
    if (relevant.length === 0) {
      return res.status(200).json({ candles: [] });
    }

    const scale = 10 ** stock.decimals;
    const buckets = new Map<
      number,
      { time: number; open: number; high: number; low: number; close: number; volume: number }
    >();

    for (const f of relevant) {
      const unixSec = Math.floor(f.createdAt.getTime() / 1000);
      const bucketTime = Math.floor(unixSec / cfg.bucketSec) * cfg.bucketSec;
      const price = Number(f.price);
      const vol = Number(f.quantity) / scale;

      const existing = buckets.get(bucketTime);
      if (!existing) {
        buckets.set(bucketTime, {
          time: bucketTime,
          open: price,
          high: price,
          low: price,
          close: price,
          volume: vol,
        });
      } else {
        existing.high = Math.max(existing.high, price);
        existing.low = Math.min(existing.low, price);
        existing.close = price;
        existing.volume += vol;
      }
    }

    const candles = [...buckets.values()].sort((a, b) => a.time - b.time);
    return res.status(200).json({ candles });
  } catch (err) {
    console.error("getStockCandles failed", err);
    return res.status(500).json({ message: "Something went wrong" });
  }
}
