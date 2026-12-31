import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import request from "supertest";
import { createApp } from "@/app";
import {
  Appointment,
  SlotCounter,
} from "@/models";
import { AppointmentHold } from "@/models/AppointmentHold";
import { AppointmentBookingService as Booking } from "@/services/appointment-booking.service";
import { getActiveSseCounts } from "@/services/appointment-events";
import { DAY_NAMES } from "@/services/appointment-schedule.service";
import { clearTestDatabase } from "./setup";
import {
  bookWebsiteAppointment,
  createHospitalDoctorFixture,
  createHospitalFixture,
  createOnlyDoctorFixture,
  getTodayIstDateStr,
} from "./helpers/fixtures";

const app = createApp();
const req = (method: "get" | "post", path: string) =>
  method === "get" ? request(app).get(path) : request(app).post(path);

describe("Appointment Security & Real-World OPD Loophole Fixes", () => {
  beforeEach(async () => {
    await clearTestDatabase();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("blocks cross-tenant leak and regex injection in GET /api/v1/appointments?search=", async () => {
    const { org: orgA, token: hospTokenA } = await createHospitalFixture({ slug: "hosp-a" });
    const { doctor: docA } = await createHospitalDoctorFixture(orgA._id, orgA.slug, {
      slug: "doc-a",
      doctorName: "Doc Alpha",
    });
    const { org: orgB } = await createHospitalFixture({ slug: "hosp-b" });
    const { doctor: docB } = await createHospitalDoctorFixture(orgB._id, orgB.slug, {
      slug: "doc-b",
      doctorName: "Doc Beta",
    });
    const { doctor: soloA, token: soloTokenA } = await createOnlyDoctorFixture({ slug: "solo-a" });

    const today = getTodayIstDateStr();
    await Booking.bookAppointment({
      doctorId: String(docA._id),
      organizationId: String(orgA._id),
      patientName: "Alpha Patient",
      patientAge: 30,
      patientPhone: "9876500001",
      appointmentDate: today,
      timeSlot: "09:00 AM - 08:00 PM",
      notes: "Routine",
      source: "SLUG_ADMIN",
    });
    await Booking.bookAppointment({
      doctorId: String(docB._id),
      organizationId: String(orgB._id),
      patientName: "Alpha Secret Leak",
      patientAge: 31,
      patientPhone: "9876500002",
      appointmentDate: today,
      timeSlot: "09:00 AM - 08:00 PM",
      notes: "Private",
      source: "SLUG_ADMIN",
    });
    await Booking.bookAppointment({
      doctorId: String(soloA._id),
      patientName: "Alpha Solo",
      patientAge: 32,
      patientPhone: "9876500003",
      appointmentDate: today,
      timeSlot: "09:00 AM - 08:00 PM",
      notes: "Solo check",
      source: "SLUG_ADMIN",
    });

    // Hospital A search for "Alpha" MUST return ONLY Hospital A's patient
    const hospSearch = await request(app)
      .get("/api/v1/appointments")
      .set("Authorization", `Bearer ${hospTokenA}`)
      .query({ search: "Alpha" });
    expect(hospSearch.status).toBe(200);
    expect(hospSearch.body.data.appointments).toHaveLength(1);
    expect(hospSearch.body.data.appointments[0].patientName).toBe("Alpha Patient");

    // Solo doctor search for "Alpha" MUST return ONLY Solo A's patient
    const soloSearch = await request(app)
      .get("/api/v1/appointments")
      .set("Authorization", `Bearer ${soloTokenA}`)
      .query({ search: "Alpha" });
    expect(soloSearch.status).toBe(200);
    expect(soloSearch.body.data.appointments).toHaveLength(1);
    expect(soloSearch.body.data.appointments[0].patientName).toBe("Alpha Solo");

    // Unescaped regex characters like "(" or "[" must NOT throw 500
    const regexSearch = await request(app)
      .get("/api/v1/appointments")
      .set("Authorization", `Bearer ${hospTokenA}`)
      .query({ search: "([unclosed.*" });
    expect(regexSearch.status).toBe(200);
    expect(regexSearch.body.data.appointments).toHaveLength(0);
  });

  it("allows direct mobile-number status lookup without OTP while keeping cancellation protected by ID + full phone", async () => {
    const { doctor, website } = await createOnlyDoctorFixture({ slug: "direct-phone-clinic" });
    const today = getTodayIstDateStr();
    const bookRes = await bookWebsiteAppointment(req, {
      doctorId: String(doctor._id),
      patientName: "Priya Patel",
      patientAge: 29,
      patientPhone: "9876543210",
      appointmentDate: today,
      timeSlot: "09:00 AM - 08:00 PM",
      notes: "Skin rash",
    });
    expect(bookRes.status).toBe(201);
    const apptId = bookRes.body.data.appointmentId;

    // 1. Direct phone-only check-status succeeds without OTP and hides phone
    const statusRes = await request(app)
      .post("/api/v1/appointments/check-status")
      .send({ phone: "9876543210", slug: website.slug });
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.foundBy).toBe("PHONE");
    expect(statusRes.body.appointments).toHaveLength(1);
    expect(statusRes.body.appointments[0].appointmentId).toBe(apptId);
    expect(JSON.stringify(statusRes.body)).not.toContain("9876543210");

    // 2. Cancellation still requires both Appointment ID and full matching mobile number
    const cancelPhoneOnly = await request(app)
      .post("/api/v1/appointments/cancel")
      .send({ phone: "9876543210", slug: website.slug });
    expect(cancelPhoneOnly.status).toBe(400);

    const cancelOk = await request(app)
      .post("/api/v1/appointments/cancel")
      .send({ appointmentId: apptId, phone: "9876543210", slug: website.slug });
    expect(cancelOk.status).toBe(200);
    expect(cancelOk.body.data.status).toBe("CANCELLED");

    // 3. Cross-tenant lookup does not leak appointments
    const { website: otherSite } = await createOnlyDoctorFixture({ slug: "other-phone-clinic" });
    const crossTenant = await request(app)
      .post("/api/v1/appointments/check-status")
      .send({ phone: "9876543210", slug: otherSite.slug });
    expect(crossTenant.status).toBe(404);
  });

  it("requires formHold on public WEBSITE_FORM bookings and caps active holds per phone and per IP", async () => {
    const { doctor } = await createOnlyDoctorFixture({ slug: "hold-guard-clinic" });
    const today = getTodayIstDateStr();
    const base = {
      doctorId: String(doctor._id),
      patientName: "Hold Test",
      patientAge: 28,
      patientPhone: "9876511111",
      appointmentDate: today,
      timeSlot: "09:00 AM - 08:00 PM",
      notes: "Consultation",
      source: "WEBSITE_FORM",
    };

    // Skipping /hold must be rejected
    const skippedHold = await request(app).post("/api/v1/appointments").send(base);
    expect(skippedHold.status).toBe(400);
    expect(skippedHold.body.code).toBe("HOLD_REQUIRED");

    const slotsRes = await request(app).get("/api/v1/appointments/slots").query({ doctorId: base.doctorId, date: today });
    const starts: string[] = slotsRes.body.data.slots[0].availableStarts;
    expect(starts.length).toBeGreaterThanOrEqual(4);
    const label: string = slotsRes.body.data.slots[0].displayLabel;

    // First hold succeeds
    const h1 = await request(app)
      .post("/api/v1/appointments/hold")
      .send({ ...base, timeSlot: label, scheduledStart: starts[0] });
    expect(h1.status).toBe(200);

    // Same phone trying a second simultaneous hold is blocked
    const dupPhoneHold = await request(app)
      .post("/api/v1/appointments/hold")
      .send({ ...base, timeSlot: label, scheduledStart: starts[1] });
    expect(dupPhoneHold.status).toBe(429);
    expect(dupPhoneHold.body.code).toBe("HOLD_PHONE_LIMIT");

    // Different phones from same IP can hold up to 3 total; 4th is blocked
    const h2 = await request(app)
      .post("/api/v1/appointments/hold")
      .send({ ...base, patientPhone: "9876522222", timeSlot: label, scheduledStart: starts[1] });
    const h3 = await request(app)
      .post("/api/v1/appointments/hold")
      .send({ ...base, patientPhone: "9876533333", timeSlot: label, scheduledStart: starts[2] });
    const h4 = await request(app)
      .post("/api/v1/appointments/hold")
      .send({ ...base, patientPhone: "9876544444", timeSlot: label, scheduledStart: starts[3] });
    expect(h2.status).toBe(200);
    expect(h3.status).toBe(200);
    expect(h4.status).toBe(429);
    expect(h4.body.code).toBe("HOLD_LIMIT_EXCEEDED");

    expect(await AppointmentHold.countDocuments({ doctorId: doctor._id })).toBe(3);
  });

  it("prevents duplicate active bookings across WEBSITE_FORM and CONFIRMED status", async () => {
    const { doctor } = await createOnlyDoctorFixture({ slug: "dup-visit-clinic" });
    const today = getTodayIstDateStr();

    const first = await bookWebsiteAppointment(req, {
      doctorId: String(doctor._id),
      patientName: "Asha Mehta",
      patientAge: 34,
      patientPhone: "9876599999",
      appointmentDate: today,
      timeSlot: "09:00 AM - 08:00 PM",
      notes: "Cough",
    });
    expect(first.status).toBe(201);

    // Move first booking to CONFIRMED — duplicate must STILL be blocked!
    await Appointment.updateOne({ _id: first.body.data.appointment._id }, { $set: { status: "CONFIRMED" } });

    const second = await bookWebsiteAppointment(req, {
      doctorId: String(doctor._id),
      patientName: "asha   mehta",
      patientAge: 34,
      patientPhone: "+91 98765 99999",
      appointmentDate: today,
      timeSlot: "09:00 AM - 08:00 PM",
      notes: "Cough again",
    });
    expect(second.status).toBe(409);
    expect(second.body.code).toBe("DUPLICATE_VISIT");

    // Family member with same phone but different name IS allowed
    const family = await bookWebsiteAppointment(req, {
      doctorId: String(doctor._id),
      patientName: "Rohan Mehta",
      patientAge: 10,
      patientPhone: "9876599999",
      appointmentDate: today,
      timeSlot: "09:00 AM - 08:00 PM",
      notes: "Fever",
    });
    expect(family.status).toBe(201);
  });

  it("defaults desk bookings to CONFIRMED, allows undoing PATIENT_NOT_COME, and serves early checked-in patient over absent overdue patient", async () => {
    const { doctor } = await createOnlyDoctorFixture({ slug: "opd-logic-clinic" });
    doctor.consultationHours = JSON.stringify(
      DAY_NAMES.map((day) => ({ day, slots: [{ startTime: "09:00", endTime: "12:00", maxPatients: 12 }] }))
    );
    await doctor.save();
    const today = getTodayIstDateStr();
    const doctorId = String(doctor._id);

    vi.setSystemTime(new Date(today + "T08:50:00+05:30"));
    const first = await Booking.bookAppointment({
      doctorId,
      patientName: "Absent Patient",
      patientAge: 30,
      patientPhone: "9876500111",
      appointmentDate: today,
      timeSlot: "09:00 AM - 12:00 PM",
      scheduledStart: "09:00",
      notes: "Checkup",
      source: "WALK_IN",
    });
    expect(first.appointment.status).toBe("CONFIRMED");

    const second = await Booking.bookAppointment({
      doctorId,
      patientName: "Present Patient",
      patientAge: 31,
      patientPhone: "9876500222",
      appointmentDate: today,
      timeSlot: "09:00 AM - 12:00 PM",
      scheduledStart: "09:12",
      notes: "Checkup",
      source: "SLUG_ADMIN",
    });
    expect(second.appointment.status).toBe("CONFIRMED");

    // At 09:06, 09:00 is overdue & absent, while 09:12 is already checked in -> serve 09:12 immediately!
    await Booking.updateVisit(second.appointment, "CHECKED_IN", "ONLY_DOCTOR");
    vi.setSystemTime(new Date(today + "T09:06:00+05:30"));
    const summary = await Booking.getLiveQueueSummary({ doctorId, dateStr: today, slotKey: "09:00-12:00" });
    expect(summary.nextTokenNumber).toBe(second.tokenNumber);

    // Accidental PATIENT_NOT_COME can be undone back to CONFIRMED / CHECKED_IN
    await Booking.updateVisit(first.appointment, "PATIENT_NOT_COME", "ONLY_DOCTOR");
    const restored = await Booking.updateVisit(first.appointment, "CHECKED_IN", "ONLY_DOCTOR");
    expect(restored.status).toBe("CONFIRMED");
    expect(restored.checkedInAt).toBeTruthy();
    expect(restored.finishedAt).toBeUndefined();
  });

  it("never promises impossible clock times during a delay and never reports false 'You are Next!'", async () => {
    const { doctor } = await createOnlyDoctorFixture({ slug: "delay-clinic" });
    doctor.consultationHours = JSON.stringify(
      DAY_NAMES.map((day) => ({ day, slots: [{ startTime: "09:00", endTime: "12:00", maxPatients: 12 }] }))
    );
    await doctor.save();
    const today = getTodayIstDateStr();
    const doctorId = String(doctor._id);

    vi.setSystemTime(new Date(today + "T08:50:00+05:30"));
    for (let i = 0; i < 3; i++) {
      await Booking.bookAppointment({
        doctorId,
        patientName: `Queued ${i}`,
        patientAge: 30,
        patientPhone: `987650030${i}`,
        appointmentDate: today,
        timeSlot: "09:00 AM - 12:00 PM",
        scheduledStart: `09:${String(i * 12).padStart(2, "0")}`,
        notes: "Checkup",
        source: "WALK_IN",
      });
    }

    // At 09:30 with 3 unfinished patients waiting (36m backlog), 09:36/09:48/10:00 are impossible
    vi.setSystemTime(new Date(today + "T09:30:00+05:30"));
    const day = await Booking.resolveDoctorSlotsForDate({ doctor, dateInput: today });
    const starts = day.slots[0]?.availableStarts || [];
    expect(starts).not.toContain("09:36");
    expect(starts).not.toContain("09:48");
    expect(starts).not.toContain("10:00");
    expect(starts[0] && starts[0] >= "10:06").toBe(true);

    // Token missing from waiting list must NOT falsely report isNext=true
    await SlotCounter.updateOne(
      { doctorId: doctor._id, dateKey: today, slotKey: "09:00-12:00" },
      { $set: { currentServingToken: 1 } }
    );
    const missingInfo = await Booking.getAppointmentLiveQueueStatus({
      doctorId: doctor._id,
      appointmentDate: new Date(today + "T00:00:00.000Z"),
      timeSlot: "09:00 AM - 12:00 PM",
      slotKey: "09:00-12:00",
      tokenNumber: 999,
      status: "PENDING",
    });
    expect(missingInfo.isNext).toBe(false);
    expect(missingInfo.queueMessage).toMatch(/reception/i);
  });

  it("caps concurrent SSE connections per IP without leaking counters", async () => {
    const { doctor } = await createOnlyDoctorFixture({ slug: "sse-cap-clinic" });
    const doctorId = String(doctor._id);
    const resList: Array<{ req: any; destroy: () => void }> = [];
    const { appointmentStream } = await import("@/services/appointment-events");
    const { EventEmitter } = await import("node:events");

    const openMockSse = () => {
      const reqMock = { query: { doctor: doctorId }, ip: "203.0.113.5", headers: {}, socket: { remoteAddress: "203.0.113.5" } } as any;
      const resMock = Object.assign(new EventEmitter(), {
        statusCode: 200,
        writableEnded: false,
        writableNeedDrain: false,
        set: vi.fn(),
        flushHeaders: vi.fn(),
        write: vi.fn(),
        status(code: number) {
          this.statusCode = code;
          return this;
        },
        json: vi.fn(),
        sendStatus(code: number) {
          this.statusCode = code;
          return this;
        },
      }) as any;
      appointmentStream(reqMock, resMock);
      resList.push({ req: resMock, destroy: () => resMock.emit("close") });
      return resMock;
    };

    const opened = Array.from({ length: 10 }, openMockSse);
    expect(opened.every((r) => r.statusCode === 200)).toBe(true);
    const eleventh = openMockSse();
    expect(eleventh.statusCode).toBe(429);
    expect(eleventh.json).toHaveBeenCalledWith(expect.objectContaining({ code: "SSE_CONNECTION_LIMIT" }));

    for (const item of resList.slice(0, 10)) item.destroy();
    expect(getActiveSseCounts().total).toBe(0);
  });
});
