import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { appointmentStream, changed } from "../src/services/appointment-events";

test("only matching subscribers receive a coalesced invalidation without patient data", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const doctor = "1".repeat(24),
    org = "2".repeat(24);
  function listen(query: Record<string, string>) {
    const messages: string[] = [];
    const response = Object.assign(new EventEmitter(), {
      set() {},
      flushHeaders() {},
      write: (value: string) => messages.push(value),
    });
    appointmentStream({ query } as any, response as any);
    return { messages, response };
  }
  const a = listen({ doctor }),
    b = listen({ org }),
    other = listen({ doctor: "3".repeat(24) });
  changed(doctor, org);
  changed(doctor, org);
  t.mock.timers.tick(300);
  assert.deepEqual(a.messages.slice(1), ["data: refresh\n\n"]);
  assert.deepEqual(b.messages.slice(1), ["data: refresh\n\n"]);
  assert.equal(other.messages.length, 1);
  for (const sub of [a, b, other]) sub.response.emit("close");
  changed(doctor, org);
  t.mock.timers.tick(30000);
  assert.equal(a.messages.length, 2);
});
