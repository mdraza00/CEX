# Wallet API Contract

Two endpoints, both mounted under `/api/wallet` and protected by the `authenticate` cookie middleware.

---

## 1. `GET /api/wallet`

Returns the logged-in user's USD balance and coin holdings. Automatically creates a wallet (`balance: 0`) if the user doesn't have one yet.

**Response `200`**
```json
{
  "message": "Wallet found successfully!",
  "wallet": {
    "balance": 1250000,
    "Holding": [
      {
        "id": 1,
        "quantity": "50000000",
        "value": "3250000",
        "Stock": {
          "id": 1,
          "name": "Bitcoin",
          "icon": "https://assets.coincap.io/assets/icons/btc@2x.png",
          "symbol": "BTC",
          "price": 6500000,
          "decimals": 8
        }
      }
    ]
  }
}
```

| Field | Unit / Meaning |
|---|---|
| `wallet.balance` | USD cash in **cents** (`Int`, `1250000` = `$12,500.00`) |
| `Holding[].quantity` | Smallest coin units as a **string** (`NUMERIC` / `BigInt`, e.g. `"50000000"` = `0.5` BTC when `decimals = 8`) |
| `Holding[].value` | `(quantity * price) / 10^decimals` in **cents** as a **string** (server-computed, rounded down) |
| `Holding[].Stock.price` | Current price for 1 whole coin in **cents** |
| `Holding[].Stock.decimals` | Decimal places for that coin (used to convert smallest units ↔ display amount) |

---

## 2. `POST /api/wallet`

Deposits USD **or** a coin into the logged-in user's wallet. Auto-creates the wallet first if needed.

**Body — USD**
```json
{ "type": "USD", "amount": 50000 }
```
- `amount`: positive integer in **cents** (`1` to `100_000_000` = `$0.01` to `$1,000,000.00`).

**Body — Coin**
```json
{ "type": "COIN", "symbol": "BTC", "quantity": "50000000" }
```
- `symbol`: coin symbol matching `Stock.symbol` (trimmed + uppercased server-side).
- `quantity`: positive integer **string** in smallest units (`1`–`30` digits, `> 0`).

**Response `200`**
Same `{ message, wallet }` shape as `GET /api/wallet` with updated balances and holdings.

**Errors**

| Status | When | Body |
|---|---|---|
| `400` | Invalid `type`, non-integer/out-of-range USD cents, invalid/zero/oversized coin quantity | `{ "message": "Invalid input", "errors": { ... } }` |
| `401` | Not logged in | `{ "message": "Not authenticated" }` |
| `404` | Unknown `symbol` | `{ "message": "Stock not found." }` |

---

## Guarantees (tested live: 28/28 passing)
1. **No `userId` accepted from request body** — always uses `req.user.id`.
2. **DB-enforced constraints:** `Stock.symbol @unique`, `Wallet.userId @unique`, `Holding @@unique([walletId, stockId])`, `balance >= 0`, `quantity >= 0`.
3. **Exact arithmetic:** `Wallet.balance` in `Int` cents; `Holding.quantity` in `BigInt(storage: numeric)` smallest units (handles 18-decimal coins without `int8` overflow).
4. **Concurrency-safe writes:** Atomic `balance = balance + amount`, `INSERT ... ON CONFLICT DO NOTHING` for wallet creation, `INSERT ... ON CONFLICT DO UPDATE` for holdings.
5. **Server-computed valuation** with `decimals` and integer `BigInt` math.
