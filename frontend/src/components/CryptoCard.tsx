import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { ChevronRight } from "lucide-react";
import { stocksApi } from "@/api";
import type { IStock } from "@/types";

const usd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 2,
});

// price comes from the API in cents.
const formatPrice = (cents: number) => usd.format(cents / 100);

function SkeletonRow() {
  return (
    <div className="flex items-center gap-3 px-3 py-2.5 animate-pulse">
      <div className="h-10 w-10 rounded-full bg-[#e5e5e5]" />
      <div className="flex flex-1 flex-col gap-1.5">
        <div className="h-3.5 w-24 rounded bg-[#e5e5e5]" />
        <div className="h-3 w-14 rounded bg-[#e5e5e5]" />
      </div>
      <div className="h-4 w-20 rounded bg-[#e5e5e5]" />
    </div>
  );
}

function CoinRow({ coin }: { coin: IStock }) {
  return (
    <Link
      to={`/trade/${coin.symbol}`}
      className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 transition-colors duration-200 ease-in-out hover:bg-black/3"
    >
      <img
        src={coin.icon}
        alt=""
        className="h-10 w-10 rounded-full bg-[#f2f2f2] object-cover"
      />
      <div className="flex flex-1 flex-col">
        <span className="text-[15px] font-medium text-[#171717]">
          {coin.name}
        </span>
        <span className="text-[13px] text-[#606060]">{coin.symbol}/USD</span>
      </div>
      <span className="text-[15px] font-medium text-[#171717]">
        {formatPrice(coin.price)}
      </span>
    </Link>
  );
}

export function CryptoCard() {
  const [coins, setCoins] = useState<IStock[]>([]);
  const [status, setStatus] = useState<"loading" | "error" | "ready">(
    "loading",
  );

  const load = useCallback(async () => {
    setStatus("loading");
    try {
      const { stocks } = await stocksApi.list();
      setCoins(stocks);
      setStatus("ready");
    } catch {
      setStatus("error");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <section className="w-full max-w-xl rounded-[20px] bg-[#fafafa] p-5">
      <h2 className="px-3 pb-3 text-base font-semibold text-[#171717]">
        Crypto
      </h2>

      {status === "loading" &&
        Array.from({ length: 5 }, (_, i) => <SkeletonRow key={i} />)}

      {status === "error" && (
        <div className="flex flex-col items-center gap-3 px-3 py-8 text-sm text-[#606060]">
          <p>Could not load prices</p>
          <button
            type="button"
            onClick={load}
            className="rounded-full bg-[#171717] px-4 py-2 text-sm font-semibold text-white transition-opacity hover:opacity-90"
          >
            Retry
          </button>
        </div>
      )}

      {status === "ready" &&
        (coins.length === 0 ? (
          <p className="px-3 py-8 text-center text-sm text-[#606060]">
            No coins available
          </p>
        ) : (
          coins.map((coin) => <CoinRow key={coin.id} coin={coin} />)
        ))}

      <div className="flex justify-center pt-3">
        <Link
          to={coins[0] ? `/trade/${coins[0].symbol}` : "/trade/SOL"}
          className="flex items-center gap-1 text-sm font-medium text-[#606060] hover:text-[#171717]"
        >
          Trade crypto <ChevronRight className="h-4 w-4" />
        </Link>
      </div>
    </section>
  );
}
