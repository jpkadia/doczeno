import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createApp } from "@/app";
import { Appointment, ChatbotConversation, Doctor, SlotCounter } from "@/models";
import { clearChatbotRateLimitState } from "@/middleware/chatbot-rate-limit";
import { clearTestDatabase } from "./setup";
import { createHospitalFixture, createHospitalDoctorFixture, createOnlyDoctorFixture } from "./helpers/fixtures";
import {
  parseNaturalDate, extractPatientAge, extractPatientName, extractPhoneNumber,
  isPositiveConfirmation, publicChatbotService, buildDoctorInfoReply,
} from "@/services/public-chatbot.service";
import { ragKnowledgeService } from "@/services/rag-knowledge.service";
import { ChatbotKnowledge } from "@/models";
import { AppointmentBookingService } from "@/services/appointment-booking.service";
import { generateContentBounded } from "@/services/gemini-fast-caller";

const app = createApp();
const api = "/api/v1/chatbot";
const sessionId = "test-patient-session";
const slug = "test-clinic";
const full = "Book appointment for rash, name Rahul Mehta, age 34, phone +91 98765 43210, tomorrow 10:30 AM";
const send = async (message: string, extra = {}) => {
  const r = await request(app).post(api + "/public/message").send({ slug, sessionId, message, ...extra });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body;
};
const history = async (site = slug) => (await request(app).get(api + "/public/history/" + sessionId).query({ slug: site }).expect(200)).body.data.messages;
const review = async () => {
  const result = await send(full);
  expect(result.response).toContain("Rahul Mehta");
  expect(result.response).toContain("9876543210");
  expect(result.confirmationId, result.response).toMatch(/^[a-f0-9]{24}$/);
  return result.confirmationId;
};

beforeEach(async () => {
  await clearTestDatabase();
  clearChatbotRateLimitState();
});
afterEach(() => { vi.restoreAllMocks(); });

