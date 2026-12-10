import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";
import { createApp } from "@/app";
import { ChatbotConversation, Review } from "@/models";
import { geminiService } from "@/services/gemini.service";
import { clearTestDatabase } from "./setup";
import {
  createSuperadminFixture,
  createHospitalFixture,
  createHospitalDoctorFixture,
  createOnlyDoctorFixture,
} from "./helpers/fixtures";

const app = createApp();

describe("Reviews Max Limit & Strict Tenant Isolation for Reviews and Patient Chat History", () => {
  beforeEach(async () => {
    await clearTestDatabase();
    vi.restoreAllMocks();
  });

  it("caps AI-generated testimonials at targetCount (default 4, max 9) even if Gemini returns more items", async () => {
    const excessiveItems = Array.from({ length: 14 }, (_, i) => ({
      patientName: `Patient ${i + 1}`,
      rating: 5,
      comment: `Great consultation experience #${i + 1}.`,
      tag: "Consultation",
    }));

    vi.spyOn(geminiService as any, "callModelWithRetry").mockResolvedValue(
      JSON.stringify({ testimonials: excessiveItems })
    );

    const defaultBatch = await geminiService.generatePatientTestimonials({
      type: "DOCTOR",
      doctorName: "Ramesh Shah",
      specialization: "Spine Surgery",
    });
    expect(defaultBatch).toHaveLength(4);

    const cappedMaxBatch = await geminiService.generatePatientTestimonials({
      type: "DOCTOR",
      doctorName: "Ramesh Shah",
      specialization: "Spine Surgery",
      maxCount: 25,
    });
    expect(cappedMaxBatch).toHaveLength(9);
  });

  it("isolates reviews strictly per tenant (including Superadmin) and enforces max 9 reviews on AI regeneration", async () => {
    const { token: superToken } = await createSuperadminFixture();
    const { org, token: hospToken } = await createHospitalFixture({ slug: "rev-hosp" });
    const { doctor: hospDoc, token: hospDocToken } = await createHospitalDoctorFixture(
      org._id,
      org.slug,
      { slug: "rev-hosp-doc" }
    );
    const { doctor: onlyDoc1, token: onlyDoc1Token } = await createOnlyDoctorFixture({
      slug: "rev-only-1",
      email: "rev-only-1@test.com",
    });
    const { doctor: onlyDoc2 } = await createOnlyDoctorFixture({
      slug: "rev-only-2",
      email: "rev-only-2@test.com",
    });

    await Review.create([
      { doctorId: onlyDoc1._id, patientName: "Doc1 Patient", rating: 5, comment: "Great doc1", tag: "Care" },
      { doctorId: onlyDoc2._id, patientName: "Doc2 Patient", rating: 5, comment: "Great doc2", tag: "Care" },
      { organizationId: org._id, patientName: "Hosp Patient", rating: 5, comment: "Great hosp", tag: "Inpatient" },
      {
        organizationId: org._id,
        doctorId: hospDoc._id,
        patientName: "HospDoc Patient",
        rating: 5,
        comment: "Great hosp doc",
        tag: "OPD",
      },
    ]);

    // Superadmin without tenant scope must be rejected so all DB reviews never leak into a single panel
    const unscopedSuper = await request(app)
      .get("/api/v1/reviews")
      .set("Authorization", `Bearer ${superToken}`);
    expect(unscopedSuper.status).toBe(400);
    expect(unscopedSuper.body.code).toBe("TENANT_SCOPE_REQUIRED");

    // Superadmin scoped to onlyDoc1 sees ONLY onlyDoc1's reviews
    const scopedSuperDoc1 = await request(app)
      .get("/api/v1/reviews")
      .query({ doctorId: onlyDoc1._id.toString() })
      .set("Authorization", `Bearer ${superToken}`);
    expect(scopedSuperDoc1.status).toBe(200);
    expect(scopedSuperDoc1.body.data.reviews.map((r: any) => r.patientName)).toEqual(["Doc1 Patient"]);

    // Only Doctor sees ONLY their own reviews
    const doc1Res = await request(app)
      .get("/api/v1/reviews")
      .set("Authorization", `Bearer ${onlyDoc1Token}`);
    expect(doc1Res.status).toBe(200);
    expect(doc1Res.body.data.reviews.map((r: any) => r.patientName)).toEqual(["Doc1 Patient"]);

    // Hospital Doctor sees ONLY their own reviews
    const hospDocRes = await request(app)
      .get("/api/v1/reviews")
      .set("Authorization", `Bearer ${hospDocToken}`);
    expect(hospDocRes.status).toBe(200);
    expect(hospDocRes.body.data.reviews.map((r: any) => r.patientName)).toEqual(["HospDoc Patient"]);

    // Hospital Admin with scope=hospital sees ONLY hospital-level reviews
    const hospRes = await request(app)
      .get("/api/v1/reviews")
      .query({ scope: "hospital" })
      .set("Authorization", `Bearer ${hospToken}`);
    expect(hospRes.status).toBe(200);
    expect(hospRes.body.data.reviews.map((r: any) => r.patientName)).toEqual(["Hosp Patient"]);

    // Add 5 more reviews to onlyDoc1 (total 6/9), then APPEND AI regeneration (4 items) must fail (>9)
    await Review.create(
      Array.from({ length: 5 }, (_, idx) => ({
        doctorId: onlyDoc1._id,
        patientName: `Extra ${idx + 1}`,
        rating: 5,
        comment: "Good care",
        tag: "Care",
      }))
    );

    vi.spyOn(geminiService as any, "callModelWithRetry").mockResolvedValue(
      JSON.stringify({
        testimonials: Array.from({ length: 4 }, (_, idx) => ({
          patientName: `AI ${idx + 1}`,
          rating: 5,
          comment: "AI review",
          tag: "Care",
        })),
      })
    );

    const exceedAppendRes = await request(app)
      .post("/api/v1/reviews/regenerate-ai")
      .set("Authorization", `Bearer ${onlyDoc1Token}`)
      .send({ mode: "APPEND" });
    expect(exceedAppendRes.status).toBe(400);
    expect(exceedAppendRes.body.code).toBe("MAX_REVIEWS_REACHED");
  });

  it("isolates public patient AI chat history strictly per website/doctor/hospital (including Superadmin)", async () => {
    const { token: superToken } = await createSuperadminFixture();
    const { org: hospA, token: hospAToken } = await createHospitalFixture({
      slug: "chat-hosp-a",
      email: "chathospa@test.com",
    });
    const { org: hospB } = await createHospitalFixture({
      slug: "chat-hosp-b",
      email: "chathospb@test.com",
    });
    const { doctor: hospADoc, token: hospADocToken } = await createHospitalDoctorFixture(
      hospA._id,
      hospA.slug,
      { slug: "chat-hosp-a-doc", email: "chathospadoc@test.com" }
    );
    const { doctor: hospBDoc } = await createHospitalDoctorFixture(
      hospB._id,
      hospB.slug,
      { slug: "chat-hosp-b-doc", email: "chathospbdoc@test.com" }
    );
    const { doctor: onlyDoc1, token: onlyDoc1Token } = await createOnlyDoctorFixture({
      slug: "chat-only-1",
      email: "chatonly1@test.com",
    });
    const { doctor: onlyDoc2 } = await createOnlyDoctorFixture({
      slug: "chat-only-2",
      email: "chatonly2@test.com",
    });

    await ChatbotConversation.create([
      {
        conversationType: "PUBLIC",
        sessionId: "sess-only-1",
        doctorId: onlyDoc1._id,
        messages: [{ role: "user", content: "Hello Dr Only 1", timestamp: new Date() }],
      },
      {
        conversationType: "PUBLIC",
        sessionId: "sess-only-2",
        doctorId: onlyDoc2._id,
        messages: [{ role: "user", content: "Hello Dr Only 2", timestamp: new Date() }],
      },
      {
        conversationType: "PUBLIC",
        sessionId: "sess-hosp-a",
        organizationId: hospA._id,
        messages: [{ role: "user", content: "Hello Hosp A", timestamp: new Date() }],
      },
      {
        conversationType: "PUBLIC",
        sessionId: "sess-hosp-a-doc",
        organizationId: hospA._id,
        doctorId: hospADoc._id,
        messages: [{ role: "user", content: "Hello Hosp A Doc", timestamp: new Date() }],
      },
      {
        conversationType: "PUBLIC",
        sessionId: "sess-hosp-b-doc",
        organizationId: hospB._id,
        doctorId: hospBDoc._id,
        messages: [{ role: "user", content: "Hello Hosp B Doc", timestamp: new Date() }],
      },
    ]);

    // Superadmin without tenant scope must be rejected
    const unscopedChat = await request(app)
      .get("/api/v1/chatbot/conversations")
      .set("Authorization", `Bearer ${superToken}`);
    expect(unscopedChat.status).toBe(400);
    expect(unscopedChat.body.code).toBe("TENANT_SCOPE_REQUIRED");

    // Superadmin scoped to onlyDoc1 sees ONLY sess-only-1
    const superOnly1 = await request(app)
      .get("/api/v1/chatbot/conversations")
      .query({ doctorId: onlyDoc1._id.toString(), portalType: "ONLY_DOCTOR" })
      .set("Authorization", `Bearer ${superToken}`);
    expect(superOnly1.status).toBe(200);
    expect(superOnly1.body.data.conversations.map((c: any) => c.sessionId)).toEqual(["sess-only-1"]);

    // Superadmin scoped to hospA sees ONLY hospA + hospADoc chats
    const superHospA = await request(app)
      .get("/api/v1/chatbot/conversations")
      .query({ organizationId: hospA._id.toString() })
      .set("Authorization", `Bearer ${superToken}`);
    expect(superHospA.status).toBe(200);
    expect(superHospA.body.data.conversations.map((c: any) => c.sessionId).sort()).toEqual([
      "sess-hosp-a",
      "sess-hosp-a-doc",
    ]);

    // ONLY_DOCTOR sees ONLY their own chat
    const only1Res = await request(app)
      .get("/api/v1/chatbot/conversations")
      .set("Authorization", `Bearer ${onlyDoc1Token}`);
    expect(only1Res.status).toBe(200);
    expect(only1Res.body.data.conversations.map((c: any) => c.sessionId)).toEqual(["sess-only-1"]);

    // HOSPITAL_DOCTOR sees ONLY their own chat
    const hospADocRes = await request(app)
      .get("/api/v1/chatbot/conversations")
      .set("Authorization", `Bearer ${hospADocToken}`);
    expect(hospADocRes.status).toBe(200);
    expect(hospADocRes.body.data.conversations.map((c: any) => c.sessionId)).toEqual(["sess-hosp-a-doc"]);

    // HOSPITAL_ADMIN sees ONLY their hospital's chats and cannot query outside doctor
    const hospARes = await request(app)
      .get("/api/v1/chatbot/conversations")
      .set("Authorization", `Bearer ${hospAToken}`);
    expect(hospARes.status).toBe(200);
    expect(hospARes.body.data.conversations.map((c: any) => c.sessionId).sort()).toEqual([
      "sess-hosp-a",
      "sess-hosp-a-doc",
    ]);

    const crossHospForbidden = await request(app)
      .get("/api/v1/chatbot/conversations")
      .query({ doctorId: hospBDoc._id.toString() })
      .set("Authorization", `Bearer ${hospAToken}`);
    expect(crossHospForbidden.status).toBe(403);
  });
});
