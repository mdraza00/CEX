import { useEffect, useLayoutEffect, useState } from "react";
import z from "zod";
import { BackpackIcon, BackpackLogo, ErrorIcon } from "@/components";

export function Login() {
  const [email, setEmail] = useState("");
  const [emailError, setEmailError] = useState("");
  const [password, setPassword] = useState("");
  const [passwordError, setPasswordError] = useState("");

  const loginSchema = z.object({
    email: z.email("Enter a valid email address"),
    password: z.string().min(1),
  });

  useLayoutEffect(() => {
    document.title =
      "Log in - Backpack: Crypto Exchange & Wallet | Solana, Ethereum & BTC";
  }, []);

  useEffect(() => {
    if (!email) {
      setEmailError("");
      return;
    }

    const result = loginSchema.safeParse({ email });

    if (!result.success) {
      const flattened = z.flattenError(result.error);
      setEmailError(
        flattened.fieldErrors["email"] && flattened.fieldErrors["email"][0]
          ? flattened.fieldErrors["email"][0]
          : "",
      );
    }
  }, [email]);

  return (
    <div className="bg-[#F2F2F2] flex flex-col  min-h-screen">
      {/* Navbar */}
      <div className="pt-6 px-10">
        <BackpackLogo />
      </div>
      {/* Main Screen */}
      <div className="flex items-center justify-center flex-1">
        <div className="bg-[#fafafa] w-108 p-8 rounded-[20px]">
          <div className="flex flex-col justify-center items-center gap-3">
            <BackpackIcon />
            <p className="text-xl font-semibold text-[#171717]">Log in</p>
          </div>
          <form className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5 font-medium">
              <label className="text-[12px] text-[#171717]">Email</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.currentTarget.value)}
                placeholder="you@example.com"
                className={`w-full rounded-lg bg-[#f2f2f2] px-4 py-2 text-neutral-900 placeholder:text-[#606060] placeholder:font-normal ring-1 ${emailError ? "ring-[#b91c1c]" : "ring-[#d4d4d4]"}  transition-colors focus:bg-[#fafafa] focus:outline-none focus:ring-[0.8px] ${emailError ? "focus:ring-[#b91c1c]" : "focus:ring-black"}`}
              />
              {emailError && (
                <div className="text-[#b91c1c] flex items-center gap-2">
                  <ErrorIcon />
                  <p className="text-xs font-normal">{emailError}</p>
                </div>
              )}
            </div>

            <div className="flex flex-col gap-1.5 font-medium">
              <label className="text-[12px] text-[#171717]">Password</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.currentTarget.value)}
                placeholder="Enter your Password"
                className={`w-full rounded-lg bg-[#f2f2f2] px-4 py-2 text-neutral-900 placeholder:text-[#606060] placeholder:font-normal ring-1 ring-[#d4d4d4]  transition-colors focus:bg-[#fafafa] focus:outline-none focus:ring-[0.8px] focus:ring-black`}
              />
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
