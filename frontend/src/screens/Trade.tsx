import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { CheckCircle2, ChevronDown } from "lucide-react";
import {
  ApiRequestError,
  meApi,
  ordersApi,
  stocksApi,
  walletApi,
} from "@/api";
import {
  BackpackLogo,
  ErrorIcon,
  OrderBook,
  TradeChart,
  type ChartTimeframe,
} from "@/components";
import {
  decimalToSmallestUnits,
  dollarsToCents,
  estimateCoinValueCents,
  formatCents,
  formatSmallestUnits,
} from "@/lib/units";
import { useAuthStore } from "@/store";
import type {
  ICandleResponseItem,
  IMyOrderItem,
  IMyTradeItem,
  IOrderBookLevel,
  IPublicTrade,
  IStock,
  IStockStats,
  IWallet,
} from "@/types";

type OrderMode = "limit" | "market";
type BottomTab = "balances" | "open_orders" | "fills" | "orders";

const SLIDER_MARKS = [0, 25, 50, 75, 100];

function CoinAvatar({
  symbol,
  icon,
  size = "md",
}: {
  symbol: string;
  icon: string;
  size?: "sm" | "md";
}) {
  const [broken, setBroken] = useState(false);
  const cls = size === "sm" ? "h-5 w-5 text-[9px]" : "h-8 w-8 text-xs";

  if (broken) {
    return (
      <div
        className={`flex shrink-0 items-center justify-center rounded-full bg-[#e5e5e5] font-semibold text-[#171717] ${cls}`}
      >
        {symbol.slice(0, 3)}
      </div>
    );
  }

  return (
    <img
      src={icon}
      alt=""
      onError={() => setBroken(true)}
      className={`shrink-0 rounded-full bg-[#f2f2f2] object-cover ${cls}`}
    />
  );
}

function smallestUnitsToInput(raw: bigint, decimals: number): string {
  const clean = raw.toString().padStart(decimals + 1, "0");
  const splitAt = clean.length - decimals;
  const intPart = clean.slice(0, splitAt);
  if (decimals === 0) return intPart;
  const fracPart = clean.slice(splitAt).replace(/0+$/, "");
  return fracPart ? `${intPart}.${fracPart}` : intPart;
}

function centsToInput(cents: number): string {
  const dollars = Math.floor(cents / 100);
  const rem = String(cents % 100).padStart(2, "0");
  return `${dollars}.${rem}`;
}

function statusBadgeClass(status: string): string {
  switch (status) {
    case "filled":
      return "bg-emerald-100 text-emerald-800";
    case "partially_filled":
      return "bg-amber-100 text-amber-800";
    case "cancelled":
      return "bg-neutral-200 text-neutral-600";
    default:
      return "bg-blue-100 text-blue-800";
  }
}

