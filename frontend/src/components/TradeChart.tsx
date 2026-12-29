import { useState } from "react";
import { formatCents } from "@/lib/units";

export type ChartTimeframe = "1D" | "5D" | "1M" | "3M" | "6M" | "1Y" | "All";

export interface ICandle {
  time: number; // unix seconds
  open: number; // cents
  high: number; // cents
  low: number; // cents
  close: number; // cents
  volume: number; // coin volume
}

const TIMEFRAMES: ChartTimeframe[] = ["1D", "5D", "1M", "3M", "6M", "1Y", "All"];

function formatAxisTime(unixSec: number, timeframe: ChartTimeframe): string {
  const d = new Date(unixSec * 1000);
  if (timeframe === "1D") {
    return d.toLocaleTimeString("en-US", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  }
  if (timeframe === "5D" || timeframe === "1M") {
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  }
  return d.toLocaleDateString("en-US", { month: "short", year: "2-digit" });
}

interface TradeChartProps {
  symbol: string;
  timeframe: ChartTimeframe;
  onTimeframeChange: (tf: ChartTimeframe) => void;
  candles: ICandle[];
}

export function TradeChart({
  symbol,
  timeframe,
  onTimeframeChange,
  candles,
}: TradeChartProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const width = 920;
  const height = 420;
  const padLeft = 10;
  const padRight = 72;
  const padTop = 36;
  const priceHeight = 266;
  const volTop = padTop + priceHeight + 18;
  const volHeight = 70;
  const plotWidth = width - padLeft - padRight;

  if (candles.length === 0) {
    return (
      <div className="flex flex-col">
        <div className="flex items-center gap-2 px-4 pt-3 pb-1 text-xs">
          <span className="font-semibold text-[#171717]">
            {symbol}/USD · {timeframe}
          </span>
        </div>
        <div className="flex h-[380px] flex-col items-center justify-center gap-1.5 text-center">
          <p className="text-sm font-medium text-[#171717]">
            No trade history yet
          </p>
          <p className="text-xs text-[#606060]">
            Execute a trade on {symbol}/USD to populate live candles.
          </p>
        </div>
        <div className="flex items-center gap-1 border-t border-[#EFEFEF] px-4 py-2.5">
          {TIMEFRAMES.map((tf) => (
            <button
              key={tf}
              type="button"
              onClick={() => onTimeframeChange(tf)}
              className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                tf === timeframe
                  ? "bg-[#171717]/8 text-[#171717]"
                  : "text-[#606060] hover:bg-black/4 hover:text-[#171717]"
              }`}
            >
              {tf}
            </button>
          ))}
        </div>
      </div>
    );
  }

  const minPrice = Math.min(...candles.map((c) => c.low));
  const maxPrice = Math.max(...candles.map((c) => c.high));
  const priceSpread = Math.max(maxPrice - minPrice, Math.round(maxPrice * 0.01), 1);
  const paddedMin = Math.max(0, minPrice - priceSpread * 0.12);
  const paddedMax = maxPrice + priceSpread * 0.12;
  const paddedRange = Math.max(paddedMax - paddedMin, 1);

  const maxVol = Math.max(...candles.map((c) => c.volume), 1e-9);
  const slotW = plotWidth / candles.length;
  const bodyW = Math.max(Math.min(slotW * 0.62, 14), 4);

  const priceToY = (cents: number) =>
    padTop + ((paddedMax - cents) / paddedRange) * priceHeight;
  const volToY = (v: number) => volTop + volHeight - (v / maxVol) * volHeight;

  const lastCandle = candles[candles.length - 1]!;
  const activeCandle =
    hoveredIdx !== null ? (candles[hoveredIdx] ?? lastCandle) : lastCandle;
  const activeUp = activeCandle.close >= activeCandle.open;
  const activeDiff = activeCandle.close - activeCandle.open;
  const activePct =
    activeCandle.open > 0 ? (activeDiff / activeCandle.open) * 100 : 0;

  const lastUp = lastCandle.close >= lastCandle.open;
  const lastY = priceToY(lastCandle.close);

  const priceTicks = Array.from({ length: 5 }, (_, i) => {
    const ratio = i / 4;
    const val = Math.round(paddedMax - ratio * paddedRange);
    return { val, y: padTop + ratio * priceHeight };
  });

  const timeTickStep = Math.max(1, Math.floor(candles.length / 7));

  function handlePointerMove(e: React.MouseEvent<SVGSVGElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * width;
    if (x < padLeft || x > padLeft + plotWidth) {
      setHoveredIdx(null);
      return;
    }
    const idx = Math.floor((x - padLeft) / slotW);
    setHoveredIdx(Math.max(0, Math.min(candles.length - 1, idx)));
  }

  return (
    <div className="flex flex-col">
      {/* Legend strip */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 pt-3 pb-1 text-xs">
        <span className="font-semibold text-[#171717]">
          {symbol}/USD · {timeframe}
        </span>
        <span className="flex items-center gap-2 tabular-nums text-[#606060]">
          <span>
            O{" "}
            <strong className={activeUp ? "text-[#00A870]" : "text-[#EA3943]"}>
              {formatCents(activeCandle.open)}
            </strong>
          </span>
          <span>
            H{" "}
            <strong className={activeUp ? "text-[#00A870]" : "text-[#EA3943]"}>
              {formatCents(activeCandle.high)}
            </strong>
          </span>
          <span>
            L{" "}
            <strong className={activeUp ? "text-[#00A870]" : "text-[#EA3943]"}>
              {formatCents(activeCandle.low)}
            </strong>
          </span>
          <span>
            C{" "}
            <strong className={activeUp ? "text-[#00A870]" : "text-[#EA3943]"}>
              {formatCents(activeCandle.close)}
            </strong>
          </span>
          <span className={activeUp ? "text-[#00A870]" : "text-[#EA3943]"}>
            {activeDiff >= 0 ? "+" : ""}
            {formatCents(activeDiff)} ({activeDiff >= 0 ? "+" : ""}
            {activePct.toFixed(2)}%)
          </span>
        </span>
        <span className="ml-auto rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-medium text-emerald-800">
          Live candles
        </span>
      </div>

      {/* SVG Candlestick + Volume chart */}
      <div className="relative w-full px-2">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-auto w-full select-none"
          role="img"
          aria-label={`${symbol}/USD candlestick price chart`}
          onMouseMove={handlePointerMove}
          onMouseLeave={() => setHoveredIdx(null)}
        >
          {priceTicks.map((tick, i) => (
            <g key={i}>
              <line
                x1={padLeft}
                x2={padLeft + plotWidth}
                y1={tick.y}
                y2={tick.y}
                stroke="#EAEAEA"
                strokeWidth="1"
              />
              <text
                x={padLeft + plotWidth + 8}
                y={tick.y + 4}
                fill="#767676"
                fontSize="11"
                fontFamily="inherit"
              >
                {formatCents(tick.val)}
              </text>
            </g>
          ))}

          <line
            x1={padLeft}
            x2={padLeft + plotWidth}
            y1={volTop}
            y2={volTop}
            stroke="#EFEFEF"
            strokeWidth="1"
          />
          <text x={padLeft + 4} y={volTop + 12} fill="#8A8A8A" fontSize="10">
            Volume ·{" "}
            {activeCandle.volume.toLocaleString("en-US", {
              maximumFractionDigits: 4,
            })}
          </text>

          <text
            x={padLeft + plotWidth / 2}
            y={padTop + priceHeight / 2 + 10}
            textAnchor="middle"
            fill="#171717"
            opacity="0.04"
            fontSize="44"
            fontWeight="700"
          >
            {symbol}/USD
          </text>

          {hoveredIdx !== null && (
            <line
              x1={padLeft + hoveredIdx * slotW + slotW / 2}
              x2={padLeft + hoveredIdx * slotW + slotW / 2}
              y1={padTop}
              y2={volTop + volHeight}
              stroke="#B8B8B8"
              strokeWidth="1"
              strokeDasharray="3 3"
            />
          )}

          <line
            x1={padLeft}
            x2={padLeft + plotWidth}
            y1={lastY}
            y2={lastY}
            stroke={lastUp ? "#00A870" : "#EA3943"}
            strokeWidth="1"
            strokeDasharray="3 3"
            opacity="0.8"
          />

          {candles.map((c, idx) => {
            const cx = padLeft + idx * slotW + slotW / 2;
            const up = c.close >= c.open;
            const color = up ? "#00A870" : "#EA3943";
            const yHigh = priceToY(c.high);
            const yLow = priceToY(c.low);
            const yOpen = priceToY(c.open);
            const yClose = priceToY(c.close);
            const bodyTop = Math.min(yOpen, yClose);
            const bodyH = Math.max(Math.abs(yClose - yOpen), 1.5);
            const vY = volToY(c.volume);
            const vH = Math.max(volTop + volHeight - vY, 1);

            return (
              <g
                key={c.time}
                opacity={hoveredIdx === null || hoveredIdx === idx ? 1 : 0.72}
              >
                <line
                  x1={cx}
                  x2={cx}
                  y1={yHigh}
                  y2={yLow}
                  stroke={color}
                  strokeWidth="1.2"
                />
                <rect
                  x={cx - bodyW / 2}
                  y={bodyTop}
                  width={bodyW}
                  height={bodyH}
                  rx="1"
                  fill={color}
                />
                <rect
                  x={cx - bodyW / 2}
                  y={vY}
                  width={bodyW}
                  height={vH}
                  fill={color}
                  opacity="0.32"
                />
              </g>
            );
          })}

          <g transform={`translate(${padLeft + plotWidth + 2}, ${lastY - 10})`}>
            <rect
              width="66"
              height="20"
              rx="4"
              fill={lastUp ? "#00A870" : "#EA3943"}
            />
            <text
              x="33"
              y="14"
              textAnchor="middle"
              fill="#FFFFFF"
              fontSize="10.5"
              fontWeight="600"
            >
              {formatCents(lastCandle.close)}
            </text>
          </g>

          {candles.map((c, idx) => {
            if (idx % timeTickStep !== 0) return null;
            const cx = padLeft + idx * slotW + slotW / 2;
            return (
              <text
                key={`t-${c.time}`}
                x={cx}
                y={height - 8}
                textAnchor="middle"
                fill="#767676"
                fontSize="10.5"
              >
                {formatAxisTime(c.time, timeframe)}
              </text>
            );
          })}
        </svg>
      </div>

      {/* Timeframe selector strip */}
      <div className="flex items-center gap-1 border-t border-[#EFEFEF] px-4 py-2.5">
        {TIMEFRAMES.map((tf) => (
          <button
            key={tf}
            type="button"
            onClick={() => onTimeframeChange(tf)}
            className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
              tf === timeframe
                ? "bg-[#171717]/8 text-[#171717]"
                : "text-[#606060] hover:bg-black/4 hover:text-[#171717]"
            }`}
          >
            {tf}
          </button>
        ))}
      </div>
    </div>
  );
}
