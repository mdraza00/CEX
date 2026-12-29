# Trade & Order Book — Adversarial Test Cases

Target spec: [trade-api.md](../docs/trade-api.md).  
Executable runner: [trade.test.ts](./trade.test.ts).

---

## 1. Auth, IDOR & Input Validation

| ID | Priority | Case | Expected |
|---|---|---|---|
| `ORD-AUTH-01` | P0 | `POST /api/orders` without cookie | `401` |
| `ORD-AUTH-02` | P0 | `DELETE /api/orders/:id` without cookie | `401` |
| `ORD-AUTH-03` | P0 | `GET /api/me/orders` and `GET /api/me/trades` without cookie | `401` |
| `ORD-IDOR-01` | P0 | User B tries `DELETE /api/orders/:userAOrderId` | `404` (or `403`); User A's order stays `OPEN` and funds stay locked |
| `ORD-IDOR-02` | P0 | `POST /api/orders` with injected `userId`, `status: "FILLED"`, `filledQuantity: "100"` | Ignored — order belongs to `req.user.id`, computed server-side |
| `ORD-VAL-01` | P0 | Negative, zero, float, string, or missing `price` on `limit` order | `400` |
| `ORD-VAL-02` | P0 | Negative, zero, decimal string, number, >30-digit, or missing `quantity` | `400` |
| `ORD-VAL-03` | P0 | Invalid `side` (`"long"`) or `type` (`"stop"`) | `400` |
| `ORD-VAL-04` | P0 | Unknown coin symbol (`"SCAM"`) | `404` |
| `ORD-VAL-05` | P1 | Lowercase/padded symbol (`" sol "`) | Normalized to `"SOL"` (`201`) |
| `ORD-VAL-06` | P0 | Non-integer `:id` on `DELETE /api/orders/abc` or `/orders/-1` | `400` |
| `ORD-VAL-07` | P1 | Pagination clamping: `page=0`, `page=-5`, `pageSize=10000` | Safe clamping (`page >= 1`, `pageSize <= 100`), never `500` |

---

## 2. Balance Locking & Escrow Integrity

| ID | Priority | Case | Expected |
|---|---|---|---|
| `LOCK-01` | P0 | Buy 1 SOL @ `$60` with `$100` balance (no matching ask) | Order `OPEN`; `balance = 4000`, `lockedBalance = 6000` |
| `LOCK-02` | P0 | Sell 2 SOL @ `$65` with 5 SOL holding (no matching bid) | Order `OPEN`; `quantity = 3e8`, `lockedQuantity = 2e8` |
| `LOCK-03` | P0 | Buy 1 SOL @ `$60` with `$59.99` available | `400`; balance unchanged, no order created |
| `LOCK-04` | P0 | Sell `1.00000001` SOL with `1` SOL available | `400`; holding unchanged |
| `LOCK-05` | P0 | Cancel `LOCK-01` order | `200`, `CANCELLED`; `balance = 10000`, `lockedBalance = 0` |
| `LOCK-06` | P0 | Double-cancel the same order sequentially | 1st `200`, 2nd `409`; balance NOT refunded twice! |
| `LOCK-07` | P0 | Cancel a `FILLED` order | `409`; balances unchanged |

---

## 3. Order Book & Matching Engine Correctness

| ID | Priority | Case | Expected |
|---|---|---|---|
| `MATCH-01` | P0 | Exact match: A sells 1 SOL @ `$60`, B buys 1 SOL @ `$60` | Both `FILLED`; 1 trade @ `6000`; A is **maker** (`+$60 - $0.05 fee = $59.95`), B is **taker** (`+1 SOL - 0.001 SOL fee = 0.999 SOL`), locked = `0` for both |
| `MATCH-02` | P0 | **Price improvement:** A sells 1 SOL @ `$58`, B places Limit Buy 1 SOL @ `$62` | Executes at **maker's price `$58`**! B pays `$58` (`$4` stays available) and receives `0.999 SOL` (`0.001` taker fee); A receives `$57.95` (`$0.05` maker fee rounded up!) |
| `MATCH-03` | P0 | **Price-time priority (price):** Asks at `$62`, `$58`, `$60`; B buys 1 SOL @ `$65` | Matches **`$58`** first (not `$60` or `$62`) |
| `MATCH-04` | P0 | **Price-time priority (FIFO):** A1 sells 1 SOL @ `$60` first, then A2 sells 1 SOL @ `$60`; B buys 1 SOL @ `$60` | **A1** fills first; A2 remains `OPEN` |
| `MATCH-05` | P0 | **Partial fill (taker bigger):** A sells 0.4 SOL @ `$60`, B buys 1.0 SOL @ `$60` | A `FILLED`, B `PARTIALLY_FILLED` (`filled = 0.4`), book shows `0.6 SOL` bid @ `$60`, B still has `0.6 × $60 = $36` locked |
| `MATCH-06` | P0 | **Partial fill (maker bigger):** A sells 1.0 SOL @ `$60`, B buys 0.3 SOL @ `$60` | B `FILLED`, A `PARTIALLY_FILLED` (`filled = 0.3`), book shows `0.7 SOL` ask @ `$60`, A still has `0.7 SOL` locked |
| `MATCH-07` | P0 | **Multi-level sweep:** Asks of 0.5 @ `$58` and 0.5 @ `$60`; B places Market Buy 1.0 SOL | 2 fills (`0.5 @ $58`, `0.5 @ $60`); total cost = `$59` |
| `MATCH-08` | P0 | **Cancel partially filled order:** Cancel B from `MATCH-05` | Only remaining **`$36`** unlocks (NOT the full `$60`!) |
| `MATCH-09` | P0 | **Market order with empty book** | `400` rollback; NO `MARKET` order stuck in DB or book |
| `MATCH-10` | P0 | **Market order exceeding book liquidity** | `400` rollback (all-or-nothing), OR fills available liquidity and returns residual cancelled — NEVER rests open |
| `MATCH-11` | P0 | **Self-trade prevention:** A has open ask @ `$60`, A submits buy @ `$60` | Does NOT execute a fake trade with self (`400` or skipped cleanly) |
| `MATCH-12` | P1 | **Orderbook sorting & aggregation:** Multiple orders at same price | `bids` descending, `asks` ascending, sizes summed by price, filled/cancelled orders excluded |

