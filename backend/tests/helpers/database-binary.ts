import { MongoMemoryReplSet } from "mongodb-memory-server";
import type { TestProject } from "vitest/node";

/** Single throw-away replica for the run. Each test file gets its own private database.
 * Test clocks are frozen independently. Expiry is enforced by code, never the mongod wall clock. */
export default async function setup(project: TestProject) {
  const server = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: "wiredTiger", args: ["--setParameter", "ttlMonitorEnabled=false"] },
  });
  project.provide("testReplica", server.getUri());
  return async () => {
    await server.stop();
  };
}
declare module "vitest" {
  interface ProvidedContext {
    testReplica: string;
  }
}
