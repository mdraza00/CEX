import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { meApi } from "@/api";
import { BackpackLogo } from "@/components";
import { formatCents, formatSmallestUnits } from "@/lib/units";
import { useAuthStore } from "@/store";
import type { IMyTradeItem } from "@/types";

const PAGE_SIZE = 15;

export function History() {
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);

  const [trades, setTrades] = useState<IMyTradeItem[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [status, setStatus] = useState<"loading" | "error" | "ready">("loading");

  const load = useCallback(async (targetPage: number) => {
    setStatus("loading");
    try {
      const res = await meApi.trades({ page: targetPage, pageSize: PAGE_SIZE });
      setTrades(res.trades);
      setPage(res.page);
      setTotalPages(res.totalPages);
      setStatus("ready");
    } catch {
      setStatus("error");
    }
  }, []);

  useEffect(() => {
    load(page);
  }, [load, page]);

  if (!user) return null;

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
              className="rounded-full px-3.5 py-1.5 text-sm font-medium text-[#606060] transition-colors hover:bg-black/5 hover:text-[#171717]"
            >
              Wallet
            </Link>
            <Link
              to="/history"
              className="rounded-full bg-[#171717]/8 px-3.5 py-1.5 text-sm font-medium text-[#171717]"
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
            Trade History
          </h1>
          <p className="mt-1 text-sm text-[#606060]">
            Executed fills for {user.name}.
          </p>
        </div>

        <section className="rounded-[20px] bg-[#FAFAFA] p-5">
          {status === "loading" && (
            <div className="flex flex-col gap-3 py-4">
              {Array.from({ length: 5 }, (_, i) => (
                <div
                  key={i}
                  className="h-10 animate-pulse rounded-xl bg-[#ECECEC]"
                />
              ))}
            </div>
          )}

          {status === "error" && (
            <div className="flex flex-col items-center gap-3 py-12 text-sm text-[#606060]">
              <p>Could not load trade history.</p>
              <button
                type="button"
                onClick={() => load(page)}
                className="rounded-full bg-[#171717] px-4 py-2 text-sm font-semibold text-white transition-opacity hover:opacity-90"
              >
                Retry
              </button>
            </div>
          )}

          {status === "ready" && trades.length === 0 && (
            <p className="py-12 text-center text-sm text-[#606060]">
              No trades yet
            </p>
          )}

          {status === "ready" && trades.length > 0 && (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="text-xs font-medium text-[#606060]">
                      <th className="px-3 py-2">Side</th>
                      <th className="px-3 py-2">Coin</th>
                      <th className="px-3 py-2">Role</th>
                      <th className="px-3 py-2 text-right">Quantity</th>
                      <th className="px-3 py-2 text-right">Price</th>
                      <th className="px-3 py-2 text-right">Total</th>
                      <th className="px-3 py-2 text-right">Fee</th>
                      <th className="px-3 py-2 text-right">Date</th>
                    </tr>
                  </thead>
                  <tbody>
                    {trades.map((t) => (
                      <tr key={t.id} className="border-t border-[#F0F0F0]">
                        <td
                          className={`px-3 py-3 font-semibold uppercase ${
                            t.side === "buy" ? "text-[#059669]" : "text-[#DC2626]"
                          }`}
                        >
                          {t.side}
                        </td>
                        <td className="px-3 py-3 font-medium">
                          <Link
                            to={`/trade/${t.symbol}`}
                            className="hover:underline"
                          >
                            {t.symbol}/USD
                          </Link>
                        </td>
                        <td className="px-3 py-3 capitalize text-[#606060]">
                          {t.role}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums">
                          {formatSmallestUnits(t.quantity, t.decimals)}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums">
                          {formatCents(t.price)}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums font-medium">
                          {formatCents(t.total)}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums text-[#606060]">
                          {t.feeAsset === "USD"
                            ? formatCents(t.fee)
                            : `${formatSmallestUnits(t.fee, t.decimals)} ${t.feeAsset}`}
                        </td>
                        <td className="px-3 py-3 text-right text-xs text-[#606060]">
                          {new Date(t.createdAt).toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-[#EFEFEF] pt-4 text-sm">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="rounded-full bg-[#ECECEC] px-4 py-1.5 text-xs font-semibold text-[#171717] transition-colors hover:bg-[#E0E0E0] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Prev
                </button>
                <span className="text-xs text-[#606060]">
                  Page {page} of {totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="rounded-full bg-[#ECECEC] px-4 py-1.5 text-xs font-semibold text-[#171717] transition-colors hover:bg-[#E0E0E0] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </>
          )}
        </section>
      </main>
    </div>
  );
}
