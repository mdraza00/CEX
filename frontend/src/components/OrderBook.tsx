import { useMemo, useState } from "react";
import { formatCents } from "@/lib/units";

export interface IBookLevel {
  priceCents: number;
  size: number; // preview display size
  total: number; // cumulative size
}

export interface IRecentTrade {
  id: number;
  side: "buy" | "sell";
  priceCents: number;
  size: number;
  time: string;
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function createRng(seed: number): () => number {
  let s = seed || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function formatSize(n: number): string {
  return n.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

interface OrderBookProps {
  symbol: string;
  currentPriceCents: number;
  onSelectPrice: (priceCents: number) => void;
}

export function OrderBook({
  symbol,
  currentPriceCents,
  onSelectPrice,
}: OrderBookProps) {
  const [tab, setTab] = useState<"book" | "trades">("book");

  const { asks, bids, maxAskTotal, maxBidTotal, buyPct, trades } = useMemo(() => {
    const rng = createRng(hashSeed(`${symbol}:${currentPriceCents}`));
    const base = Math.max(currentPriceCents, 10);
    const step = Math.max(1, Math.round(base * 0.001));
    const levels = 9;

    // Build asks from closest to spread outward, then reverse so lowest ask sits near mid price.
    const rawAsks: IBookLevel[] = [];
    let askCum = 0;
    for (let i = 1; i <= levels; i++) {
      const size = Number((12 + rng() * 240).toFixed(2));
      askCum = Number((askCum + size).toFixed(2));
      rawAsks.push({ priceCents: base + i * step, size, total: askCum });
    }
    const asks = rawAsks.reverse();

    const bids: IBookLevel[] = [];
    let bidCum = 0;
    for (let i = 1; i <= levels; i++) {
      const size = Number((12 + rng() * 240).toFixed(2));
      bidCum = Number((bidCum + size).toFixed(2));
      bids.push({ priceCents: Math.max(1, base - i * step), size, total: bidCum });
    }

    const totalVol = askCum + bidCum;
    const buyPct = totalVol > 0 ? Math.round((bidCum / totalVol) * 100) : 50;

    const trades: IRecentTrade[] = Array.from({ length: 14 }, (_, idx) => {
      const side: "buy" | "sell" = rng() > 0.48 ? "buy" : "sell";
      const offset = (Math.floor(rng() * 5) - 2) * step;
      const d = new Date(Date.now() - idx * 42_000);
      return {
        id: idx + 1,
        side,
        priceCents: Math.max(1, base + offset),
        size: Number((0.4 + rng() * 48).toFixed(2)),
        time: d.toLocaleTimeString("en-US", {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hour12: false,
        }),
      };
    });

    return {
      asks,
      bids,
      maxAskTotal: askCum || 1,
      maxBidTotal: bidCum || 1,
      buyPct,
      trades,
    };
  }, [symbol, currentPriceCents]);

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
        <span className="ml-auto rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-medium text-amber-800">
          Preview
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
          <div className="flex flex-col gap-px">
            {asks.map((level) => {
              const widthPct = Math.min(100, (level.total / maxAskTotal) * 100);
              return (
                <button
                  key={`ask-${level.priceCents}`}
                  type="button"
                  onClick={() => onSelectPrice(level.priceCents)}
                  title="Click to use this price for a Limit order"
                  className="relative grid cursor-pointer grid-cols-3 overflow-hidden rounded px-1 py-[3px] text-left transition-colors hover:bg-black/4"
                >
                  <span
                    className="pointer-events-none absolute inset-y-0 right-0 bg-[#EA3943]/12"
                    style={{ width: `${widthPct}%` }}
                  />
                  <span className="relative font-medium text-[#EA3943]">
                    {formatCents(level.priceCents)}
                  </span>
                  <span className="relative text-right text-[#171717]">
                    {formatSize(level.size)}
                  </span>
                  <span className="relative text-right text-[#606060]">
                    {formatSize(level.total)}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Current / mid price */}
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
          <div className="flex flex-col gap-px">
            {bids.map((level) => {
              const widthPct = Math.min(100, (level.total / maxBidTotal) * 100);
              return (
                <button
                  key={`bid-${level.priceCents}`}
                  type="button"
                  onClick={() => onSelectPrice(level.priceCents)}
                  title="Click to use this price for a Limit order"
                  className="relative grid cursor-pointer grid-cols-3 overflow-hidden rounded px-1 py-[3px] text-left transition-colors hover:bg-black/4"
                >
                  <span
                    className="pointer-events-none absolute inset-y-0 right-0 bg-[#00A870]/12"
                    style={{ width: `${widthPct}%` }}
                  />
                  <span className="relative font-medium text-[#00A870]">
                    {formatCents(level.priceCents)}
                  </span>
                  <span className="relative text-right text-[#171717]">
                    {formatSize(level.size)}
                  </span>
                  <span className="relative text-right text-[#606060]">
                    {formatSize(level.total)}
                  </span>
                </button>
              );
            })}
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
          <div className="flex flex-col gap-px overflow-y-auto">
            {trades.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => onSelectPrice(t.priceCents)}
                className="grid grid-cols-3 rounded px-1 py-[3px] text-left transition-colors hover:bg-black/4"
              >
                <span
                  className={
                    t.side === "buy"
                      ? "font-medium text-[#00A870]"
                      : "font-medium text-[#EA3943]"
                  }
                >
                  {formatCents(t.priceCents)}
                </span>
                <span className="text-right text-[#171717]">
                  {formatSize(t.size)}
                </span>
                <span className="text-right text-[#606060]">{t.time}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
