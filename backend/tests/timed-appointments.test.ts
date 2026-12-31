import { beforeEach, describe, it, expect, vi } from "vitest";
import { Appointment, Doctor, SlotCounter } from "@/models";
import { clearTestDatabase } from "./setup";
import {
  createOnlyDoctorFixture,
  getTodayIstDateStr,
  createHospitalFixture,
  createHospitalDoctorFixture,
} from "./helpers/fixtures";
import { AppointmentBookingService as Booking } from "@/services/appointment-booking.service";
import { scheduleWrite } from "@/services/appointment-schedule-guard";
import { DAY_NAMES } from "@/services/appointment-schedule.service";
import { issueTicket, verifyTicket } from "@/services/appointment-ticket";

import { createApp } from "@/app";
import request from "supertest";
const app = createApp();
const submit = (path: string, body: object) =>
  request(app)
    .post("/api/v1/appointments" + path)
    .send(body);
const dayPlan = (end = "12:00") =>
  JSON.stringify(
    DAY_NAMES.map((day) => ({
      day,
      slots: [
        { startTime: "09:00", endTime: end, maxPatients: 100 },
        { startTime: "16:00", endTime: "19:00", maxPatients: 4 },
      ],
    }))
  );
async function clinic() {
  const { doctor } = await createOnlyDoctorFixture();
  doctor.consultationHours = dayPlan();
  await doctor.save();
  const date = getTodayIstDateStr(),
    doctorId = String(doctor._id);
  const day = () => Booking.resolveDoctorSlotsForDate({ doctor, dateInput: date });
  const input = (i: number, scheduledStart?: string) => ({
    doctorId,
    appointmentDate: date,
    patientName: "Visit " + i,
    patientPhone: "987650" + String(i).padStart(4, "0"),
    patientAge: 30,
    notes: "Review",
    timeSlot: "Morning",
    scheduledStart,
  });
  return { doctor, doctorId, input, day, date };
}
describe("12-minute appointments", () => {
  beforeEach(clearTestDatabase);
  it("reserves a single actual 10 AM across channels and never exceeds the session budget", async () => {
    const { input, day } = await clinic();
    const result = await Promise.allSettled(
      ["SLUG_ADMIN", "WALK_IN", "WEBSITE_FORM"].map((source, i) =>
        Booking.bookAppointment({ ...input(i, "10:00"), source })
      )
    );
    expect(result.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const booked = await Appointment.findOne();
    expect(booked?.scheduledTime).toBe("10:00 AM - 10:12 AM");
    const flood = await Promise.allSettled(
      Array.from({ length: 22 }, (_, i) => Booking.bookAppointment(input(i + 10)))
    );
    expect(flood.filter((r) => r.status === "fulfilled")).toHaveLength(11);
    const rows = await Appointment.find();
    expect(new Set(rows.map((r) => r.scheduledStart)).size).toBe(12);
    expect((await day()).slots[0]).toMatchObject({ remainingSeats: 0, bookedCount: 12, maxPatients: 12 });
  });
  it("does not erase an existing queue if a schedule is edited", async () => {
    const { input, doctor, day } = await clinic();
    await Booking.bookAppointment(input(1));
    const change = { consultationHours: dayPlan("12:15") };
    await expect(
      scheduleWrite("doctor", doctor._id, change, async () => Doctor.updateOne({ _id: doctor._id }, change))
    ).rejects.toMatchObject({ code: "SCHEDULE_CONFLICT" });
    doctor.consultationHours = change.consultationHours;
    expect((await day()).slots[0]).toMatchObject({ conflict: true, remainingSeats: 0 });
  });
  it("holds expire precisely without depending on MongoDB TTL cleanup; no last-minute walk-in", async () => {
    const { input, day, doctorId, date } = await clinic();
    expect(
      await Booking.reserveReview({
        doctorId,
        date,
        slotKey: "09:00-12:00",
        key: "key",
        owner: "owner",
        preferred: "10:00",
      })
    ).toBe("10:00");
    expect((await day()).slots[0]?.availableStarts).not.toContain("10:00");
    await expect(Booking.bookAppointment(input(2, "10:00"))).rejects.toMatchObject({ code: "INVALID_SLOT" });
    vi.setSystemTime(Date.now() + 120001);
    expect((await day()).slots[0]?.availableStarts).toContain("10:00");
    vi.setSystemTime(new Date(date + "T11:59:00+05:30"));
    await expect(Booking.bookAppointment({ ...input(3), source: "WALK_IN" })).rejects.toMatchObject({
      code: "SLOT_FULL",
    });
  });
  it("serves by scheduled time, retains issued numbers and advances on deletion or cancellation exactly once", async () => {
    const { input, day, doctorId, date } = await clinic();
    const late = await Booking.bookAppointment(input(1, "10:00"));
    const early = await Booking.bookAppointment(input(2, "09:00"));
    const last = await Booking.bookAppointment(input(3, "11:06"));
    const other = await Booking.bookAppointment({ ...input(4, "16:00"), timeSlot: "Evening" });
    const key = { doctorId, dateStr: date, slotKey: late.slotKey };
    expect((await Booking.callNextToken(key)).currentServingToken).toBe(early.tokenNumber);
    await expect(Booking.callNextToken({ ...key, expectedToken: 0 })).rejects.toMatchObject({
      code: "QUEUE_CHANGED",
    });
    await Booking.deleteVisit(early.appointment, "ONLY_DOCTOR");
    expect((await Booking.getLiveQueueSummary(key)).currentServingToken).toBe(late.tokenNumber);
    await Booking.releaseSlotOnCancellation(late.appointment, "ONLY_DOCTOR");
    await Booking.deleteVisit(late.appointment, "ONLY_DOCTOR");
    expect((await Booking.getLiveQueueSummary(key)).currentServingToken).toBe(last.tokenNumber);
    expect((await SlotCounter.findOne({ doctorId, slotKey: late.slotKey }))?.activeCount).toBe(1);
    expect((await day()).slots[0]?.remainingSeats).toBe(11);
    expect((await Appointment.findById(other.appointment._id))?.status).toBe("PENDING");
  });
  it("confirms a form hold once even after a lost response, updates live status, then retires the ticket", async () => {
    const { input, doctor, day } = await clinic();
    const details = { ...input(12, "10:00"), source: "WEBSITE_FORM", timeSlot: "09:00 AM - 12:00 PM" };
    const lease = await submit("/hold", details).expect(200);
    expect((await day()).slots[0]?.remainingSeats).toBe(11);
    const form = { ...details, formHold: lease.body.key };
    const first = await submit("", form).expect(201);
    const retry = await submit("", form).expect(201);
    const appointmentId = first.body.data.appointmentId;
    expect(
      (await submit("/live-status", { ticket: first.body.data.liveTicket }).expect(200)).body.status
    ).toBe("PENDING");
    expect(retry.body.data.appointmentId).toBe(appointmentId);
    await submit("", { ...form, patientName: "Another person" }).expect(409);
    expect(await Appointment.countDocuments()).toBe(1);
    const status = await submit("/check-status", {
      appointmentId,
      phone: form.patientPhone,
      slug: doctor.slug,
    }).expect(200);
    expect(status.body.data.timeSlot).toBe("10:00 AM - 10:12 AM");
    const ticket = status.body.data.liveTicket;
    await submit("/live-status", { ticket: ticket + "x" }).expect(403);
    const row = await Appointment.findOne({ appointmentId }).orFail();
    await Booking.updateVisit(row, "CHECKED_IN", "ONLY_DOCTOR");
    const live = await submit("/live-status", { ticket }).expect(200);
    expect(live.body.checkedInAt).toBeTruthy();
    expect(live.body.patientPhone).toBeUndefined();
    await Booking.updateVisit(row, "CANCELLED", "ONLY_DOCTOR");
    expect((await submit("/live-status", { ticket }).expect(200)).body.status).toBe("CANCELLED");
    await submit("", form).expect(409);
    await Booking.deleteVisit(row, "ONLY_DOCTOR");
    await submit("/live-status", { ticket }).expect(404);
    expect((await day()).slots[0]?.remainingSeats).toBe(12);
  });
  it("releases abandoned reviews and refuses confirmation of an expired one", async () => {
    const { input, day } = await clinic();
    const details = { ...input(12, "10:00"), source: "WEBSITE_FORM", timeSlot: "09:00 AM - 12:00 PM" };
    const { body } = await submit("/hold", details).expect(200);
    await submit("/release-hold", body).expect(204);
    expect((await day()).slots[0]?.availableStarts).toContain("10:00");
    const again = await submit("/hold", details).expect(200);
    vi.setSystemTime(Date.now() + 120001);
    await submit("", { ...details, formHold: again.body.key }).expect(409);
    expect(await Appointment.countDocuments()).toBe(0);
  });
  it("pauses only one session and rechecks remaining time after a delay", async () => {
    const { doctorId, date, day, input } = await clinic();
    vi.setSystemTime(new Date(date + "T09:00:00+05:30"));
    const key = { doctorId, dateStr: date, slotKey: "09:00-12:00" };
    await Booking.callNextToken({ ...key, operation: "pause" });
    const paused = (await day()).slots;
    expect(paused[0]?.remainingSeats).toBe(0);
    expect(paused[1]?.remainingSeats).toBe(4);
    await expect(Booking.bookAppointment(input(1))).rejects.toMatchObject({ code: "SLOT_FULL" });
    await Booking.callNextToken({ ...key, operation: "resume" });
    expect((await day()).slots[0]?.availableStarts?.[0]).toBe("09:00");
    await Booking.callNextToken({ ...key, operation: "delay" });
    expect((await day()).slots[0]?.availableStarts?.[0]).toBe("09:24");
  });
  it("rejects made-up ranges and conflicting clock times without a fallback booking", async () => {
    const { input } = await clinic();
    for (const timeSlot of ["10:00 AM - 10:30 AM", "10:30 AM"]) {
      await expect(Booking.bookAppointment({ ...input(10, "10:00"), timeSlot })).rejects.toMatchObject({
        code: "INVALID_SLOT",
      });
    }
    expect(await Appointment.countDocuments()).toBe(0);
  });
  it("agrees on the next patient after an earlier arrival is overdue, without cancelling the missed visit", async () => {
    const { input, doctorId, date } = await clinic();
    const earlier = await Booking.bookAppointment(input(11, "09:00"));
    const present = await Booking.bookAppointment(input(12, "09:12"));
    const key = { doctorId, dateStr: date, slotKey: earlier.slotKey };
    await Booking.updateVisit(present.appointment, "CHECKED_IN", "ONLY_DOCTOR");
    vi.setSystemTime(new Date(date + "T09:04:00+05:30"));
    expect((await Booking.getLiveQueueSummary(key)).nextTokenNumber).toBe(earlier.tokenNumber);
    vi.setSystemTime(new Date(date + "T09:12:00+05:30"));
    expect((await Booking.getLiveQueueSummary(key)).nextTokenNumber).toBe(present.tokenNumber);
    expect((await Booking.getAppointmentLiveQueueStatus(present.appointment)).patientsAhead).toBe(0);
    expect((await Booking.callNextToken(key)).currentServingToken).toBe(present.tokenNumber);
    expect((await Appointment.findById(earlier.appointment._id))?.status).toBe("PENDING");
  });
  it("rolls back a failed in-session move and commits a successful move with the same patient", async () => {
    const { doctorId, date, input, day, doctor } = await clinic();
    const slotKey = "09:00-12:00",
      owner = "chat-1";
    const chat = (key: string, time: string, replaceId?: string) =>
      Booking.bookAppointment({
        ...input(20, time),
        notes: "skin rash",
        patientName: "Raj Patel",
        source: "AI_CHATBOT",
        timeSlot: "09:00 AM - 12:00 PM",
        chatbotBookingKey: key,
        replaceId,
        reviewedDoctor: { name: doctor.doctorName, specialization: doctor.specialization },
      });
    const original = "a".repeat(24),
      replacement = "b".repeat(24);
    await Booking.reserveReview({ doctorId, date, slotKey, owner, key: original, preferred: "10:00" });
    await chat(original, "10:00");
    await expect(chat(replacement, "10:30", original)).rejects.toMatchObject({ code: "INVALID_SLOT" });
    expect((await Appointment.findById(original))?.status).toBe("PENDING");
    expect((await day()).slots[0]?.remainingSeats).toBe(11);
    await Booking.reserveReview({ doctorId, date, slotKey, owner, key: replacement, preferred: "10:30" });
    const moved = await chat(replacement, "10:30", original);
    expect(moved.appointment.scheduledStart).toBe("10:30");
    expect((await Appointment.findById(original))?.status).toBe("CANCELLED");
    expect((await day()).slots[0]?.remainingSeats).toBe(11);
    expect((await day()).slots[0]?.availableStarts).toContain("10:00");
  });
  it("uses the doctor's actual hospital hours for the calendar and refuses a different doctor's ID", async () => {
    const { org } = await createHospitalFixture();
    const { doctor } = await createHospitalDoctorFixture(org._id, org.slug);
    const other = await createOnlyDoctorFixture();
    doctor.consultationHours = dayPlan();
    await doctor.save();
    org.workingHours = JSON.stringify(
      DAY_NAMES.map((day) => ({ day, slots: [{ startTime: "10:00", endTime: "11:00" }] }))
    );
    await org.save();
    const query = {
      organizationId: String(org._id),
      doctorId: String(doctor._id),
      date: getTodayIstDateStr(),
    };
    for (const path of ["/slots", "/available-days"]) {
      const get = () => request(app).get("/api/v1/appointments" + path);
      const res = await get().query(query).expect(200);
      expect(res.body.data.days[0]).toMatchObject({ isOpen: true, formattedHours: "10:00 - 11:00" });
      if (path === "/slots")
        expect(res.body.data.slots[0]).toMatchObject({ maxPatients: 4, remainingSeats: 4 });
      await get()
        .query({ ...query, doctorId: String(other.doctor._id) })
        .expect(404);
    }
    org.weeklyOff = DAY_NAMES[new Date(query.date + "T00:00:00Z").getUTCDay()]!;
    await org.save();
    const res = await request(app).get("/api/v1/appointments/slots").query(query).expect(200);
    expect(res.body.data.days[0].isOpen).toBe(false);
    expect(res.body.data.slots).toEqual([]);
  });
  it("limits live tickets to one visit and rejects tampering", () => {
    const ticket = issueTicket("visit", "doctor", false);
    expect(verifyTicket(ticket)?.id).toBe("visit");
    expect(verifyTicket("x" + ticket)).toBeUndefined();
  });

  it("includes legacy appointments without slotKey in live queue and sets checkedInAt on manual finish advance", async () => {
    const { doctor, doctorId, date } = await clinic();
    const early = await Appointment.create({
      appointmentId: "LEGACY-1",
      doctorId: doctor._id,
      patientName: "Legacy One",
      patientAge: 35,
      patientPhone: "9876501111",
      appointmentDate: new Date(date + "T00:00:00Z"),
      timeSlot: "09:00 AM - 12:00 PM",
      // intentionally omit slotKey and scheduledStart to mimic legacy data
      tokenNumber: 1,
      status: "PENDING",
      notes: "Follow-up",
    });
    const next = await Appointment.create({
      appointmentId: "LEGACY-2",
      doctorId: doctor._id,
      patientName: "Legacy Two",
      patientAge: 40,
      patientPhone: "9876502222",
      appointmentDate: new Date(date + "T00:00:00Z"),
      timeSlot: "09:00 AM - 12:00 PM",
      tokenNumber: 2,
      status: "PENDING",
      notes: "Checkup",
    });
    await SlotCounter.create({
      doctorId: doctor._id,
      dateKey: date,
      slotKey: "09:00-12:00",
      slotLabel: "09:00 AM - 12:00 PM",
      activeCount: 2,
      lastTokenNumber: 2,
      currentServingToken: 0,
    });
    const key = { doctorId, dateStr: date, slotKey: "09:00-12:00" };
    // Queue lookup finds legacy row even without slotKey field
    const status = await Booking.getAppointmentLiveQueueStatus(next);
    expect(status.patientsAhead).toBe(1);

    const started = await Booking.callNextToken(key);
    expect(started.currentServingToken).toBe(1);

    // Manually completing token #1 advances to token #2 and sets startedAt + checkedInAt
    await Booking.updateVisit(early, "COMPLETED", "ONLY_DOCTOR");
    const after = await Booking.getLiveQueueSummary(key);
    expect(after.currentServingToken).toBe(2);
    const refreshedNext = await Appointment.findById(next._id).lean();
    expect(refreshedNext?.startedAt).toBeTruthy();
    expect(refreshedNext?.checkedInAt).toBeTruthy();
  });
});
