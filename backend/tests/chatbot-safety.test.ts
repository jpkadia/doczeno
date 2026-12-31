import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createApp } from "@/app";
import { AIContent, Appointment, ChatbotConversation, Doctor, Service, SlotCounter } from "@/models";
import { clearChatbotRateLimitState } from "@/middleware/chatbot-rate-limit";
import { aiContentService } from "@/services/ai-content.service";
import { clearTriageCache } from "@/services/chatbot-triage.service";
import { publicChatbotService } from "@/services/public-chatbot.service";
import { clearTestDatabase } from "./setup";
import { createHospitalDoctorFixture, createHospitalFixture, createOnlyDoctorFixture, getTodayIstDateStr } from "./helpers/fixtures";

const app = createApp();
const slug = "safety-clinic";
const phone = "9876543210";
const wifePhone = "9811122233";

const post = (path: string, body: object) => request(app).post("/api/v1" + path).set("X-Forwarded-For", "10.0.0.1").send(body);
let shown: Record<string, string | null> = {};
async function chat(sessionId: string, message: string, extra: Record<string, unknown> = {}) {
  clearChatbotRateLimitState();
  const res = await post("/chatbot/public/message", { slug, sessionId, message, confirmationId: shown[sessionId] ?? null, ...extra });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  shown[sessionId] = res.body.confirmationId ?? null;
  return res.body as { response: string; confirmationId?: string; appointmentId?: string; isAppointmentBooked?: boolean };
}
async function talk(sessionId: string, messages: string[]) {
  let last!: Awaited<ReturnType<typeof chat>>;
  for (const message of messages) last = await chat(sessionId, message);
  return last;
}
const details = (reason: string, when = "tomorrow 10:30 AM") => "Book appointment for " + reason + ", name Rahul Mehta, age 34, phone " + phone + ", " + when;
async function book(sessionId = "owner", message = details("rash")) {
  const summary = await chat(sessionId, message);
  expect(summary.confirmationId, summary.response).toBeTruthy();
  const done = await chat(sessionId, "yes");
  expect(done.appointmentId, done.response).toBeTruthy();
  return done.appointmentId!;
}
const draftOf = async (sessionId: string) => (await ChatbotConversation.findOne({ sessionId: new RegExp(sessionId) }).lean())?.appointmentDraft as any;
const statusOf = async (appointmentId: string) => (await Appointment.findOne({ appointmentId }).lean())?.status;
const tomorrow = () => new Date(Date.now() + 86400000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

beforeEach(async () => {
  await clearTestDatabase();
  clearChatbotRateLimitState();
  clearTriageCache();
  shown = {};
  (publicChatbotService as any).client = null;
});
afterEach(() => { vi.restoreAllMocks(); (publicChatbotService as any).client = null; });

describe("Consent", () => {
  it.each(["I want to book an appointment", "book appointment", "ok book it", "appointment book karo"])("never cancels a visit on '%s'", async message => {
    await createOnlyDoctorFixture({ slug });
    const id = await book();
    expect((await talk("owner", ["cancel my appointment", phone])).response).toMatch(/do you want to cancel/i);
    await chat("owner", message);
    expect(await statusOf(id)).toBe("PENDING");
  });

  it("does not take a new request for the consent to a summary", async () => {
    await createOnlyDoctorFixture({ slug });
    await chat("p", details("rash"));
    for (const message of ["I want to book an appointment", "book appointment", "need to book an appointment"]) {
      expect((await chat("p", message)).isAppointmentBooked, message).toBeFalsy();
    }
    expect(await Appointment.countDocuments()).toBe(0);
    expect((await chat("p", "yes")).isAppointmentBooked).toBe(true);
  });

  it("asks for the full mobile number before a change, also in the chat that booked", async () => {
    await createOnlyDoctorFixture({ slug });
    const id = await book();
    const asked = await chat("owner", "cancel my appointment");
    expect(asked.response).toMatch(/full mobile number/i);
    expect((await chat("owner", "yes")).response).not.toMatch(/is cancelled/i);
    expect((await chat("owner", "9999999999")).response).toMatch(/does not match/i);
    expect(await statusOf(id)).toBe("PENDING");
    expect((await chat("owner", phone)).response).toMatch(/do you want to cancel/i);
    expect((await chat("owner", "yes")).response).toMatch(/is cancelled/i);
    expect((await chat("owner", "status")).response).toMatch(/CANCELLED/);
    // The day's reschedule request needs the number as well.
    const second = await book("next", details("rash", "tomorrow 11 AM"));
    expect((await chat("next", "reschedule my appointment")).response).toMatch(/full mobile number/i);
    expect(await statusOf(second)).toBe("PENDING");
  });

  it("does not call a cancelled appointment booked", async () => {
    await createOnlyDoctorFixture({ slug });
    const id = await book();
    await talk("owner", ["cancel my appointment " + phone, "yes"]);
    expect(await statusOf(id)).toBe("CANCELLED");
    for (const message of ["yes", "what is my appointment id?"]) {
      const reply = await chat("owner", message);
      expect(reply.isAppointmentBooked, message).toBeFalsy();
      expect(reply.response).toMatch(/cancelled/i);
    }
  });
});

describe("Reschedule", () => {
  const start = () => talk("owner", ["reschedule my appointment", phone]);

  it("says which visit will be replaced before the patient confirms", async () => {
    await createOnlyDoctorFixture({ slug });
    const id = await book();
    await start();
    const summary = await chat("owner", "day after tomorrow at 11");
    expect(summary.confirmationId, summary.response).toBeTruthy();
    expect(summary.response).toContain(id);
    await chat("owner", "yes");
    expect(await statusOf(id)).toBe("CANCELLED");
  });

  it.each([
    ["a new request for someone else", ["book a new appointment for my wife", "rash, name Priya Mehta, age 30, " + wifePhone + ", day after tomorrow 11 AM"]],
    ["other patient details", ["name Priya Mehta, age 30, phone " + wifePhone + ", day after tomorrow 11 AM", "rash"]],
    ["a plain new request", ["I want to book an appointment", "rash, name Priya Mehta, age 30, " + wifePhone + ", day after tomorrow 11 AM"]],
  ])("keeps the first patient's visit after %s", async (_label, messages) => {
    await createOnlyDoctorFixture({ slug });
    const id = await book();
    await start();
    const summary = await talk("owner", messages);
    expect(summary.confirmationId, summary.response).toBeTruthy();
    expect(summary.response).toContain("Priya Mehta");
    expect(summary.response).not.toMatch(/Rahul/);
    expect((await chat("owner", "yes")).isAppointmentBooked).toBe(true);
    expect(await statusOf(id)).toBe("PENDING");
    expect(await Appointment.countDocuments({ status: "PENDING" })).toBe(2);
  });

  it("commits the replacement and cancellation together even if the receipt lookup fails", async () => {
    await createOnlyDoctorFixture({ slug });
    const id = await book();
    await start();
    await chat("owner", "day after tomorrow at 11");
    const real = Appointment.findById.bind(Appointment);
    const broken = vi.spyOn(Appointment, "findById").mockImplementation(((...args: any[]) => {
      if (args.length) throw new Error("connection lost");
      return (real as any)(...args);
    }) as any);
    const done = await chat("owner", "yes");
    broken.mockRestore();
    expect(done.isAppointmentBooked, done.response).toBe(true);
    expect(done.appointmentId).toBeTruthy();
    expect(done.appointmentId).not.toBe(id);
    expect(done.response).toContain(id);
    expect(await statusOf(id)).toBe("CANCELLED");
    expect(await statusOf(done.appointmentId!)).toBe("PENDING");
  });
});

describe("Double booking", () => {
  it("stores one visit when two chats confirm the same one together", async () => {
    await createOnlyDoctorFixture({ slug });
    await Appointment.init();
    for (let round = 0; round < 4; round++) {
      await Promise.all([Appointment.deleteMany({}), SlotCounter.deleteMany({})]);
      const sessions = ["left" + round, "right" + round, "third" + round];
      for (const s of sessions) expect((await chat(s, details("rash"))).confirmationId).toBeTruthy();
      const replies = await Promise.all(sessions.map(s => chat(s, "yes")));
      expect(replies.filter(r => r.isAppointmentBooked)).toHaveLength(1);
      expect(await Appointment.countDocuments()).toBe(1);
      expect((await SlotCounter.findOne().lean())?.activeCount).toBe(1);
      for (const r of replies.filter(x => !x.isAppointmentBooked)) expect(r.response).toMatch(/already has an appointment|being checked/i);
    }
  });

  it("allows the same visit again after a cancellation, and a relative on the same number", async () => {
    await createOnlyDoctorFixture({ slug });
    await Appointment.init();
    const id = await book("one");
    await talk("one", ["cancel my appointment " + phone, "yes"]);
    const again = await book("two");
    expect(again).not.toBe(id);
    await talk("two", ["cancel my appointment " + phone, "yes"]);
    await book("three");
    await book("four", details("rash").replace("Rahul Mehta", "Priya Mehta"));
    expect(await Appointment.countDocuments({ status: "PENDING" })).toBe(2);
    expect(await Appointment.countDocuments({ status: "CANCELLED" })).toBe(2);
  });
});

describe("The doctor must see every problem", () => {
  it.each([["rash and toothache", /toothache/], ["rash and knee pain", /knee pain/], ["rash and fever", /fever/]])("books a skin doctor for the rash only: %s", async (reason, other) => {
    await createOnlyDoctorFixture({ slug });
    const summary = await chat("p", details(reason));
    expect(summary.response).toMatch(other);
    expect(summary.response).toMatch(/separate/i);
    expect((await draftOf("p")).notes).toBe("rash");
    await chat("p", "yes");
    expect((await Appointment.findOne().lean())?.notes ?? "rash").toBe("rash");
  });

  it("names the right doctor for each problem in a hospital and books one at a time", async () => {
    const { org } = await createHospitalFixture({ slug });
    await createHospitalDoctorFixture(org._id, slug, { slug: "dr-skin", doctorName: "Sana Skin", specialization: "Dermatology" });
    await createHospitalDoctorFixture(org._id, slug, { slug: "dr-tooth", doctorName: "Dev Dant", specialization: "Dentistry" });
    const options = await chat("p", details("rash and toothache"));
    expect(options.confirmationId).toBeFalsy();
    expect(options.response).toMatch(/rash – Dr\. Sana Skin/);
    expect(options.response).toMatch(/toothache – Dr\. Dev Dant/);
    const summary = await chat("p", "Dr. Dev Dant");
    expect(summary.confirmationId, summary.response).toBeTruthy();
    expect((await draftOf("p")).notes).toBe("toothache");
    await chat("p", "yes");
    expect(await Appointment.findOne().lean()).toMatchObject({ notes: "toothache" });
  });

  it("answers a question about a problem nobody in the hospital treats", async () => {
    const { org } = await createHospitalFixture({ slug });
    await createHospitalDoctorFixture(org._id, slug, { slug: "dr-skin", doctorName: "Sana Skin", specialization: "Dermatology" });
    await createHospitalDoctorFixture(org._id, slug, { slug: "dr-bone", doctorName: "Ravi Bone", specialization: "Orthopedics" });
    await talk("p", ["book appointment", "checkup"]);
    const reply = await chat("p", "do you treat toothache?");
    expect(reply.response).toMatch(/Dentistry/i);
    expect((await draftOf("p")).notes).toBe("checkup");
  });

  it("asks which doctor when only the doctor is missing", async () => {
    const { org } = await createHospitalFixture({ slug });
    await createHospitalDoctorFixture(org._id, slug, { slug: "dr-skin", doctorName: "Sana Skin", specialization: "Dermatology" });
    await createHospitalDoctorFixture(org._id, slug, { slug: "dr-bone", doctorName: "Ravi Bone", specialization: "Orthopedics" });
    await chat("p", details("checkup"));
    const reply = await chat("p", "who won the ipl");
    expect(reply.response).not.toMatch(/provide:\s*\.|:\s*\.?$/);
    expect(reply.response).toMatch(/choose a doctor/i);
  });

  it("replaces the reason with a labelled one-word reason", async () => {
    await createOnlyDoctorFixture({ slug });
    await chat("p", details("rash"));
    const changed = await chat("p", "reason: surgery");
    expect((await draftOf("p")).notes).not.toBe("rash");
    expect(changed.response).not.toMatch(/reason[^\n]*rash/i);
    await chat("p", "reason: xyzitch");
    expect((await draftOf("p")).notes).toBe("xyzitch");
  });
});

describe("Procedures", () => {
  it("does not book an unlisted procedure but offers a consultation", async () => {
    await createOnlyDoctorFixture({ slug });
    const reply = await chat("p", details("chemical peel"));
    expect(reply.confirmationId).toBeFalsy();
    expect(reply.response).toMatch(/not (?:in|on) .*list/i);
    expect(reply.response).toMatch(/consultation/i);
    expect((await draftOf("p")).notes).toBeFalsy();
    const summary = await chat("p", "yes");
    expect(summary.confirmationId, summary.response).toBeTruthy();
    expect(summary.response).toMatch(/chemical peel consultation/i);
    expect((await chat("p", "yes")).isAppointmentBooked).toBe(true);
    expect((await Appointment.findOne().lean())?.notes).toBe("chemical peel consultation");
  });

  it("books a procedure the doctor lists, and checks the list again before saving", async () => {
    const { doctor } = await createOnlyDoctorFixture({ slug });
    await Service.create({ doctorId: doctor._id, organizationId: null, name: "Chemical Peel (Glycolic)", description: "Peel", isActive: true } as any);
    const summary = await chat("p", details("chemical peel"));
    expect(summary.confirmationId, summary.response).toBeTruthy();
    await Service.updateMany({}, { $set: { isActive: false } });
    const late = await chat("p", "yes");
    expect(late.isAppointmentBooked).toBeFalsy();
    expect(await Appointment.countDocuments()).toBe(0);
    await Service.updateMany({}, { $set: { isActive: true } });
    await chat("q", details("chemical peel"));
    expect((await chat("q", "yes")).isAppointmentBooked).toBe(true);
  });

  it("never drops the word surgery", async () => {
    await createOnlyDoctorFixture({ slug });
    const reply = await chat("p", details("rash surgery"));
    expect(reply.confirmationId).toBeFalsy();
    expect(reply.response).toMatch(/rash surgery/i);
    expect(await Appointment.countDocuments()).toBe(0);
  });

  it("does not present automatic starter content as the doctor's own", async () => {
    const { org } = await createHospitalFixture({ slug });
    const { doctor, user } = await createHospitalDoctorFixture(org._id, slug, { slug: "dr-skin", doctorName: "Sana Skin", specialization: "Dermatology" });
    const record: any = await aiContentService.getOrCreateRecord("HOSPITAL_DOCTOR", String(doctor._id));
    await aiContentService.getOrCreateRecord("HOSPITAL", String(org._id));
    const automatic = record.publishedContent;
    expect(automatic.services.length).toBeGreaterThan(0);
    const ask = (s: string) => chat(s, "which services does Dr. Sana Skin offer?");
    expect((await ask("a")).response).not.toContain(automatic.services[0].title);
    await AIContent.updateOne({ _id: record._id }, { $set: { "publishedContent.services": [{ title: "Chemical Peel", description: "x" }] },
      $push: { history: { version: 2, status: "PUBLISHED", content: {}, action: "PUBLISH", actorId: user._id, actorRole: "HOSPITAL_DOCTOR", createdAt: new Date() } } });
    expect((await ask("b")).response).toContain("Chemical Peel");
  });
});

describe("Finding a doctor", () => {
  async function team() {
    const { org } = await createHospitalFixture({ slug });
    const make = async (s: string, doctorName: string, specialization: string, gender: string) => {
      const { doctor } = await createHospitalDoctorFixture(org._id, slug, { slug: s, doctorName, specialization });
      await Doctor.updateOne({ _id: doctor._id }, { $set: { gender } });
      return doctor;
    };
    return { org, skin: await make("dr-skin", "Sana Skin", "Dermatology", "FEMALE"), skin2: await make("dr-skin2", "Mohan Skin", "Dermatology", "MALE"),
      heart: await make("dr-heart", "Hema Heart", "Cardiology", "FEMALE") };
  }

  it.each(["Female skin specialist?", "lady dermatologist hai?", "is there a female doctor for skin?"])("combines gender and department: %s", async message => {
    await team();
    const { response } = await chat("p", message);
    expect(response).toContain("Sana Skin");
    expect(response).not.toMatch(/Hema|Mohan/);
  });

  it("does not offer a lady of another department instead", async () => {
    await team();
    await Doctor.updateOne({ slug: "dr-skin" }, { $set: { gender: "MALE" } });
    const { response } = await chat("p", "lady doctor for skin?");
    expect(response).not.toContain("Hema");
    expect(response).toMatch(/no female doctor/i);
  });

  it("lists only doctors with a free seat on the asked day", async () => {
    const { skin } = await team();
    const hours = JSON.parse((await Doctor.findById(skin._id).lean())!.consultationHours as string);
    for (const day of hours) for (const s of day.slots) s.maxPatients = 1;
    await Doctor.updateMany({}, { $set: { consultationHours: JSON.stringify(hours) } });
    const full = async (doctorId: unknown, patientPhone: string) => {
      const slotsRes = await request(app).get("/api/v1/appointments/slots").query({ doctorId: String(doctorId), date: tomorrow() });
      const slot = slotsRes.body.data.slots[0];
      const payload = {
        doctorId: String(doctorId), patientName: "Seat Taken", patientAge: 30,
        patientPhone, appointmentDate: tomorrow(), timeSlot: slot.displayLabel,
        scheduledStart: slot.availableStarts[0], notes: "checkup", source: "WEBSITE_FORM",
      };
      const hold = await post("/appointments/hold", payload);
      expect(hold.status).toBe(200);
      expect((await post("/appointments", { ...payload, formHold: hold.body.key })).status).toBe(201);
    };
    await full(skin._id, "9811111111");
    const some = (await chat("p", "Which doctors are available tomorrow?")).response;
    expect(some).toMatch(/Hema[\s\S]*Mohan|Mohan[\s\S]*Hema/);
    expect(some).not.toContain("Sana");
    let n = 0;
    for (const d of await Doctor.find({ _id: { $ne: skin._id } }).lean()) await full(d._id, "982222222" + n++);
    expect((await chat("q", "Which doctors are available tomorrow?")).response).toMatch(/full/i);
  });
});

describe("Privacy of the complaint classifier", () => {
  it.each(["my friend rohan patel has unusual tingling in the toes", "ravi has unusual tingling at night", "meri behen neha shah ko neend me chalne ki aadat hai",
    "patient sunita verma feels strange tightness", "Rohan ko raat ko neend me chalne ki aadat hai", "mere pati suresh ko raat ko pasina aata hai aur neend me chalte hai"])("sends no name: %s", async complaint => {
    await createOnlyDoctorFixture({ slug });
    const generateContent = vi.fn(async (_request: any) => ({ text: JSON.stringify({ health: true, urgent: false, departments: ["Neurology"] }) }));
    (publicChatbotService as any).client = { models: { generateContent } };
    await talk("p", ["book appointment", "reason: " + complaint]);
    expect(JSON.stringify(generateContent.mock.calls)).not.toMatch(/rohan|patel|ravi|neha|shah|sunita|verma|suresh/i);
  });
});

describe("Clinic desk bookings", () => {
  it("accepts the desk's booking types only from a signed-in admin of that doctor", async () => {
    const own = await createOnlyDoctorFixture({ slug });
    const other = await createOnlyDoctorFixture({ slug: "other-clinic" });
    const body = { doctorId: String(own.doctor._id), patientName: "Desk Patient", patientAge: 30, patientPhone: phone,
      appointmentDate: getTodayIstDateStr(), timeSlot: "09:00 AM - 08:00 PM", notes: "checkup" };
    const send = (source: string, token?: string) => {
      const req = request(app).post("/api/v1/appointments");
      if (token) req.set("Authorization", "Bearer " + token);
      return req.send({ ...body, source }).then(r => r.status);
    };
    for (const source of ["WALK_IN", "SLUG_ADMIN"]) {
      expect(await send(source)).toBe(401);
      expect(await send(source, other.token)).toBe(403);
      expect(await send(source, own.token)).toBe(201);
    }
    expect(await send("AI_CHATBOT")).toBe(400);
    expect(await send("WEBSITE_FORM")).toBe(400);
    const slotRes = await request(app).get("/api/v1/appointments/slots").query({ doctorId: String(own.doctor._id), date: getTodayIstDateStr() });
    const slot = slotRes.body.data.slots[0];
    const formPayload = { ...body, source: "WEBSITE_FORM", timeSlot: slot.displayLabel, scheduledStart: slot.availableStarts[0] };
    const holdRes = await request(app).post("/api/v1/appointments/hold").send(formPayload);
    expect(holdRes.status).toBe(200);
    expect((await request(app).post("/api/v1/appointments").send({ ...formPayload, formHold: holdRes.body.key })).status).toBe(201);
  });
});

describe("Small steps in a conversation", () => {
  it("does not ask twice for a number that was already sent", async () => {
    await createOnlyDoctorFixture({ slug });
    const id = await book();
    expect((await chat("other", "cancel karna hai")).response).toMatch(/appointment id.*poora mobile number/is);
    expect((await chat("other", phone)).response).toMatch(/appointment id bhejein/i);
    expect((await chat("other", id)).response).toMatch(/cancel karna chahte|do you want to cancel/i);
    expect(await statusOf(id)).toBe("PENDING");
    await chat("other", "haan cancel kar do");
    expect(await statusOf(id)).toBe("CANCELLED");
  });

  it("stops the request in progress, not the visit that is already booked", async () => {
    await createOnlyDoctorFixture({ slug });
    const id = await book();
    const stopped = await talk("owner", ["book appointment", "cancel my appointment"]);
    expect(stopped.response).toContain("cancel " + id);
    expect(await draftOf("owner")).toBeFalsy();
    expect(await statusOf(id)).toBe("PENDING");
    expect((await chat("owner", "cancel " + id)).response).toMatch(/full mobile number/i);
  });

  it("asks for another time when the visit is moved to the time it already has", async () => {
    await createOnlyDoctorFixture({ slug });
    const id = await book();
    const same = await talk("owner", ["reschedule my appointment", phone, "tomorrow 10:30 am"]);
    expect(same.response).toMatch(/already on this date and time/i);
    expect(same.confirmationId).toBeFalsy();
    const moved = await chat("owner", "day after tomorrow");
    expect(moved.confirmationId, moved.response).toBeTruthy();
    expect((await chat("owner", "yes")).appointmentId).not.toBe(id);
    expect(await statusOf(id)).toBe("CANCELLED");
  });

  it("keeps the request when the new time comes before the number, and still answers a status question", async () => {
    await createOnlyDoctorFixture({ slug });
    const id = await book();
    for (const early of ["parso shaam", "day after tomorrow 10 am"]) {
      expect((await talk("owner", ["reschedule my appointment", early])).response).toMatch(/mobile number/i);
    }
    expect((await chat("owner", phone)).response).toMatch(/current appointment stays booked/i);
    await chat("owner", "rehne do");
    expect((await talk("owner", ["cancel " + id, "status " + id])).response).toContain("Status: PENDING");
    expect(await statusOf(id)).toBe("PENDING");
  });

  it("remembers the other problem when the patient changes the doctor", async () => {
    const { org } = await createHospitalFixture({ slug });
    await createHospitalDoctorFixture(org._id, slug, { slug: "d-skin", doctorName: "Sana Skin", specialization: "Dermatology" });
    await createHospitalDoctorFixture(org._id, slug, { slug: "d-bone", doctorName: "Omkar Bone", specialization: "Orthopedics" });
    await chat("p", "Appointment with Dr Sana Skin for rash and knee pain");
    expect((await draftOf("p")).notes).toBe("rash");
    await chat("p", "Dr Omkar Bone");
    expect((await draftOf("p")).notes).toBe("knee pain");
  });

  it("does not take 'dono' for a name and lists only doctors who see the problem", async () => {
    const { org } = await createHospitalFixture({ slug });
    await createHospitalDoctorFixture(org._id, slug, { slug: "d-skin", doctorName: "Sana Skin", specialization: "Dermatology" });
    await createHospitalDoctorFixture(org._id, slug, { slug: "d-bone", doctorName: "Omkar Bone", specialization: "Orthopedics" });
    await talk("p", ["skin problem aur ghutne me dard hai", "dono ke liye", "Dr Omkar Bone"]);
    expect((await draftOf("p"))?.patientName).toBeUndefined();
    const asked = await chat("q", "kaun se doctor ghutne ka dard dekhte hain?");
    expect(asked.response).toContain("Omkar Bone");
    expect(asked.response).not.toContain("Sana Skin");
  });

  it("answers a bare yes with help instead of calling it off-topic", async () => {
    await createOnlyDoctorFixture({ slug });
    expect((await talk("p", ["toothache hai", "yes"])).response).toMatch(/book appointment/i);
  });
});
