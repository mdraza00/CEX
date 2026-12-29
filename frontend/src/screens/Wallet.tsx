import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { CheckCircle2, DollarSign, Plus } from "lucide-react";
import { ApiRequestError, stocksApi, walletApi } from "@/api";
import { BackpackLogo, ErrorIcon } from "@/components";
import {
  decimalToSmallestUnits,
  dollarsToCents,
  estimateCoinValueCents,
  formatCents,
  formatSmallestUnits,
} from "@/lib/units";
import { useAuthStore } from "@/store";
import type { IStock, IWallet } from "@/types";

const USD_PRESETS = [100, 500, 1000, 5000];

function CoinAvatar({ symbol, icon }: { symbol: string; icon: string }) {
  const [broken, setBroken] = useState(false);

  if (broken) {
    return (
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#e5e5e5] text-xs font-semibold text-[#171717]">
        {symbol.slice(0, 3)}
      </div>
    );
  }

  return (
    <img
      src={icon}
      alt=""
      onError={() => setBroken(true)}
      className="h-10 w-10 shrink-0 rounded-full bg-[#f2f2f2] object-cover"
    />
  );
}

function SkeletonRows({ count = 3 }: { count?: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex animate-pulse items-center gap-3 px-3 py-2.5">
          <div className="h-10 w-10 shrink-0 rounded-full bg-[#e5e5e5]" />
          <div className="flex flex-1 flex-col gap-1.5">
            <div className="h-3.5 w-24 rounded bg-[#e5e5e5]" />
            <div className="h-3 w-16 rounded bg-[#e5e5e5]" />
          </div>
          <div className="h-4 w-20 rounded bg-[#e5e5e5]" />
        </div>
      ))}
    </>
  );
}

