export interface IStock {
  id: number;
  icon: string;
  name: string;
  symbol: string;
  /** Price in cents (USD). */
  price: number;
}
