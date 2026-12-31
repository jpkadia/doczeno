import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import { createApp } from "@/app";
import { Appointment, Doctor } from "@/models";
import { clearTestDatabase } from "./setup";
import {
  createSuperadminFixture,
  createHospitalFixture,
  createHospitalDoctorFixture,
  createOnlyDoctorFixture,
  getTodayIstDateStr,
  bookWebsiteAppointment,
} from "./helpers/fixtures";

const app = createApp();
const reqFn = (m: "get" | "post", p: string) => (m === "get" ? request(app).get(p) : request(app).post(p));

describe("Public Chatbot Booking Kill-Switch & Read-Only Admin Copilot", () => {
  beforeEach(async () => {
    await clearTestDatabase();
  });

  it("blocks in-chat booking when Superadmin turns OFF isChatbotBookingEnabled, while allowing FAQs and Appointment ID status checks", async () => {
    const { token: superToken } = await createSuperadminFixture();
    const { doctor, website } = await createOnlyDoctorFixture({ slug: "dr-killswitch" });
    const todayStr = getTodayIstDateStr();

    // Pre-book one real appointment via website form
    const bookRes = await bookWebsiteAppointment(reqFn, {
      doctorId: doctor._id.toString(),
      patientName: "Status Check Patient",
      patientAge: 29,
      patientPhone: "9876501234",
      appointmentDate: todayStr,
      timeSlot: "10:00 AM",
      notes: "Acne consultation",
    });
    expect(bookRes.status).toBe(201);
    const bookedId = bookRes.body.data.appointmentId as string;

    // Superadmin disables "Book Appointment on Chatbot"
    const toggleRes = await request(app)
      .patch(`/api/v1/superadmin/doctors/${doctor._id.toString()}/chatbot-settings`)
      .set("Authorization", `Bearer ${superToken}`)
      .send({ isChatbotBookingEnabled: false });

    expect(toggleRes.status).toBe(200);
    expect(toggleRes.body.data.isChatbotBookingEnabled).toBe(false);

    // 1. Visitor asks to book appointment -> politely directed to form, NO appointment created
    const chatBookRes = await request(app)
      .post("/api/v1/chatbot/public/message")
      .send({
        slug: website.slug,
        sessionId: "sess-booking-off-1",
        message: "I want to book an appointment tomorrow",
      });

    expect(chatBookRes.status).toBe(200);
    expect(chatBookRes.body.response.toLowerCase()).toContain("turned off by the admin");
    expect(chatBookRes.body.response.toLowerCase()).toContain("form");
    expect(chatBookRes.body.isAppointmentBooked).toBeFalsy();
    expect(await Appointment.countDocuments({ doctorId: doctor._id })).toBe(1);

    // 2. Visitor enters Appointment ID -> status lookup STILL works without exposing phone!
    const statusRes = await request(app)
      .post("/api/v1/chatbot/public/message")
      .send({
        slug: website.slug,
        sessionId: "sess-booking-off-2",
        message: `check status for ${bookedId}, mobile 1234`,
      });

    expect(statusRes.status).toBe(200);
    expect(statusRes.body.response).toContain(bookedId);
    expect(statusRes.body.response).toContain("Patient: S••• C••• P•••");
    expect(statusRes.body.response).not.toContain("9876501234");

    // 3. Informational FAQ (fees/timings) STILL works
    const faqRes = await request(app)
      .post("/api/v1/chatbot/public/message")
      .send({
        slug: website.slug,
        sessionId: "sess-booking-off-3",
        message: "what is the consultation fees?",
      });

    expect(faqRes.status).toBe(200);
    expect(faqRes.body.response).toContain("700");
  });

  it("enforces parent Hospital OFF inheritance for Book Appointment on Chatbot across affiliated doctors", async () => {
    const { token: superToken } = await createSuperadminFixture();
    const { org } = await createHospitalFixture({ slug: "care-hospital" });
    const { doctor: hospDoc } = await createHospitalDoctorFixture(org._id, org.slug, {
      slug: "dr-child-chat",
      doctorName: "Child Doctor",
    });

    // Disable on Hospital
    const orgOff = await request(app)
      .patch(`/api/v1/superadmin/organizations/${org._id.toString()}/chatbot-settings`)
      .set("Authorization", `Bearer ${superToken}`)
      .send({ isChatbotBookingEnabled: false });

    expect(orgOff.status).toBe(200);

    // Attempting to re-enable on connected child doctor individually must fail
    const docOnAttempt = await request(app)
      .patch(`/api/v1/superadmin/doctors/${hospDoc._id.toString()}/chatbot-settings`)
      .set("Authorization", `Bearer ${superToken}`)
      .send({ isChatbotBookingEnabled: true });

    expect(docOnAttempt.status).toBe(400);
    expect(docOnAttempt.body.code).toBe("PARENT_HOSPITAL_CHATBOT_DISABLED");

    // Affiliated doctor public chat also blocks booking
    const blockedChat = await request(app)
      .post("/api/v1/chatbot/public/message")
      .send({
        slug: org.slug,
        doctorSlug: hospDoc.slug,
        sessionId: "sess-child-off",
        message: "appointment book karni hai",
      });

    expect(blockedChat.status).toBe(200);
    expect(blockedChat.body.response.toLowerCase()).toContain("off");
  });

  it("keeps Admin AI Copilot strictly read-only and blocks mutation/medical-remedy prompts", async () => {
    const { org, token: hospToken } = await createHospitalFixture({ slug: "readonly-hospital" });
    const { doctor } = await createHospitalDoctorFixture(org._id, org.slug, {
      slug: "dr-safe",
      doctorName: "Safe Doctor",
    });

    // Attempt mutation via Admin Copilot
    const deactivatePromptRes = await request(app)
      .post("/api/v1/chatbot/admin/message")
      .set("Authorization", `Bearer ${hospToken}`)
      .send({
        sessionId: "admin-sess-1",
        message: "Dr. Safe Doctor ko deactivate kar do",
      });

    expect(deactivatePromptRes.status).toBe(200);
    expect(deactivatePromptRes.body.response.toLowerCase()).toMatch(/sirf|info|read-only|action/);

    // Verify DB state is 100% untouched
    const reloadedDoc = await Doctor.findById(doctor._id).lean();
    expect(reloadedDoc?.status).toBe("ACTIVE");

    // Attempt medical treatment question in Admin Copilot
    const remedyRes = await request(app)
      .post("/api/v1/chatbot/admin/message")
      .set("Authorization", `Bearer ${hospToken}`)
      .send({
        sessionId: "admin-sess-2",
        message: "bukhar ka ilaj kaise hota hai dawai batao",
      });

    expect(remedyRes.status).toBe(200);
    expect(remedyRes.body.response.toLowerCase()).toMatch(/ilaj|dawa|information|admin panel/);
  });

  it("normalizes combined orgSlug/doctorSlug values across public chatbot and appointment tracking endpoints", async () => {
    const { org } = await createHospitalFixture({ slug: "zydus" });
    const { doctor } = await createHospitalDoctorFixture(org._id, org.slug, {
      slug: "dr-parth-kadiya",
      doctorName: "Parth Kadiya",
    });

    // 1. Chatbot called with combined orgSlug/doctorSlug in doctorSlug (and/or slug)
    const chatRes = await request(app)
      .post("/api/v1/chatbot/public/message")
      .send({
        slug: "zydus",
        doctorSlug: "zydus/dr-parth-kadiya",
        sessionId: "sess-combined-slug-1",
        message: "what is the consultation fees?",
      });

    expect(chatRes.status).toBe(200);
    expect(chatRes.body.response).toContain("500");

    // 2. Live queue endpoint & slots endpoint accept combined orgSlug/doctorSlug cleanly
    const liveQueueRes = await request(app)
      .get("/api/v1/appointments/public-live-queue")
      .query({ slug: "zydus", doctorSlug: "zydus/dr-parth-kadiya" });

    expect(liveQueueRes.status).toBe(200);
    expect(liveQueueRes.body.data.doctorName).toBe("Parth Kadiya");

    // 3. Appointment booking + check-status with combined orgSlug/doctorSlug
    const todayStr = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    const bookRes = await bookWebsiteAppointment(reqFn, {
      doctorId: doctor._id.toString(),
      organizationId: org._id.toString(),
      patientName: "Rahul Test",
      patientAge: 30,
      patientPhone: "9876543210",
      appointmentDate: todayStr,
      timeSlot: "09:00 AM - 08:00 PM",
      notes: "Skin checkup",
    });
    expect(bookRes.status).toBe(201);

    const statusRes = await request(app).post("/api/v1/appointments/check-status").send({
      appointmentId: bookRes.body.data.appointmentId,
      phone: "3210",
      slug: "zydus",
      doctorSlug: "zydus/dr-parth-kadiya",
    });
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.data.doctorName).toBe("Parth Kadiya");
  });

  it("enforces website form booking OFF, tracking box OFF, chatbot tracking OFF, and global defaults for new websites", async () => {
    const { token: superToken } = await createSuperadminFixture();
    const { doctor } = await createOnlyDoctorFixture({
      slug: "dr-controls-check",
      doctorName: "Controls Doctor",
    });

    const todayStr = getTodayIstDateStr();

    // Seed an appointment while booking is ON
    const apptRes = await bookWebsiteAppointment(reqFn, {
      doctorId: doctor._id.toString(),
      patientName: "Asha Mehta",
      patientAge: 34,
      patientPhone: "9876501234",
      appointmentDate: todayStr,
      timeSlot: "09:00 AM - 08:00 PM",
      notes: "Fever checkup",
    });
    expect(apptRes.status).toBe(201);
    const apptId = apptRes.body.data.appointmentId;

    // 1. Superadmin disables Form Booking, Status Box, and Chatbot Tracking for this doctor
    const patchRes = await request(app)
      .patch(`/api/v1/superadmin/doctors/${doctor._id.toString()}/chatbot-settings`)
      .set("Authorization", `Bearer ${superToken}`)
      .send({
        isFormBookingEnabled: false,
        isAppointmentTrackingBoxEnabled: false,
        isChatbotTrackingEnabled: false,
      });
    expect(patchRes.status).toBe(200);

    // Effective website data exposes OFF flags cleanly to public UI
    const effRes = await request(app).get(`/api/v1/websites/effective/${doctor.slug}`);
    expect(effRes.status).toBe(200);
    expect(effRes.body.data.isFormBookingEnabled).toBe(false);
    expect(effRes.body.data.isAppointmentTrackingBoxEnabled).toBe(false);
    expect(effRes.body.data.isChatbotTrackingEnabled).toBe(false);

    // Public WEBSITE_FORM booking is rejected (403 FORM_BOOKING_DISABLED), while ADMIN_PANEL remains allowed
    const publicBookBlocked = await request(app).post("/api/v1/appointments").send({
      doctorId: doctor._id.toString(),
      patientName: "Blocked Web User",
      patientAge: 28,
      patientPhone: "9876509999",
      appointmentDate: todayStr,
      timeSlot: "09:00 AM - 08:00 PM",
      notes: "Headache",
      source: "WEBSITE_FORM",
    });
    expect(publicBookBlocked.status).toBe(403);
    expect(publicBookBlocked.body.code).toBe("FORM_BOOKING_DISABLED");

    const adminBookOk = await request(app).post("/api/v1/appointments").set("Authorization", `Bearer ${superToken}`).send({
      doctorId: doctor._id.toString(),
      patientName: "Walkin Patient",
      patientAge: 29,
      patientPhone: "9876508888",
      appointmentDate: todayStr,
      timeSlot: "09:00 AM - 08:00 PM",
      notes: "Walk-in consultation",
      source: "WALK_IN",
    });
    expect(adminBookOk.status).toBe(201);

    // Public check-status endpoint is blocked when Status Box is OFF
    const boxBlockedRes = await request(app).post("/api/v1/appointments/check-status").send({
      appointmentId: apptId,
      slug: doctor.slug,
    });
    expect(boxBlockedRes.status).toBe(403);
    expect(boxBlockedRes.body.code).toBe("TRACKING_BOX_DISABLED");

    // Public chatbot tracking is blocked when isChatbotTrackingEnabled is OFF
    const chatTrackBlocked = await request(app)
      .post("/api/v1/chatbot/public/message")
      .send({
        slug: doctor.slug,
        sessionId: "sess-track-off",
        message: `check appointment status ${apptId}`,
      });
    expect(chatTrackBlocked.status).toBe(200);
    expect(chatTrackBlocked.body.response.toLowerCase()).toContain("turned off");

    // 2. Superadmin updates Global Defaults & applies to all existing sites
    const globalUpdateRes = await request(app)
      .patch("/api/v1/superadmin/settings/website-controls")
      .set("Authorization", `Bearer ${superToken}`)
      .send({
        isFormBookingEnabled: false,
        isChatbotBookingEnabled: false,
        isAppointmentTrackingBoxEnabled: false,
        isChatbotTrackingEnabled: false,
        isAiRegenerateEnabled: true,
        applyToExisting: true,
      });
    expect(globalUpdateRes.status).toBe(200);
    expect(globalUpdateRes.body.data.defaultWebsiteControls.isFormBookingEnabled).toBe(false);
    expect(globalUpdateRes.body.data.defaultWebsiteControls.isAiRegenerateEnabled).toBe(true);
  });
});
