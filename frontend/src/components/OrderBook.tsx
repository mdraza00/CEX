import { useMemo, useState } from "react";
import { formatCents, formatSmallestUnits } from "@/lib/units";
import type { IOrderBookLevel, IPublicTrade } from "@/types";

interface OrderBookProps {
  symbol: string;
  decimals: number;
  currentPriceCents: number;
  bids: IOrderBookLevel[];
  asks: IOrderBookLevel[];
  trades: IPublicTrade[];
  onSelectPrice: (priceCents: number) => void;
}

type DisplayLevel = {
  priceCents: number;
  size: bigint;
  total: bigint;
};

export function OrderBook({
  symbol,
  decimals,
  currentPriceCents,
  bids: rawBids,
  asks: rawAsks,
  trades,
  onSelectPrice,
}: OrderBookProps) {
  const [tab, setTab] = useState<"book" | "trades">("book");

  const { asks, bids, maxAskTotal, maxBidTotal, buyPct } = useMemo(() => {
    // rawAsks comes sorted lowest-first; display highest-first so best ask sits near spread.
    const askSlice = rawAsks.slice(0, 9);
    const askRows: DisplayLevel[] = [];
    let askCum = 0n;
    for (const lvl of askSlice) {
      const sz = BigInt(lvl.quantity);
      askCum += sz;
      askRows.push({ priceCents: Number(lvl.price), size: sz, total: askCum });
    }
    const asks = askRows.reverse();

    const bidSlice = rawBids.slice(0, 9);
    const bidRows: DisplayLevel[] = [];
    let bidCum = 0n;
    for (const lvl of bidSlice) {
      const sz = BigInt(lvl.quantity);
      bidCum += sz;
      bidRows.push({ priceCents: Number(lvl.price), size: sz, total: bidCum });
    }

    const totalVol = askCum + bidCum;
    const buyPct =
      totalVol > 0n ? Number((bidCum * 100n) / totalVol) : 50;

    return {
      asks,
      bids: bidRows,
      maxAskTotal: askCum > 0n ? askCum : 1n,
      maxBidTotal: bidCum > 0n ? bidCum : 1n,
      buyPct,
    };
  }, [rawAsks, rawBids]);

  const depthPct = (total: bigint, max: bigint) =>
    Math.min(100, Number((total * 100n) / max));

  return (
    <section className="flex h-full flex-col overflow-hidden rounded-[16px] bg-[#FAFAFA] p-3">
      {/* Book / Trades toggle */}
      <div className="mb-2 flex items-center gap-1">
        <button
          type="button"
          onClick={() => setTab("book")}
          className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
            tab === "book"
              ? "bg-[#171717]/8 text-[#171717]"
              : "text-[#606060] hover:bg-black/4 hover:text-[#171717]"
          }`}
        >
          Book
        </button>
        <button
          type="button"
          onClick={() => setTab("trades")}
          className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
            tab === "trades"
              ? "bg-[#171717]/8 text-[#171717]"
              : "text-[#606060] hover:bg-black/4 hover:text-[#171717]"
          }`}
        >
          Trades
        </button>
        <span className="ml-auto rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-medium text-emerald-800">
          Live
        </span>
      </div>

      {tab === "book" ? (
        <div className="flex flex-1 flex-col text-[11px] tabular-nums">
          {/* Column headers */}
          <div className="grid grid-cols-3 px-1 pb-1.5 text-[10.5px] font-medium text-[#606060]">
            <span>Price (USD)</span>
            <span className="text-right">Size ({symbol})</span>
            <span className="text-right">Total</span>
          </div>

          {/* Asks (sells) */}
          <div className="flex min-h-[120px] flex-col justify-end gap-px">
            {asks.length === 0 ? (
              <p className="py-6 text-center text-[11px] text-[#8A8A8A]">
                No sell orders
              </p>
            ) : (
              asks.map((level) => (
                <button
                  key={`ask-${level.priceCents}`}
                  type="button"
                  onClick={() => onSelectPrice(level.priceCents)}
                  title="Click to use this price for a Limit order"
                  className="relative grid cursor-pointer grid-cols-3 overflow-hidden rounded px-1 py-[3px] text-left transition-colors hover:bg-black/4"
                >
                  <span
                    className="pointer-events-none absolute inset-y-0 right-0 bg-[#EA3943]/12"
                    style={{ width: `${depthPct(level.total, maxAskTotal)}%` }}
                  />
                  <span className="relative font-medium text-[#EA3943]">
                    {formatCents(level.priceCents)}
                  </span>
                  <span className="relative text-right text-[#171717]">
                    {formatSmallestUnits(level.size.toString(), decimals)}
                  </span>
                  <span className="relative text-right text-[#606060]">
                    {formatSmallestUnits(level.total.toString(), decimals)}
                  </span>
                </button>
              ))
            )}
          </div>

          {/* Current / last price */}
          <button
            type="button"
            onClick={() => onSelectPrice(currentPriceCents)}
            className="my-1.5 flex items-center justify-between rounded-lg bg-[#F1F1F1] px-2 py-1.5 text-left transition-colors hover:bg-[#E8E8E8]"
          >
            <span className="text-sm font-semibold text-[#171717]">
              {formatCents(currentPriceCents)}
            </span>
            <span className="text-[10px] text-[#606060]">Last price</span>
          </button>

          {/* Bids (buys) */}
          <div className="flex min-h-[120px] flex-col gap-px">
            {bids.length === 0 ? (
              <p className="py-6 text-center text-[11px] text-[#8A8A8A]">
                No buy orders
              </p>
            ) : (
              bids.map((level) => (
                <button
                  key={`bid-${level.priceCents}`}
                  type="button"
                  onClick={() => onSelectPrice(level.priceCents)}
                  title="Click to use this price for a Limit order"
                  className="relative grid cursor-pointer grid-cols-3 overflow-hidden rounded px-1 py-[3px] text-left transition-colors hover:bg-black/4"
                >
                  <span
                    className="pointer-events-none absolute inset-y-0 right-0 bg-[#00A870]/12"
                    style={{ width: `${depthPct(level.total, maxBidTotal)}%` }}
                  />
                  <span className="relative font-medium text-[#00A870]">
                    {formatCents(level.priceCents)}
                  </span>
                  <span className="relative text-right text-[#171717]">
                    {formatSmallestUnits(level.size.toString(), decimals)}
                  </span>
                  <span className="relative text-right text-[#606060]">
                    {formatSmallestUnits(level.total.toString(), decimals)}
                  </span>
                </button>
              ))
            )}
          </div>

          {/* Bid / Ask pressure bar */}
          <div className="mt-auto pt-3">
            <div className="flex items-center justify-between text-[10.5px] font-medium">
              <span className="text-[#008A5B]">{buyPct}%</span>
              <span className="text-[#D92D3A]">{100 - buyPct}%</span>
            </div>
            <div className="mt-1 flex h-1.5 overflow-hidden rounded-full bg-[#ECECEC]">
              <div className="bg-[#00A870]/70" style={{ width: `${buyPct}%` }} />
              <div
                className="bg-[#EA3943]/70"
                style={{ width: `${100 - buyPct}%` }}
              />
            </div>
          </div>
        </div>
      ) : (
        <div className="flex flex-1 flex-col text-[11px] tabular-nums">
          <div className="grid grid-cols-3 px-1 pb-1.5 text-[10.5px] font-medium text-[#606060]">
            <span>Price (USD)</span>
            <span className="text-right">Size ({symbol})</span>
            <span className="text-right">Time</span>
          </div>
          {trades.length === 0 ? (
            <p className="py-12 text-center text-[11px] text-[#8A8A8A]">
              No trades yet
            </p>
          ) : (
            <div className="flex flex-col gap-px overflow-y-auto">
              {trades.map((t) => {
                const time = new Date(t.createdAt).toLocaleTimeString("en-US", {
                  hour: "2-digit",
                  minute: "2-digit",
                  second: "2-digit",
                  hour12: false,
                });
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => onSelectPrice(Number(t.price))}
                    className="grid grid-cols-3 rounded px-1 py-[3px] text-left transition-colors hover:bg-black/4"
                  >
                    <span
                      className={
                        t.side === "buy"
                          ? "font-medium text-[#00A870]"
                          : "font-medium text-[#EA3943]"
                      }
                    >
                      {formatCents(t.price)}
                    </span>
                    <span className="text-right text-[#171717]">
                      {formatSmallestUnits(t.quantity, decimals)}
                    </span>
                    <span className="text-right text-[#606060]">{time}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
