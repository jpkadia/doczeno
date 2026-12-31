import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import mongoose from "mongoose";
import { createApp } from "@/app";
import { Organization } from "@/models";
import { WebsiteService } from "@/services/website.service";
import { detectLanguage } from "@/services/admin-assistant.service";
import { clearChatbotRateLimitState } from "@/middleware/chatbot-rate-limit";
import { clearTestDatabase } from "./setup";
import {
  createHospitalFixture,
  createHospitalDoctorFixture,
  createOnlyDoctorFixture,
  getTodayIstDateStr,
  bookWebsiteAppointment,
} from "./helpers/fixtures";

const app = createApp();

describe("Hospital & Hospital-Doctor Slug/ObjectId Resolution + Strict Per-Message Chatbot Language", () => {
  beforeEach(async () => {
    clearChatbotRateLimitState();
    await clearTestDatabase();
  });

  it("handles organization/doctor slugs safely across booking, slots, live-queue, check-slug, and WebsiteService without CastError", async () => {
    const { org, token: hospToken } = await createHospitalFixture({
      slug: "zydus",
      name: "Zydus Hospital",
      specialties: ["Cardiology", "Dermatology & Venereology"],
    });
    const { doctor } = await createHospitalDoctorFixture(org._id, org.slug, {
      slug: "dr-parth-kadiya",
      doctorName: "Parth Kadiya",
      specialization: "Cardiology",
    });

    const todayStr = getTodayIstDateStr();

    // 1. Repro from screenshot: POST /api/v1/appointments called with organizationId = "zydus" (slug string)
    const bookWithOrgSlug = await request(app).post("/api/v1/appointments").set("Authorization", `Bearer ${hospToken}`).send({
      doctorId: doctor._id.toString(),
      organizationId: "zydus",
      patientName: "Ramesh Walkin",
      patientAge: 28,
      patientPhone: "9081818478",
      appointmentDate: todayStr,
      timeSlot: "09:00 AM - 08:00 PM",
      notes: "Consultation",
      source: "SLUG_ADMIN",
    });
    expect(bookWithOrgSlug.status).toBe(201);
    expect(bookWithOrgSlug.body.data.tokenNumber).toBe(1);

    // 2. Book with combined doctor slug and org slug (both strings, no ObjectId)
    const reqFn = (m: "get" | "post", p: string) => (m === "get" ? request(app).get(p) : request(app).post(p));
    const bookWithBothSlugs = await bookWebsiteAppointment(reqFn, {
      doctorId: "zydus/dr-parth-kadiya",
      organizationId: "zydus",
      patientName: "Suresh Second",
      patientAge: 35,
      patientPhone: "9081818479",
      appointmentDate: todayStr,
      timeSlot: "09:00 AM - 08:00 PM",
      notes: "Checkup",
    });
    expect(bookWithBothSlugs.status).toBe(201);
    expect(bookWithBothSlugs.body.data.tokenNumber).toBe(2);

    // 3. Slots, available-days, public-live-queue, and admin queue tolerate slug inputs cleanly
    const slotsRes = await request(app)
      .get("/api/v1/appointments/slots")
      .query({ doctorId: "zydus/dr-parth-kadiya", organizationId: "zydus", date: todayStr });
    expect(slotsRes.status).toBe(200);
    expect(slotsRes.body.data.doctorName).toBe("Parth Kadiya");

    const availRes = await request(app)
      .get("/api/v1/appointments/available-days")
      .query({ doctorId: "zydus/dr-parth-kadiya", organizationId: "zydus" });
    expect(availRes.status).toBe(200);

    const queueRes = await request(app)
      .get("/api/v1/appointments/queue")
      .set("Authorization", `Bearer ${hospToken}`)
      .query({ doctorId: "dr-parth-kadiya", date: todayStr });
    expect(queueRes.status).toBe(200);
    expect(queueRes.body.data.waitingCount).toBe(2);

    const nextRes = await request(app)
      .post("/api/v1/appointments/queue/next")
      .set("Authorization", `Bearer ${hospToken}`)
      .send({ doctorId: "dr-parth-kadiya", date: todayStr });
    expect(nextRes.status).toBe(200);
    expect(nextRes.body.data.currentServingToken).toBe(1);

    // 4. check-slug accepts orgId / excludeId as either ObjectId or slug cleanly
    const checkSlugRes = await request(app).get("/api/v1/onboarding/check-slug").query({
      type: "HOSPITAL_DOCTOR",
      orgId: "zydus",
      slug: "dr-new-specialist",
    });
    expect(checkSlugRes.status).toBe(200);
    expect(checkSlugRes.body.available).toBe(true);

    // 5. Effective WebsiteService always exposes valid ObjectIds (even when entity is deactivated)
    const activeHospitalSite = await WebsiteService.resolveEffectiveWebsiteData("zydus");
    expect(activeHospitalSite?.organizationId).toBe(org._id.toString());
    expect(mongoose.Types.ObjectId.isValid(activeHospitalSite?.organizationId || "")).toBe(true);

    const childSite = await WebsiteService.resolveEffectiveHospitalDoctorData("zydus", "dr-parth-kadiya");
    expect(childSite?.organizationId).toBe(org._id.toString());
    expect(childSite?.doctorId).toBe(doctor._id.toString());

    await Organization.findByIdAndUpdate(org._id, { status: "INACTIVE" });
    const inactiveHospitalSite = await WebsiteService.resolveEffectiveWebsiteData("zydus");
    expect(inactiveHospitalSite?.isDeactivated).toBe(true);
    expect(inactiveHospitalSite?.organizationId).toBe(org._id.toString());
  });

  it("enforces strict per-message language matching without drifting from English to Hinglish", async () => {
    // 1. Language detector accuracy edge cases
    expect(detectLanguage("I get a skin rash when going in the sun")).toBe("ENGLISH");
    expect(detectLanguage("My knee hurts on the yoga mat")).toBe("ENGLISH");
    expect(detectLanguage("Haan")).toBe("HINGLISH");
    expect(detectLanguage("is appointment ko cancel kar do")).toBe("HINGLISH");
    expect(detectLanguage("Haan confirm kardo")).toBe("HINGLISH");
    expect(detectLanguage("Tamne kyare malvu chhe?")).toBe("GUJLISH");

    const { doctor, website } = await createOnlyDoctorFixture({
      slug: "dr-english-lang",
      specialization: "Cardiology",
    });
    const todayStr = getTodayIstDateStr();

    // 2. Full multi-step booking flow in pure English must stay 100% English on every step
    const step1 = await request(app)
      .post("/api/v1/chatbot/public/message")
      .send({
        slug: website.slug,
        sessionId: "sess-english-flow",
        message: "I want to book an appointment for chest pain",
      });
    expect(step1.status).toBe(200);
    expect(step1.body.response).not.toMatch(/\b(aapki|kripya|takleef|batayein|umar|jankari|samay|tarikh)\b/i);
    expect(step1.body.response.toLowerCase()).toMatch(/name|age|phone|mobile|date|time/);

    clearChatbotRateLimitState();
    const step2 = await request(app)
      .post("/api/v1/chatbot/public/message")
      .send({
        slug: website.slug,
        sessionId: "sess-english-flow",
        message: `age 34, phone 9876543211, date ${todayStr}, morning`,
      });
    expect(step2.status).toBe(200);
    expect(step2.body.response).not.toMatch(/\b(aapki|kripya|takleef|batayein|jankari|haa)\b/i);
    expect(step2.body.response.toLowerCase()).toContain("full name");

    clearChatbotRateLimitState();
    const step2b = await request(app)
      .post("/api/v1/chatbot/public/message")
      .send({
        slug: website.slug,
        sessionId: "sess-english-flow",
        message: "John Doe",
      });
    expect(step2b.status).toBe(200);
    expect(step2b.body.response).not.toMatch(/\b(aapki|kripya|takleef|batayein|jankari|haa)\b/i);
    expect(step2b.body.response).toContain("John Doe");
    expect(step2b.body.response.toLowerCase()).toContain("confirm");

    clearChatbotRateLimitState();
    const step3 = await request(app)
      .post("/api/v1/chatbot/public/message")
      .send({
        slug: website.slug,
        sessionId: "sess-english-flow",
        message: "Yes",
      });
    expect(step3.status).toBe(200);
    expect(step3.body.isAppointmentBooked).toBe(true);
    expect(step3.body.response).not.toMatch(/\b(safaltapoorvak|kripya|aapki|pahunchein|dekh)\b/i);
    expect(step3.body.response.toLowerCase()).toContain("booked successfully");

    // 3. Switching back and forth between Hinglish and English in the SAME session matches each message's own language
    clearChatbotRateLimitState();
    const turnHinglish = await request(app)
      .post("/api/v1/chatbot/public/message")
      .send({
        slug: website.slug,
        sessionId: "sess-switch-lang",
        message: "Muje chest pain hai appointment book karni hai",
      });
    expect(turnHinglish.status).toBe(200);
    expect(turnHinglish.body.response.toLowerCase()).toMatch(/kripya|batayein|umar|takleef/);

    clearChatbotRateLimitState();
    const turnEnglishSwitch = await request(app)
      .post("/api/v1/chatbot/public/message")
      .send({
        slug: website.slug,
        sessionId: "sess-switch-lang",
        message: "What are the consultation fees?",
      });
    expect(turnEnglishSwitch.status).toBe(200);
    expect(turnEnglishSwitch.body.response).not.toMatch(/\b(aapki|kripya|batayein|kya|chahiye|hai)\b/i);
    expect(turnEnglishSwitch.body.response.toLowerCase()).toMatch(/consultation|fee|new case/);

    clearChatbotRateLimitState();
    const turnEnglishCancel = await request(app)
      .post("/api/v1/chatbot/public/message")
      .send({
        slug: website.slug,
        sessionId: "sess-switch-lang",
        message: "cancel booking",
      });
    expect(turnEnglishCancel.status).toBe(200);
    expect(turnEnglishCancel.body.response.toLowerCase()).toContain("cancelled");
    expect(turnEnglishCancel.body.response).not.toMatch(/\b(theek|aaj|madad|kar)\b/i);

    expect(doctor._id).toBeTruthy();
  });
});
