import type { NextFunction, Request, Response } from "express";
import { AUTH_COOKIE } from "../constants";
import { User } from "../prisma/db";
import { verifyToken } from "../utils";

function unauthorized(res: Response) {
  res.clearCookie(AUTH_COOKIE, { path: "/" });
  return res.status(401).json({ message: "Not authenticated" });
}

export async function authenticate(req: Request, res: Response, next: NextFunction) {
  const token: unknown = req.cookies?.[AUTH_COOKIE];
  if (typeof token !== "string" || !token) {
    return res.status(401).json({ message: "Not authenticated" });
  }

  const userId = Number(verifyToken(token)?.userId);
  if (!Number.isInteger(userId)) {
    return unauthorized(res);
  }

  try {
    const user = await User.where({ id: userId }).select("id", "name", "email").first();
    if (!user) {
      return unauthorized(res);
    }

    req.user = user;
    return next();
  } catch (error) {
    console.error("authenticate failed", error);
    return res.status(500).json({ message: "Something went wrong" });
  }
}
