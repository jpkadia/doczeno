import { test } from "node:test";
import assert from "node:assert/strict";
import {
  capacity,
  clock,
  minute,
  windows,
  validWeek,
  scheduledRanges,
} from "../src/services/appointment-plan";

test("all session lengths have the advertised capacity and 12 non-overlapping minutes per patient", () => {
  for (let span = 1; span < 1440; span++) {
    const visits = windows({ startTime: "00:00", endTime: clock(span) }).map(minute);
    assert.equal(visits.length, capacity(span));
    assert.ok(
      visits.every((m, i) => m >= 0 && m + 12 <= span && (!i || visits[i - 1]! + 12 <= m)),
      String(span)
    );
  }
});
test("9 to noon has 12 visits, two 18 minute buffers and an actual 10 AM", () => {
  assert.deepEqual(windows({ startTime: "09:00", endTime: "12:00" }), [
    "09:00",
    "09:12",
    "09:24",
    "09:36",
    "09:48",
    "10:00",
    "10:30",
    "10:42",
    "10:54",
    "11:06",
    "11:18",
    "11:30",
  ]);
  assert.deepEqual([60, 90, 120, 180, 240, 360, 420, 480].map(capacity), [4, 6, 8, 12, 16, 25, 29, 33]);
});
test("limits only lower capacity. A break cannot reset a doctor's own limit", () => {
  const day = "Monday";
  const schedule = (n?: number) =>
    JSON.stringify([{ day, slots: [{ startTime: "09:00", endTime: "12:00", maxPatients: n }] }]);
  for (const [n, want] of [
    [undefined, 12],
    [100, 12],
    [0, 0],
    [7, 7],
  ] as const)
    assert.equal(scheduledRanges(schedule(n), undefined, day)[0]?.maxPatients, want);
  const hospital = JSON.stringify([
    {
      day,
      slots: [
        { startTime: "09:30", endTime: "10:30" },
        { startTime: "11:00", endTime: "13:00" },
      ],
    },
  ]);
  assert.deepEqual(
    scheduledRanges(schedule(6), hospital, day).map((s) => s.maxPatients),
    [4, 2]
  );
  assert.deepEqual(scheduledRanges("broken", undefined, day), []);
  const a = { day, slots: [{ startTime: "09:00", endTime: "12:00" }] };
  assert.equal(validWeek([a, a]), false);
  assert.equal(validWeek([{ day, slots: [...a.slots, { startTime: "10:00", endTime: "13:00" }] }]), false);
});
