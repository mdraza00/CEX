import { Link } from "react-router";
import { BackpackLogo, CryptoCard } from "@/components";
import { useAuthStore } from "@/store";

export function Home() {
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);

  if (!user) return null;

  return (
    <div className="flex min-h-screen flex-col bg-[#F2F2F2]">
      <header className="flex items-center justify-between px-10 pt-6">
        <div className="flex items-center gap-8">
          <Link to="/" aria-label="Go to home">
            <BackpackLogo />
          </Link>
          <nav className="flex items-center gap-1" aria-label="Main navigation">
            <Link
              to="/"
              className="rounded-full bg-[#171717]/8 px-3.5 py-1.5 text-sm font-medium text-[#171717]"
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
      <main className="flex flex-1 justify-center px-4 py-10">
        <CryptoCard />
      </main>
    </div>
  );
}
