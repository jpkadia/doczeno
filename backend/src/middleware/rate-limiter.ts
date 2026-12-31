import { Request, Response, NextFunction } from "express";
import { getRateLimitIp } from "@/utils/client-info";

interface RateLimitStore {
  count: number;
  resetTime: number;
}

const memoryStore = new Map<string, RateLimitStore>();
const CLEANUP_INTERVAL_MS = 60 * 1000;

function pruneExpiredRateLimits(now = Date.now()): void {
  for (const [key, record] of memoryStore.entries()) {
    if (now > record.resetTime) {
      memoryStore.delete(key);
    }
  }
}

const cleanupTimer = setInterval(() => {
  pruneExpiredRateLimits();
}, CLEANUP_INTERVAL_MS);
cleanupTimer.unref();

export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  scope?: string;
  message?: string;
}) {
  return (req: Request, res: Response, next: NextFunction): void => {
    // In test environment, bypass rate limiter
    if (process.env.NODE_ENV === "test") {
      return next();
    }

    const ip = getRateLimitIp(req) || "anonymous";
    const key = `${options.scope || req.baseUrl || req.path}:${ip}`;
    const now = Date.now();

    if (memoryStore.size > 1000) {
      pruneExpiredRateLimits(now);
    }

    const record = memoryStore.get(key);

    if (!record || now > record.resetTime) {
      memoryStore.set(key, {
        count: 1,
        resetTime: now + options.windowMs,
      });
      return next();
    }

    record.count++;

    if (record.count > options.maxRequests) {
      res.status(429).json({
        success: false,
        error: options.message || "Too many requests. Please try again later.",
        code: "RATE_LIMIT_EXCEEDED",
      });
      return;
    }

    next();
  };
}

export const authRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  maxRequests: 20, // 20 attempts
  message: "Too many authentication attempts. Please wait 15 minutes.",
});
