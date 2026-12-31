import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createApp } from "@/app";
import { Appointment, AppointmentAccessAttempt, ChatbotConversation, Doctor, SlotCounter, User } from "@/models";
import { clearChatbotRateLimitState } from "@/middleware/chatbot-rate-limit";
import { AuthService } from "@/services/auth.service";
import { clearTriageCache } from "@/services/chatbot-triage.service";
import { publicChatbotService } from "@/services/public-chatbot.service";
import { clearTestDatabase } from "./setup";
import { createHospitalDoctorFixture, createHospitalFixture, createOnlyDoctorFixture, getTodayIstDateStr } from "./helpers/fixtures";

const app = createApp();
const slug = "access-clinic";
const phone = "9876543210";
const NOT_MATCHED = /does not match|match nahi hua/;

const post = (path: string, body: object, from = "10.0.0.1") => request(app).post("/api/v1" + path).set("X-Forwarded-For", from).send(body);
let lastConfirmation: Record<string, string | null> = {};
async function chat(sessionId: string, message: string, extra: Record<string, unknown> = {}) {
  clearChatbotRateLimitState();
  const { from, ...body } = extra as { from?: string };
  const res = await post("/chatbot/public/message", { slug, sessionId, message, confirmationId: lastConfirmation[sessionId] ?? null, ...body }, from);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  lastConfirmation[sessionId] = res.body.confirmationId ?? null;
  return res.body as { response: string; confirmationId?: string; appointmentId?: string; isAppointmentBooked?: boolean };
}
async function talk(sessionId: string, messages: string[]) {
  let last!: Awaited<ReturnType<typeof chat>>;
  for (const message of messages) last = await chat(sessionId, message);
  return last;
}
const booking = "Book appointment for rash, name Rahul Mehta, age 34, phone " + phone + ", tomorrow 10:30 AM";
const book = async (sessionId = "owner", message = booking) => {
  const summary = await chat(sessionId, message);
  expect(summary.confirmationId, summary.response).toBeTruthy();
  const done = await chat(sessionId, "ji haan");
  expect(done.appointmentId, done.response).toBeTruthy();
  return done.appointmentId!;
};
const draftOf = async (sessionId: string) => (await ChatbotConversation.findOne({ sessionId: new RegExp(sessionId) }).lean())?.appointmentDraft as any;

function mockModel(answer: unknown) {
  const generateContent = vi.fn(async (_request: any) => ({ text: typeof answer === "string" ? answer : JSON.stringify(answer) }));
  (publicChatbotService as any).client = { models: { generateContent } };
  return generateContent;
}

beforeEach(async () => {
  await clearTestDatabase();
  clearChatbotRateLimitState();
  clearTriageCache();
  lastConfirmation = {};
  (publicChatbotService as any).client = null;
});
afterEach(() => { vi.restoreAllMocks(); (publicChatbotService as any).client = null; });

