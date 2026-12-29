import type { IStock } from "./stock";

export interface IWalletHolding {
  id: number;
  /** Quantity in smallest coin units, serialized as a decimal integer string. */
  quantity: string;
  /** Locked coin quantity in open sell orders, serialized as a decimal integer string. */
  lockedQuantity: string;
  /** Current holding value in USD cents, serialized as a decimal integer string. */
  value: string;
  /** Current locked holding value in USD cents, serialized as a decimal integer string. */
  lockedValue: string;
  Stock: IStock | null;
}

export interface IWallet {
  /** Available USD cash balance in cents. */
  balance: number;
  /** Locked USD balance escrowed in open limit buy orders (cents). */
  lockedBalance: number;
  Holding: IWalletHolding[];
}

export interface IWalletResponse {
  message: string;
  wallet: IWallet;
}

export type DepositPayload =
  | { type: "USD"; amount: number }
  | { type: "COIN"; symbol: string; quantity: string };
