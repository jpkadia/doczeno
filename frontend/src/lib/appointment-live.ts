"use client";
const base = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000/api/v1";
type Stream = { source: EventSource; listeners: Set<() => void>; connected: boolean };
const streams = new Map<string, Stream>();

// One shared connection per visible doctor/clinic. Only an invalidation arrives over SSE.
// Every read still goes through the normal role/tenant protected endpoint.
export function watchVisits(
  doctor: string | undefined,
  org: string | undefined,
  refresh: () => Promise<unknown> | void
) {
  let running = false,
    again = false,
    closed = false;
  let scheduled: ReturnType<typeof setTimeout> | undefined;
  const read = async () => {
    if (closed || document.hidden) return;
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      await refresh();
    } catch {
      /* retry on the next event or reconnect */
    } finally {
      running = false;
      if (again) {
        again = false;
        notify();
      }
    }
  };
  const notify = () => {
    if (!scheduled)
      scheduled = setTimeout(() => {
        scheduled = undefined;
        void read();
      }, 200);
  };
  const id = (x?: string) => (x && /^[a-f\d]{24}$/i.test(x) ? x : "");
  const key = new URLSearchParams({ doctor: id(doctor), org: id(org) }).toString();
  let channel = streams.get(key);
  if (!channel && typeof EventSource !== "undefined" && (id(doctor) || id(org))) {
    const source = new EventSource(base + "/appointments/events?" + key);
    const listeners = new Set<() => void>();
    channel = { source, listeners, connected: false };
    streams.set(key, channel);
    source.onmessage = source.onopen = () => {
      channel!.connected = true;
      listeners.forEach((fn) => fn());
    };
    source.onerror = () => {
      channel!.connected = false;
      listeners.forEach((fn) => fn());
    };
  }
  channel?.listeners.add(notify);
  let ticks = 0;
  const timer = setInterval(() => {
    // A blocked stream still refreshes in 5 seconds. Check a healthy stream every 20 seconds.
    if (!channel?.connected || ++ticks >= 4) {
      ticks = 0;
      void read();
    }
  }, 5000);
  document.addEventListener("visibilitychange", notify);
  window.addEventListener("online", notify);
  window.addEventListener("focus", notify);
  window.addEventListener("doczeno-visits", notify);
  return () => {
    closed = true;
    clearTimeout(scheduled);
    clearInterval(timer);
    document.removeEventListener("visibilitychange", notify);
    window.removeEventListener("online", notify);
    window.removeEventListener("focus", notify);
    window.removeEventListener("doczeno-visits", notify);
    channel?.listeners.delete(notify);
    if (channel && !channel.listeners.size) {
      channel.source.close();
      streams.delete(key);
    }
  };
}