describe("Appointment privacy", () => {
  it("shows another visitor nothing without the matching mobile number", async () => {
    await createOnlyDoctorFixture({ slug });
    const id = await book();
    const asked = await chat("stranger", "status " + id);
    expect(asked.response).toMatch(/last 4 digits/i);
    expect(asked.response).not.toMatch(/Rahul|PENDING|rash/);
    const wrong = await chat("stranger", "9999");
    const unknown = await chat("other", "status DZ-2222-3333 mobile 9999");
    expect(wrong.response).toMatch(NOT_MATCHED);
    expect(unknown.response).toBe(wrong.response);

    const right = await chat("stranger", "3210");
    expect(right.response).toContain(id);
    expect(right.response).toContain("R••• M•••");
    expect(right.response).not.toMatch(/Rahul|rash|34 years|9876543210/);
    // The chat that made the booking may read the status. Changing it needs the full number.
    expect((await chat("owner", "status")).response).toContain("Rahul Mehta");
  });

  it("accepts the ID in any spacing and never across clinics", async () => {
    await createOnlyDoctorFixture({ slug });
    await createOnlyDoctorFixture({ slug: "second-clinic" });
    const id = await book();
    expect((await chat("a", "status " + id.toLowerCase().replaceAll("-", " ") + " 3210")).response).toContain(id);
    expect((await chat("b", "status " + id + " 3210", { slug: "second-clinic" })).response).toMatch(NOT_MATCHED);
    const res = await post("/appointments/check-status", { appointmentId: id, phone, slug: "second-clinic" });
    expect(res.status).toBe(404);
  });

  it("locks an appointment after five wrong numbers, also for the right one, and opens after 15 minutes", async () => {
    await createOnlyDoctorFixture({ slug });
    const id = await book();
    const check = (value: string, from: string) => post("/appointments/check-status", { appointmentId: id, phone: value, slug }, from);
    const replies = await Promise.all(["1111", "2222", "3333", "4444", "5555", "6666", "7777"].map((value, i) => check(value, "10.1.0." + i)));
    expect(replies.filter(r => r.status === 404)).toHaveLength(5);
    expect(replies.filter(r => r.status === 429)).toHaveLength(2);
    const locked = await check("3210", "10.1.1.1");
    expect(locked.status).toBe(429);
    expect(locked.body.code).toBe("LOCKED");
    expect((await chat("stranger", "status " + id + " 3210")).response).toMatch(/too many attempts/i);
    vi.setSystemTime(Date.now() + 15 * 60000 + 1000);
    expect((await check("3210", "10.1.1.1")).status).toBe(200);
  });

  it("stops one address from trying many IDs, with keys that reveal neither", async () => {
    await createOnlyDoctorFixture({ slug });
    const alphabet = "23456789ABCDEFGHJKMN";
    const statuses: number[] = [];
    for (const letter of alphabet + "PQ") {
      statuses.push((await post("/appointments/check-status", { appointmentId: "DZ-2222-222" + letter, phone: "1234", slug }, "10.2.0.1")).status);
    }
    expect(statuses.slice(0, 20).every(s => s === 404)).toBe(true);
    expect(statuses.slice(20)).toEqual([429, 429]);
    expect(JSON.stringify(await AppointmentAccessAttempt.find().lean())).not.toMatch(/10\.2\.0\.1|DZ-/);
  });

  it("protects older sequential IDs in the same way", async () => {
    await createOnlyDoctorFixture({ slug });
    const id = await book();
    await Appointment.updateOne({ appointmentId: id }, { $set: { appointmentId: "151120261" } });
    for (const typed of ["151120261", "APT-151120261"]) {
      const asked = await chat("s" + typed.length, "status " + typed);
      expect(asked.response).not.toMatch(/PENDING|Rahul/);
      expect((await chat("s" + typed.length, "3210")).response).toMatch(/PENDING/);
    }
    expect((await post("/appointments/check-status", { appointmentId: "151120261", slug })).body.code).toBe("PHONE_REQUIRED");
  });

  it("shows a status in the website form with only the ID or only the full mobile number", async () => {
    await createOnlyDoctorFixture({ slug });
    await createOnlyDoctorFixture({ slug: "second-clinic" });
    const id = await book();
    const check = (body: object, from?: string) => post("/appointments/check-status", { slug, ...body }, from);

    const byId = await check({ appointmentId: id.toLowerCase() });
    expect(byId.body).toMatchObject({ success: true, foundBy: "ID", data: { appointmentId: id, status: "PENDING", patientName: "Rahul Mehta", patientAge: 34, notes: "rash" } });
    for (const typed of [phone, "+91 98765 43210", "09876543210"]) {
      const byPhone = await check({ phone: typed });
      expect(byPhone.status, typed).toBe(200);
      expect(byPhone.body).toMatchObject({ foundBy: "PHONE", data: { patientName: "Rahul Mehta", patientAge: 34, notes: "rash", appointmentId: id } });
      expect(byPhone.body.appointments).toHaveLength(1);
      expect(JSON.stringify(byPhone.body)).not.toContain(phone);
    }
    await Appointment.updateOne({ appointmentId: id }, { $set: { patientPhone: "+91 98765-43210" } });
    expect((await check({ phone })).status).toBe(200);

    expect((await check({ phone: "3210" })).body.code).toBe("PHONE_REQUIRED");
    expect((await check({ phone: "9876543211" })).body.code).toBe("NO_VISIT");
    expect((await check({ appointmentId: "DZ-2222-2222" })).body.code).toBe("NOT_MATCHED");
    expect((await check({ appointmentId: id, phone: "9876500000" })).body.code).toBe("NOT_MATCHED");
    expect((await check({})).status).toBe(400);
    expect((await check({ phone: { $gt: "" } })).status).toBe(400);
    expect((await check({ phone, slug: "second-clinic" })).status).toBe(404);
    expect((await check({ appointmentId: id, slug: "second-clinic" })).status).toBe(404);
    expect((await post("/appointments/cancel", { appointmentId: id, slug })).body.code).toBe("PHONE_REQUIRED");
    expect((await post("/appointments/cancel", { phone, slug })).status).toBe(400);

    await Appointment.updateOne({ appointmentId: id }, { $set: { appointmentDate: new Date("2020-01-01") } });
    expect((await check({ phone })).body.code).toBe("NO_VISIT");
    expect((await check({ appointmentId: id })).status).toBe(200);
  });

  it("lists every visit of a shared number and limits searches by number, also successful ones", async () => {
    await createOnlyDoctorFixture({ slug });
    await book();
    await book("wife", booking.replace("Rahul", "Sita"));
    const statuses: number[] = [];
    for (let i = 0; i < 31; i++) {
      if (i === 29) vi.setSystemTime(Date.now() + 61000); // Past the per-minute limit, still inside the 15 minutes.
      const res = await post("/appointments/check-status", { phone, slug }, "10.7.0.1");
      if (!i) expect(res.body.appointments).toHaveLength(2);
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 30).every(s => s === 200)).toBe(true);
    expect(statuses[30]).toBe(429);
  });

  it("limits an address that invents a new session for every message", async () => {
    await createOnlyDoctorFixture({ slug });
    const codes: number[] = [];
    for (let batch = 0; batch < 7; batch++) {
      codes.push(...(await Promise.all(Array.from({ length: 10 }, (_, i) =>
        post("/chatbot/public/message", { slug, sessionId: "spin-" + batch + "-" + i, message: "hi" }, "10.3.0.1")))).map(r => r.status));
    }
    expect(codes.filter(c => c === 200)).toHaveLength(60);
    expect(codes.filter(c => c === 429)).toHaveLength(10);
    expect((await post("/chatbot/public/message", { slug, sessionId: "elsewhere", message: "hi" }, "10.3.0.2")).status).toBe(200);
  });
});

