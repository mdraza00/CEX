import type { IMyOrdersResponse, IMyTradesResponse } from "@/types";
import { api } from "./api";

export const meApi = {
  orders: async function (params?: {
    status?: "open" | "history";
    symbol?: string;
    page?: number;
    pageSize?: number;
  }) {
    return api
      .get<IMyOrdersResponse>("/me/orders", { params })
      .then((r) => r.data);
  },

  trades: async function (params?: {
    symbol?: string;
    page?: number;
    pageSize?: number;
  }) {
    return api
      .get<IMyTradesResponse>("/me/trades", { params })
      .then((r) => r.data);
  },
};
