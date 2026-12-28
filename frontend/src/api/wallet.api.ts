import type { DepositPayload, IWalletResponse } from "@/types";
import { api } from "./api";

export const walletApi = {
  get: async function () {
    return api.get<IWalletResponse>("/wallet").then((r) => r.data);
  },

  deposit: async function (payload: DepositPayload) {
    return api.post<IWalletResponse>("/wallet", payload).then((r) => r.data);
  },
};