export function Trade() {
  const { symbol: rawSymbol } = useParams<{ symbol: string }>();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);

  const [stocks, setStocks] = useState<IStock[]>([]);
  const [wallet, setWallet] = useState<IWallet | null>(null);
  const [stats, setStats] = useState<IStockStats | null>(null);
  const [bids, setBids] = useState<IOrderBookLevel[]>([]);
  const [asks, setAsks] = useState<IOrderBookLevel[]>([]);
  const [publicTrades, setPublicTrades] = useState<IPublicTrade[]>([]);
  const [liveCandles, setLiveCandles] = useState<ICandleResponseItem[]>([]);
  const [openOrders, setOpenOrders] = useState<IMyOrderItem[]>([]);
  const [orderHistory, setOrderHistory] = useState<IMyOrderItem[]>([]);
  const [fillHistory, setFillHistory] = useState<IMyTradeItem[]>([]);

  const [loadStatus, setLoadStatus] = useState<"loading" | "error" | "ready">("loading");
  const [loadError, setLoadError] = useState("Could not load market data");

  const [timeframe, setTimeframe] = useState<ChartTimeframe>("1D");
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [orderType, setOrderType] = useState<OrderMode>("limit");
  const [priceInput, setPriceInput] = useState("");
  const [quantityInput, setQuantityInput] = useState("");
  const [sliderPct, setSliderPct] = useState(0);
  const [bottomTab, setBottomTab] = useState<BottomTab>("balances");

  const [submitting, setSubmitting] = useState(false);
  const [cancellingId, setCancellingId] = useState<number | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);

  const activeSymbol = (rawSymbol ?? stocks[0]?.symbol ?? "SOL").toUpperCase();

  const refreshMarketAndAccount = useCallback(
    async (symbolToLoad: string) => {
      const [walletRes, detailRes, bookRes, tradesRes, candlesRes, openRes, allOrdersRes, myTradesRes] =
        await Promise.all([
          walletApi.get(),
          stocksApi.detail(symbolToLoad).catch(() => null),
          stocksApi.orderbook(symbolToLoad).catch(() => ({ symbol: symbolToLoad, bids: [], asks: [] })),
          stocksApi.trades(symbolToLoad, 20).catch(() => ({ trades: [] })),
          stocksApi.candles(symbolToLoad, timeframe).catch(() => ({ candles: [] })),
          meApi.orders({ status: "open", symbol: symbolToLoad, pageSize: 50 }),
          meApi.orders({ status: "history", symbol: symbolToLoad, pageSize: 50 }),
          meApi.trades({ symbol: symbolToLoad, pageSize: 50 }),
        ]);

      setWallet(walletRes.wallet);
      if (detailRes) {
        setStats(detailRes.stats);
        setStocks((prev) =>
          prev.map((s) => (s.symbol === detailRes.stock.symbol ? detailRes.stock : s)),
        );
      } else {
        setStats(null);
      }
      setBids(bookRes.bids);
      setAsks(bookRes.asks);
      setPublicTrades(tradesRes.trades);
      setLiveCandles(candlesRes.candles);
      setOpenOrders(openRes.orders);
      setOrderHistory(allOrdersRes.orders);
      setFillHistory(myTradesRes.trades);
    },
    [timeframe],
  );

  const loadData = useCallback(async () => {
    setLoadStatus("loading");
    setLoadError("Could not load market data");
    try {
      const stocksRes = await stocksApi.list();
      setStocks(stocksRes.stocks);
      const target = rawSymbol
        ? rawSymbol.toUpperCase()
        : (stocksRes.stocks[0]?.symbol ?? "SOL");
      const exists = stocksRes.stocks.some((s) => s.symbol.toUpperCase() === target);
      if (exists) {
        await refreshMarketAndAccount(target);
      }
      setLoadStatus("ready");
    } catch (err) {
      setLoadError(
        err instanceof ApiRequestError ? err.message : "Could not load market data",
      );
      setLoadStatus("error");
    }
  }, [rawSymbol, refreshMarketAndAccount]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Poll live price, order book, trades, and balances every 5 seconds.
  useEffect(() => {
    if (loadStatus !== "ready") return;
    const exists = stocks.some((s) => s.symbol.toUpperCase() === activeSymbol);
    if (!exists) return;
    const timer = window.setInterval(() => {
      refreshMarketAndAccount(activeSymbol).catch(() => {});
    }, 5000);
    return () => window.clearInterval(timer);
  }, [loadStatus, stocks, activeSymbol, refreshMarketAndAccount]);

  const activeCoin = useMemo(() => {
    if (!rawSymbol) return stocks[0] ?? null;
    const upper = rawSymbol.toUpperCase();
    return stocks.find((s) => s.symbol.toUpperCase() === upper) ?? null;
  }, [stocks, rawSymbol]);

  useEffect(() => {
    setQuantityInput("");
    setSliderPct(0);
    setSubmitError(null);
    setSubmitSuccess(null);
    if (activeCoin) {
      setPriceInput(centsToInput(activeCoin.price));
    }
  }, [activeCoin?.symbol]);

  const usdBalanceCents = BigInt(wallet?.balance ?? 0);
  const usdLockedCents = BigInt(wallet?.lockedBalance ?? 0);

  const activeHoldingUnits = useMemo(() => {
    if (!activeCoin || !wallet) return 0n;
    const match = wallet.Holding.find((h) => h.Stock?.symbol === activeCoin.symbol);
    return match ? BigInt(match.quantity) : 0n;
  }, [activeCoin, wallet]);

  const parsedLimitPrice = useMemo(() => {
    if (orderType !== "limit" || !priceInput.trim()) return null;
    return dollarsToCents(priceInput);
  }, [orderType, priceInput]);

  const effectivePriceCents = useMemo(() => {
    if (!activeCoin) return 0;
    if (orderType === "market") {
      if (side === "buy" && asks[0]) return Number(asks[0].price);
      if (side === "sell" && bids[0]) return Number(bids[0].price);
      return activeCoin.price;
    }
    return parsedLimitPrice?.ok ? parsedLimitPrice.value : 0;
  }, [activeCoin, orderType, side, asks, bids, parsedLimitPrice]);

  const maxUnits = useMemo(() => {
    if (!activeCoin) return 0n;
    if (side === "sell") return activeHoldingUnits;
    if (effectivePriceCents <= 0) return 0n;
    return (usdBalanceCents * 10n ** BigInt(activeCoin.decimals)) / BigInt(effectivePriceCents);
  }, [activeCoin, side, activeHoldingUnits, usdBalanceCents, effectivePriceCents]);

  const parsedQty = useMemo(() => {
    if (!activeCoin || !quantityInput.trim()) return null;
    return decimalToSmallestUnits(quantityInput, activeCoin.decimals);
  }, [activeCoin, quantityInput]);

  const orderValueCents = useMemo(() => {
    if (!activeCoin || !parsedQty || !parsedQty.ok || effectivePriceCents <= 0) {
      return 0n;
    }
    return estimateCoinValueCents(
      parsedQty.value,
      effectivePriceCents,
      activeCoin.decimals,
    );
  }, [activeCoin, parsedQty, effectivePriceCents]);

  const validationError = useMemo(() => {
    if (!activeCoin) return null;
    if (orderType === "limit" && priceInput.trim()) {
      if (parsedLimitPrice && !parsedLimitPrice.ok) return parsedLimitPrice.error;
    }
    if (!quantityInput.trim()) return null;
    if (orderType === "limit" && !priceInput.trim()) {
      return "Enter a limit price.";
    }
    if (parsedQty && !parsedQty.ok) return parsedQty.error;
    if (!parsedQty) return null;

    const units = BigInt(parsedQty.value);
    if (side === "buy" && orderValueCents > usdBalanceCents) {
      return `Insufficient USD balance (${formatCents(usdBalanceCents)} available).`;
    }
    if (side === "sell" && units > activeHoldingUnits) {
      return `Insufficient ${activeCoin.symbol} holding (${formatSmallestUnits(activeHoldingUnits.toString(), activeCoin.decimals)} available).`;
    }
    return null;
  }, [
    activeCoin,
    orderType,
    priceInput,
    parsedLimitPrice,
    quantityInput,
    parsedQty,
    side,
    orderValueCents,
    usdBalanceCents,
    activeHoldingUnits,
  ]);

  const canSubmit = Boolean(
    !submitting &&
      activeCoin &&
      effectivePriceCents > 0 &&
      parsedQty?.ok &&
      !validationError &&
      BigInt(parsedQty.value) > 0n,
  );

  if (!user) return null;

  function handleSideChange(nextSide: "buy" | "sell") {
    setSide(nextSide);
    setQuantityInput("");
    setSliderPct(0);
    setSubmitError(null);
    setSubmitSuccess(null);
  }

  function handleOrderTypeChange(nextType: OrderMode) {
    setOrderType(nextType);
    setSliderPct(0);
    setSubmitError(null);
    setSubmitSuccess(null);
    if (nextType === "limit" && activeCoin && !priceInput.trim()) {
      setPriceInput(centsToInput(activeCoin.price));
    }
  }

  function handleSelectBookPrice(priceCents: number) {
    setOrderType("limit");
    setPriceInput(centsToInput(priceCents));
    setSliderPct(0);
    setSubmitError(null);
    setSubmitSuccess(null);
  }

  function handleSliderChange(pct: number) {
    setSliderPct(pct);
    setSubmitError(null);
    setSubmitSuccess(null);
    if (!activeCoin || pct === 0 || maxUnits === 0n) {
      setQuantityInput("");
      return;
    }
    const targetUnits = (maxUnits * BigInt(pct)) / 100n;
    if (targetUnits === 0n) {
      setQuantityInput("");
      return;
    }
    setQuantityInput(smallestUnitsToInput(targetUnits, activeCoin.decimals));
  }

  async function handleOrderSubmit(e: FormEvent) {
    e.preventDefault();
    if (!canSubmit || !activeCoin || !parsedQty?.ok) return;

    setSubmitting(true);
    setSubmitError(null);
    setSubmitSuccess(null);

    try {
      const payload =
        orderType === "limit"
          ? {
              type: "LIMIT" as const,
              side: side === "buy" ? ("BUY" as const) : ("SELL" as const),
              symbol: activeCoin.symbol,
              price: String(effectivePriceCents),
              quantity: parsedQty.value,
            }
          : {
              type: "MARKET" as const,
              side: side === "buy" ? ("BUY" as const) : ("SELL" as const),
              symbol: activeCoin.symbol,
              quantity: parsedQty.value,
            };

      const res = await ordersApi.place(payload);
      const statusLabel = res.order.status.replace("_", " ");
      setSubmitSuccess(
        `${res.message}: ${res.order.side.toUpperCase()} ${formatSmallestUnits(res.order.quantity, activeCoin.decimals)} ${activeCoin.symbol} (${statusLabel}).`,
      );
      setQuantityInput("");
      setSliderPct(0);
      await refreshMarketAndAccount(activeCoin.symbol);
    } catch (err) {
      setSubmitError(
        err instanceof ApiRequestError ? err.message : "Could not place order",
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCancelOrder(orderId: number) {
    if (!activeCoin || cancellingId !== null) return;
    setCancellingId(orderId);
    setSubmitError(null);
    setSubmitSuccess(null);
    try {
      await ordersApi.cancel(orderId);
      setSubmitSuccess(`Order #${orderId} cancelled and remaining funds unlocked.`);
      await refreshMarketAndAccount(activeCoin.symbol);
    } catch (err) {
      setSubmitError(
        err instanceof ApiRequestError ? err.message : "Could not cancel order",
      );
    } finally {
      setCancellingId(null);
    }
  }

  const displayStats = stats ?? {
    change: 0,
    changePercent: 0,
    high24h: activeCoin?.price ?? 0,
    low24h: activeCoin?.price ?? 0,
    volume24h: "0",
  };
  const isUp = displayStats.change >= 0;

  return (
    <div className="flex min-h-screen flex-col bg-[#F2F2F2] text-[#171717]">
      {/* App header */}
      <header className="flex items-center justify-between px-6 pt-5 lg:px-10">
        <div className="flex items-center gap-8">
          <Link to="/" aria-label="Go to home">
            <BackpackLogo />
          </Link>
          <nav className="flex items-center gap-1" aria-label="Main navigation">
            <Link
              to="/"
              className="rounded-full px-3.5 py-1.5 text-sm font-medium text-[#606060] transition-colors hover:bg-black/5 hover:text-[#171717]"
            >
              Home
            </Link>
            <Link
              to={`/trade/${activeCoin?.symbol ?? rawSymbol ?? "SOL"}`}
              className="rounded-full bg-[#171717]/8 px-3.5 py-1.5 text-sm font-medium text-[#171717]"
            >
              Trade
            </Link>
            <Link
              to="/wallet"
              className="rounded-full px-3.5 py-1.5 text-sm font-medium text-[#606060] transition-colors hover:bg-black/5 hover:text-[#171717]"
            >
              Wallet
            </Link>
            <Link
              to="/history"
              className="rounded-full px-3.5 py-1.5 text-sm font-medium text-[#606060] transition-colors hover:bg-black/5 hover:text-[#171717]"
            >
              History
            </Link>
          </nav>
        </div>

        <div className="flex items-center gap-4">
          <Link
            to="/wallet"
            className="hidden rounded-full bg-[#171717] px-4 py-1.5 text-xs font-semibold text-white transition-opacity hover:opacity-90 sm:inline-flex"
          >
            Deposit
          </Link>
          <span className="hidden text-sm text-[#606060] md:inline">{user.email}</span>
          <button
            type="button"
            onClick={() => logout()}
            className="rounded-full bg-[#FAFAFA] px-4 py-1.5 text-sm font-medium text-[#171717] transition-colors hover:bg-white"
          >
            Log out
          </button>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-3 px-4 py-4 lg:px-6">
        {loadStatus === "loading" && (
          <div className="flex flex-col gap-3">
            <div className="h-16 animate-pulse rounded-[16px] bg-[#FAFAFA]" />
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
              <div className="h-[460px] animate-pulse rounded-[16px] bg-[#FAFAFA] lg:col-span-6 xl:col-span-7" />
              <div className="h-[460px] animate-pulse rounded-[16px] bg-[#FAFAFA] lg:col-span-3 xl:col-span-2" />
              <div className="h-[460px] animate-pulse rounded-[16px] bg-[#FAFAFA] lg:col-span-3" />
            </div>
          </div>
        )}

        {loadStatus === "error" && (
          <section className="flex flex-col items-center gap-3 rounded-[20px] bg-[#FAFAFA] p-12 text-sm text-[#606060]">
            <p>{loadError}</p>
            <button
              type="button"
              onClick={loadData}
              className="rounded-full bg-[#171717] px-4 py-2 text-sm font-semibold text-white transition-opacity hover:opacity-90"
            >
              Retry
            </button>
          </section>
        )}

        {loadStatus === "ready" && !activeCoin && (
          <section className="flex flex-col items-center gap-3 rounded-[20px] bg-[#FAFAFA] p-14 text-center">
            <h1 className="text-xl font-semibold text-[#171717]">Market not found</h1>
            <p className="text-sm text-[#606060]">
              We couldn&apos;t find a trading pair for &ldquo;{rawSymbol}&rdquo;.
            </p>
            <Link
              to="/"
              className="mt-2 rounded-full bg-[#171717] px-5 py-2 text-sm font-semibold text-white transition-opacity hover:opacity-90"
            >
              Back to Home
            </Link>
          </section>
        )}

        {loadStatus === "ready" && activeCoin && (
          <>
            {/* Market Header */}
            <section className="flex flex-wrap items-center gap-x-8 gap-y-3 rounded-[16px] bg-[#FAFAFA] px-5 py-3.5">
              <div className="relative flex items-center gap-2.5">
                <CoinAvatar symbol={activeCoin.symbol} icon={activeCoin.icon} />
                <div className="relative flex items-center">
                  <select
                    aria-label="Select trading market"
                    value={activeCoin.symbol}
                    onChange={(e) => navigate(`/trade/${e.target.value}`)}
                    className="cursor-pointer appearance-none bg-transparent pr-6 text-base font-semibold text-[#171717] outline-none"
                  >
                    {stocks.map((coin) => (
                      <option key={coin.id} value={coin.symbol}>
                        {coin.symbol}/USD
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-0 h-4 w-4 text-[#606060]" />
                </div>
              </div>

              <div
                className={`text-xl font-semibold tabular-nums ${
                  isUp ? "text-[#00A870]" : "text-[#EA3943]"
                }`}
              >
                {formatCents(activeCoin.price)}
              </div>

              <div className="flex flex-wrap items-center gap-x-7 gap-y-2 text-xs">
                <div>
                  <p className="text-[#606060]">24H Change</p>
                  <p
                    className={`mt-0.5 font-medium tabular-nums ${
                      isUp ? "text-[#00A870]" : "text-[#EA3943]"
                    }`}
                  >
                    {isUp ? "+" : ""}
                    {formatCents(displayStats.change)} {isUp ? "+" : ""}
                    {displayStats.changePercent.toFixed(2)}%
                  </p>
                </div>
                <div>
                  <p className="text-[#606060]">24H High</p>
                  <p className="mt-0.5 font-medium tabular-nums text-[#171717]">
                    {formatCents(displayStats.high24h)}
                  </p>
                </div>
                <div>
                  <p className="text-[#606060]">24H Low</p>
                  <p className="mt-0.5 font-medium tabular-nums text-[#171717]">
                    {formatCents(displayStats.low24h)}
                  </p>
                </div>
                <div>
                  <p className="text-[#606060]">24H Volume (USD)</p>
                  <p className="mt-0.5 font-medium tabular-nums text-[#171717]">
                    {formatCents(displayStats.volume24h)}
                  </p>
                </div>
              </div>

              <span className="ml-auto rounded-full bg-emerald-100 px-2.5 py-1 text-[11px] font-medium text-emerald-800">
                Live · 5s refresh
              </span>
            </section>

            {/* Main row: Chart + Order Book + Buy/Sell Panel */}
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
              <section className="overflow-hidden rounded-[16px] bg-[#FAFAFA] lg:col-span-6 xl:col-span-7">
                <div className="flex items-center gap-2 border-b border-[#EFEFEF] px-4 py-2.5">
                  <span className="rounded-lg bg-[#171717]/8 px-3 py-1.5 text-xs font-semibold text-[#171717]">
                    Chart
                  </span>
                  <span className="ml-auto text-xs text-[#606060]">
                    Spot · {activeCoin.name}
                  </span>
                </div>
                <TradeChart
                  symbol={activeCoin.symbol}
                  timeframe={timeframe}
                  onTimeframeChange={setTimeframe}
                  candles={liveCandles}
                />
              </section>

              <div className="lg:col-span-3 xl:col-span-2">
                <OrderBook
                  symbol={activeCoin.symbol}
                  decimals={activeCoin.decimals}
                  currentPriceCents={activeCoin.price}
                  bids={bids}
                  asks={asks}
                  trades={publicTrades}
                  onSelectPrice={handleSelectBookPrice}
                />
              </div>

              <section className="flex flex-col rounded-[16px] bg-[#FAFAFA] p-4 lg:col-span-3">
                <div className="grid grid-cols-2 rounded-xl bg-[#ECECEC] p-1">
                  <button
                    type="button"
                    onClick={() => handleSideChange("buy")}
                    className={`rounded-lg py-2 text-sm font-semibold transition-colors ${
                      side === "buy"
                        ? "bg-[#059669] text-white shadow-xs"
                        : "text-[#059669]/80 hover:bg-[#059669]/10 hover:text-[#059669]"
                    }`}
                  >
                    Buy
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSideChange("sell")}
                    className={`rounded-lg py-2 text-sm font-semibold transition-colors ${
                      side === "sell"
                        ? "bg-[#DC2626] text-white shadow-xs"
                        : "text-[#DC2626]/80 hover:bg-[#DC2626]/10 hover:text-[#DC2626]"
                    }`}
                  >
                    Sell
                  </button>
                </div>

                <div className="mt-3 grid grid-cols-2 rounded-xl bg-[#ECECEC] p-1">
                  <button
                    type="button"
                    onClick={() => handleOrderTypeChange("limit")}
                    className={`rounded-lg py-2 text-sm font-semibold transition-colors ${
                      orderType === "limit"
                        ? "bg-[#FAFAFA] text-[#171717] shadow-xs"
                        : "text-[#606060] hover:text-[#171717]"
                    }`}
                  >
                    Limit
                  </button>
                  <button
                    type="button"
                    onClick={() => handleOrderTypeChange("market")}
                    className={`rounded-lg py-2 text-sm font-semibold transition-colors ${
                      orderType === "market"
                        ? "bg-[#FAFAFA] text-[#171717] shadow-xs"
                        : "text-[#606060] hover:text-[#171717]"
                    }`}
                  >
                    Market
                  </button>
                </div>

                <div className="mt-4 flex items-center justify-between text-xs">
                  <span className="text-[#606060]">Available</span>
                  <span className="font-semibold tabular-nums text-[#171717]">
                    {side === "buy"
                      ? formatCents(usdBalanceCents)
                      : `${formatSmallestUnits(activeHoldingUnits.toString(), activeCoin.decimals)} ${activeCoin.symbol}`}
                  </span>
                </div>

                <form
                  onSubmit={handleOrderSubmit}
                  className="mt-4 flex flex-1 flex-col gap-3.5"
                  noValidate
                >
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="trade-price"
                        className="text-xs font-medium text-[#606060]"
                      >
                        {orderType === "limit" ? "Price" : "Est. Market Price"}
                      </label>
                      {orderType === "limit" && (
                        <button
                          type="button"
                          onClick={() => {
                            setPriceInput(centsToInput(activeCoin.price));
                            setSliderPct(0);
                            setSubmitError(null);
                          }}
                          className="text-[11px] font-medium text-[#2563EB] hover:underline"
                        >
                          Last
                        </button>
                      )}
                    </div>

                    {orderType === "limit" ? (
                      <div className="relative flex items-center">
                        <input
                          id="trade-price"
                          type="text"
                          inputMode="decimal"
                          autoComplete="off"
                          placeholder="0.00"
                          value={priceInput}
                          onChange={(e) => {
                            setPriceInput(e.target.value);
                            setSliderPct(0);
                            setSubmitError(null);
                          }}
                          className="h-11 w-full rounded-xl border border-[#E0E0E0] bg-white pl-3.5 pr-12 text-sm font-medium tabular-nums text-[#171717] outline-none transition-colors focus:border-[#171717]"
                        />
                        <span className="pointer-events-none absolute right-3.5 text-xs font-medium text-[#606060]">
                          USD
                        </span>
                      </div>
                    ) : (
                      <div className="flex h-11 items-center justify-between rounded-xl border border-[#E5E5E5] bg-[#F4F4F4] px-3.5">
                        <span className="text-sm font-medium tabular-nums text-[#171717]">
                          {formatCents(effectivePriceCents)}
                        </span>
                        <span className="text-xs font-medium text-[#606060]">USD</span>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label
                      htmlFor="trade-quantity"
                      className="text-xs font-medium text-[#606060]"
                    >
                      Quantity
                    </label>
                    <div className="relative flex items-center">
                      <input
                        id="trade-quantity"
                        type="text"
                        inputMode="decimal"
                        autoComplete="off"
                        placeholder="0"
                        value={quantityInput}
                        onChange={(e) => {
                          setQuantityInput(e.target.value);
                          setSliderPct(0);
                          setSubmitError(null);
                        }}
                        className="h-11 w-full rounded-xl border border-[#E0E0E0] bg-white pl-3.5 pr-12 text-sm font-medium tabular-nums text-[#171717] outline-none transition-colors focus:border-[#171717]"
                      />
                      <div className="pointer-events-none absolute right-3">
                        <CoinAvatar
                          symbol={activeCoin.symbol}
                          icon={activeCoin.icon}
                          size="sm"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={sliderPct}
                      disabled={maxUnits === 0n}
                      aria-label="Order percentage of available balance"
                      onChange={(e) => handleSliderChange(Number(e.target.value))}
                      className="h-1.5 w-full cursor-pointer accent-[#171717] disabled:cursor-not-allowed disabled:opacity-40"
                    />
                    <div className="flex justify-between">
                      {SLIDER_MARKS.map((mark) => (
                        <button
                          key={mark}
                          type="button"
                          disabled={maxUnits === 0n}
                          onClick={() => handleSliderChange(mark)}
                          className={`text-[11px] font-medium transition-colors disabled:opacity-40 ${
                            sliderPct === mark
                              ? "text-[#171717]"
                              : "text-[#606060] hover:text-[#171717]"
                          }`}
                        >
                          {mark}%
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs font-medium text-[#606060]">
                      Order Value
                    </label>
                    <div className="flex h-11 items-center justify-between rounded-xl border border-[#E5E5E5] bg-[#F4F4F4] px-3.5">
                      <span className="text-sm font-medium tabular-nums text-[#171717]">
                        {formatCents(orderValueCents)}
                      </span>
                      <span className="text-xs font-medium text-[#606060]">USD</span>
                    </div>
                  </div>

                  {validationError && (
                    <div
                      role="alert"
                      className="flex items-center gap-2 rounded-xl bg-red-50 px-3 py-2 text-xs text-red-700"
                    >
                      <ErrorIcon />
                      <span>{validationError}</span>
                    </div>
                  )}

                  {submitError && (
                    <div
                      role="alert"
                      className="flex items-center gap-2 rounded-xl bg-red-50 px-3 py-2 text-xs text-red-700"
                    >
                      <ErrorIcon />
                      <span>{submitError}</span>
                    </div>
                  )}

                  {submitSuccess && (
                    <div
                      role="status"
                      className="flex items-start gap-2 rounded-xl bg-emerald-50 px-3 py-2 text-xs text-emerald-800"
                    >
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{submitSuccess}</span>
                    </div>
                  )}

                  <div className="mt-auto pt-2">
                    <button
                      type="submit"
                      disabled={!canSubmit}
                      className={`h-11 w-full rounded-xl text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-65 ${
                        side === "buy" ? "bg-[#059669]" : "bg-[#DC2626]"
                      }`}
                    >
                      {submitting
                        ? "Placing order..."
                        : side === "buy"
                          ? `${orderType === "limit" ? "Place Limit Buy" : "Buy"} ${activeCoin.symbol}`
                          : `${orderType === "limit" ? "Place Limit Sell" : "Sell"} ${activeCoin.symbol}`}
                    </button>
                  </div>
                </form>
              </section>
            </div>

            {/* Bottom Tabs */}
            <section className="rounded-[16px] bg-[#FAFAFA] p-4">
              <div className="flex flex-wrap items-center gap-1 border-b border-[#EFEFEF] pb-3">
                {(
                  [
                    ["balances", "Balances"],
                    ["open_orders", `Open Orders (${openOrders.length})`],
                    ["fills", "Fill History"],
                    ["orders", "Order History"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setBottomTab(key)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                      bottomTab === key
                        ? "bg-[#171717]/8 text-[#171717]"
                        : "text-[#606060] hover:bg-black/4 hover:text-[#171717]"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {bottomTab === "balances" && (
                <div className="overflow-x-auto pt-2">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="text-xs font-medium text-[#606060]">
                        <th className="px-3 py-2">Asset</th>
                        <th className="px-3 py-2 text-right">Available</th>
                        <th className="px-3 py-2 text-right">Locked</th>
                        <th className="px-3 py-2 text-right">Total Value (USD)</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="border-t border-[#F0F0F0]">
                        <td className="px-3 py-2.5 font-medium text-[#171717]">USD</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-[#171717]">
                          {formatCents(usdBalanceCents)}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-[#606060]">
                          {formatCents(usdLockedCents)}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-[#606060]">
                          {formatCents(usdBalanceCents + usdLockedCents)}
                        </td>
                      </tr>
                      {(wallet?.Holding ?? []).map((h) => {
                        const stock = h.Stock;
                        if (!stock) return null;
                        const totalVal = BigInt(h.value) + BigInt(h.lockedValue ?? "0");
                        return (
                          <tr key={h.id} className="border-t border-[#F0F0F0]">
                            <td className="px-3 py-2.5">
                              <Link
                                to={`/trade/${stock.symbol}`}
                                className="flex items-center gap-2 font-medium text-[#171717] hover:underline"
                              >
                                <CoinAvatar
                                  symbol={stock.symbol}
                                  icon={stock.icon}
                                  size="sm"
                                />
                                <span>{stock.symbol}</span>
                              </Link>
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums text-[#171717]">
                              {formatSmallestUnits(h.quantity, stock.decimals)}
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums text-[#606060]">
                              {formatSmallestUnits(h.lockedQuantity ?? "0", stock.decimals)}
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums text-[#606060]">
                              {formatCents(totalVal)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {bottomTab === "open_orders" &&
                (openOrders.length === 0 ? (
                  <p className="py-10 text-center text-sm text-[#606060]">
                    No open orders
                  </p>
                ) : (
                  <div className="overflow-x-auto pt-2">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="text-xs font-medium text-[#606060]">
                          <th className="px-3 py-2">Side</th>
                          <th className="px-3 py-2">Type</th>
                          <th className="px-3 py-2 text-right">Price</th>
                          <th className="px-3 py-2 text-right">Quantity</th>
                          <th className="px-3 py-2 text-right">Filled</th>
                          <th className="px-3 py-2">Status</th>
                          <th className="px-3 py-2 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {openOrders.map((o) => (
                          <tr key={o.id} className="border-t border-[#F0F0F0]">
                            <td
                              className={`px-3 py-2.5 font-medium uppercase ${
                                o.side === "buy" ? "text-[#059669]" : "text-[#DC2626]"
                              }`}
                            >
                              {o.side}
                            </td>
                            <td className="px-3 py-2.5 uppercase text-[#606060]">{o.type}</td>
                            <td className="px-3 py-2.5 text-right tabular-nums">
                              {o.price !== null ? formatCents(o.price) : "Market"}
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums">
                              {formatSmallestUnits(o.quantity, o.decimals)} {o.symbol}
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums text-[#606060]">
                              {formatSmallestUnits(o.filledQuantity, o.decimals)}
                            </td>
                            <td className="px-3 py-2.5">
                              <span
                                className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${statusBadgeClass(o.status)}`}
                              >
                                {o.status.replace("_", " ")}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 text-right">
                              <button
                                type="button"
                                disabled={cancellingId === o.id}
                                onClick={() => handleCancelOrder(o.id)}
                                className="rounded-lg bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700 transition-colors hover:bg-red-100 disabled:opacity-50"
                              >
                                {cancellingId === o.id ? "Cancelling..." : "Cancel"}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}

              {bottomTab === "fills" &&
                (fillHistory.length === 0 ? (
                  <p className="py-10 text-center text-sm text-[#606060]">
                    No fills yet
                  </p>
                ) : (
                  <div className="overflow-x-auto pt-2">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="text-xs font-medium text-[#606060]">
                          <th className="px-3 py-2">Side</th>
                          <th className="px-3 py-2">Role</th>
                          <th className="px-3 py-2 text-right">Price</th>
                          <th className="px-3 py-2 text-right">Quantity</th>
                          <th className="px-3 py-2 text-right">Total</th>
                          <th className="px-3 py-2 text-right">Fee</th>
                          <th className="px-3 py-2 text-right">Time</th>
                        </tr>
                      </thead>
                      <tbody>
                        {fillHistory.map((f) => (
                          <tr key={f.id} className="border-t border-[#F0F0F0]">
                            <td
                              className={`px-3 py-2.5 font-medium uppercase ${
                                f.side === "buy" ? "text-[#059669]" : "text-[#DC2626]"
                              }`}
                            >
                              {f.side}
                            </td>
                            <td className="px-3 py-2.5 capitalize text-[#606060]">{f.role}</td>
                            <td className="px-3 py-2.5 text-right tabular-nums">
                              {formatCents(f.price)}
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums">
                              {formatSmallestUnits(f.quantity, f.decimals)} {f.symbol}
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums">
                              {formatCents(f.total)}
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums text-[#606060]">
                              {f.feeAsset === "USD"
                                ? formatCents(f.fee)
                                : `${formatSmallestUnits(f.fee, f.decimals)} ${f.feeAsset}`}
                            </td>
                            <td className="px-3 py-2.5 text-right text-xs text-[#606060]">
                              {new Date(f.createdAt).toLocaleString()}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}

              {bottomTab === "orders" &&
                (orderHistory.length === 0 ? (
                  <p className="py-10 text-center text-sm text-[#606060]">
                    No orders yet
                  </p>
                ) : (
                  <div className="overflow-x-auto pt-2">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="text-xs font-medium text-[#606060]">
                          <th className="px-3 py-2">Side</th>
                          <th className="px-3 py-2">Type</th>
                          <th className="px-3 py-2 text-right">Price</th>
                          <th className="px-3 py-2 text-right">Quantity</th>
                          <th className="px-3 py-2 text-right">Filled</th>
                          <th className="px-3 py-2">Status</th>
                          <th className="px-3 py-2 text-right">Time</th>
                        </tr>
                      </thead>
                      <tbody>
                        {orderHistory.map((o) => (
                          <tr key={o.id} className="border-t border-[#F0F0F0]">
                            <td
                              className={`px-3 py-2.5 font-medium uppercase ${
                                o.side === "buy" ? "text-[#059669]" : "text-[#DC2626]"
                              }`}
                            >
                              {o.side}
                            </td>
                            <td className="px-3 py-2.5 uppercase text-[#606060]">{o.type}</td>
                            <td className="px-3 py-2.5 text-right tabular-nums">
                              {o.price !== null ? formatCents(o.price) : "Market"}
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums">
                              {formatSmallestUnits(o.quantity, o.decimals)} {o.symbol}
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums text-[#606060]">
                              {formatSmallestUnits(o.filledQuantity, o.decimals)}
                            </td>
                            <td className="px-3 py-2.5">
                              <span
                                className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${statusBadgeClass(o.status)}`}
                              >
                                {o.status.replace("_", " ")}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 text-right text-xs text-[#606060]">
                              {new Date(o.createdAt).toLocaleString()}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}
            </section>
          </>
        )}
      </main>
    </div>
  );
}