describe("Cancel and reschedule", () => {
  it("cancels only with the full number and a clear yes, and frees the seat", async () => {
    await createOnlyDoctorFixture({ slug });
    const id = await book();
    expect((await chat("other", "cancel my appointment " + id + " 3210")).response).toMatch(/full mobile number/i);
    expect((await chat("other", phone)).response).toMatch(/cancel this appointment\?/i);
    expect((await Appointment.findOne().lean())?.status).toBe("PENDING");
    expect((await chat("other", "no")).response).toMatch(/nothing was changed/i);
    expect((await chat("other", "yes")).response).not.toMatch(/is cancelled/i);
    expect((await Appointment.findOne().lean())?.status).toBe("PENDING");

    await chat("other", "cancel my appointment " + id + " " + phone);
    expect((await chat("other", "yes")).response).toMatch(/is cancelled/i);
    expect((await Appointment.findOne().lean())?.status).toBe("CANCELLED");
    expect(await SlotCounter.findOne().lean()).toMatchObject({ activeCount: 0 });
    await chat("other", "yes");
    expect(await SlotCounter.findOne().lean()).toMatchObject({ activeCount: 0 });
  });

  it("keeps the old visit until the new one is confirmed, then replaces it once", async () => {
    await createOnlyDoctorFixture({ slug });
    const id = await book();
    expect((await chat("owner", "reschedule karna hai")).response).toMatch(/poora mobile number/i);
    const asked = await chat("owner", phone);
    expect(asked.response).toMatch(/tarikh|date/i);
    const summary = await chat("owner", "day after tomorrow at 11");
    expect(summary.confirmationId, summary.response).toBeTruthy();
    expect(summary.response).toContain("Rahul Mehta");
    expect((await Appointment.findOne({ appointmentId: id }).lean())?.status).toBe("PENDING");
    const done = await chat("owner", "yes");
    expect(done.appointmentId).not.toBe(id);
    expect(done.response).toContain(id);
    const rows = await Appointment.find().sort({ createdAt: 1 }).lean();
    expect(rows.map(r => r.status).sort()).toEqual(["CANCELLED", "PENDING"]);
    expect(rows.find(r => r.status === "PENDING")).toMatchObject({ patientName: "Rahul Mehta", patientAge: 34, notes: "rash" });
  });

  it("lets the website form cancel only with the full number", async () => {
    await createOnlyDoctorFixture({ slug });
    const id = await book();
    expect((await post("/appointments/cancel", { appointmentId: id, slug, phone: "3210" })).body.code).toBe("PHONE_REQUIRED");
    expect((await post("/appointments/cancel", { appointmentId: id, slug, phone: "9876500000" })).status).toBe(404);
    expect((await post("/appointments/cancel", { appointmentId: id, slug, phone: "+91 98765 43210" })).status).toBe(200);
    expect((await post("/appointments/cancel", { appointmentId: id, slug, phone })).body.code).toBe("ALREADY_CANCELLED");
  });
});

