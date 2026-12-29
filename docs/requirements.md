# CEX Frontend Requirements

Status: Draft v1. Owner: product (you). Frontend and testing: Kiro.
Reference UI: Backpack Exchange (layout and behavior), simplified.

## 1. Overview

A learning-grade centralized crypto exchange. Users sign up, see crypto prices, buy and sell coins at the market price, view their portfolio and trade history, and manage a USD balance.

## 2. Conventions

- Currency: USD only. The API stores prices in cents (`18950` = $189.50). The UI divides by 100 and formats as USD.
- Assets: crypto coins only. The code calls them "stocks" (table `Stock`). The UI says "coin" or "market".
- Pair display: `{symbol}/USD` (for example `SOL/USD`).
- Theme: light (`#F2F2F2` page, `#FAFAFA` cards, `#171717` text, `#606060` secondary text).
- Platform: desktop first. Mobile layout is deferred.
- No hardcoded business data in the UI. All coins, prices and balances come from the API.

## 3. Scope

### In scope
Sign up, log in, log out, Home crypto list, Wallet (add USD and coins), Trade page (market & limit buy/sell, order book, open orders), Portfolio, History, USD balance display.

### Out of scope (for now)
- KYC and identity verification.
- Conditional and TWAP orders; Post Only and IOC options.
- Depth, Margin and Market Info tabs.
- Perps and leverage.
- Lend, Rewards, Tools, Support, Settings, notifications.
- Mobile layout.
- WebSockets (prices refresh by polling).
- Real payment gateway.

### Deferred (to be discussed)
- Deposit and withdraw flow (a placeholder screen only).

## 4. Roles

- Guest: can open `/login` and `/signup` only.
- User (authenticated): everything else.

## 5. Functional requirements

### 5.1 Authentication (built)
| ID | Requirement |
|---|---|
| FR-AUTH-01 | A guest can sign up with name, email and password. |
| FR-AUTH-02 | Name is required (max 100 characters). Email must be valid. Password is 8 to 128 characters. |
| FR-AUTH-03 | Validation runs in the browser first, then server field errors are shown under the matching input. |
| FR-AUTH-04 | A duplicate email shows "An account with this email already exists". |
| FR-AUTH-05 | A user can log in with email and password. Password is required. Wrong credentials show "Invalid email or password". |
| FR-AUTH-06 | The submit button is disabled while a request runs and shows progress text. |
| FR-AUTH-07 | Password fields have a show/hide toggle. |
| FR-AUTH-08 | The session is restored on page load through `/auth/me`. The app shows nothing until that check ends. |
| FR-AUTH-09 | Logged-out visitors to a protected route go to `/login`, and return to the original page after logging in. |
| FR-AUTH-10 | Logged-in users who open `/login` or `/signup` are redirected away. |
| FR-AUTH-11 | A user can log out. The session ends and the user goes to `/login`. |

### 5.2 App shell
| ID | Requirement |
|---|---|
| FR-SHELL-01 | Authenticated pages share a left sidebar with Home, Trade, Portfolio and History. The active item is highlighted. |
| FR-SHELL-02 | A top bar has a search box, Deposit, Withdraw and an avatar menu. |
| FR-SHELL-03 | Search filters coins by name or symbol and opens the selected coin's Trade page. |
| FR-SHELL-04 | The avatar menu shows the user's name and email, a link to History, and Log out. |
| FR-SHELL-05 | Deposit and Withdraw open the Balance screen (placeholder until the flow is decided). |

### 5.3 Home
| ID | Requirement |
|---|---|
| FR-HOME-01 | A "Crypto" card lists every coin returned by `GET /stocks` with icon, name, `{symbol}/USD` and price. |
| FR-HOME-02 | While loading, the card shows 5 skeleton rows. |
| FR-HOME-03 | On failure it shows "Could not load prices" and a Retry button. |
| FR-HOME-04 | With no coins it shows "No coins available". |
| FR-HOME-05 | Rows show a pointer cursor and a light hover background with a smooth transition. |
| FR-HOME-06 | Clicking a row opens `/trade/:symbol`. "Trade crypto" opens the Trade page for the first coin. |

