import { isLocalHost, outsideCalls } from "./helpers/offline"; // First: isolates the environment before application modules load.
import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, afterAll, expect, vi, inject } from "vitest";
import type {} from "./helpers/database-binary";

beforeAll(async () => {
  const url=new URL(inject("testReplica"));
  if(!isLocalHost(url.hostname)) throw new Error("Expected a temporary local test replica");
  url.pathname="/tests_"+randomUUID().replaceAll("-","");
  const uri=url.toString();
  process.env.MONGODB_URI = uri;

  if (mongoose.connection.readyState === 0) {
    // Advancing the app clock must not buffer sessions behind a simulated stale heartbeat.
    await mongoose.connect(uri,{bufferCommands:false});
  }
  // Tests delete everything between cases, so they may only ever hold a throwaway database.
  if (!isLocalHost(mongoose.connection.host) || String(mongoose.connection.port) !== url.port || mongoose.connection.name!==url.pathname.slice(1)) {
    await mongoose.disconnect();
    throw new Error("Tests are connected to a database that is not the temporary one. Nothing was changed.");
  }
});

// Today's consultation slots must still be open whatever time the suite is started,
// so every test begins at 08:30 India time on the current date.
beforeEach(() => {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(today + "T08:30:00+05:30") });
});

afterAll(async () => {
  vi.useRealTimers();
  await mongoose.disconnect();
  expect(outsideCalls, "A test tried to reach an outside service").toEqual([]);
});

export async function clearTestDatabase(): Promise<void> {
  const collections = mongoose.connection.collections;
  for (const key of Object.keys(collections)) {
    const col = collections[key];
    if (col) {
      await col.deleteMany({});
    }
  }
}