describe("Chatbot booking integrity", () => {
  it("handles fast single-field answers locally, preserves edits, rejects stale confirmations and resets after booking", async () => {
    await createOnlyDoctorFixture({ slug });
    const ai = vi.spyOn(publicChatbotService as any, "buildTenantBaselineProfile");
    for (const answer of ["book appointment", "rash", "Asha Mehta", "28", "9876543210", "tomorrow"]) {
      expect((await send(answer)).isAppointmentBooked).toBeFalsy();
    }
    const summary = await send("17:30");
    expect(summary.response).toContain("Asha Mehta");
    expect(summary.confirmationId, summary.response).toBeTruthy();
    const changed = await send("Yes, change age to 40", { confirmationId: summary.confirmationId });
    expect(changed.response).toContain("40 years");
    expect(changed.isAppointmentBooked).toBeFalsy();
    const stale = await send("yes", { confirmationId: summary.confirmationId });
    expect(stale.isAppointmentBooked).toBeFalsy();
    const done = await send("हाँ", { confirmationId: stale.confirmationId });
    expect(done.appointmentId).toMatch(/^DZ-[2-9A-Z]{4}-[2-9A-Z]{4}$/);
    expect(done.tokenNumber).toBe(1);
    expect((await ChatbotConversation.findOne().lean())?.appointmentDraft).toMatchObject({ step: "BOOKED", patientName: "Asha Mehta" });
    expect((await history()).at(-1)).toMatchObject({ appointmentId: done.appointmentId, tokenNumber: 1 });
    expect((await send("mera appointment id kya hai")).appointmentId).toBe(done.appointmentId);
    expect(await Appointment.findOne().lean()).toMatchObject({ patientAge: 40, patientName: "Asha Mehta", status: "PENDING" });
    const fresh = await send("book another appointment");
    expect(fresh.response).not.toContain("Asha");
    expect(fresh.response).toContain("full name");
    expect(ai).not.toHaveBeenCalled();
  });

  it("issues one seat, ID and token for simultaneous and retried confirmations", async () => {
    await createOnlyDoctorFixture({ slug });
    const confirmationId = await review();
    const replies = await Promise.all([send("yes", { confirmationId }), send("yes", { confirmationId })]);
    const booked = replies.find(r => r.isAppointmentBooked);
    expect(booked).toBeTruthy();
    expect((await send("yes", { confirmationId })).appointmentId).toBe(booked.appointmentId);
    expect(await Appointment.countDocuments()).toBe(1);
    expect(await SlotCounter.findOne().lean()).toMatchObject({ activeCount: 1, lastTokenNumber: 1 });
    expect((await history()).filter((m: any) => m.appointmentId)).toHaveLength(1);
  });

  it("recovers a receipt after chat persistence fails following a committed insert", async () => {
    await createOnlyDoctorFixture({ slug });
    const confirmationId = await review();
    const update = ChatbotConversation.updateOne.bind(ChatbotConversation);
    vi.spyOn(ChatbotConversation, "updateOne").mockImplementation(((filter: any, change: any) => {
      if (change.$push) return Promise.reject(new Error("simulated disconnect"));
      return update(filter, change);
    }) as any);
    const done = await send("Confirm", { confirmationId });
    vi.restoreAllMocks();
    expect(done.appointmentId).toBeTruthy();
    expect((await history()).at(-1).appointmentId).toBe(done.appointmentId);
    expect((await send("confirm", { confirmationId })).appointmentId).toBe(done.appointmentId);
    expect(await Appointment.countDocuments()).toBe(1);
  });

  it("does not use invented fields or accept a cancellation as consent", async () => {
    await createOnlyDoctorFixture({ slug });
    const confirmationId = await review();
    const invalid = await send("age 150, phone 0000000000", { confirmationId });
    expect(invalid.response).toMatch(/age/i);
    expect(invalid.response).toMatch(/mobile/i);
    await send("yes");
    expect((await send("cancel")).response).toMatch(/cancelled/i);
    expect(await Appointment.countDocuments()).toBe(0);
  });

  it("retains valid fields on date and slot errors and never silently substitutes an unavailable time", async () => {
    await createOnlyDoctorFixture({ slug });
    await send(full.replace("tomorrow", "yesterday"));
    const bad = await send("tomorrow 11 PM");
    expect(bad.response).toMatch(/slot/i);
    const good = await send("morning");
    expect(good.response).toContain("Rahul Mehta");
    expect(good.confirmationId).toBeTruthy();
    vi.spyOn(AppointmentBookingService, "bookAppointment").mockRejectedValueOnce(Object.assign(new Error("slot full"), { status: 409, code: "SLOT_FULL" }));
    expect((await send("yes")).response).toMatch(/slot full/i);
    expect((await send("evening")).confirmationId).toBeTruthy();
    expect(await Appointment.countDocuments()).toBe(0);
  });

  it("requires a hospital match, then rechecks the selected doctor before saving", async () => {
    const { org } = await createHospitalFixture({ slug });
    const { doctor } = await createHospitalDoctorFixture(org._id, slug, { specialization: "Dermatology" });
    const { org: other } = await createHospitalFixture();
    expect((await send("book appointment, name Asha Shah, age 32, 9876543210, tomorrow morning")).confirmationId).toBeFalsy();
    const summary = await send("rash");
    expect(summary.confirmationId, summary.response).toBeTruthy();
    await Doctor.updateOne({ _id: doctor._id }, { $set: { organizationId: other._id } });
    expect((await send("yes")).isAppointmentBooked).toBeFalsy();
    expect(await Appointment.countDocuments()).toBe(0);
  });

  it("preempts regular booking for emergency and prescription requests", async () => {
    await createOnlyDoctorFixture({ slug });
    await review();
    expect((await send("severe chest pain, book appointment")).response).toMatch(/emergency/i);
    expect((await send("which medicine for rash?")).confirmationId).toBeFalsy();
    expect(await Appointment.countDocuments()).toBe(0);
    expect((await ChatbotConversation.findOne().lean())?.appointmentDraft).toBeNull();
  });

  it("scopes history by tenant and signed-in admin, even for identical session IDs", async () => {
    const a = await createOnlyDoctorFixture({ slug });
    const b = await createOnlyDoctorFixture({ slug: "second-site" });
    await review();
    expect(await history("second-site")).toEqual([]);
    await request(app).get(api + "/public/history/" + sessionId).expect(400);
    for (const account of [a, b]) {
      await request(app).post(api + "/admin/message").set("Authorization", "Bearer " + account.token)
        .send({ sessionId, message: "Hi" }).expect(200);
      const res = await request(app).get(api + "/admin/history/" + sessionId).set("Authorization", "Bearer " + account.token).expect(200);
      expect(res.body.data.messages).toHaveLength(2);
    }
  });

  it("uses real profile values only, including zero fees, across scripts", async () => {
    await createOnlyDoctorFixture({ slug });
    for (const question of ["फीस कितनी है?", "ફી કેટલી છે?", "consultation fee"]) {
      expect((await send(question)).response).toContain("700");
    }
    const faq = buildDoctorInfoReply({ query: "hours fees address", doctorDoc: { newCaseFee: 0 }, orgDoc: null, entityName: "Test" });
    expect(faq).toContain("₹0");
    expect(faq).not.toMatch(/City Center|Sunday|09:00/);
  });
});

