# Buy Market Order — Test Cases

Target endpoint: `POST /api/orders` (`type: "MARKET"`, `side: "BUY"`)  
Implementation: [order.controller.ts](../backend/src/controller/order.controller.ts), [order.schema.ts](../backend/src/schema/order.schema.ts)  
Target spec: [trade-api.md](../docs/trade-api.md)  
Executable runner: [buy-market-order.test.ts](./buy-market-order.test.ts)

> **Setup note:** Because `sellLimitOrder` is not implemented yet, the runner seeds resting sell limit orders (with matching locked holdings) directly in PostgreSQL via Prisma, calls the live HTTP endpoint `POST /api/orders`, verifies both HTTP responses and exact DB state, and deletes every test user/wallet/holding/order/fill it creates.

---

## 1. Authentication & Input Validation

| ID | Priority | Case | Expected |
|---|---|---|---|
| `BMO-AUTH-01` | P0 | `POST /api/orders` with no cookie | `401` |
| `BMO-AUTH-02` | P0 | `POST /api/orders` with invalid/forged cookie | `401` |
| `BMO-VAL-01a` | P0 | Missing `quantity` | `400` |
| `BMO-VAL-01b` | P0 | Zero `quantity` (`"0"`) | `400` |
| `BMO-VAL-01c` | P0 | Negative `quantity` (`"-100"`) | `400` |
| `BMO-VAL-01d` | P0 | Decimal string `quantity` (`"1.5"`) | `400` |
| `BMO-VAL-01e` | P0 | Number `quantity` (`100000000`) instead of string | `400` |
| `BMO-VAL-01f` | P0 | Overlong `quantity` (31 digits) | `400` |
| `BMO-VAL-02` | P0 | Empty/whitespace `symbol` (`"   "`) | `400` |
| `BMO-VAL-03` | P0 | Unknown `symbol` (`"SCAM"`) | `404` |
| `BMO-VAL-04` | P1 | Lowercase & padded `symbol` (`" sol "`) and padded `quantity` (`" 100000000 "`) | Normalized & accepted (`201`) |
| `BMO-VAL-05` | P1 | Spec contract check: lowercase `side: "buy"`, `type: "market"` (per `docs/trade-api.md`) | Currently expected to fail `400` because `order.schema.ts` requires uppercase `"BUY"`/`"MARKET"` |
| `BMO-VAL-06` | P0 | Tampering fields (`userId`, `price`, `status`, `filledQuantity`, `makerFee: 0`, `takerFee: 0`, `feeBps: 0`) | Ignored — order belongs to authenticated user, `price: null`, full `8 bps`/`10 bps` fees charged |

---

## 2. Core Happy Path, Matching Priority & Exact Arithmetic

| ID | Priority | Case | Expected |
|---|---|---|---|
| `BMO-CORE-01` | P0 | Exact single fill (`1.00000000` @ `6000` cents) | `201`; buyer `Order` `filled`, `price: null`; seller `Order` `filled`; buyer USD `-6000`, coin `+99_900_000` (`10 bps` taker fee `100_000`); seller USD `+5995` (`8 bps` maker fee `5`), `lockedQuantity: 0`; 1 `taker` + 1 `maker` `OrderFill` |
| `BMO-CORE-02` | P0 | Fresh buyer with **no** existing `Wallet` or `Holding` row | `Wallet` & `Holding` created cleanly inside tx; wait — buyer needs USD balance, so test verifies buyer with `Wallet` (USD deposited) and **no** existing `Holding` row, plus separate check on brand-new user with no `Wallet` row returning `400` cleanly (not `500`) |
| `BMO-CORE-03` | P0 | Partial fill of resting maker order (maker `1.0`, buyer `0.3`) | Buyer `filled`; maker `partially_filled` (`filledQuantity = 0.3e8`); maker `lockedQuantity = 0.7e8` (available unchanged) |
| `BMO-CORE-04` | P0 | Price-time (FIFO) multi-level sweep: asks `$62`, `$58`, `$60 (old)`, `$60 (new)` (`0.5`, `0.5`, `0.5`, `0.5`); buy `1.5` | Matches `$58` → `$60 (old)` → `$60 (new)`; `$62` untouched; exact 3 fills in order |
| `BMO-CORE-05` | P0 | Sweep ignores `filled`, `cancelled`, and `buy` orders; matches `partially_filled` + `pending` | Only remaining qty of `partially_filled` ask and `pending` ask are filled |
| `BMO-CORE-06` | P0 | Cross-symbol isolation (`ETH` ask must NOT fill `SOL` buy) | `400 "Insufficient liquidity in order book!"`; `ETH` ask untouched |
| `BMO-CORE-07` | P0 | Exact boundary balance (`balance === costCents`) | `201`; buyer `balance = 0` |
| `BMO-CORE-08` | P0 | 1 cent short (`balance === costCents - 1`) | `400 "Insufficient balance!"`; full rollback |
| `BMO-CORE-09` | P0 | Multiple asks owned by the **same seller** swept in one market buy | Both asks filled, seller receives cumulative net USD payout, seller's `lockedQuantity` decremented for both |