export function Wallet() {
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);

  const [stocks, setStocks] = useState<IStock[]>([]);
  const [wallet, setWallet] = useState<IWallet | null>(null);
  const [loadStatus, setLoadStatus] = useState<"loading" | "error" | "ready">(
    "loading",
  );
  const [loadError, setLoadError] = useState<string>("Could not load wallet");

  const [assetType, setAssetType] = useState<"USD" | "COIN">("USD");
  const [selectedSymbol, setSelectedSymbol] = useState<string>("");
  const [amountInput, setAmountInput] = useState<string>("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoadStatus("loading");
    setLoadError("Could not load wallet");
    try {
      const [stocksRes, walletRes] = await Promise.all([
        stocksApi.list(),
        walletApi.get(),
      ]);
      setStocks(stocksRes.stocks);
      setWallet(walletRes.wallet);
      setSelectedSymbol((prev) => prev || stocksRes.stocks[0]?.symbol || "");
      setLoadStatus("ready");
    } catch (err) {
      setLoadError(
        err instanceof ApiRequestError ? err.message : "Could not load wallet",
      );
      setLoadStatus("error");
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const selectedCoin = useMemo(
    () => stocks.find((coin) => coin.symbol === selectedSymbol) ?? stocks[0],
    [stocks, selectedSymbol],
  );

  const holdings = wallet?.Holding ?? [];
  const usdBalanceCents = BigInt(wallet?.balance ?? 0);
  const usdLockedCents = BigInt(wallet?.lockedBalance ?? 0);

  const holdingsValueCents = useMemo(
    () =>
      holdings.reduce(
        (sum, item) => sum + BigInt(item.value) + BigInt(item.lockedValue ?? "0"),
        0n,
      ),
    [holdings],
  );

  const totalValueCents = usdBalanceCents + usdLockedCents + holdingsValueCents;

  const estimatedCoinValueCents = useMemo(() => {
    if (!selectedCoin || !amountInput.trim()) return 0n;
    const converted = decimalToSmallestUnits(amountInput, selectedCoin.decimals);
    if (!converted.ok) return 0n;
    return estimateCoinValueCents(
      converted.value,
      selectedCoin.price,
      selectedCoin.decimals,
    );
  }, [amountInput, selectedCoin]);

  if (!user) return null;

  function switchType(nextType: "USD" | "COIN") {
    setAssetType(nextType);
    setAmountInput("");
    setError(null);
    setSuccess(null);
  }

  function handleQuickAddCoin(symbol: string) {
    setAssetType("COIN");
    setSelectedSymbol(symbol);
    setAmountInput("");
    setError(null);
    setSuccess(null);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setSuccess(null);

    if (assetType === "USD") {
      const converted = dollarsToCents(amountInput);
      if (!converted.ok) {
        setError(converted.error);
        return;
      }

      setSubmitting(true);
      try {
        const res = await walletApi.deposit({
          type: "USD",
          amount: converted.value,
        });
        setWallet(res.wallet);
        setSuccess(`Added ${formatCents(converted.value)} to your USD balance.`);
        setAmountInput("");
      } catch (err) {
        if (err instanceof ApiRequestError) {
          const fieldMsg = err.fieldErrors.amount?.[0];
          setError(fieldMsg ?? err.message);
        } else {
          setError("Deposit failed");
        }
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!selectedCoin) {
      setError("Select a coin to deposit.");
      return;
    }

    const converted = decimalToSmallestUnits(amountInput, selectedCoin.decimals);
    if (!converted.ok) {
      setError(converted.error);
      return;
    }

    setSubmitting(true);
    try {
      const res = await walletApi.deposit({
        type: "COIN",
        symbol: selectedCoin.symbol,
        quantity: converted.value,
      });
      setWallet(res.wallet);
      setSuccess(
        `Added ${formatSmallestUnits(converted.value, selectedCoin.decimals)} ${selectedCoin.symbol} to your wallet.`,
      );
      setAmountInput("");
    } catch (err) {
      if (err instanceof ApiRequestError) {
        const fieldMsg =
          err.fieldErrors.quantity?.[0] ?? err.fieldErrors.symbol?.[0];
        setError(fieldMsg ?? err.message);
      } else {
        setError("Deposit failed");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-[#F2F2F2] text-[#171717]">
      <header className="flex items-center justify-between px-10 pt-6">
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
              to="/trade/SOL"
              className="rounded-full px-3.5 py-1.5 text-sm font-medium text-[#606060] transition-colors hover:bg-black/5 hover:text-[#171717]"
            >
              Trade
            </Link>
            <Link
              to="/wallet"
              className="rounded-full bg-[#171717]/8 px-3.5 py-1.5 text-sm font-medium text-[#171717]"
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
          <span className="text-sm text-[#606060]">{user.email}</span>
          <button
            type="button"
            onClick={() => logout()}
            className="rounded-full bg-[#171717] px-4 py-2 text-sm font-semibold text-white transition-opacity hover:opacity-90"
          >
            Log out
          </button>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-6 py-10">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#171717]">
            Wallet
          </h1>
          <p className="mt-1 text-sm text-[#606060]">
            Add USD or coins to your account.
          </p>
        </div>

        {loadStatus === "error" && (
          <section className="flex flex-col items-center gap-3 rounded-[20px] bg-[#FAFAFA] p-10 text-sm text-[#606060]">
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

        {loadStatus !== "error" && (
          <>
            {/* Summary cards */}
            <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="rounded-[20px] bg-[#FAFAFA] p-5">
                <p className="text-xs font-medium uppercase tracking-wide text-[#606060]">
                  Total Balance
                </p>
                {loadStatus === "loading" ? (
                  <div className="mt-2 h-8 w-32 animate-pulse rounded bg-[#e5e5e5]" />
                ) : (
                  <p className="mt-2 text-2xl font-semibold tabular-nums text-[#171717]">
                    {formatCents(totalValueCents)}
                  </p>
                )}
              </div>

              <div className="rounded-[20px] bg-[#FAFAFA] p-5">
                <p className="text-xs font-medium uppercase tracking-wide text-[#606060]">
                  USD Cash
                </p>
                {loadStatus === "loading" ? (
                  <div className="mt-2 h-8 w-28 animate-pulse rounded bg-[#e5e5e5]" />
                ) : (
                  <p className="mt-2 text-2xl font-semibold tabular-nums text-[#171717]">
                    {formatCents(usdBalanceCents)}
                  </p>
                )}
              </div>

              <div className="rounded-[20px] bg-[#FAFAFA] p-5">
                <p className="text-xs font-medium uppercase tracking-wide text-[#606060]">
                  Coins Value
                </p>
                {loadStatus === "loading" ? (
                  <div className="mt-2 h-8 w-28 animate-pulse rounded bg-[#e5e5e5]" />
                ) : (
                  <p className="mt-2 text-2xl font-semibold tabular-nums text-[#171717]">
                    {formatCents(holdingsValueCents)}
                  </p>
                )}
              </div>
            </section>

            {/* Holdings + Add Funds */}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
              {/* Holdings */}
              <section className="rounded-[20px] bg-[#FAFAFA] p-5 lg:col-span-3">
                <div className="flex items-center justify-between px-3 pb-3">
                  <h2 className="text-base font-semibold text-[#171717]">
                    Your Assets
                  </h2>
                  {loadStatus === "ready" && (
                    <span className="text-xs text-[#606060]">
                      {holdings.length}{" "}
                      {holdings.length === 1 ? "coin" : "coins"}
                    </span>
                  )}
                </div>

                {loadStatus === "loading" ? (
                  <div className="flex flex-col">
                    <SkeletonRows count={4} />
                  </div>
                ) : (
                  <div className="flex flex-col">
                    {/* USD row */}
                    <div className="flex items-center gap-3 rounded-xl px-3 py-2.5 transition-colors hover:bg-black/3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                        <DollarSign className="h-5 w-5" />
                      </div>
                      <div className="flex flex-1 flex-col">
                        <span className="text-[15px] font-medium text-[#171717]">
                          US Dollar
                        </span>
                        <span className="text-[13px] text-[#606060]">USD</span>
                      </div>
                      <div className="text-right">
                        <p className="text-[15px] font-medium tabular-nums text-[#171717]">
                          {formatCents(usdBalanceCents)}
                        </p>
                        <p className="text-[12px] text-[#606060]">
                          {usdLockedCents > 0n
                            ? `${formatCents(usdLockedCents)} locked`
                            : "Cash"}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => switchType("USD")}
                        className="ml-2 flex h-8 items-center gap-1 rounded-full bg-[#171717]/6 px-3 text-xs font-medium text-[#171717] transition-colors hover:bg-[#171717]/12"
                      >
                        <Plus className="h-3.5 w-3.5" /> Add
                      </button>
                    </div>

                    {holdings.length === 0 ? (
                      <p className="px-3 py-10 text-center text-sm text-[#606060]">
                        No coins in your wallet yet
                      </p>
                    ) : (
                      holdings.map((holding) => {
                        const stock = holding.Stock;
                        if (!stock) return null;
                        return (
                          <div
                            key={holding.id}
                            className="flex items-center gap-3 rounded-xl px-3 py-2.5 transition-colors hover:bg-black/3"
                          >
                            <Link
                              to={`/trade/${stock.symbol}`}
                              className="flex flex-1 items-center gap-3"
                            >
                              <CoinAvatar symbol={stock.symbol} icon={stock.icon} />
                              <div className="flex flex-1 flex-col">
                                <span className="text-[15px] font-medium text-[#171717]">
                                  {stock.name}
                                </span>
                                <span className="text-[13px] text-[#606060]">
                                  {stock.symbol}/USD · {formatCents(stock.price)}
                                </span>
                              </div>
                              <div className="text-right">
                                <p className="text-[15px] font-medium tabular-nums text-[#171717]">
                                  {formatCents(
                                    BigInt(holding.value) +
                                      BigInt(holding.lockedValue ?? "0"),
                                  )}
                                </p>
                                <p className="text-[12px] tabular-nums text-[#606060]">
                                  {formatSmallestUnits(
                                    holding.quantity,
                                    stock.decimals,
                                  )}{" "}
                                  {stock.symbol}
                                  {BigInt(holding.lockedQuantity ?? "0") > 0n && (
                                    <span>
                                      {" "}
                                      ·{" "}
                                      {formatSmallestUnits(
                                        holding.lockedQuantity,
                                        stock.decimals,
                                      )}{" "}
                                      locked
                                    </span>
                                  )}
                                </p>
                              </div>
                            </Link>
                            <button
                              type="button"
                              onClick={() => handleQuickAddCoin(stock.symbol)}
                              className="ml-2 flex h-8 items-center gap-1 rounded-full bg-[#171717]/6 px-3 text-xs font-medium text-[#171717] transition-colors hover:bg-[#171717]/12"
                            >
                              <Plus className="h-3.5 w-3.5" /> Add
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </section>

              {/* Add funds form */}
              <section className="rounded-[20px] bg-[#FAFAFA] p-5 lg:col-span-2">
                <h2 className="pb-4 text-base font-semibold text-[#171717]">
                  Add Funds
                </h2>

                <div className="mb-4 grid grid-cols-2 rounded-full bg-[#ECECEC] p-1">
                  <button
                    type="button"
                    onClick={() => switchType("USD")}
                    className={`rounded-full py-2 text-sm font-medium transition-colors ${
                      assetType === "USD"
                        ? "bg-[#FAFAFA] text-[#171717] shadow-xs"
                        : "text-[#606060] hover:text-[#171717]"
                    }`}
                  >
                    USD
                  </button>
                  <button
                    type="button"
                    onClick={() => switchType("COIN")}
                    className={`rounded-full py-2 text-sm font-medium transition-colors ${
                      assetType === "COIN"
                        ? "bg-[#FAFAFA] text-[#171717] shadow-xs"
                        : "text-[#606060] hover:text-[#171717]"
                    }`}
                  >
                    Coin
                  </button>
                </div>

                <form
                  onSubmit={handleSubmit}
                  className="flex flex-col gap-4"
                  noValidate
                >
                  {assetType === "COIN" && (
                    <div className="flex flex-col gap-1.5">
                      <label
                        htmlFor="wallet-coin"
                        className="text-sm font-medium text-[#171717]"
                      >
                        Select coin
                      </label>
                      <select
                        id="wallet-coin"
                        value={selectedCoin?.symbol ?? ""}
                        disabled={stocks.length === 0 || submitting}
                        onChange={(e) => {
                          setSelectedSymbol(e.target.value);
                          setError(null);
                          setSuccess(null);
                        }}
                        className="h-11 w-full rounded-xl border border-[#E0E0E0] bg-white px-3 text-sm text-[#171717] outline-none transition-colors focus:border-[#171717] disabled:opacity-60"
                      >
                        {stocks.map((coin) => (
                          <option key={coin.id} value={coin.symbol}>
                            {coin.name} ({coin.symbol}) —{" "}
                            {formatCents(coin.price)}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div className="flex flex-col gap-1.5">
                    <label
                      htmlFor="wallet-amount"
                      className="text-sm font-medium text-[#171717]"
                    >
                      {assetType === "USD"
                        ? "Amount (USD)"
                        : `Quantity (${selectedCoin?.symbol ?? ""})`}
                    </label>
                    <div className="relative flex items-center">
                      {assetType === "USD" && (
                        <span className="pointer-events-none absolute left-3.5 text-sm text-[#606060]">
                          $
                        </span>
                      )}
                      <input
                        id="wallet-amount"
                        type="text"
                        inputMode="decimal"
                        autoComplete="off"
                        disabled={submitting || loadStatus === "loading"}
                        placeholder={assetType === "USD" ? "500.00" : "0.5"}
                        value={amountInput}
                        onChange={(e) => {
                          setAmountInput(e.target.value);
                          setError(null);
                          setSuccess(null);
                        }}
                        className={`h-11 w-full rounded-xl border border-[#E0E0E0] bg-white pr-14 text-sm tabular-nums text-[#171717] outline-none transition-colors focus:border-[#171717] disabled:opacity-60 ${
                          assetType === "USD" ? "pl-7" : "pl-3.5"
                        }`}
                      />
                      <span className="pointer-events-none absolute right-3.5 text-xs font-medium text-[#606060]">
                        {assetType === "USD" ? "USD" : selectedCoin?.symbol}
                      </span>
                    </div>

                    {assetType === "USD" ? (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {USD_PRESETS.map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            disabled={submitting}
                            onClick={() => {
                              setAmountInput(String(preset));
                              setError(null);
                              setSuccess(null);
                            }}
                            className="rounded-full bg-[#ECECEC] px-3 py-1 text-xs font-medium text-[#171717] transition-colors hover:bg-[#E0E0E0] disabled:opacity-60"
                          >
                            +${preset.toLocaleString("en-US")}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-[#606060]">
                        Estimated value:{" "}
                        <span className="font-medium tabular-nums text-[#171717]">
                          {formatCents(estimatedCoinValueCents)}
                        </span>
                      </p>
                    )}
                  </div>

                  {error && (
                    <div
                      role="alert"
                      className="flex items-center gap-2 rounded-xl bg-red-50 px-3 py-2 text-xs text-red-700"
                    >
                      <ErrorIcon />
                      <span>{error}</span>
                    </div>
                  )}

                  {success && (
                    <div
                      role="status"
                      className="flex items-center gap-2 rounded-xl bg-emerald-50 px-3 py-2 text-xs text-emerald-700"
                    >
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                      <span>{success}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={
                      submitting ||
                      loadStatus === "loading" ||
                      (assetType === "COIN" && !selectedCoin)
                    }
                    className="h-11 w-full rounded-full bg-[#171717] text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                  >
                    {submitting
                      ? "Adding..."
                      : assetType === "USD"
                        ? "Add USD"
                        : `Add ${selectedCoin?.symbol ?? "Coin"}`}
                  </button>
                </form>
              </section>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
