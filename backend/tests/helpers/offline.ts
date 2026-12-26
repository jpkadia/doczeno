/**
 * Keeps every test on this computer: no .env secrets, no outside network, no real database.
 *
 * Loaded before any application module, by tests/setup.ts and by the "test:unit" script.
 * A test that tries to reach another host gets an error, and the attempt is recorded in
 * `outsideCalls`, which makes the test file fail even if the application swallowed the error.
 */
import dns from "node:dns";
import dnsPromises from "node:dns/promises";
import net from "node:net";
import dotenv from "dotenv";

export const outsideCalls: string[] = [];

// backend/.env holds live keys. src/config/env.ts would load it on import.
dotenv.config = () => ({ parsed: {} });

// vitest checks outsideCalls in tests/setup.ts. The node:test files have no such hook.
if (!process.env.VITEST) {
  process.on("exit", () => {
    if (!outsideCalls.length) return;
    console.error("A test tried to reach an outside service: " + outsideCalls.join(", "));
    process.exitCode = 1;
  });
}

const secrets = /^(?:GEMINI|GOOGLE|BREVO|CLOUDINARY|R2|AWS|VERCEL|SUPERADMIN|MONGODB|BETTER_AUTH)_|^AUTH_SECRET$/;
for (const key of Object.keys(process.env)) if (secrets.test(key)) delete process.env[key];

process.env.NODE_ENV = "test";
process.env.MONGODB_URI = "mongodb://127.0.0.1:1/no-database-in-tests";
process.env.AUTH_SECRET = "doczeno-vitest-integration-secret-32chars";
process.env.FRONTEND_URL = "http://localhost:3000";
process.env.GEMINI_API_KEY = "";

export const isLocalHost = (host?: string) => !host || /^(?:localhost|127(?:\.\d+){3}|\[?::1\]?|::ffff:127(?:\.\d+){3})$/i.test(host);

function refuse(target: string) {
  outsideCalls.push(target);
  return Object.assign(new Error("Tests must not reach " + target), { code: "EBLOCKED_IN_TESTS" });
}

// fetch, http, https, the MongoDB driver and the Gemini client all open their sockets here.
const connect = net.Socket.prototype.connect as (...args: any[]) => net.Socket;
net.Socket.prototype.connect = function (this: net.Socket, ...args: any[]) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0];
  const options = typeof first === "object" && first ? first : { port: first, host: typeof args[1] === "string" ? args[1] : undefined };
  const isPipe = options.path || (typeof first === "string" && Number.isNaN(Number(first)));
  if (!isPipe && !isLocalHost(options.host)) {
    const error = refuse(options.host + ":" + options.port);
    process.nextTick(() => this.destroy(error));
    return this;
  }
  return connect.apply(this, args);
} as typeof net.Socket.prototype.connect;

// Name lookups can leave the computer without opening a socket.
const lookups = ["resolve", "resolve4", "resolve6", "resolveAny", "resolveCname", "resolveMx", "resolveNs", "resolveSrv", "resolveTxt"] as const;
for (const name of lookups) {
  const blocked = async (host: string) => { throw refuse("dns:" + host); };
  (dnsPromises as any)[name] = blocked;
  (dnsPromises.Resolver.prototype as any)[name] = blocked;
  const blockedCallback = (host: string, ...rest: any[]) => { const error = refuse("dns:" + host); process.nextTick(() => rest.at(-1)(error)); };
  (dns as any)[name] = blockedCallback;
  (dns.Resolver.prototype as any)[name] = blockedCallback;
}