---

## 3. Rollback Integrity, Edge Cases & Adversarial Checks

| ID | Priority | Case | Expected |
|---|---|---|---|
| `BMO-EDGE-01` | P0 | Empty order book | `400 "Insufficient liquidity in order book!"`; zero `Order`/`OrderFill` rows committed |
| `BMO-EDGE-02` | P0 | Partial liquidity (`0.5` resting, buy `1.0`) | `400`; FULL rollback — resting ask stays `pending`, `filledQuantity = 0`, seller & buyer balances/holdings unchanged |
| `BMO-EDGE-03` | P0 | Self-trade only (buyer's own ask is the only liquidity) | `400`; never matches self |
| `BMO-EDGE-04` | P0 | Self-trade skipped when another maker has a higher ask (`own $50`, `other $60`) | Skips own `$50` ask and fills other user's `$60` ask |
| `BMO-EDGE-05` | P0 | Mid-sweep rollback (ask1 `$25` succeeds, ask2 `$50` fails balance on `$40` wallet) | `400`; FULL rollback — ask1 stays `pending`, seller1 gets `$0`, buyer keeps `$40` |
| `BMO-EDGE-06` | P0 | Ceil rounding on maker fee (`payout = 100` cents, `8 bps = 0.08c`) | Maker fee rounds **UP to `1` cent** (seller nets `99` cents) |
| `BMO-EDGE-07` | P0 | Dust rounding (`1` smallest unit @ `59` cents, `decimals = 8`) | Buyer cost rounds **UP** (`1` cent), seller payout rounds **DOWN** (`0` cents), taker fee rounds **UP** (`1` unit → buyer nets `0` coin); no negative balances |
| `BMO-EDGE-08` | P0 | Fee conservation / platform fee account (per `docs/trade-api.md`) | Total USD/coin deducted as fees should equal platform fee wallet balance (flags missing fee-crediting logic) |
| `BMO-EDGE-09` | P0 | Corrupt/unexpected resting `sell` order with `price = NULL` or `type = "market"` | Should be ignored by query (`type = 'limit'` + `price IS NOT NULL`), never cause a `500` crash |

---

## 4. Concurrency & Race Conditions

| ID | Priority | Case | Expected |
|---|---|---|---|
| `BMO-RACE-01` | P0 | Two buyers simultaneously market-buy `1.0` when only `1.0` is resting | Exactly **1** returns `201`, **1** returns `400`; total filled = `1.0` (never `2.0`) |
| `BMO-RACE-02` | P0 | One buyer (`$80`) fires 2 parallel market buys of `1.0` against two `1.0 @ $60` asks | Exactly **1** returns `201`, **1** returns `400`; buyer balance = `$20` (never negative) |
| `BMO-RACE-03` | P1 | Mutual cross-stock buys (A buys B's `ETH` ask while B buys A's `SOL` ask concurrently) | Both succeed `201` with zero deadlocks (`40P01`) |
