export type OrderSide = "buy" | "sell";
export type OrderType = "limit" | "market";
export type OrderStatus = "pending" | "partially_filled" | "filled" | "cancelled";
export type OrderFillRole = "maker" | "taker";

export interface IOrderFillResponse {
  id: number;
  role: OrderFillRole;
  price: string;
  quantity: string;
  total: string;
  fee: string;
  feeAsset: string;
  createdAt: string;
}

export interface IOrderResponse {
  id: number;
  symbol: string;
  side: OrderSide;
  type: OrderType;
  price: string | null;
  quantity: string;
  filledQuantity: string;
  status: OrderStatus;
  createdAt: string;
}

export interface IPlaceOrderResponse {
  message: string;
  order: IOrderResponse;
  fills: IOrderFillResponse[];
}

export interface ICancelOrderResponse {
  message: string;
  order: {
    id: number;
    symbol: string;
    status: OrderStatus;
    filledQuantity: string;
  };
}

export type PlaceOrderPayload =
  | {
      type: "LIMIT";
      side: "BUY" | "SELL";
      symbol: string;
      price: string;
      quantity: string;
    }
  | {
      type: "MARKET";
      side: "BUY" | "SELL";
      symbol: string;
      quantity: string;
    };

export interface IMyOrderItem {
  id: number;
  symbol: string;
  name: string;
  icon: string;
  decimals: number;
  side: OrderSide;
  type: OrderType;
  price: string | null;
  quantity: string;
  filledQuantity: string;
  status: OrderStatus;
  createdAt: string;
}

export interface IMyOrdersResponse {
  orders: IMyOrderItem[];
  page: number;
  totalPages: number;
  total: number;
}

export interface IMyTradeItem {
  id: number;
  orderId: number;
  symbol: string;
  name: string;
  icon: string;
  decimals: number;
  side: OrderSide;
  role: OrderFillRole;
  price: string;
  quantity: string;
  total: string;
  fee: string;
  feeAsset: string;
  createdAt: string;
}

export interface IMyTradesResponse {
  trades: IMyTradeItem[];
  page: number;
  totalPages: number;
  total: number;
}

export interface IStockStats {
  change: number;
  changePercent: number;
  high24h: number;
  low24h: number;
  volume24h: string;
}

export interface IOrderBookLevel {
  price: string;
  quantity: string;
}

export interface IOrderBookResponse {
  symbol: string;
  bids: IOrderBookLevel[];
  asks: IOrderBookLevel[];
}

export interface IPublicTrade {
  id: number;
  side: OrderSide;
  price: string;
  quantity: string;
  createdAt: string;
}

export interface ICandleResponseItem {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}
