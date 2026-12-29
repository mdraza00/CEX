import type { Request, Response } from "express";
import { and, or } from "@prisma/orm-postgres/orm-client";
import { Order, OrderFill, Stock } from "../prisma/db";
import { calcPayoutCents } from "./order.controller";

function clampPagination(rawPage: unknown, rawPageSize: unknown) {
  const p = Number(rawPage ?? 1);
  const ps = Number(rawPageSize ?? 20);
  const page = Number.isFinite(p) ? Math.max(1, Math.floor(p)) : 1;
  const pageSize = Number.isFinite(ps) ? Math.max(1, Math.min(100, Math.floor(ps))) : 20;
  return { page, pageSize };
}

function normalizeSymbol(raw: unknown): string {
  return typeof raw === "string" ? raw.trim().toUpperCase() : "";
}

export async function getMyOrders(req: Request, res: Response) {
  const userId = req.user!.id;
  const statusFilter = typeof req.query.status === "string" ? req.query.status.trim().toLowerCase() : "history";
  const symbol = normalizeSymbol(req.query.symbol);
  const { page, pageSize } = clampPagination(req.query.page, req.query.pageSize);

  try {
    let stockIdFilter: number | null = null;
    if (symbol) {
      const stock = await Stock.where((s) => s.symbol.eq(symbol)).select("id").first();
      if (!stock) {
        return res.status(200).json({ orders: [], page, totalPages: 1, total: 0 });
      }
      stockIdFilter = stock.id;
    }

    const allStocks = await Stock.select("id", "symbol", "name", "icon", "decimals").all();
    const stockById = new Map(allStocks.map((s) => [s.id, s]));

    const orders = await Order.where((o) => {
      let cond = o.userId.eq(userId);
      if (stockIdFilter !== null) {
        cond = and(cond, o.stockId.eq(stockIdFilter));
      }
      if (statusFilter === "open") {
        cond = and(cond, or(o.status.eq("pending"), o.status.eq("partially_filled")));
      }
      return cond;
    })
      .orderBy([(o) => o.createdAt.desc(), (o) => o.id.desc()])
      .all();

    const total = orders.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * pageSize;
    const slice = orders.slice(start, start + pageSize);

    return res.status(200).json({
      orders: slice.map((o) => {
        const stock = stockById.get(o.stockId);
        return {
          id: o.id,
          symbol: stock?.symbol ?? "",
          name: stock?.name ?? "",
          icon: stock?.icon ?? "",
          decimals: stock?.decimals ?? 8,
          side: o.side,
          type: o.type,
          price: o.price !== null ? o.price.toString() : null,
          quantity: o.quantity.toString(),
          filledQuantity: o.filledQuantity.toString(),
          status: o.status,
          createdAt: o.createdAt,
        };
      }),
      page: safePage,
      totalPages,
      total,
    });
  } catch (err) {
    console.error("getMyOrders failed", err);
    return res.status(500).json({ message: "Something went wrong" });
  }
}

export async function getMyTrades(req: Request, res: Response) {
  const userId = req.user!.id;
  const symbol = normalizeSymbol(req.query.symbol);
  const { page, pageSize } = clampPagination(req.query.page, req.query.pageSize);

  try {
    let stockIdFilter: number | null = null;
    if (symbol) {
      const stock = await Stock.where((s) => s.symbol.eq(symbol)).select("id").first();
      if (!stock) {
        return res.status(200).json({ trades: [], page, totalPages: 1, total: 0 });
      }
      stockIdFilter = stock.id;
    }

    const allStocks = await Stock.select("id", "symbol", "name", "icon", "decimals").all();
    const stockById = new Map(allStocks.map((s) => [s.id, s]));

    const myOrders = await Order.where((o) =>
      stockIdFilter !== null
        ? and(o.userId.eq(userId), o.stockId.eq(stockIdFilter))
        : o.userId.eq(userId),
    )
      .select("id", "side", "stockId")
      .all();

    if (myOrders.length === 0) {
      return res.status(200).json({ trades: [], page: 1, totalPages: 1, total: 0 });
    }

    const orderMeta = new Map(myOrders.map((o) => [o.id, o]));
    const orderIds = myOrders.map((o) => o.id);

    const fills = await OrderFill.where((f) => f.orderId.in(orderIds))
      .orderBy([(f) => f.createdAt.desc(), (f) => f.id.desc()])
      .all();

    const total = fills.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * pageSize;
    const slice = fills.slice(start, start + pageSize);

    return res.status(200).json({
      trades: slice.map((f) => {
        const order = orderMeta.get(f.orderId);
        const stock = order ? stockById.get(order.stockId) : undefined;
        const decimals = stock?.decimals ?? 8;
        const totalCents = calcPayoutCents(f.quantity, f.price, decimals);
        return {
          id: f.id,
          orderId: f.orderId,
          symbol: stock?.symbol ?? "",
          name: stock?.name ?? "",
          icon: stock?.icon ?? "",
          decimals,
          side: order?.side ?? "buy",
          role: f.role,
          price: f.price.toString(),
          quantity: f.quantity.toString(),
          total: totalCents.toString(),
          fee: f.fee.toString(),
          feeAsset: f.feeAsset,
          createdAt: f.createdAt,
        };
      }),
      page: safePage,
      totalPages,
      total,
    });
  } catch (err) {
    console.error("getMyTrades failed", err);
    return res.status(500).json({ message: "Something went wrong" });
  }
}
