import type { Request, Response } from "express";
import { AUTH_COOKIE, BCRYPT_OPTIONS, TOKEN_TTL_SECONDS } from "../constants";
import { loginSchema, signupSchema } from "../schema";
import z from "zod";
import { User } from "../prisma/db";
import { signToken } from "../utils";

export function setAuthCookie(res: Response, token: string) {
  res.cookie(AUTH_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env["NODE_ENV"] === "production",
    maxAge: TOKEN_TTL_SECONDS * 1000,
    path: "/",
  });
}

export async function signupUser(req: Request, res: Response) {
  try {
    const parsed = signupSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({
        message: "Invalid input",
        errors: z.flattenError(parsed.error).fieldErrors,
      });
    }
    const { name, email, password } = parsed.data;

    const existing = await User.where({ email }).first();

    if (existing) {
      return res.status(409).json({
        message: "An account with this email already exists",
        errors: { email: ["An account with this email already exists"] },
      });
    }

    const hashedPassword = await Bun.password.hash(password, BCRYPT_OPTIONS);
    const user = await User.select("id", "name", "email").create({
      name,
      email,
      password: hashedPassword,
    });

    setAuthCookie(res, signToken(user.id));
    return res.status(201).json({ user });
  } catch (error) {
    console.error("signup failed", error);
    return res.status(500).json({ message: "Something went wrong" });
  }
}

export async function loginUser(req: Request, res: Response) {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      message: "Invalid input",
      errors: z.flattenError(parsed.error).fieldErrors,
    });
  }
  const { email, password } = parsed.data;

  try {
    const user = await User.where({ email }).first();

    if (!user) {
      return res.status(401).json({ message: "Invalid email or password" });
    }

    const valid = await Bun.password.verify(password, user?.password);

    if (!user || !user.password || !valid) {
      return res.status(401).json({ message: "Invalid email or password" });
    }

    const { password: _pass, ...userdata } = user;

    setAuthCookie(res, signToken(user.id));
    return res.status(200).json({ user: userdata });
  } catch (error) {
    console.error("login failed", error);
    return res.status(500).json({ message: "Something went wrong" });
  }
}

export function getMe(req: Request, res: Response) {
  return res.status(200).json({ user: req.user });
}

export function logoutUser(req: Request, res: Response) {
  res.clearCookie(AUTH_COOKIE, { path: "/" });
  return res.status(204).end();
}
