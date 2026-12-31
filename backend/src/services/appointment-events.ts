import type { Request, Response } from "express";
import { EventEmitter } from "node:events";
import mongoose from "mongoose";
import { getRateLimitIp } from "../utils/client-info";

// Invalidation only. Never put patient data, auth credentials or appointment IDs in this stream.
const bus = new EventEmitter();
bus.setMaxListeners(0);
let watching = false;
let retry: NodeJS.Timeout | undefined;
const MAX_SSE_PER_IP = 10;
const MAX_SSE_GLOBAL = 1000;
const activeByIp = new Map<string, number>();
let activeTotal = 0;

export function getActiveSseCounts() {
  return { total: activeTotal, uniqueIps: activeByIp.size };
}

export function changed(doctor: unknown, org?: unknown) {
  bus.emit("updates", String(doctor), String(org || ""));
}
function watchWrites() {
  if (watching || !mongoose.connection.db) return;
  watching = true;
  // Keep one stream per server process. Project only tenant IDs, including the
  // doctor revision written in every booking transaction, even on deletion.
  const watch = mongoose.connection.db.watch(
    [
      {
        $match: {
          "ns.coll": {
            $in: ["appointments", "slotcounters", "appointmentholds", "doctors", "organizations"],
          },
        },
      },
      {
        $project: {
          "ns.coll": 1,
          "fullDocument._id": 1,
          "fullDocument.doctorId": 1,
          "fullDocument.organizationId": 1,
        },
      },
    ],
    { fullDocument: "updateLookup" }
  );
  watch.on("change", (event: any) => {
    const row = event.fullDocument;
    if (!row) return;
    if (event.ns.coll === "organizations") changed("", row._id);
    else changed(row.doctorId || row._id, row.organizationId);
  });
  let ended = false;
  const reconnect = () => {
    if (ended) return;
    ended = true;
    watching = false;
    void watch.close().catch(() => {});
    if (!retry && bus.listenerCount("updates")) {
      retry = setTimeout(() => {
        retry = undefined;
        if (bus.listenerCount("updates")) watchWrites();
      }, 10000);
      retry.unref();
    }
  };
  watch.once("error", reconnect);
  watch.once("close", reconnect);
}
export function appointmentStream(req: Request, res: Response) {
  const doctor = String(req.query.doctor || ""),
    org = String(req.query.org || "");
  const valid = (id: string) => /^[a-f0-9]{24}$/i.test(id);
  if (!valid(doctor) && !valid(org)) {
    res.sendStatus(400);
    return;
  }
  const ip = getRateLimitIp(req) || "anonymous";
  const currentIpCount = activeByIp.get(ip) || 0;
  if (currentIpCount >= MAX_SSE_PER_IP || activeTotal >= MAX_SSE_GLOBAL) {
    res.status(429).json({
      success: false,
      error: "Too many active live update connections. Please close unused tabs and try again.",
      code: "SSE_CONNECTION_LIMIT",
    });
    return;
  }
  activeByIp.set(ip, currentIpCount + 1);
  activeTotal += 1;

  res.set({
    "Cache-Control": "no-store, no-transform",
    "Content-Type": "text/event-stream",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();
  watchWrites();
  let pending: NodeJS.Timeout | undefined;
  let cleaned = false;
  const notify = (d: string, o: string) => {
    if (pending || (!(doctor && doctor === d) && !(org && o === org))) return;
    pending = setTimeout(() => {
      pending = undefined;
      if (!res.writableEnded && !res.writableNeedDrain) res.write("data: refresh\n\n");
    }, 180);
  };
  bus.on("updates", notify);
  res.write("retry: 5000\n: connected\n\n");
  const heartbeat = setInterval(() => {
    if (!res.writableNeedDrain) res.write(": heartbeat\n\n");
  }, 20000);
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    clearInterval(heartbeat);
    clearTimeout(pending);
    bus.off("updates", notify);
    activeTotal = Math.max(0, activeTotal - 1);
    const left = (activeByIp.get(ip) || 1) - 1;
    if (left <= 0) activeByIp.delete(ip);
    else activeByIp.set(ip, left);
  };
  res.on("close", cleanup);
  res.on("error", cleanup);
}
