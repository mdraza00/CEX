# Trade & Order Book API Contract

All routes sit under `/api`. **Auth = cookie (`authenticate` middleware).** Never accept `userId`, `price` (for Market orders), `status`, `filledQuantity`, or **fee rates** from the client.

**Units (same as [wallet-api.md](./wallet-api.md)):**
- USD / prices: **integer cents** (`Int`, e.g. `5915` = `$59.15`)
- Coin quantities: **string in smallest units** (`BigInt(storage: numeric)`, `1`–`30` digits, `> 0`)

---

## 0. Maker, Taker & Commission Fees

| Role | Definition | Fee Rate |
|---|---|---|
| **Maker** | Order **already resting** in the book when matched (adds liquidity) | **`8 bps` (`0.08%`)** |
| **Taker** | Incoming order that **matches immediately** (removes liquidity) | **`10 bps` (`0.10%`)** |

> **One order can be both.** If Bob places Limit Buy `2 SOL @ $60` and Alice only has `0.5 SOL @ $60` resting: Bob is the **Taker** (`10 bps`) on `0.5 SOL`, and becomes the **Maker** (`8 bps`) when his leftover `1.5 SOL` fills later. Store roles & fees on **`Trade` (fill)**, never on `Order`.

**Fee rules:**
- Use integer **basis points** (`1 bps = 1 / 10_000`, never floats).
- **Always round fees UP (ceil):**
  ```ts
  const fee = (receivedAmount * BigInt(feeBps) + 9_999n) / 10_000n;
  ```
- **Deduct from the asset *received*:**
  - **Buyer** receives **coin** → fee deducted in **coin** (so no extra USD needs to be locked beyond `price × quantity`).
  - **Seller** receives **USD** → fee deducted in **USD**.
- **Credit every fee to a Platform Fee account** (`User` / `Wallet` flagged as system account, e.g. `email = "fees@platform.internal"`) so money is never destroyed.

**Worked example:** Alice rests Limit Sell `1 SOL @ $80` (`100_000_000` units, `8000` cents). Bob places Limit Buy `1 SOL @ $85`.
- Trade executes at **Alice's (Maker's) price: `$80` (`8000` cents)**. Bob gets `$5` price improvement refunded.
- Alice receives USD: `8000 - ceil(8000 * 8 / 10000) = 8000 - 7 = 7993` cents (`$79.93`). Platform gets **`7` cents**.
- Bob receives SOL: `100_000_000 - ceil(100_000_000 * 10 / 10000) = 99_900_000` (`0.999 SOL`). Platform gets **`100_000` (`0.001 SOL`)**.

---

## 1. Schema additions needed

- **`Wallet`:** add `lockedBalance Int @default(0)` + `@@check(sql`lockedBalance >= 0`)`
  - `balance` = **available** USD; `lockedBalance` = USD **escrowed** in open buy orders.
- **`Holding`:** add `lockedQuantity BigInt(storage: numeric) @default(0)` + `@@check(sql`lockedQuantity >= 0`)`
  - `quantity` = **available** coin; `lockedQuantity` = coin **escrowed** in open sell orders.
