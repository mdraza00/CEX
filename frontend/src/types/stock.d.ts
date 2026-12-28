export interface IStock {
  id: number;
  icon: string;
  name: string;
  symbol: string;
  /** Price in cents (USD) per whole coin. */
  price: number;
  /** Number of decimal places for smallest coin units. */
  decimals: number;
}
