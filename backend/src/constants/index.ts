export const AUTH_COOKIE = "token";
export const TOKEN_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

export const BCRYPT_OPTIONS = { algorithm: "bcrypt", cost: 12 } as const;