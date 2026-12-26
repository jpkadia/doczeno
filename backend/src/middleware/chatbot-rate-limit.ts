import { Request, Response, NextFunction } from "express";
import { getRateLimitIp } from "@/utils/client-info";

interface RateLimitEntry {
  timestamps: number[];
}

const publicWindowMs = 60 * 1000; // 1 minute
const maxPublicRequestsPerWindow = 15;

const adminWindowMs = 60 * 1000;
const maxAdminRequestsPerWindow = 30;

let lastCleanup = 0;
const publicClientRequests = new Map<string, RateLimitEntry>();

const adminClientRequests = new Map<string, RateLimitEntry>();

export function clearChatbotRateLimitState(): void {
  publicClientRequests.clear();
  adminClientRequests.clear();
}

// A new session ID is free to invent, so an address also has its own ceiling.
// It is generous because a clinic, a school or a mobile network shares one address.
const maxPublicRequestsPerAddress = 60;
const maxHistoryRequestsPerAddress = 60;

/** Sliding one-minute window. Returns false once the key has used its allowance. */
function takeSlot(key: string, limit: number, now: number): boolean {
  const recent = (publicClientRequests.get(key)?.timestamps || []).filter((t) => now - t < publicWindowMs);
  const allowed = recent.length < limit;
  if (allowed) recent.push(now);
  publicClientRequests.set(key, { timestamps: recent });
  return allowed;
}

function pruneIdleClients(now: number) {
  if (now - lastCleanup < publicWindowMs) return;
  lastCleanup = now;
  for (const [key, value] of publicClientRequests) {
    if ((value.timestamps.at(-1) ?? 0) <= now - publicWindowMs) publicClientRequests.delete(key);
  }
}

function tooMany(res: Response) {
  const message = "Too many messages sent. Please wait a moment before sending another query.";
  res.status(429).json({ success: false, message, error: message, code: "CHATBOT_RATE_LIMIT_EXCEEDED" });
}

/**
 * Rate limiting and abuse defense for public chatbot messages: per session and per address.
 * Booking retries are deduplicated against the persisted confirmation, not here.
 */
export function publicChatbotRateLimiter(req: Request, res: Response, next: NextFunction): void {
  const now = Date.now();
  pruneIdleClients(now);
  const address = getRateLimitIp(req) || "public-client";
  const sessionId = typeof req.body?.sessionId === "string" ? req.body.sessionId.slice(0, 160) : "";
  if (!takeSlot("session:" + (sessionId || address), maxPublicRequestsPerWindow, now) ||
      !takeSlot("address:" + address, maxPublicRequestsPerAddress, now)) {
    tooMany(res);
    return;
  }
  if (typeof req.body?.message === "string" && req.body.message.length > 500) {
    res.status(400).json({
      success: false,
      error: "Message exceeds maximum permitted length of 500 characters",
      code: "MESSAGE_TOO_LONG",
    });
    return;
  }
  next();
}

/** Chat history is read once per page load; the limit stops guessing of session IDs. */
export function publicHistoryRateLimiter(req: Request, res: Response, next: NextFunction): void {
  const now = Date.now();
  pruneIdleClients(now);
  if (!takeSlot("history:" + (getRateLimitIp(req) || "public-client"), maxHistoryRequestsPerAddress, now)) {
    tooMany(res);
    return;
  }
  next();
}

/**
 * Rate limiter for authenticated Admin AI Assistant
 */
export function adminAssistantRateLimiter(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const now = Date.now();
  const userKey = req.user?.userId || req.ip || "admin-user";

  let entry = adminClientRequests.get(userKey);
  if (!entry) {
    entry = { timestamps: [] };
    adminClientRequests.set(userKey, entry);
  }

  entry.timestamps = entry.timestamps.filter((t) => now - t < adminWindowMs);

  if (entry.timestamps.length >= maxAdminRequestsPerWindow) {
    res.status(429).json({
      success: false,
      error: "Admin assistant request limit reached. Please wait a minute.",
      code: "ADMIN_RATE_LIMIT_EXCEEDED",
    });
    return;
  }

  entry.timestamps.push(now);
  next();
}
