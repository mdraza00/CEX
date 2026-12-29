import z from "zod";

export const createLimitOrderSchema = z.object({
  type: z.literal("LIMIT"),
  symbol: z
    .string("Symbol is required")
    .trim()
    .toUpperCase()
    .min(1, "Symbol is required"),
  side: z.enum(["BUY", "SELL"]),
  price: z
    .string("Price must be a string in smallest units")
    .trim()
    .min(1, "Price is required")
    .max(30, "Price is too large") // checked before regex to reject huge payloads early
    .regex(/^\d+$/, "Price must be a positive whole number in smallest units")
    .transform((val) => BigInt(val))
    .refine((val) => val > 0n, "Price must be greater than 0"),
  quantity: z
    .string("Quantity must be a string in smallest units")
    .trim()
    .min(1, "Quantity is required")
    .max(30, "Quantity is too large") // checked before regex to reject huge payloads early
    .regex(
      /^\d+$/,
      "Quantity must be a positive whole number in smallest units",
    )
    .transform((val) => BigInt(val))
    .refine((val) => val > 0n, "Quantity must be greater than 0"),
});

export const createMarketOrderSchema = z.object({
  type: z.literal("MARKET"),
  symbol: z
    .string("Symbol is required")
    .trim()
    .toUpperCase()
    .min(1, "Symbol is required"),
  side: z.enum(["BUY", "SELL"]),
  quantity: z
    .string("Quantity must be a string in smallest units")
    .trim()
    .min(1, "Quantity is required")
    .max(30, "Quantity is too large") // checked before regex to reject huge payloads early
    .regex(
      /^\d+$/,
      "Quantity must be a positive whole number in smallest units",
    )
    .transform((val) => BigInt(val))
    .refine((val) => val > 0n, "Quantity must be greater than 0"),
});

export const createOrderSchema = z.discriminatedUnion("type", [
  createLimitOrderSchema,
  createMarketOrderSchema,
]);

export type typeCreateLimitOrderSchema = z.infer<typeof createLimitOrderSchema>;
export type typeCreateMarketOrderSchema = z.infer<
  typeof createMarketOrderSchema
>;
export type typeCreateOrderSchema = z.infer<typeof createOrderSchema>;