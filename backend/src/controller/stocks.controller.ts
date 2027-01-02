import type { Request, Response } from "express";
import { and, or } from "@prisma/orm-postgres/orm-client";
import { db, Order, Stock } from "../prisma/db";

const INTERVAL_CONFIG: Record<
  string,
  { bucketSec: number; lookbackSec: number }
> = {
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
    const stocks = await Stock.where({})
      .orderBy([(s) => s.id.asc()])
      .all();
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
    const scaleStr = (10n ** BigInt(stock.decimals)).toString();
    const [statsRow] = await db.query(
      db.raw
        .sql`
          SELECT
            COUNT(*)::int4 AS count,
            COALESCE((ARRAY_AGG(f.price ORDER BY f."createdAt" ASC, f.id ASC))[1], 0)::text AS "firstPrice",
            COALESCE((ARRAY_AGG(f.price ORDER BY f."createdAt" DESC, f.id DESC))[1], 0)::text AS "lastPrice",
            COALESCE(MAX(f.price), 0)::text AS "high24h",
            COALESCE(MIN(f.price), 0)::text AS "low24h",
            COALESCE(SUM(DIV(f.quantity * f.price, ${scaleStr}::numeric)), 0)::text AS "volume24h"
          FROM "OrderFill" f
          INNER JOIN "Order" o ON f."orderId" = o.id
          WHERE o."stockId" = ${stock.id}
            AND f.role = 'taker'
            AND f."createdAt" >= ${since.toISOString()}::timestamptz
        `
        .returnsRow({
          count: "pg/int4@1",
          firstPrice: "pg/text@1",
          lastPrice: "pg/text@1",
          high24h: "pg/text@1",
          low24h: "pg/text@1",
          volume24h: "pg/text@1",
        })
        .build(),
    );

    let change = 0;
    let changePercent = 0;
    let high24h = stock.price;
    let low24h = stock.price;
    let volume24h = "0";

    if (statsRow && statsRow.count > 0) {
      const firstPrice = Number(statsRow.firstPrice);
      const lastPrice = Number(statsRow.lastPrice);
      change = lastPrice - firstPrice;
      changePercent =
        firstPrice > 0 ? Number(((change / firstPrice) * 100).toFixed(2)) : 0;
      high24h = Number(statsRow.high24h);
      low24h = Number(statsRow.low24h);
      volume24h = statsRow.volume24h;
    }

    return res.status(200).json({
      stock,
      stats: {
        change,
        changePercent,
        high24h,
        low24h,
        volume24h,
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
      .map(([price, qty]) => ({
        price: price.toString(),
        quantity: qty.toString(),
      }));

    const asks = [...askLevels.entries()]
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)) // lowest first
      .map(([price, qty]) => ({
        price: price.toString(),
        quantity: qty.toString(),
      }));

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

    const trades = await db.query(
      db.raw
        .sql`
          SELECT
            f.id,
            o.side::text AS side,
            f.price::text AS price,
            f.quantity::text AS quantity,
            f."createdAt"
          FROM "OrderFill" f
          JOIN "Order" o ON f."orderId" = o.id
          WHERE f.role = 'taker' AND o."stockId" = ${stock.id}
          ORDER BY f."createdAt" DESC, f.id DESC
          LIMIT ${limit}
        `
        .returnsRow({
          id: "pg/int4@1",
          side: "pg/text@1",
          price: "pg/text@1",
          quantity: "pg/text@1",
          createdAt: "pg/timestamptz-date@1",
        })
        .build(),
    );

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

  const rawInterval =
    typeof req.query.interval === "string" ? req.query.interval.trim() : "1D";
  const cfg = INTERVAL_CONFIG[rawInterval] ?? INTERVAL_CONFIG["1D"]!;

  try {
    const stock = await Stock.where((s) => s.symbol.eq(symbol))
      .select("id", "symbol", "decimals", "price")
      .first();
    if (!stock) {
      return res.status(404).json({ message: "Market not found" });
    }

    const since = new Date(Date.now() - cfg.lookbackSec * 1000);
    const scale = 10 ** stock.decimals;

    const rows = await db.query(
      db.raw
        .sql`
          WITH bucketed AS (
            SELECT
              (FLOOR(EXTRACT(EPOCH FROM f."createdAt") / ${cfg.bucketSec}) * ${cfg.bucketSec})::bigint AS bucket,
              f.id,
              f.price,
              f.quantity,
              f."createdAt"
            FROM "OrderFill" f
            JOIN "Order" o ON f."orderId" = o.id
            WHERE o."stockId" = ${stock.id}
              AND f.role = 'taker'
              AND f."createdAt" >= ${since.toISOString()}::timestamptz
          )
          SELECT
            bucket::text AS time,
            (ARRAY_AGG(price ORDER BY "createdAt" ASC, id ASC))[1]::text AS open,
            MAX(price)::text AS high,
            MIN(price)::text AS low,
            (ARRAY_AGG(price ORDER BY "createdAt" DESC, id DESC))[1]::text AS close,
            SUM(quantity)::text AS volume
          FROM bucketed
          GROUP BY bucket
          ORDER BY bucket ASC
        `
        .returnsRow({
          time: "pg/text@1",
          open: "pg/text@1",
          high: "pg/text@1",
          low: "pg/text@1",
          close: "pg/text@1",
          volume: "pg/text@1",
        })
        .build(),
    );

    const candles = rows.map((r) => ({
      time: Number(r.time),
      open: Number(r.open),
      high: Number(r.high),
      low: Number(r.low),
      close: Number(r.close),
      volume: Number(r.volume) / scale,
    }));

    return res.status(200).json({ candles });
  } catch (err) {
    console.error("getStockCandles failed", err);
    return res.status(500).json({ message: "Something went wrong" });
  }
}
