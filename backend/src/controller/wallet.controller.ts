import type { Request, Response } from "express";
import { Wallet, Stock, db } from "../prisma/db";
import { depositInWalletSchema } from "../schema";
import z from "zod";

export const PLATFORM_FEE_EMAIL = "fees@platform.internal";

function holdingFormatter(holding: {
  id: number;
  quantity: bigint;
  lockedQuantity: bigint;
  Stock: {
    symbol: string;
    decimals: number;
    price: number;
    id: number;
    icon: string;
    name: string;
  } | null;
}) {
  const decimals = holding.Stock?.decimals ?? 8;
  const price = BigInt(holding.Stock?.price ?? 0);
  const scale = 10n ** BigInt(decimals);
  const valueCents = (holding.quantity * price) / scale;
  const lockedValueCents = (holding.lockedQuantity * price) / scale;
  return {
    ...holding,
    quantity: holding.quantity.toString(),
    lockedQuantity: holding.lockedQuantity.toString(),
    value: valueCents.toString(),
    lockedValue: lockedValueCents.toString(),
  };
}

export async function ensureWallet(userId: number) {
  await db.execute(
    db.raw
      .sql`INSERT INTO "Wallet" ("userId","updatedAt") VALUES (${userId},NOW()) ON CONFLICT ("userId") DO NOTHING`
      .affectedCount()
      .build(),
  );
}

/**
 * Ensures the system platform fee account and its USD wallet exist.
 * Password is a non-login random hash marker so nobody can sign in as it.
 */
export async function ensurePlatformFeeAccount(): Promise<{
  userId: number;
  walletId: number;
}> {
  await db.execute(
    db.raw
      .sql`INSERT INTO "User" ("email", "name", "password", "updatedAt")
          VALUES (${PLATFORM_FEE_EMAIL}, ${"Platform Fee Account"}, ${"!system-locked-account!"}, NOW())
          ON CONFLICT ("email") DO NOTHING`
      .affectedCount()
      .build(),
  );

  const feeUser = await db.orm.public.User.where((u) =>
    u.email.eq(PLATFORM_FEE_EMAIL),
  )
    .select("id")
    .first();
  if (!feeUser) {
    throw new Error("Failed to ensure platform fee user");
  }

  await ensureWallet(feeUser.id);
  const feeWallet = await Wallet.where((w) => w.userId.eq(feeUser.id))
    .select("id")
    .first();
  if (!feeWallet) {
    throw new Error("Failed to ensure platform fee wallet");
  }

  return { userId: feeUser.id, walletId: feeWallet.id };
}

async function getUserWallet(userId: number) {
  let wallet = null;
  let rawWallet = null;
  try {
    await ensureWallet(userId);
    rawWallet = await Wallet.where((wal) => wal.userId.eq(userId!))
      .include("Holding", (hld) =>
        hld
          .include("Stock", (stk) =>
            stk.select("id", "name", "icon", "symbol", "price", "decimals"),
          )
          .select("id", "quantity", "lockedQuantity"),
      )
      .select("balance", "lockedBalance")
      .first();
    if (rawWallet) {
      wallet = {
        ...rawWallet,
        Holding: rawWallet.Holding.map(holdingFormatter),
      };
    }
  } catch (err) {
  } finally {
    return wallet;
  }
}

export async function getMyWallet(req: Request, res: Response) {
  try {
    const userId = req.user?.id;
    // fetch user and then fetch wallet if not exists then create new wallet and then return wallet details
    let wallet = null;
    let rawWallet = null;
    await ensureWallet(userId!);
    rawWallet = await Wallet.where((wal) => wal.userId.eq(userId!))
      .include("Holding", (hld) =>
        hld
          .include("Stock", (stk) =>
            stk.select("id", "name", "icon", "symbol", "price", "decimals"),
          )
          .select("id", "quantity", "lockedQuantity"),
      )
      .select("balance", "lockedBalance")
      .first();
    if (rawWallet) {
      wallet = {
        ...rawWallet,
        Holding: rawWallet.Holding.map(holdingFormatter),
      };
    }

    return res
      .status(200)
      .json({ message: "Wallet found successfully!", wallet });
  } catch (err) {
    return res.status(500).json({ message: "Something went wrong!" });
  }
}

export async function depositInWallet(req: Request, res: Response) {
  try {
    const parsed = depositInWalletSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        message: "Invalid input",
        errors: z.flattenError(parsed.error).fieldErrors,
      });
    }
    const userId = req.user?.id;

    await ensureWallet(userId!);
    const wallet = await Wallet.where((wlt) => wlt.userId.eq(userId!))
      .select("id", "balance")
      .first();

    if (wallet && parsed.data.type === "USD") {
      const { amount } = parsed.data;
      await Wallet.where((wlt) => wlt.id.eq(wallet.id)).updateFirst(
        (walt, { fns }) => ({
          balance: fns.raw`${walt.balance} + ${amount}`.returns("pg/int4@1"),
        }),
      );
    } else if (wallet && parsed.data.type === "COIN") {
      const { symbol, quantity } = parsed.data;

      const stock = await Stock.where((stock) => stock.symbol.eq(symbol))
        .select("id", "name", "price", "symbol")
        .first();

      if (stock == null) {
        return res.status(404).json({ message: "Stock not found." });
      }

      await db.execute(
        db.raw
          .sql`INSERT INTO "Holding" ("walletId","stockId","quantity","updatedAt") VALUES (${wallet.id},${stock.id}, ${quantity.toString()}::numeric, NOW()) ON CONFLICT ("walletId","stockId") DO UPDATE SET "quantity" = "Holding"."quantity" + EXCLUDED."quantity","updatedAt" = NOW()`
          .affectedCount()
          .build(),
      );
    }

    const updatedWallet = await getUserWallet(userId!);

    return res
      .status(200)
      .json({ message: "Wallet found successfully!", wallet: updatedWallet });
  } catch (err) {
    return res.status(500).json({ message: "Something went wrong!" });
  }
}
