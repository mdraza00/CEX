import type { IStock } from "@/types";
import { api } from "./api";

export const stocksApi = {
  list: async function () {
    return api
      .get<{ message: string; stocks: IStock[] }>("/stocks")
      .then((r) => r.data);
  },
};
