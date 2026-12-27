import type { NextFunction, Request, Response } from "express";
import { authenticateByToken, type AuthUser } from "../services/auth.service.js";
import { ERROR_CODES } from "../services/constants.js";
import { AppError } from "../services/errors.js";

export const AUTH_COOKIE_NAME = "twiggy_token";
const COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export function extractToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  const cookieToken = req.cookies?.[AUTH_COOKIE_NAME];
  if (typeof cookieToken === "string" && cookieToken.trim()) {
    return cookieToken.trim();
  }
  return null;
}

export function setAuthCookie(res: Response, token: string): void {
  res.cookie(AUTH_COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: COOKIE_MAX_AGE_MS,
    path: "/",
  });
}

export function clearAuthCookie(res: Response): void {
  res.clearCookie(AUTH_COOKIE_NAME, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
  });
}

export async function requireAuth(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  const rawToken = extractToken(req);
  if (!rawToken) {
    throw new AppError(401, ERROR_CODES.UNAUTHORIZED, "Authentication required.");
  }

  const user = await authenticateByToken(rawToken);
  if (!user) {
    throw new AppError(401, ERROR_CODES.UNAUTHORIZED, "Invalid or expired token.");
  }

  req.user = user;
  next();
}
