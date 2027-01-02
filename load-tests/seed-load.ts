/**
 * Bulk-inserts realistic historical FILLED orders & taker fills for load testing.
 * Keeps existing resting pending orders untouched so the order book UI stays clean.
 *
 * Run on EC2 inside backend/ (so .env & NODE_EXTRA_CA_CERTS apply):
 *   NODE_EXTRA_CA_CERTS=/home/ubuntu/CEX/backend/global-bundle.pem \
 *     bun run /home/ubuntu/CEX/load-tests/seed-load.ts 50000 SOL
 */
import "dotenv/config";
import pg from "pg";
import fs from "node:fs";

const count = Math.max(100, Math.min(200_000, Number(process.argv[2] ?? 50_000)));
const symbol = (process.argv[3] ?? "SOL").trim().toUpperCase();

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: fs.existsSync("./global-bundle.pem")
    ? { ca: fs.readFileSync("./global-bundle.pem", "utf8"), rejectUnauthorized: true }
    : undefined,
});

async function main() {
  const client = await pool.connect();
  try {
    const beforeOrders = await client.query('SELECT COUNT(*)::int AS c FROM "Order"');
    const beforeFills = await client.query('SELECT COUNT(*)::int AS c FROM "OrderFill"');
    console.log(`Before: Orders=${beforeOrders.rows[0].c}, OrderFills=${beforeFills.rows[0].c}`);

    const stockRes = await client.query(
      'SELECT id, price, decimals FROM "Stock" WHERE symbol = $1',
      [symbol],
    );
    if (stockRes.rowCount === 0) throw new Error(`Stock ${symbol} not found`);
    const stock = stockRes.rows[0];

    const mmRes = await client.query(
      `SELECT u.id AS user_id, h.id AS holding_id
       FROM "User" u
       JOIN "Wallet" w ON w."userId" = u.id
       JOIN "Holding" h ON h."walletId" = w.id AND h."stockId" = $1
       WHERE u.email = 'mm-buyer@platform.internal'`,
      [stock.id],
    );
    if (mmRes.rowCount === 0) {
      throw new Error("mm-buyer@platform.internal holding not found. Run backend seed first.");
    }
    const { user_id: userId, holding_id: holdingId } = mmRes.rows[0];

    console.log(`Inserting ${count} filled ${symbol} orders + ${count} taker fills...`);
    await client.query("BEGIN");

    const qty = (10n ** BigInt(stock.decimals)).toString(); // 1 whole coin
    await client.query(
      `
      WITH inserted_orders AS (
        INSERT INTO "Order" (
          "type", "side", "price", "quantity", "filledQuantity",
          "status", "userId", "stockId", "holdingId", "createdAt", "updatedAt"
        )
        SELECT
          'market',
          CASE WHEN g % 2 = 0 THEN 'buy' ELSE 'sell' END,
          GREATEST(1, $1::bigint + ((g % 401) - 200)),
          $2::numeric,
          $2::numeric,
          'filled',
          $3::int,
          $4::int,
          $5::int,
          NOW() - ((g::float / $6::float) * INTERVAL '30 days'),
          NOW() - ((g::float / $6::float) * INTERVAL '30 days')
        FROM generate_series(1, $6::int) AS g
        RETURNING id, price, quantity, "createdAt"
      )
      INSERT INTO "OrderFill" (
        "orderId", "price", "quantity", "fee", "feeAsset", "role", "createdAt", "updatedAt"
      )
      SELECT
        id,
        price,
        quantity,
        DIV(quantity * 10 + 9999, 10000),
        $7::text,
        'taker',
        "createdAt",
        "createdAt"
      FROM inserted_orders
      `,
      [stock.price, qty, userId, stock.id, holdingId, count, symbol],
    );

    await client.query("COMMIT");

    const afterOrders = await client.query('SELECT COUNT(*)::int AS c FROM "Order"');
    const afterFills = await client.query('SELECT COUNT(*)::int AS c FROM "OrderFill"');
    console.log(`After:  Orders=${afterOrders.rows[0].c}, OrderFills=${afterFills.rows[0].c}`);
    console.log("Done!");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error("seed-load failed:", err);
  process.exit(1);
});
