import z from "zod";

const symbolSchema = z
  .string("Symbol is required")
  .trim()
  .toUpperCase()
  .min(1, "Symbol is required");

const positiveBigIntString = (label: string) =>
  z
    .string(`${label} must be a string in smallest units`)
    .trim()
    .min(1, `${label} is required`)
    .max(30, `${label} is too large`) // checked before regex to reject huge payloads early
    .regex(/^\d+$/, `${label} must be a positive whole number in smallest units`)
    .transform((val) => BigInt(val))
    .refine((val) => val > 0n, `${label} must be greater than 0`);

const normalizedTypeSchema = z
  .string("Order type is required")
  .trim()
  .toUpperCase();

const normalizedSideSchema = z
  .enum(["BUY", "SELL"], "Side must be BUY or SELL");

export const createLimitOrderSchema = z.object({
  type: z.literal("LIMIT"),
  symbol: symbolSchema,
  side: z.preprocess(
    (v) => (typeof v === "string" ? v.trim().toUpperCase() : v),
    normalizedSideSchema,
  ),
  price: positiveBigIntString("Price"),
  quantity: positiveBigIntString("Quantity"),
});

export const createMarketOrderSchema = z.object({
  type: z.literal("MARKET"),
  symbol: symbolSchema,
  side: z.preprocess(
    (v) => (typeof v === "string" ? v.trim().toUpperCase() : v),
    normalizedSideSchema,
  ),
  quantity: positiveBigIntString("Quantity"),
});

export const createOrderSchema = z.preprocess(
  (input) => {
    if (input && typeof input === "object" && !Array.isArray(input)) {
      const obj = input as Record<string, unknown>;
      if (typeof obj.type === "string") {
        const parsedType = normalizedTypeSchema.safeParse(obj.type);
        if (parsedType.success) {
          return { ...obj, type: parsedType.data };
        }
      }
    }
    return input;
  },
  z.discriminatedUnion("type", [
    createLimitOrderSchema,
    createMarketOrderSchema,
  ]),
);

export const orderIdParamSchema = z
  .string()
  .trim()
  .regex(/^\d+$/, "Order ID must be a positive integer")
  .transform((val) => Number(val))
  .refine((val) => Number.isSafeInteger(val) && val > 0, "Order ID must be a positive integer");

export type typeCreateLimitOrderSchema = z.infer<typeof createLimitOrderSchema>;
export type typeCreateMarketOrderSchema = z.infer<
  typeof createMarketOrderSchema
>;
export type typeCreateOrderSchema = z.infer<typeof createOrderSchema>;