describe("Natural conversations", () => {
  it.each(["ji haan", "haan book karo", "ok book it", "👍", "yess"])("books on %s", async yes => {
    await createOnlyDoctorFixture({ slug });
    await chat("p", booking);
    expect((await chat("p", yes)).isAppointmentBooked).toBe(true);
    expect((await Appointment.findOne().lean())?.notes).toBe("rash");
  });

  it("answers questions during a booking without losing any detail", async () => {
    await createOnlyDoctorFixture({ slug });
    await talk("p", ["appointment chahiye", "mujhe khujli ho rahi hai", "Ramesh Modi", "34"]);
    for (const question of ["parking hai kya?", "fees kitni hai?", "sunday ko khula hai?", "lady doctor hai?", "who won the ipl"]) {
      await chat("p", question);
      expect(await draftOf("p")).toMatchObject({ patientName: "Ramesh Modi", patientAge: 34, notes: "khujli" });
    }
    const summary = await talk("p", [phone, "kal", "5:30"]);
    expect(summary.response).toContain("Ramesh Modi");
    await chat("p", "parking hai kya?");
    const again = await chat("p", "yes");
    expect(again.isAppointmentBooked).toBeFalsy();
    expect(again.confirmationId, again.response).toBeTruthy();
    expect((await chat("p", "yes")).isAppointmentBooked).toBe(true);
  });

  it("tells a facility question and a described problem from a slot or doctor search", async () => {
    await createOnlyDoctorFixture({ slug });
    expect((await chat("q", "kya parking available hai?")).response).not.toMatch(/AM|PM/);
    const reply = await chat("q", "mere naakhun tedhe ug rahe hain");
    expect(reply.response).not.toMatch(/ka in-clinic checkup/);
    expect((await draftOf("q")).notes).toContain("naakhun");
  });

  it("treats a correction as a correction even when it starts with yes", async () => {
    await createOnlyDoctorFixture({ slug });
    await chat("p", booking);
    expect((await chat("p", "yes, age change karo")).isAppointmentBooked).toBeFalsy();
    expect(await draftOf("p")).toMatchObject({ patientName: "Rahul Mehta", notes: "rash" });
    expect((await chat("p", "40")).response).toContain("40 years");
    expect(await Appointment.countDocuments()).toBe(0);
  });

  it("records a baby's age in months, never as years", async () => {
    await createOnlyDoctorFixture({ slug });
    const summary = await chat("p", booking.replace("age 34", "age 6 months"));
    expect(summary.response).toContain("6 months");
    expect((await chat("p", "yes")).isAppointmentBooked).toBe(true);
    const saved = await Appointment.findOne().lean();
    expect(saved?.patientAge).toBe(0);
    expect(saved?.notes).toContain("6 months");
  });

  it("blocks ended sessions for website, chatbot and desk walk-ins", async () => {
    const { doctor } = await createOnlyDoctorFixture({ slug });
    const today = getTodayIstDateStr();
    vi.setSystemTime(new Date(today + "T21:00:00+05:30"));
    const late = await chat("p", booking.replace("tomorrow", "today"));
    expect(late.confirmationId).toBeFalsy();
    expect(late.response).toMatch(/time is over/i);
    const body = { doctorId: String(doctor._id), patientName: "Late Patient", patientAge: 30, patientPhone: phone,
      appointmentDate: today, timeSlot: "09:00 AM - 08:00 PM", notes: "rash" };
    const online = await post("/appointments", { ...body, source: "WEBSITE_FORM" });
    expect(online.status).toBe(400);
    expect(online.body.code).toBe("HOLD_REQUIRED");
    const onlineHold = await post("/appointments/hold", { ...body, source: "WEBSITE_FORM", scheduledStart: "09:00" });
    expect(onlineHold.status).toBe(409);
    // The session is from the morning, so sign in again at 9 PM.
    const evening = AuthService.generateToken((await User.findOne({ doctorProfileId: doctor._id }))!);
    expect((await post("/appointments", { ...body, source: "WALK_IN" }).set("Authorization", "Bearer " + evening)).status).toBe(400);
    const slots = await request(app).get("/api/v1/appointments/slots").query({ doctorId: String(doctor._id), date: today });
    expect(slots.body.data.slots[0].isPast).toBe(true);
  });

  it("does not book the same patient twice for one visit", async () => {
    await createOnlyDoctorFixture({ slug });
    const id = await book();
    await chat("again", booking);
    const twin = await chat("again", "yes");
    expect(twin.isAppointmentBooked).toBeFalsy();
    expect(twin.response).not.toContain(id);
    expect(await Appointment.countDocuments()).toBe(1);
  });

  it("points to emergency help and drops the booking", async () => {
    await createOnlyDoctorFixture({ slug });
    await chat("p", booking);
    expect((await chat("p", "saans nahi aa rahi")).response).toMatch(/112.*108/);
    expect(await draftOf("p")).toBeNull();
    expect((await chat("p", "I want to end my life")).response).toMatch(/14416/);
  });

  it("links a colleague of the same hospital when the doctor does not treat the problem", async () => {
    const { org } = await createHospitalFixture({ slug });
    await createHospitalDoctorFixture(org._id, slug, { slug: "dr-heart", doctorName: "Arjun Heart", specialization: "Cardiology" });
    await createHospitalDoctorFixture(org._id, slug, { slug: "dr-bone", doctorName: "Ravi Bone", specialization: "Orthopedics" });
    const { org: other } = await createHospitalFixture({ slug: "elsewhere" });
    await createHospitalDoctorFixture(other._id, "elsewhere", { slug: "dr-skin", doctorName: "Sana Skin", specialization: "Dermatology" });
    const knee = await chat("p", "I have knee pain", { doctorSlug: "dr-heart" });
    expect(knee.response).toContain("Ravi Bone");
    expect(knee.response).toMatch(new RegExp("/" + slug + "/dr-bone"));
    expect((await chat("p", "I have a rash", { doctorSlug: "dr-heart" })).response).not.toMatch(/Sana|elsewhere/);
  });

  it("knows the whole hospital directory", async () => {
    const { org } = await createHospitalFixture({ slug });
    const a = await createHospitalDoctorFixture(org._id, slug, { slug: "dr-a", doctorName: "Arjun Heart", specialization: "Cardiology" });
    const b = await createHospitalDoctorFixture(org._id, slug, { slug: "dr-b", doctorName: "Nita Rao", specialization: "General Physician" });
    await Doctor.updateOne({ _id: a.doctor._id }, { $set: { gender: "MALE", yearsOfExperience: 5 } });
    await Doctor.updateOne({ _id: b.doctor._id }, { $set: { gender: "FEMALE", yearsOfExperience: 20 } });
    expect((await chat("p", "heart ke doctor kaun hai?")).response).toMatch(/Arjun Heart/);
    const lady = (await chat("p", "lady doctor hai?")).response;
    expect(lady).toContain("Nita Rao");
    expect(lady).not.toContain("Arjun");
    expect((await chat("p", "sabse experienced doctor")).response.split("\n")[0]).toContain("Nita Rao");
    expect((await chat("p", "what services are offered?")).response).toMatch(/Cardiology[\s\S]*General Physician/);
  });
});

