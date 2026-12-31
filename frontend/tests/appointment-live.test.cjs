// Run from the workspace root with node --require tsx/cjs --test frontend/tests/appointment-live.test.cjs
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { watchVisits } = require("../src/lib/appointment-live.ts");

test("live updates share a connection, debounce, reconcile after sleep and stop cleanly", async (t) => {
  const connections = [];
  global.window = new EventTarget();
  global.document = Object.assign(new EventTarget(), { hidden: false });
  global.EventSource = class {
    constructor() {
      connections.push(this);
    }
    close() {
      this.closed = true;
    }
  };
  t.after(() => {
    delete global.window;
    delete global.document;
    delete global.EventSource;
  });
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const tick = async (ms = 250) => {
    t.mock.timers.tick(ms);
    await Promise.resolve();
  };
  const doctor = "f".repeat(24);
  let first = 0,
    second = 0;
  const a = watchVisits(doctor, undefined, () => first++);
  const b = watchVisits(doctor, undefined, () => second++);
  assert.equal(connections.length, 1);
  const source = connections[0];
  source.onopen();
  source.onmessage();
  source.onmessage();
  await tick();
  assert.deepEqual([first, second], [1, 1]);
  document.hidden = true;
  source.onmessage();
  await tick();
  assert.equal(first, 1);
  document.hidden = false;
  document.dispatchEvent(new Event("visibilitychange"));
  await tick();
  assert.equal(first, 2);
  a();
  assert.ok(!source.closed);
  await tick(20000);
  assert.deepEqual([first, second], [2, 3]);
  source.onerror();
  await tick();
  assert.equal(second, 4);
  await tick(5000);
  assert.equal(second, 5);
  b();
  assert.ok(source.closed);
  window.dispatchEvent(new Event("online"));
  await tick(20000);
  assert.equal(second, 5);
  delete global.EventSource;
  const fallback = watchVisits(doctor, undefined, () => first++);
  await tick(6000);
  assert.equal(first, 3);
  fallback();
});

test("loads all current patients past the first hundred and ignores older requests after cleanup", async (t) => {
  global.window = new EventTarget();
  global.document = Object.assign(new EventTarget(), { hidden: false });
  const path = require.resolve("../src/lib/api-client.ts");
  const old = require.cache[path];
  let stop;
  t.after(() => {
    stop?.();
    delete global.window;
    delete global.document;
    if (old) require.cache[path] = old;
    else delete require.cache[path];
  });
  const pages = [];
  const rows = Array.from({ length: 115 }, (_, i) => ({
    _id: "p" + i,
    appointmentDate: new Date(Date.now() + 86400000).toISOString(),
  }));
  rows.push({ _id: "history", appointmentDate: "2021-01-01" });
  require.cache[path] = {
    loaded: true,
    exports: {
      apiClient: {
        get: async (url, { params: { page, limit } }) => {
          assert.equal(url, "/appointments");
          pages.push(page);
          return {
            success: true,
            data: { totalPages: 3, appointments: rows.slice((page - 1) * limit, page * limit) },
          };
        },
      },
    },
  };
  const { watchAdminVisits } = require("../src/lib/appointment-admin.ts");
  const results = [];
  stop = watchAdminVisits(undefined, undefined, (r) => results.push(r));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(pages, [1, 2]);
  assert.equal(results[0].length, 116);
  const end = watchAdminVisits(undefined, undefined, (r) => results.push(r));
  end();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(results.length, 1);
});
