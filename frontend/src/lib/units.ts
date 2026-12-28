const MAX_SMALLEST_UNIT_DIGITS = 30;
const DECIMAL_INPUT_REGEX = /^\d+(?:\.\d+)?$/;
const INTEGER_STRING_REGEX = /^\d+$/;

function addCommas(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/**
 * Converts a positive decimal string (e.g. "1.13") into smallest integer units
 * (e.g. "113000000" for decimals = 8) using pure string math (no float rounding).
 */
export function decimalToSmallestUnits(
  rawInput: string,
  decimals: number,
): { ok: true; value: string } | { ok: false; error: string } {
  const input = rawInput.trim();
  if (!input) {
    return { ok: false, error: "Enter an amount." };
  }
  if (!DECIMAL_INPUT_REGEX.test(input)) {
    return {
      ok: false,
      error: "Enter a valid positive number (e.g. 0.5 or 12.25).",
    };
  }

  const [intPart = "0", fracPart = ""] = input.split(".");
  if (fracPart.length > decimals) {
    return {
      ok: false,
      error: `Maximum ${decimals} decimal ${decimals === 1 ? "place" : "places"} allowed.`,
    };
  }

  const combined = intPart + fracPart.padEnd(decimals, "0");
  const normalized = BigInt(combined).toString();
  if (normalized === "0") {
    return { ok: false, error: "Amount must be greater than 0." };
  }
  if (normalized.length > MAX_SMALLEST_UNIT_DIGITS) {
    return { ok: false, error: "Amount is too large." };
  }

  return { ok: true, value: normalized };
}

/**
 * Converts a USD dollar string (e.g. "12.50") to integer cents (1250).
 */
export function dollarsToCents(
  rawInput: string,
): { ok: true; value: number } | { ok: false; error: string } {
  const res = decimalToSmallestUnits(rawInput, 2);
  if (!res.ok) return res;

  const big = BigInt(res.value);
  if (big > 100_000_000n) {
    return { ok: false, error: "Maximum single deposit is $1,000,000.00." };
  }
  return { ok: true, value: Number(big) };
}

/**
 * Formats an integer smallest-units string (e.g. "50000000" with decimals=8)
 * into a human-readable decimal string (e.g. "0.5") without float precision loss.
 */
export function formatSmallestUnits(raw: string, decimals: number): string {
  const clean = raw.trim();
  if (!INTEGER_STRING_REGEX.test(clean)) return raw;

  const padded = clean.padStart(decimals + 1, "0");
  const splitAt = padded.length - decimals;
  const intPart = addCommas(padded.slice(0, splitAt));
  if (decimals === 0) return intPart;

  const fracPart = padded.slice(splitAt).replace(/0+$/, "");
  return fracPart ? `${intPart}.${fracPart}` : intPart;
}

/**
 * Formats USD cents (number, bigint, or integer string) as "$1,234.56" without
 * losing precision on large BigInt holding valuations.
 */
export function formatCents(raw: number | bigint | string): string {
  const cents = typeof raw === "bigint" ? raw : BigInt(raw);
  const negative = cents < 0n;
  const abs = negative ? -cents : cents;
  const dollars = abs / 100n;
  const remainder = (abs % 100n).toString().padStart(2, "0");
  return `${negative ? "-" : ""}$${addCommas(dollars.toString())}.${remainder}`;
}

/**
 * Estimates USD value in cents for a smallest-units coin quantity string,
 * matching the server's exact integer BigInt formula (multiply first, divide second).
 */
export function estimateCoinValueCents(
  quantityUnits: string,
  priceCents: number,
  decimals: number,
): bigint {
  return (BigInt(quantityUnits) * BigInt(priceCents)) / 10n ** BigInt(decimals);
}