describe("Complaint classifier", () => {
  it("sends only the complaint and validates the answer", async () => {
    const { org } = await createHospitalFixture({ slug });
    await createHospitalDoctorFixture(org._id, slug, { slug: "dr-n", doctorName: "Neha Brain", specialization: "Neurology" });
    await createHospitalDoctorFixture(org._id, slug, { slug: "dr-s", doctorName: "Sana Skin", specialization: "Dermatology" });
    const generateContent = mockModel({ health: true, urgent: false, departments: ["Neurology", "Invented Department"] });
    await talk("p", ["book appointment", "name Rahul Mehta, age 34, " + phone]);
    const reply = await chat("p", "neend me chalne lagta hai raat ko");
    expect(generateContent).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(generateContent.mock.calls)).not.toMatch(/Rahul|Mehta|98765/);
    expect(reply.response).toContain("Neha Brain");
    expect(reply.response).not.toContain("Sana Skin");
    expect(JSON.stringify(await draftOf("p"))).not.toContain("Invented");
  });

  it("falls back to the clinic's decision when the model fails", async () => {
    await createOnlyDoctorFixture({ slug });
    for (const bad of ["not json", { health: "yes" }]) {
      clearTriageCache();
      mockModel(bad);
      const session = "p" + typeof bad;
      await talk(session, ["book appointment", "name Rahul Mehta, age 34, " + phone + ", tomorrow morning"]);
      const summary = await chat(session, "reason: naya wala andaruni masla");
      expect(summary.confirmationId, summary.response).toBeTruthy();
      expect(summary.response).toMatch(/clinic will confirm|clinic confirm karega/i);
    }
  });

  it("separates visitors behind Render's shared proxy without trusting that header elsewhere", async () => {
    await createOnlyDoctorFixture({ slug });
    const check = (visitor: string) => request(app).post("/api/v1/appointments/check-status")
      .set("X-Forwarded-For", "10.9.9.9").set("CF-Connecting-IP", visitor)
      .send({ appointmentId: "DZ-2222-2222", slug, phone: "1234" }).then(r => r.status);
    // Each wrong ID is new, so only the address limit can trigger.
    const guess = async (visitor: (i: number) => string, n: number) => {
      const out: number[] = [];
      for (let i = 0; i < n; i++) out.push(await request(app).post("/api/v1/appointments/check-status")
        .set("X-Forwarded-For", "10.9.9.9").set("CF-Connecting-IP", visitor(i))
        .send({ appointmentId: "DZ-2222-22" + "23456789"[i >> 3] + "23456789"[i & 7], slug, phone: "1234" }).then(r => r.status));
      return out;
    };
    vi.stubEnv("RENDER", "true");
    try {
      expect((await guess(i => "20.0.0." + i, 22)).every(s => s === 404)).toBe(true);
      expect((await guess(() => "20.0.1.1", 22)).slice(20)).toEqual([429, 429]);
      expect(await check("20.0.1.2")).toBe(404);
    } finally { vi.unstubAllEnvs(); }
    await AppointmentAccessAttempt.deleteMany({});
    // Outside Render a changing forged header must not avoid the limit.
    expect((await guess(i => "30.0.0." + i, 22)).slice(20)).toEqual([429, 429]);
  });

  it("asks again for a non-medical answer and stops for an emergency", async () => {
    await createOnlyDoctorFixture({ slug });
    mockModel({ health: false, urgent: false, departments: [] });
    await talk("p", ["book appointment", "name Rahul Mehta, age 34, " + phone]);
    await chat("p", "reason: bas yun hi ghoomne");
    expect((await draftOf("p"))).toMatchObject({ patientName: "Rahul Mehta", patientAge: 34 });
    expect((await draftOf("p")).notes).toBeFalsy();
    mockModel({ health: true, urgent: true, departments: [] });
    expect((await chat("p", "reason: achanak ek taraf sab sunn pad gaya hai")).response).toMatch(/112/);
  });
});
