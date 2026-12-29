import type {
  ICancelOrderResponse,
  IPlaceOrderResponse,
  PlaceOrderPayload,
} from "@/types";
import { api } from "./api";

export const ordersApi = {
  place: async function (payload: PlaceOrderPayload) {
    return api
      .post<IPlaceOrderResponse>("/orders", payload)
      .then((r) => r.data);
  },

  cancel: async function (id: number) {
    return api
      .delete<ICancelOrderResponse>(`/orders/${id}`)
      .then((r) => r.data);
  },
};
