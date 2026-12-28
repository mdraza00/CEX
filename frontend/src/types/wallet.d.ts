import type { IStock } from "./stock";

export interface IWalletHolding {
  id: number;
  /** Quantity in smallest coin units, serialized as a decimal integer string. */
  quantity: string;
  /** Current holding value in USD cents, serialized as a decimal integer string. */
  value: string;
  Stock: IStock | null;
}

export interface IWallet {
  /** USD cash balance in cents. */
  balance: number;
  Holding: IWalletHolding[];
}

export interface IWalletResponse {
  message: string;
  wallet: IWallet;
}

export type DepositPayload =
  | { type: "USD"; amount: number }
  | { type: "COIN"; symbol: string; quantity: string };
