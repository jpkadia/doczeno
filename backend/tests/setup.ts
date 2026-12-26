import { isLocalHost, outsideCalls } from "./helpers/offline"; // First: isolates the environment before application modules load.
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { beforeAll, beforeEach, afterAll, expect, vi } from "vitest";

let mongoServer: MongoMemoryServer;

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  const uri = mongoServer.getUri();
  process.env.MONGODB_URI = uri;

  if (mongoose.connection.readyState === 0) {
    await mongoose.connect(uri);
  }
  // Tests delete everything between cases, so they may only ever hold a throwaway database.
  if (!isLocalHost(mongoose.connection.host) || String(mongoose.connection.port) !== new URL(uri).port) {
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
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
  if (mongoServer) {
    await mongoServer.stop();
  }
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