describe("Scoped public facts and admin results", () => {
  it("distinguishes live available slots from claims of booking success", async () => {
    await createOnlyDoctorFixture({ slug });
    const slots = await send("Which slots are available tomorrow?");
    expect(slots.response).toMatch(/09:00 AM/);
    expect(slots.isAppointmentBooked).toBeFalsy();
    expect(await Appointment.countDocuments()).toBe(0);
  });

  it("prevents one practice from rebuilding another practice's chatbot knowledge", async () => {
    const a = await createOnlyDoctorFixture({ slug });
    const b = await createOnlyDoctorFixture({ slug: "other" });
    const sync = (id: string) => request(app).post(api + "/sync-knowledge").set("Authorization", "Bearer " + a.token)
      .send({ targetType: "ONLY_DOCTOR", targetId: id });
    await sync(String(b.doctor._id)).expect(403);
    await sync(String(a.doctor._id)).expect(200);
    expect(await ChatbotKnowledge.countDocuments({ doctorId: b.doctor._id })).toBe(0);
  });

  it("keeps hospital knowledge and excludes other doctors from a doctor's page", async () => {
    const { org } = await createHospitalFixture({ slug });
    const a = await createHospitalDoctorFixture(org._id, slug);
    const b = await createHospitalDoctorFixture(org._id, slug, { doctorName: "Sana Shah" });
    await ragKnowledgeService.syncHospitalKnowledge(org._id);
    const result = await ChatbotKnowledge.find(ragKnowledgeService.getTenantFilter({
      websiteType: "HOSPITAL_DOCTOR", organizationId: org._id, doctorId: a.doctor._id,
    })).lean();
    expect(result.some(c => !c.doctorId)).toBe(true);
    expect(result.some(c => String(c.doctorId) === String(a.doctor._id))).toBe(true);
    expect(JSON.stringify(result)).not.toContain(b.doctor.doctorName);
    expect(JSON.stringify(result)).not.toContain("24/7 Emergency");
  });

  it("does not trust ungrounded model output or include previous patient messages in the prompt", async () => {
    await createOnlyDoctorFixture({ slug });
    await review();
    await send("cancel");
    vi.spyOn(ragKnowledgeService, "retrieveAuthorizedKnowledge").mockResolvedValue([
      { chunkText: "Parking is behind the building.\nPharmacy information is available at reception." } as any,
    ]);
    const generateContent = vi.fn()
      .mockResolvedValueOnce({ text: JSON.stringify({ answer: "We have a pharmacy.", evidence: "Pharmacy available." }) })
      .mockResolvedValueOnce({ text: JSON.stringify({ answer: "Booked! Appointment ID: 121220261", evidence: "Dermatology" }) });
    const service = publicChatbotService as any;
    const original = service.client;
    service.client = { models: { generateContent } };
    try {
      expect((await send("Is there a pharmacy?")).response).not.toMatch(/have a pharmacy/);
      expect((await send("Can I park outside?")).response).not.toMatch(/121220261|booked/i);
      expect((await send("Which city are you in?")).response).toContain("Surat");
      expect(generateContent).toHaveBeenCalledTimes(2); // City comes from the current address.
      expect(JSON.stringify(generateContent.mock.calls)).not.toMatch(/Rahul|98765 43210|9876543210/);
    } finally {
      service.client = original;
    }
  });

  it("returns exact scoped admin counts and ID lookups without sending records to Gemini", async () => {
    const a = await createOnlyDoctorFixture({ slug });
    const b = await createOnlyDoctorFixture({ slug: "other" });
    await review();
    const done = await send("Yes");
    const ask = async (token: string, message: string) =>
      (await request(app).post(api + "/admin/message").set("Authorization", "Bearer " + token)
        .send({ message, sessionId }).expect(200)).body.response;
    expect(await ask(a.token, "How many pending appointments?")).toMatch(/PENDING appointments.*1/);
    expect(await ask(a.token, "Appointment ID " + done.appointmentId)).toContain("Rahul Mehta");
    expect(await ask(b.token, "Appointment ID " + done.appointmentId)).not.toContain("Rahul Mehta");
  });

  it("collects Hindi and Gujarati fields with local numerals", async () => {
    await createOnlyDoctorFixture({ slug, specialization: "General Physician" });
    for (const [key, msg, name, yes] of [
      ["hindi", "अपॉइंटमेंट बुक, बुखार, नाम रीना शाह, उम्र २८, ९८७६५४३२१०, कल सुबह", "रीना शाह", "हाँ"],
      ["gujarati", "એપોઇન્ટમેન્ટ બુક, તાવ, નામ મીના પટેલ, ઉંમર ૨૮, ૯૮૭૬૫૪૩૨૧૦, કાલે સવારે", "મીના પટેલ", "હા"],
    ] as const) {
      const summary = await send(msg, { sessionId: key });
      expect(summary.response).toContain(name);
      expect(summary.confirmationId, summary.response).toBeTruthy();
      expect((await send(yes, { sessionId: key, confirmationId: summary.confirmationId })).appointmentId).toBeTruthy();
    }
  });
});

