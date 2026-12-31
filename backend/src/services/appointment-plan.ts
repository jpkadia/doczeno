/** All consultations consume exactly one 12-minute window, including desk visits.
 * The buffer is calculated per 90 minutes and carried across partial blocks. */
export const VISIT_MINUTES = 12;
export const HOLD_MS = 120_000;
type Range = { startTime: string; endTime: string; maxPatients?: number | null };
export function minute(t: string): number {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) return -1;
  return Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
}
export function clock(m: number): string {
  return String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
}
export function capacity(minutes: number): number {
  return Math.max(0, Math.floor((minutes * 5) / (6 * VISIT_MINUTES)));
}
export function windows(range: Range): string[] {
  const from = minute(range.startTime),
    to = minute(range.endTime);
  if (from < 0 || to <= from) return [];
  const starts: string[] = [];
  // Distribute spare minutes between blocks. Cumulative rounding preserves
  // the advertised total even for 4h, 6h and non-hour sessions.
  for (let t = from; t < to; t += 90) {
    const end = Math.min(t + 90, to);
    const count = capacity(end - from) - starts.length;
    const first = Math.min(t, end - count * VISIT_MINUTES);
    for (let i = 0; i < count; i++) starts.push(clock(first + i * VISIT_MINUTES));
  }
  return starts;
}
export function validRanges(slots: Range[]): boolean {
  if (
    !Array.isArray(slots) ||
    slots.some((s) => !s || typeof s.startTime !== "string" || typeof s.endTime !== "string")
  )
    return false;
  const sorted = [...slots].sort((a, b) => a.startTime.localeCompare(b.startTime));
  return sorted.every(
    (slot, i) =>
      minute(slot.startTime) >= 0 &&
      minute(slot.endTime) > minute(slot.startTime) &&
      (!i || sorted[i - 1]!.endTime <= slot.startTime) &&
      (slot.maxPatients == null || (Number.isSafeInteger(slot.maxPatients) && slot.maxPatients >= 0))
  );
}
export function validWeek(days: { day: string; slots: Range[]; isClosed?: boolean }[]) {
  const names = new Set<string>();
  return (
    Array.isArray(days) &&
    days.every((d) => {
      if (
        !d ||
        typeof d.day !== "string" ||
        !/^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)$/i.test(d.day) ||
        names.has(d.day.toLowerCase())
      )
        return false;
      names.add(d.day.toLowerCase());
      return d.isClosed === true || (validRanges(d.slots) && d.slots.length > 0);
    })
  );
}
export function dayRanges(raw: string | undefined, day: string): Range[] {
  try {
    const rows = JSON.parse(raw || "[]");
    if (!validWeek(rows)) return [];
    const row = rows.find((d: { day: string }) => d.day.toLowerCase() === day.toLowerCase());
    return row && !row.isClosed ? row.slots : [];
  } catch {
    return [];
  }
}

export function scheduledRanges(raw: string | undefined, parent: string | undefined, day: string): Range[] {
  const doctor = dayRanges(raw || parent, day);
  const hours = parent && raw ? dayRanges(parent, day) : undefined;
  const ranges: Range[] = [];
  for (const session of doctor) {
    let remaining = session.maxPatients ?? Infinity;
    for (const open of (hours ?? [session]).slice().sort((a, b) => a.startTime.localeCompare(b.startTime))) {
      const startTime = session.startTime > open.startTime ? session.startTime : open.startTime;
      const endTime = session.endTime < open.endTime ? session.endTime : open.endTime;
      if (endTime <= startTime) continue;
      const limit = Math.min(remaining, capacity(minute(endTime) - minute(startTime)));
      ranges.push({ startTime, endTime, maxPatients: limit });
      remaining -= limit;
    }
  }
  return ranges.sort((a, b) => a.startTime.localeCompare(b.startTime));
}
