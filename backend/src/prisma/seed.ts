import { db, Stock } from "./db";

// price is an Int column, so values are stored in cents (e.g. 6500000 = $65,000.00).
const stocks = [
  { symbol: "BTC", name: "Bitcoin", price: 6500000 },
  { symbol: "ETH", name: "Ethereum", price: 350000 },
  { symbol: "USDT", name: "Tether", price: 100 },
  { symbol: "BNB", name: "BNB", price: 60000 },
  { symbol: "SOL", name: "Solana", price: 15000 },
  { symbol: "XRP", name: "XRP", price: 60 },
  { symbol: "ADA", name: "Cardano", price: 45 },
  { symbol: "DOGE", name: "Dogecoin", price: 15 },
].map((coin) => ({
  ...coin,
  icon: `https://assets.coincap.io/assets/icons/${coin.symbol.toLowerCase()}@2x.png`,
}));

async function seed() {
  let created = 0;
  for (const stock of stocks) {
    const existing = await Stock.where({ symbol: stock.symbol }).first();
    if (existing) continue;
    await Stock.create(stock);
    created++;
  }
  console.log(`Seeded ${created} new stocks (${stocks.length - created} already existed).`);
}

seed()
  .catch((err) => {
    console.error("Seeding failed:", err);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
