import jwt from "jsonwebtoken";
import { getEnv } from "@/config/env";
import { createHmac } from "node:crypto";

const signingKey = () => createHmac("sha256", getEnv().AUTH_SECRET).update("appointment-live-v1").digest();
type Ticket = { id: string; doctor: string; scope: "hospital" | "doctor"; channel: "chat" | "form" };
export function issueTicket(id: string, doctor: string, hospital: boolean, chat = false) {
  return jwt.sign(
    { id, doctor, scope: hospital ? "hospital" : "doctor", channel: chat ? "chat" : "form" },
    signingKey(),
    { expiresIn: "8h", audience: "opd-live" }
  );
}
export function verifyTicket(token: unknown): Ticket | undefined {
  if (typeof token !== "string" || token.length > 1024) return;
  try {
    return jwt.verify(token, signingKey(), { audience: "opd-live", algorithms: ["HS256"] }) as Ticket;
  } catch {
    return;
  }
}
