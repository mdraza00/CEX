export type FillResponse = {
  id: number;
  role: "taker" | "maker";
  price: string;
  quantity: string;
  total: string;
  fee: string;
  feeAsset: string;
  createdAt: Date;
};

export type OrderResponse = {
  id: number;
  symbol: string;
  side: "buy" | "sell";
  type: "limit" | "market";
  price: string | null;
  quantity: string;
  filledQuantity: string;
  status: "pending" | "partially_filled" | "filled" | "cancelled";
  createdAt: Date;
};

export type typeCandidateAsks = {
  type: "limit" | "market";
  side: "buy" | "sell";
  price: bigint | null;
  quantity: bigint;
  id: number;
  createdAt: Date;
  stockId: number;
  updatedAt: Date;
  holdingId: number;
  filledQuantity: bigint;
  status: "pending" | "partially_filled" | "filled" | "cancelled";
  userId: number;
}[];

export type PlannedFill = {
  ask: typeCandidateAsks[number];
  fillQty: bigint;
  price: bigint;
  costCents: bigint;
  takerFeeCoin: bigint;
  makerFeeUsd: bigint;
};
