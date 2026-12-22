import "dotenv/config";
import jwt from "jsonwebtoken";
import { TOKEN_TTL_SECONDS } from "../constants";
import { env } from "../env";

export function signToken(userId: number): string {
  return jwt.sign({ userId }, env.JWT_SECRET, {
    expiresIn: TOKEN_TTL_SECONDS,
  });
}

export function verifyToken(token: string): any {
  try {
    const payload = jwt.verify(token, env.JWT_SECRET);
    return payload;
  } catch {
    return null;
  }
}