describe("Schedule changes and throughput", () => {
  it("requires a new review after the configured slot changes", async () => {
    const { doctor } = await createOnlyDoctorFixture({ slug });
    await review();
    await Doctor.updateOne({ _id: doctor._id }, { $set: {
      consultationHours: doctor.consultationHours!.replaceAll("20:00", "19:00"),
    } });
    expect((await send("confirm")).isAppointmentBooked).toBeFalsy();
    expect(await Appointment.countDocuments()).toBe(0);
    const changed = await send("10 AM");
    expect(changed.confirmationId, changed.response).toBeTruthy();
    expect(changed.response).toContain("07:00 PM");
  });

  it("keeps receipts and token numbers distinct across 12 concurrent patient sessions", async () => {
    await createOnlyDoctorFixture({ slug });
    const latency: number[] = [];
    const ids = await Promise.all(Array.from({ length: 12 }, async (_, index) => {
      const session = { sessionId: "batch-" + index };
      const start = performance.now();
      const summary = await send(full.replace("43210", String(43210 + index)), session);
      const result = await send("Confirm", { ...session, confirmationId: summary.confirmationId });
      latency.push(performance.now() - start);
      expect(result.appointmentId, result.response).toBeTruthy();
      return result.appointmentId;
    }));
    const appointments = await Appointment.find().lean();
    expect(new Set(ids).size).toBe(12);
    expect(new Set(appointments.map(a => a.tokenNumber)).size).toBe(12);
    expect(new Set(appointments.map(a => a.patientPhone)).size).toBe(12);
    latency.sort((a, b) => a - b);
    console.info("Local paired summary + confirm, 12 concurrent sessions (ms)", { median: Math.round((latency[5]! + latency[6]!) / 2), max: Math.round(latency[11]!) });
  });
});

describe("Deterministic parsing and timeouts", () => {
  it("uses IST, handles year boundaries, and rejects impossible calendar dates", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-30T19:00:00Z"));
    expect(parseNaturalDate("aaj")?.dateStr).toBe("2026-12-31");
    expect(parseNaturalDate("day after tomorrow")?.dateStr).toBe("2027-01-02");
    expect(parseNaturalDate("1 Jan")?.dateStr).toBe("2027-01-01");
    expect(parseNaturalDate("31/02/2027")).toBeNull();
    expect(parseNaturalDate("31 April")).toBeNull();
    expect(parseNaturalDate("कल")?.dateStr).toBe("2027-01-01");
  });

  it("parses names, local digits and phone formats without treating arbitrary numbers as mobile numbers", () => {
    expect(extractPatientName("नाम रीना शाह उम्र २८")).toBe("रीना शाह");
    expect(extractPatientName("નામ મીના પટેલ, ઉંમર ૨૮")).toBe("મીના પટેલ");
    expect(extractPatientAge("ઉંમર ૨૮")).toBe(28);
    expect(extractPhoneNumber("+91 98765-43210")).toBe("9876543210");
    expect(extractPhoneNumber("1239876543210")).toBeNull();
    expect(extractPhoneNumber("9876543210 or 9876543211")).toBeNull();
    expect(extractPhoneNumber("0000000000")).toBeNull();
    for (const phrase of ["do not book", "yes but change time", "not confirmed", "yes?", "no book"]) {
      expect(isPositiveConfirmation(phrase)).toBe(false);
    }
  });

  it("aborts the underlying Gemini call on timeout", async () => {
    let signal: AbortSignal | undefined;
    const client = { models: { generateContent: ({ config }: any) => {
      signal = config.abortSignal;
      return new Promise(() => {});
    } } };
    await expect(generateContentBounded({ client: client as any, model: "mock", contents: "test", config: {}, timeoutMs: 5 }))
      .rejects.toMatchObject({ status: 408 });
    expect(signal?.aborted).toBe(true);
  });
});
