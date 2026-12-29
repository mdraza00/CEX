import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { ChevronDown, Info } from "lucide-react";
import { ApiRequestError, stocksApi, walletApi } from "@/api";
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
import type { IStock, IWallet } from "@/types";

type OrderType = "limit" | "market";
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

// Convert integer smallest units (e.g. "50000000", decimals=8) into plain editable input string ("0.5").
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

export function Trade() {
  const { symbol: rawSymbol } = useParams<{ symbol: string }>();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);

  const [stocks, setStocks] = useState<IStock[]>([]);
  const [wallet, setWallet] = useState<IWallet | null>(null);
  const [loadStatus, setLoadStatus] = useState<"loading" | "error" | "ready">("loading");
  const [loadError, setLoadError] = useState("Could not load market data");

  const [timeframe, setTimeframe] = useState<ChartTimeframe>("1D");
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [orderType, setOrderType] = useState<OrderType>("limit");
  const [priceInput, setPriceInput] = useState("");
  const [quantityInput, setQuantityInput] = useState("");
  const [sliderPct, setSliderPct] = useState(0);
  const [bottomTab, setBottomTab] = useState<BottomTab>("balances");
  const [previewNotice, setPreviewNotice] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoadStatus("loading");
    setLoadError("Could not load market data");
    try {
      const [stocksRes, walletRes] = await Promise.all([
        stocksApi.list(),
        walletApi.get(),
      ]);
      setStocks(stocksRes.stocks);
      setWallet(walletRes.wallet);
      setLoadStatus("ready");
    } catch (err) {
      setLoadError(
        err instanceof ApiRequestError ? err.message : "Could not load market data",
      );
      setLoadStatus("error");
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const activeCoin = useMemo(() => {
    if (!rawSymbol) return stocks[0] ?? null;
    const upper = rawSymbol.toUpperCase();
    return stocks.find((s) => s.symbol.toUpperCase() === upper) ?? null;
  }, [stocks, rawSymbol]);

  // Reset form state when switching coins and prefill Limit Price with current price.
  useEffect(() => {
    setQuantityInput("");
    setSliderPct(0);
    setPreviewNotice(null);
    if (activeCoin) {
      setPriceInput(centsToInput(activeCoin.price));
    }
  }, [activeCoin?.symbol, activeCoin?.price]);

  const usdBalanceCents = BigInt(wallet?.balance ?? 0);

  const activeHoldingUnits = useMemo(() => {
    if (!activeCoin || !wallet) return 0n;
    const match = wallet.Holding.find((h) => h.Stock?.symbol === activeCoin.symbol);
    return match ? BigInt(match.quantity) : 0n;
  }, [activeCoin, wallet]);

  // Effective price in cents used for Limit (user's input) or Market (current coin price).
  const parsedLimitPrice = useMemo(() => {
    if (orderType !== "limit" || !priceInput.trim()) return null;
    return dollarsToCents(priceInput);
  }, [orderType, priceInput]);

  const effectivePriceCents = useMemo(() => {
    if (!activeCoin) return 0;
    if (orderType === "market") return activeCoin.price;
    return parsedLimitPrice?.ok ? parsedLimitPrice.value : 0;
  }, [activeCoin, orderType, parsedLimitPrice]);

  // Max coin quantity (in smallest units) the user can buy or sell at effectivePriceCents.
  const maxUnits = useMemo(() => {
    if (!activeCoin) return 0n;
    if (side === "sell") return activeHoldingUnits;
    if (effectivePriceCents <= 0) return 0n;
    return (usdBalanceCents * 10n ** BigInt(activeCoin.decimals)) / BigInt(effectivePriceCents);
  }, [activeCoin, side, activeHoldingUnits, usdBalanceCents, effectivePriceCents]);

  // Preview 24h stats derived deterministically from current price until GET /api/stocks/:symbol is built.
  const stats = useMemo(() => {
    if (!activeCoin) return null;
    const p = activeCoin.price;
    const change = Math.round(p * -0.0124);
    const high24h = Math.round(p * 1.036);
    const low24h = Math.round(p * 0.968);
    const volume24h = p * 3490;
    return { change, changePercent: -1.24, high24h, low24h, volume24h };
  }, [activeCoin]);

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
    setPreviewNotice(null);
  }

  function handleOrderTypeChange(nextType: OrderType) {
    setOrderType(nextType);
    setSliderPct(0);
    setPreviewNotice(null);
    if (nextType === "limit" && activeCoin && !priceInput.trim()) {
      setPriceInput(centsToInput(activeCoin.price));
    }
  }

  function handleSelectBookPrice(priceCents: number) {
    setOrderType("limit");
    setPriceInput(centsToInput(priceCents));
    setSliderPct(0);
    setPreviewNotice(null);
  }

  function handleSliderChange(pct: number) {
    setSliderPct(pct);
    setPreviewNotice(null);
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

  function handleOrderSubmit(e: FormEvent) {
    e.preventDefault();
    if (!activeCoin || !parsedQty?.ok || validationError || effectivePriceCents <= 0) {
      return;
    }
    const label =
      orderType === "limit"
        ? `LIMIT ${side.toUpperCase()} @ ${formatCents(effectivePriceCents)}`
        : `MARKET ${side.toUpperCase()}`;
    setPreviewNotice(
      `UI preview: ${label} · ${formatSmallestUnits(parsedQty.value, activeCoin.decimals)} ${activeCoin.symbol} (~${formatCents(orderValueCents)}). Build POST /api/orders to execute live.`,
    );
  }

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

        {loadStatus === "ready" && activeCoin && stats && (
          <>
            {/* Market Header */}
            <section className="flex flex-wrap items-center gap-x-8 gap-y-3 rounded-[16px] bg-[#FAFAFA] px-5 py-3.5">
              {/* Pair selector */}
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

              {/* Price */}
              <div className="text-xl font-semibold tabular-nums text-[#EA3943]">
                {formatCents(activeCoin.price)}
              </div>

              {/* 24h stats (preview values) */}
              <div className="flex flex-wrap items-center gap-x-7 gap-y-2 text-xs">
                <div>
                  <p className="text-[#606060]">24H Change</p>
                  <p className="mt-0.5 font-medium tabular-nums text-[#EA3943]">
                    {formatCents(stats.change)} {stats.changePercent.toFixed(2)}%
                  </p>
                </div>
                <div>
                  <p className="text-[#606060]">24H High</p>
                  <p className="mt-0.5 font-medium tabular-nums text-[#171717]">
                    {formatCents(stats.high24h)}
                  </p>
                </div>
                <div>
                  <p className="text-[#606060]">24H Low</p>
                  <p className="mt-0.5 font-medium tabular-nums text-[#171717]">
                    {formatCents(stats.low24h)}
                  </p>
                </div>
                <div>
                  <p className="text-[#606060]">24H Volume (USD)</p>
                  <p className="mt-0.5 font-medium tabular-nums text-[#171717]">
                    {formatCents(stats.volume24h)}
                  </p>
                </div>
              </div>

              <span className="ml-auto rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-medium text-amber-800">
                Preview book, stats &amp; orders
              </span>
            </section>

            {/* Main row: Chart + Order Book + Buy/Sell Panel */}
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
              {/* Chart Card */}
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
                  currentPriceCents={activeCoin.price}
                  timeframe={timeframe}
                  onTimeframeChange={setTimeframe}
                />
              </section>

              {/* Order Book / Recent Trades */}
              <div className="lg:col-span-3 xl:col-span-2">
                <OrderBook
                  symbol={activeCoin.symbol}
                  currentPriceCents={activeCoin.price}
                  onSelectPrice={handleSelectBookPrice}
                />
              </div>

              {/* Buy / Sell Panel */}
              <section className="flex flex-col rounded-[16px] bg-[#FAFAFA] p-4 lg:col-span-3">
                {/* Buy / Sell toggle */}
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

                {/* Limit / Market toggle */}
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

                {/* Available Balance */}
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
                  {/* Price input (editable for Limit, read-only for Market) */}
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="trade-price"
                        className="text-xs font-medium text-[#606060]"
                      >
                        {orderType === "limit" ? "Price" : "Market Price"}
                      </label>
                      {orderType === "limit" && (
                        <button
                          type="button"
                          onClick={() => {
                            setPriceInput(centsToInput(activeCoin.price));
                            setSliderPct(0);
                            setPreviewNotice(null);
                          }}
                          className="text-[11px] font-medium text-[#2563EB] hover:underline"
                        >
                          Mid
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
                            setPreviewNotice(null);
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
                          {formatCents(activeCoin.price)}
                        </span>
                        <span className="text-xs font-medium text-[#606060]">USD</span>
                      </div>
                    )}
                  </div>

                  {/* Quantity input */}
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
                          setPreviewNotice(null);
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

                  {/* 0 - 100% Slider */}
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

                  {/* Read-only Order Value */}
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

                  {previewNotice && (
                    <div
                      role="status"
                      className="flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900"
                    >
                      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{previewNotice}</span>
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
                      {side === "buy"
                        ? `${orderType === "limit" ? "Place Limit Buy" : "Buy"} ${activeCoin.symbol}`
                        : `${orderType === "limit" ? "Place Limit Sell" : "Sell"} ${activeCoin.symbol}`}
                    </button>
                  </div>
                </form>
              </section>
            </div>

            {/* Bottom Tabs: Balances / Open Orders / Fill History / Order History */}
            <section className="rounded-[16px] bg-[#FAFAFA] p-4">
              <div className="flex flex-wrap items-center gap-1 border-b border-[#EFEFEF] pb-3">
                {(
                  [
                    ["balances", "Balances"],
                    ["open_orders", "Open Orders"],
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
                        <th className="px-3 py-2 text-right">Value (USD)</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="border-t border-[#F0F0F0]">
                        <td className="px-3 py-2.5 font-medium text-[#171717]">
                          USD
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-[#171717]">
                          {formatCents(usdBalanceCents)}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-[#606060]">
                          $0.00
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-[#606060]">
                          {formatCents(usdBalanceCents)}
                        </td>
                      </tr>
                      {(wallet?.Holding ?? []).map((h) => {
                        const stock = h.Stock;
                        if (!stock) return null;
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
                              0
                            </td>
                            <td className="px-3 py-2.5 text-right tabular-nums text-[#606060]">
                              {formatCents(h.value)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {bottomTab === "open_orders" && (
                <p className="py-10 text-center text-sm text-[#606060]">
                  No open orders
                </p>
              )}

              {bottomTab === "fills" && (
                <p className="py-10 text-center text-sm text-[#606060]">
                  No fills yet
                </p>
              )}

              {bottomTab === "orders" && (
                <p className="py-10 text-center text-sm text-[#606060]">
                  No orders yet
                </p>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}
