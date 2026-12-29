import type {
  ICandleResponseItem,
  IOrderBookResponse,
  IPublicTrade,
  IStock,
  IStockStats,
} from "@/types";
import { api } from "./api";

export const stocksApi = {
  list: async function () {
    return api
      .get<{ message: string; stocks: IStock[] }>("/stocks")
      .then((r) => r.data);
  },

  detail: async function (symbol: string) {
    return api
      .get<{ stock: IStock; stats: IStockStats }>(
        `/stocks/${encodeURIComponent(symbol)}`,
      )
      .then((r) => r.data);
  },

  orderbook: async function (symbol: string) {
    return api
      .get<IOrderBookResponse>(
        `/stocks/${encodeURIComponent(symbol)}/orderbook`,
      )
      .then((r) => r.data);
  },

  trades: async function (symbol: string, limit = 20) {
    return api
      .get<{ trades: IPublicTrade[] }>(
        `/stocks/${encodeURIComponent(symbol)}/trades`,
        { params: { limit } },
      )
      .then((r) => r.data);
  },

  candles: async function (symbol: string, interval = "1D") {
    return api
      .get<{ candles: ICandleResponseItem[] }>(
        `/stocks/${encodeURIComponent(symbol)}/candles`,
        { params: { interval } },
      )
      .then((r) => r.data);
  },
};