### 5.4 Trade (`/trade/:symbol`)
| ID | Requirement |
|---|---|
| FR-TRADE-01 | The header shows the coin, current price, 24h change (value and percent), 24h high, 24h low and 24h volume (USD). |
| FR-TRADE-02 | A candlestick chart with a volume histogram shows price history. Timeframe buttons: 1D, 5D, 1M, 3M, 6M, 1Y, All. |
| FR-TRADE-03 | The Buy/Sell panel has a Buy/Sell toggle, a Limit/Market toggle, an editable price input (Limit only), a quantity input, a 0 to 100% slider and a read-only Order Value (quantity x price). |
| FR-TRADE-04 | The panel shows the user's available USD balance (buy) or coin holding (sell). |
| FR-TRADE-05 | The slider sets quantity to a percentage of the maximum the user can buy or sell at the selected order price. |
| FR-TRADE-06 | The submit button is disabled when price/quantity is 0, invalid, or exceeds the available balance (buy) or holding (sell). A message explains why. |
| FR-TRADE-07 | Market orders execute immediately against the book/price; Limit orders rest in the order book and lock required funds until filled or cancelled. |
| FR-TRADE-08 | After a successful order the panel resets, balance and holdings update, and a success message appears. A failed order shows the server message. |
| FR-TRADE-09 | The price and header refresh every 5 seconds. |
| FR-TRADE-10 | An unknown symbol shows a "Market not found" state with a link back to Home. |
| FR-TRADE-11 | Bottom tabs: Balances (available and locked USD/coin holdings), Open Orders, Fill History and Order History, each with an empty state. |

### 5.5 Portfolio
| ID | Requirement |
|---|---|
| FR-PORT-01 | Shows the USD balance, a list of holdings (coin, quantity, current value) and total equity (balance + holdings value). |
| FR-PORT-02 | An "Add more" button opens the Balance screen. |
| FR-PORT-03 | A holding row opens that coin's Trade page. |
| FR-PORT-04 | Loading, error and empty states are shown. |

### 5.6 History
| ID | Requirement |
|---|---|
| FR-HIST-01 | Shows the user's name and a list of their trades: side, coin, quantity, price per coin, total and date. |
| FR-HIST-02 | Buys are green and sells are red. |
| FR-HIST-03 | Prev and Next buttons page through the list. Prev is disabled on the first page and Next on the last. |
| FR-HIST-04 | Loading, error and empty ("No trades yet") states are shown. |

### 5.7 Balance (placeholder)
| ID | Requirement |
|---|---|
| FR-BAL-01 | A Balance screen exists and shows the current USD balance. The deposit and withdraw flow is decided later. |

## 6. Non-functional requirements
- Every API call shows loading, success and error states.
- Forms are keyboard accessible, inputs have labels, errors use `role="alert"`.
- All requests send cookies (`withCredentials`). The auth cookie is `httpOnly`.
- No secrets in the frontend bundle. Only `BUN_*` variables are inlined.
- The app typechecks cleanly before every commit.

## 7. Backend API contract
Frontend work uses these shapes. The backend owner builds them. Items marked (exists) are already implemented.

| Endpoint | Auth | Response |
|---|---|---|
| `POST /auth/signup`, `POST /auth/login` (exists) | public | `{ user }` |
| `POST /auth/logout` (exists) | cookie | 204 |
| `GET /auth/me` (exists) | cookie | `{ user }` |
| `GET /stocks` (exists) | public | `{ message, stocks: [{ id, icon, name, symbol, price }] }` |
| `GET /stocks/:symbol` | public | `{ stock, stats: { change, changePercent, high24h, low24h, volume24h } }` |
| `GET /stocks/:symbol/candles?interval=` | public | `{ candles: [{ time, open, high, low, close, volume }] }` |
| `GET /me/balance` | cookie | `{ balance }` (cents) |
| `GET /me/holdings` | cookie | `{ holdings: [{ symbol, name, icon, quantity, value }] }` |
| `POST /orders` | cookie | body `{ symbol, side: "buy"\|"sell", quantity }`; returns `{ order }` or 400 with `{ message }` |
| `GET /me/trades?page=&pageSize=` | cookie | `{ trades: [{ id, side, symbol, quantity, price, total, createdAt }], page, totalPages }` |

Open API questions: quantity precision (integer or decimal), the rule for 24h stats, and the deposit and withdraw endpoints.

## 8. Build order
1. App shell and routing.
2. Home card links.
3. Trade page header and Buy/Sell panel.
4. Trade page chart.
5. Bottom tabs.
6. Portfolio.
7. History.
8. Balance placeholder.

Each step ends with a typecheck and a review before the next.

## 9. Test plan
- One test-case file per screen in `docs/test-cases/` with ID, priority, preconditions, steps and expected result, each linked to the requirement IDs above.
- Coverage: positive, negative and boundary inputs; loading, empty and error states; route guards; hover and disabled states.
- Execution: automated runs with Playwright on a local, visible browser, using throwaway accounts. Results are recorded in each file.

## 10. Open items
- Deposit and withdraw flow and any limits.
- Quantity precision for coins (whole numbers vs decimals).
- How the backend produces 24h stats and candles.
- Fees on trades: Maker `8 bps` (`0.08%`), Taker `10 bps` (`0.10%`), deducted from the asset received (rounded up) and credited to a platform fee account.
- Known auth differences to confirm: the frontend does not lowercase email (the backend does), and the signup page hides the general error when an email field error exists while login always shows it.