- **`Order`:** `id`, `userId`, `stockId`, `side` (`"buy" | "sell"`), `type` (`"limit" | "market"`), `price` (`Int?`, null for market), `quantity`, `filledQuantity`, `lockedAmount` (all `BigInt(storage: numeric)`), `status` (`"OPEN" | "PARTIALLY_FILLED" | "FILLED" | "CANCELLED"`), `createdAt`, `updatedAt`.
- **`Trade` (fills):** `id`, `stockId`, `buyOrderId`, `sellOrderId`, `makerOrderId`, `takerOrderId`, `buyerId`, `sellerId`, `price` (`Int` — maker's price), `quantity`, `total` (USD cents), `makerFee`, `makerFeeAsset` (`"USD" | symbol`), `takerFee`, `takerFeeAsset` (`"USD" | symbol`), `createdAt`.

*(Return `lockedBalance` in `GET /api/wallet` and `lockedQuantity` as a string in `Holding[]`.)*

---

## 2. Public Market Endpoints

### `GET /api/stocks/:symbol`
Current coin + 24h stats (`symbol` trimmed + uppercased; `404` if unknown).
```json
{
  "stock": { "id": 5, "symbol": "SOL", "name": "Solana", "icon": "...", "price": 5915, "decimals": 8 },
  "stats": { "change": -74, "changePercent": -1.24, "high24h": 6130, "low24h": 5887, "volume24h": "20684074" }
}
```

### `GET /api/stocks/:symbol/orderbook`
Open/partially filled orders **aggregated by price level** (`quantity - filledQuantity`).
- `bids`: **highest price first** (best buyer at index `0`)
- `asks`: **lowest price first** (best seller at index `0`)
```json
{
  "symbol": "SOL",
  "bids": [{ "price": 5914, "quantity": "300000000" }],
  "asks": [{ "price": 5916, "quantity": "250000000" }]
}
```

### `GET /api/stocks/:symbol/trades?limit=20`
Recent public fills (`limit` clamped to `1..100`, default `20`).
```json
{
  "trades": [
    { "id": 1, "side": "buy", "price": 5915, "quantity": "100000000", "createdAt": "..." }
  ]
}
```

### `GET /api/stocks/:symbol/candles?interval=1D` *(optional)*
OHLCV candles for `1D | 5D | 1M | 3M | 6M | 1Y | All`. Frontend keeps preview candles until built.

---

## 3. Order Endpoints (auth cookie required)

### `POST /api/orders`
Places a **Limit** or **Market** order, matches immediately, charges maker/taker fees, and locks any unfilled remainder (Limit only).

**Body (Limit):** `{ "symbol": "SOL", "side": "buy" | "sell", "type": "limit", "price": 5900, "quantity": "100000000" }`  
**Body (Market):** `{ "symbol": "SOL", "side": "buy" | "sell", "type": "market", "quantity": "100000000" }`

**Response `201`**
```json
{
  "message": "Order placed",
  "order": {
    "id": 10,
    "symbol": "SOL",
    "side": "buy",
    "type": "limit",
    "price": 5900,
    "quantity": "100000000",
    "filledQuantity": "40000000",
    "status": "PARTIALLY_FILLED",
    "createdAt": "..."
  },
  "fills": [
    {
      "id": 5,
      "role": "taker",
      "price": 5895,
      "quantity": "40000000",
      "total": "2358",
      "fee": "80000",
      "feeAsset": "SOL",
      "createdAt": "..."
    }
  ]
}
```

**Errors:** `400` bad input / insufficient available funds / empty book for market order / self-trade, `401` unauth, `404` unknown `symbol`.

### `DELETE /api/orders/:id`
Cancels an `OPEN` or `PARTIALLY_FILLED` order owned by `req.user.id` and **unlocks remaining escrowed funds**.
- Response `200`: `{ "message": "Order cancelled", "order": { "id": 10, "status": "CANCELLED", "filledQuantity": "40000000" } }`
- Errors: `400` non-integer `:id`, `401` unauth, `404` not found or not yours, `409` already `FILLED` or `CANCELLED`.

---

## 4. Private History Endpoints (auth cookie required)

### `GET /api/me/orders?status=open&symbol=&page=1&pageSize=20`
- `status=open` → `OPEN` and `PARTIALLY_FILLED`.
- `status=history` (or omitted) → all orders, newest first.
- Clamp `page >= 1`, `pageSize` to `1..100`.

### `GET /api/me/trades?symbol=&page=1&pageSize=20`
User's own fills (`buyerId = req.user.id` OR `sellerId = req.user.id`), returning their own `side`, `role` (`"maker" | "taker"`), `fee`, and `feeAsset`.
```json
{
  "trades": [
    { "id": 5, "symbol": "SOL", "side": "buy", "role": "taker", "price": 5895, "quantity": "40000000", "total": "2358", "fee": "80000", "feeAsset": "SOL", "createdAt": "..." }
  ],
  "page": 1,
  "totalPages": 1
}
```

---

## Matching Engine Rules
1. **One `db.transaction` with `.forUpdate()` row locks**, locking wallets/holdings in **ascending ID order** to avoid deadlocks.
2. **Price-time priority (FIFO):** best price first, oldest `createdAt`/`id` first.
3. **Execute at the maker's (resting) price.** Refund any price improvement to the buyer.
4. **Partial fills:** leave unfilled remainder resting with remaining funds locked.
5. **Rounding:** buyer cost **UP**, seller payout **DOWN**, maker/taker fees **UP**.
6. **Market order with insufficient liquidity:** reject `400` and roll back — never rest open.
7. **Self-trade prevention:** never match a user against their own resting order.
8. **Cancel-vs-Fill safety:** lock the order row `FOR UPDATE` so it can never both fill and refund.
9. **Zero-sum invariant:** `sum(users available + locked) + platform_fee_wallet === exact total deposited` for USD and every coin.
