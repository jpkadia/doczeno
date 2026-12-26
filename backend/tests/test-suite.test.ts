import { readdirSync, readFileSync } from "node:fs";
import dnsPromises from "node:dns/promises";
import https from "node:https";
import path from "node:path";
import mongoose from "mongoose";
import { GoogleGenAI } from "@google/genai";
import { afterEach, describe, expect, it } from "vitest";
import { getEnv } from "@/config/env";
import { publicChatbotService } from "@/services/public-chatbot.service";
import { isLocalHost, outsideCalls } from "./helpers/offline";

describe("the tests stay on this computer", () => {
  afterEach(() => { outsideCalls.length = 0; }); // The attempts below are deliberate.

  it("runs without any live key, also when backend/.env exists", () => {
    const env = getEnv();
    for (const key of ["GEMINI_API_KEY", "BREVO_API_KEY", "CLOUDINARY_URL", "CLOUDINARY_API_SECRET", "R2_SECRET_ACCESS_KEY", "VERCEL_API_TOKEN", "SUPERADMIN_PASSWORD"] as const) {
      expect(env[key] || undefined, key).toBeUndefined();
    }
    expect(env.AUTH_SECRET).toBe("doczeno-vitest-integration-secret-32chars");
    expect((publicChatbotService as any).client).toBeNull();
  });

  it("is connected to the temporary database only", async () => {
    expect(isLocalHost(mongoose.connection.host)).toBe(true);
    expect(process.env.MONGODB_URI).toContain("127.0.0.1:" + mongoose.connection.port);
    await expect(mongoose.createConnection("mongodb://db.example.com:27017/live", { serverSelectionTimeoutMS: 300 }).asPromise()).rejects.toThrow();
    await expect(mongoose.createConnection("mongodb+srv://cluster.example.net/live", { serverSelectionTimeoutMS: 300 }).asPromise()).rejects.toThrow(/must not reach/);
    expect(outsideCalls).toEqual(expect.arrayContaining(["db.example.com:27017", expect.stringContaining("dns:")]));
  });

  it("cannot reach Gemini, email, storage or DNS", async () => {
    await expect(new GoogleGenAI({ apiKey: "not-a-key" }).models.generateContent({ model: "gemini-3.5-flash-lite", contents: "hi" })).rejects.toThrow();
    await expect(fetch("https://api.brevo.com/v3/smtp/email")).rejects.toThrow();
    await expect(new Promise((resolve, reject) => { https.get("https://api.cloudinary.com/", resolve).on("error", reject); })).rejects.toThrow(/must not reach/);
    await expect(dnsPromises.resolve4("example.com")).rejects.toThrow(/must not reach/);
    expect(outsideCalls.join()).toMatch(/googleapis\.com:443.*brevo\.com:443.*cloudinary\.com:443.*dns:example\.com/);
  });
});

describe("no test is left out", () => {
  const files = readdirSync(__dirname, { recursive: true, encoding: "utf8" }).filter(file => file.endsWith(".ts"));
  const source = (file: string) => readFileSync(path.join(__dirname, file), "utf8");

  it("runs every file that contains tests", () => {
    // vitest runs tests/**/*.test.ts and "npm run test:unit" runs tests/*.unit.ts. Anything else would never run.
    const forgotten = files.filter(file => /from "(?:vitest|node:test)"/.test(source(file)) && /^\s*(?:it|test)(?:\.each)?\(/m.test(source(file)))
      .filter(file => !/\.test\.ts$|^[^\\/]+\.unit\.ts$/.test(file));
    expect(forgotten).toEqual([]);
    expect(files.filter(file => file.endsWith(".unit.ts")).length).toBeGreaterThanOrEqual(3);
    expect(files.filter(file => file.endsWith(".test.ts")).length).toBeGreaterThanOrEqual(17);
  });

  it("has no switched-off or expected-to-fail test", () => {
    const off = new RegExp("\\b(?:it|test|describe)\\.(?:skip|only|todo|fails|skipIf|runIf)\\b|\\bx(?:it|describe)\\(");
    expect(files.filter(file => off.test(source(file)))).toEqual([]);
  });
});