---

## 4. Concurrency, Race Conditions & Money Invariants (Brutal!)

| ID | Priority | Case | Expected |
|---|---|---|---|
| `RACE-ORD-01` | P0 | **Double-spend:** User has `$1,000`, fires **5 parallel Limit Buys** of `$600` each | **Exactly 1** returns `201`, **4** fail `400`; `balance = 40000`, `lockedBalance = 60000` (never negative!) |
| `RACE-ORD-02` | P0 | **Double-sell:** User has `1 SOL`, fires **5 parallel Limit Sells** of `0.6 SOL` each | **Exactly 1** returns `201`, **4** fail `400`; `quantity = 0.4e8`, `lockedQuantity = 0.6e8` |
| `RACE-ORD-03` | P0 | **Double-cancel race:** Fire **10 parallel `DELETE /api/orders/:id`** on one open order | **Exactly 1** returns `200`, **9** return `409`; balance refunded **once only** |
| `RACE-ORD-04` | P0 | **Cancel-vs-Fill race:** User A places Ask, simultaneously A fires `DELETE` while B fires matching Buy | Either A cancelled & B rests open (`$0` traded), OR B filled & A's cancel gets `409` — **never BOTH!** |
| `RACE-ORD-05` | P0 | **Two takers vs one maker:** A sells `1 SOL @ $60`; B & C simultaneously buy `1 SOL @ $60` | Exactly one fills completely (`1 SOL` total traded, never `2 SOL`!) |
| `INV-01` | P0 | **Zero-sum conservation law** across all users + platform fee account | `sum(users available + locked) + platform fee wallet` equals exact total USD and coins deposited |
| `INV-02` | P0 | **Dust/rounding exploit:** 100 tiny sells of `1` smallest unit (`0.00000001 SOL` @ `$59`) | Seller never gains free cents; buyer never pays less than cost |
| `INV-03` | P1 | **No deadlocks** when User A buys User B's ask AND User B buys User A's ask concurrently | Both settle cleanly (no Postgres `40P01` deadlock 500s!) |

---

## 5. Maker / Taker Commission Fees

| ID | Priority | Case | Expected |
|---|---|---|---|
| `FEE-01` | P0 | A rests Limit Sell `1 XRP @ $80`; B crosses with Limit Buy `1 XRP @ $85` | A is `maker` (`fee: "7"`, `feeAsset: "USD"` → nets `7993` cents); B is `taker` (`fee: "100000"`, `feeAsset: "XRP"` → nets `99900000`) |
| `FEE-02` | P0 | **Dual-role order:** A rests `0.5 SOL @ $60`; B places Limit Buy `2 SOL @ $60`; C later sells `1.5 SOL @ $60` | B's 1st fill (`0.5 SOL`) has `role: "taker"` (`10 bps`); B's 2nd fill (`1.5 SOL`) has `role: "maker"` (`8 bps`) |
| `FEE-03` | P0 | **Ceil rounding on tiny trade:** Seller receives `100` cents (`$1.00`) as maker (`8 bps` = `0.08` cent) | Fee rounds **UP to `1` cent** (never `0`!) — seller nets `99` cents |
| `FEE-04` | P0 | **Platform fee wallet credit:** Sum fees from `Trade` table vs platform fee account | Platform fee wallet balance/holdings match exact sum of all `makerFee` + `takerFee` |
| `FEE-05` | P0 | **Fee tampering:** `POST /api/orders` with `{ makerFee: 0, takerFee: 0, feeBps: 0 }` | Client fields ignored — server still charges `8 bps` / `10 bps` |
