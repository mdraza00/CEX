import type { ReactNode } from "react";
import { BackpackIcon, BackpackLogo } from "./BackpackLogo";

export function AuthLayout({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="bg-[#F2F2F2] flex flex-col min-h-screen">
      <div className="pt-6 px-10">
        <BackpackLogo />
      </div>
      <div className="flex items-center justify-center flex-1 px-4">
        <div className="bg-[#fafafa] w-full max-w-108 p-8 rounded-[20px] flex flex-col gap-6">
          <div className="flex flex-col justify-center items-center gap-3">
            <BackpackIcon />
            <p className="text-xl font-semibold text-[#171717]">{title}</p>
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}

export const submitButtonClass =
  "w-full rounded-full bg-[#171717] px-4 py-2.5 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed";
