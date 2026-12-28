import z from "zod";

// Max single USD deposit: 100,000,000 cents = $1,000,000.00
// Prevents overflowing Postgres Int4 (max ~2.14 billion cents).
const MAX_USD_DEPOSIT_CENTS = 100_000_000;

// Cash deposit slip: only accepts `type: "USD"` and an integer `amount` in cents.
const usdDepositSchema = z.object({
  type: z.literal("USD"),
  amount: z
    .number("Amount must be a number")
    .int("Amount must be a whole number of cents")
    .min(1, "Amount must be at least 1 cent")
    .max(MAX_USD_DEPOSIT_CENTS, "Amount exceeds max single deposit of $1,000,000"),
});

// Coin deposit slip: `quantity` comes in as a string of digits representing
// smallest units (e.g. "50000000" for 0.5 BTC with 8 decimals) because JSON
// has no BigInt type and JS numbers lose precision past ~9e15.
const coinDepositSchema = z.object({
  type: z.literal("COIN"),
  symbol: z
    .string("Symbol is required")
    .trim()
    .toUpperCase()
    .min(1, "Symbol is required"),
  quantity: z
    .string("Quantity must be a string in smallest units")
    .trim()
    .min(1, "Quantity is required")
    .max(30, "Quantity is too large") // checked before regex to reject huge payloads early
    .regex(/^\d+$/, "Quantity must be a positive whole number in smallest units")
    .transform((val) => BigInt(val))
    .refine((val) => val > 0n, "Quantity must be greater than 0"),
});

// Zod reads `type` first, then validates against the exact matching slip above.
export const depositInWalletSchema = z.discriminatedUnion("type", [
  usdDepositSchema,
  coinDepositSchema,
]);

export type DepositInWalletInput = z.infer<typeof depositInWalletSchema>;
export type typeUsdDepositSchema = z.infer<typeof usdDepositSchema>;
