// cd backend && node --require tsx/cjs --test tests/chatbot-routing.unit.ts
// In-process only. No server, network, credentials, connected database or MongoMemoryServer.
import assert from "node:assert/strict";
import { test, mock, afterEach } from "node:test";
import mongoose from "mongoose";
import { MEDICAL_SPECIALIZATIONS } from "../src/constants/healthcare";
import { departmentOf, matchesReason, storedReason, visitRequest } from "../src/services/chatbot-specialty";
import { AIContent, Appointment, ChatbotConversation, ChatbotKnowledge, Doctor, Service, Website, Organization } from "../src/models";
import { doctorReference, eligibleDoctors } from "../src/services/chatbot-directory";

process.env.GEMINI_API_KEY = "";
process.env.MONGODB_URI = "mongodb://unused.invalid:27017/unused";
mongoose.set("bufferCommands", false);
const { PublicChatbotService } = require("../src/services/public-chatbot.service");
const { AppointmentBookingService } = require("../src/services/appointment-booking.service");
const { ragKnowledgeService } = require("../src/services/rag-knowledge.service");

afterEach(() => mock.restoreAll());

const id = () => new mongoose.Types.ObjectId().toString();
const org = { _id: id(), name: "One Hospital", slug: "one", status: "ACTIVE", phone: "20001", workingHours: "10 to 4" };
function doc(doctorName: string, specialization: string, fee: number) {
  return { _id: id(), doctorName, slug: doctorName.toLowerCase().replace(" ", "-"), specialization,
    organizationId: org._id, status: "ACTIVE", approvalStatus: "APPROVED", newCaseFee: fee, consultationHours: "09 to 12" };
}
const a = doc("Asha Shah", "Dermatology", 700);
const b = doc("Rita Shah", "Dermatology & Venereology", 900);
const c = doc("Nita Rao", "General Physician", 400);
const full = "Book appointment for rash, name Rahul Mehta, age 34, phone +91 98765 43210, tomorrow morning";
function chain(result: any) {
  const query = { select: () => query, sort: () => query, lean: async () => result, limit: async () => result, exec: async () => result };
  return query;
}
type Row = ReturnType<typeof doc> & { [key: string]: unknown };
function chat(roster: Row[] = [{ ...a }, { ...b }, { ...c }], individual = false) {
  const bot = new PublicChatbotService();
  const conversation = { __v: 0, messages: [], appointmentDraft: null as any, save: async () => {},
    toObject: () => ({ appointmentDraft: structuredClone(conversation.appointmentDraft) }) };
  mock.method(ChatbotConversation, "findOne", async () => conversation);
  mock.method(ChatbotConversation, "updateOne", async () => ({ modifiedCount: 1 }));
  mock.method(Doctor, "find", (q: any) => {
    assert.deepEqual(q, { organizationId: org._id, status: "ACTIVE", approvalStatus: "APPROVED", ...(q._id ? { _id: q._id } : {}) });
    return chain(roster.filter(d => (!q._id || q._id === d._id) && d.organizationId === q.organizationId && d.status === q.status && d.approvalStatus === q.approvalStatus));
  });
  mock.method(bot, "resolveTenantScope", async () => individual ?
    { entityName: a.doctorName, scope: { doctorId: a._id, websiteType: "ONLY_DOCTOR" }, doctorDoc: { ...a, organizationId: null } } :
    { entityName: org.name, scope: { organizationId: org._id, websiteType: "HOSPITAL" }, orgDoc: org });
  mock.method(AppointmentBookingService, "resolveDoctorSlotsForDate", async () => ({
    slots: [{ slotKey: "MORNING", displayLabel: "09:00 AM to 12:00 PM", startTime: "09:00", endTime: "12:00", isFull: false }],
  }));
  const book = mock.method(AppointmentBookingService, "bookAppointment", async (input: any) =>
    ({ appointmentId: "1234567890", tokenNumber: 5, timeSlot: input.timeSlot }));
  mock.method(Appointment, "exists", async () => null);
  const send = (message: string, confirmationId?: string) =>
    bot.handlePublicMessage({ sessionId: "unit-only", message, slug: "one", confirmationId });
  return { bot, send, roster, conversation, book };
}

test("recognizes every configured department and avoids partial specialty matches", () => {
  for (const title of MEDICAL_SPECIALIZATIONS) assert.ok(departmentOf(title), title);
  for (const [reason, good, bad] of ([
    ["heart problem", "Cardiology", "ENT"], ["ear pain", "ENT (Otolaryngology)", "Cardiology"],
    ["knee pain", "Orthopedics & Joint Replacement", "Orthodontist"], ["rash", "Dermatology", "Dentist"],
    ["बुखार", "General Physician", "Dentistry"], ["દાંતમાં દુખાવો", "Dentist", "Neurology"],
    ["child fever", "Pediatrics", "Ophthalmology"], ["તાવ", "General Physician", "Psychiatry"],
    ["palpitations", "Cardiologist", "Dermatology"], ["सीने में दर्द", "Cardiology", "Orthopedics"],
  ] as const)) {
    const found = visitRequest(reason).reason!;
    assert.ok(found, reason);
    assert.ok(matchesReason(good, found));
    assert.equal(matchesReason(bad, found), false);
    assert.deepEqual(storedReason(found.notes)?.conditions, found.conditions);
  }
});

test("ambiguous, negated and conflicting requests are not a reason to visit", () => {
  for (const input of ["earlier", "heart", "dermatologist", "not rash", "rash nahi",
    "book cardiologist for fever", "severe chest pain", "treatment for XYZ"]) {
    assert.equal(visitRequest(input).reason, undefined, input);
  }
  assert.equal(visitRequest("chest pain and difficulty breathing").emergency, true);
});

test("visits without an illness and several complaints are understood", () => {
  for (const [input, notes] of [["checkup", "checkup"], ["rash and fever", "rash, fever"], ["rash with knee pain", "rash, knee pain"],
    ["rash without fever", "rash"], ["rash surgery", "rash surgery"]] as const) {
    assert.equal(visitRequest(input).reason?.notes, notes, input);
  }
  for (const specialty of MEDICAL_SPECIALIZATIONS) assert.ok(matchesReason(specialty, visitRequest("follow-up").reason!), specialty);
  // A shared word is not enough: the doctor must see every complaint.
  for (const input of ["rash and fever", "rash with knee pain"]) assert.equal(matchesReason("Dermatology", visitRequest(input).reason!), false, input);
});

test("procedures require a service of that doctor in that organization", async () => {
  const reason = visitRequest("laser hair removal").reason!;
  mock.method(Service, "find", (q: any) => {
    assert.equal(q.organizationId, org._id);
    assert.equal(q.isActive, true);
    assert.deepEqual(q.doctorId.$in, [a._id, b._id]);
    return chain([{ doctorId: a._id, name: "Laser Hair Removal" }, { doctorId: b._id, name: "Laser" }]);
  });
  mock.method(AIContent, "find", (q: any) => {
    assert.equal(q.status, "PUBLISHED");
    assert.deepEqual(q.$or[0], { publishedBy: { $ne: null } });
    assert.equal(q.organizationId, org._id);
    return chain([{ targetId: a._id, doctorId: b._id, publishedContent: { services: [{ title: "Laser Hair Removal" }] } }]);
  });
  assert.deepEqual((await eligibleDoctors(reason, [a,b,c], org._id)).doctors, [a]);
});

test("without a listing nobody is chosen for the procedure", async () => {
  mock.method(Service, "find", () => chain([]));
  mock.method(AIContent, "find", () => chain([]));
  const { doctors, each } = await eligibleDoctors(visitRequest("chemical peel").reason!, [a,b,c], org._id);
  assert.deepEqual(doctors, []);
  assert.deepEqual(each[0]!.unlisted, [a,b]);
});

test("a doctor's service listing is required at the last write guard too", async () => {
  mock.method(Organization, "findById", () => chain(org));
  mock.method(Doctor, "findOne", () => chain(a));
  mock.method(Service, "find", () => chain([]));
  mock.method(AIContent, "find", () => chain([]));
  for (const notes of ["chemical peel", "rash, toothache", "rash surgery"]) {
    await assert.rejects(AppointmentBookingService.bookAppointment({
      source: "AI_CHATBOT", chatbotBookingKey: id(), doctorId: a._id, organizationId: org._id, notes,
      reviewedDoctor: { name: a.doctorName, specialization: a.specialization },
    }), { code: "CHATBOT_REVIEW_REQUIRED" }, notes);
  }
});

test("an expired procedure cannot be booked and is checked again before consent", async () => {
  const { send, book } = chat([a]);
  let active = true;
  mock.method(AIContent, "find", () => chain([]));
  mock.method(Service, "find", () => chain(active ? [{ doctorId: a._id, name: "Chemical peel" }] : []));
  const summary = await send(full.replace("rash", "chemical peel"));
  assert.ok(summary.confirmationId, summary.response);
  active = false;
  assert.equal((await send("yes", summary.confirmationId)).isAppointmentBooked, undefined);
  assert.equal(book.mock.callCount(), 0);
});

test("doctor references reject ambiguity, partial strings and patient labels", () => {
  assert.deepEqual(doctorReference("Dr. Shah ki fees?", [a,b]).matches, [a,b]);
  assert.deepEqual(doctorReference("Dr. Asha Shah fees", [a,b]).matches, [a]);
  assert.deepEqual(doctorReference("Dr. Ash fees", [a,b]).matches, []);
  assert.equal(doctorReference("name Asha Shah, age 30", [a,b]).named, false);
});

test("live hospital directory excludes other tenants, inactive and pending doctors", async () => {
  const { send } = chat([a,b,c, { ...a, doctorName: "Other Clinic", organizationId: id() },
    { ...b, doctorName: "Inactive", status: "INACTIVE" }, { ...c, doctorName: "Pending", approvalStatus: "PENDING" }]);
  const directory = (await send("list doctors")).response;
  for (const d of [a,b,c]) assert.match(directory, new RegExp(d.doctorName));
  assert.doesNotMatch(directory, /Other Clinic|Inactive|Pending/);
  assert.match((await send("Dr. Rita Shah fees?")).response, /900/);
  assert.match((await send("Asha Shah timings")).response, /09 to 12/);
  assert.doesNotMatch((await send("Dr Unknown fees")).response, /700|900|400/);
  assert.doesNotMatch((await send("Dr. Shah fees")).response, /700|900|400/);
  const bySpecialty = await send("dermatologists list");
  assert.match(bySpecialty.response, /Asha Shah/);
  assert.doesNotMatch(bySpecialty.response, /Nita Rao/);
  assert.match((await send("hospital contact")).response, /20001/);
});

test("an ambiguous specialty requires an explicit choice, retains fields and returns the receipt", async () => {
  const { send, book, conversation } = chat();
  const options = await send(full);
  assert.equal(options.confirmationId, undefined);
  assert.match(options.response, /Rita Shah/);
  assert.doesNotMatch(options.response, /Nita/);
  const summary = await send("Dr. Rita Shah");
  assert.ok(summary.confirmationId, summary.response);
  assert.match(summary.response, /Rahul Mehta/);
  assert.equal(conversation.appointmentDraft.doctorId, b._id);
  assert.equal((await send("yes", summary.confirmationId)).appointmentId, "1234567890");
  assert.equal(book.mock.callCount(), 1);
  assert.equal(book.mock.calls[0].arguments[0].doctorId, b._id);
});

test("reason changes require a new matching doctor and fresh confirmation", async () => {
  const { send, book } = chat([a,c]);
  const review = await send(full);
  assert.ok(review.confirmationId, review.response);
  const edit = await send("reason: fever");
  assert.match(edit.response, /Nita Rao/);
  assert.equal(edit.confirmationId, undefined);
  assert.equal((await send("yes", review.confirmationId)).confirmationId, undefined);
  const revised = await send("@nita-rao");
  assert.ok(revised.confirmationId, revised.response);
  assert.match(revised.response, /Rahul Mehta/);
  assert.doesNotMatch(revised.response, /rash/);
  assert.equal(book.mock.callCount(), 0);
});

for (const correction of ["reason: toothache", "ghutne me dard hai", "not rash", "reason: surgery"]) {
  test("direct doctor rejects correction " + correction + " and invalidates old consent", async () => {
    const { send, book } = chat([], true);
    const initial = await send(full);
    assert.ok(initial.confirmationId, initial.response);
    assert.equal((await send(correction)).confirmationId, undefined);
    assert.equal((await send("yes", initial.confirmationId)).confirmationId, undefined);
    assert.equal(book.mock.callCount(), 0);
  });
}

for (const correction of ["checkup", "reason: acne", "rash and fever"]) {
  test("correction " + correction + " needs a fresh confirmation", async () => {
    const { send, book } = chat([], true);
    const initial = await send(full);
    const updated = await send(correction);
    assert.ok(updated.confirmationId && updated.confirmationId !== initial.confirmationId, updated.response);
    assert.equal((await send("yes", initial.confirmationId)).isAppointmentBooked, undefined);
    assert.equal(book.mock.callCount(), 0);
  });
}

for (const change of [{ specialization: "ENT" }, { approvalStatus: "PENDING" }, { organizationId: id() }, { status: "INACTIVE" }]) {
  test("confirmation rechecks " + Object.keys(change)[0], async () => {
    const { send, roster, book } = chat([{ ...a }]);
    const summary = await send(full);
    assert.ok(summary.confirmationId, summary.response);
    Object.assign(roster[0]!, change);
    assert.equal((await send("yes", summary.confirmationId)).isAppointmentBooked, undefined);
    assert.equal(book.mock.callCount(), 0);
  });
}

test("single fields and edits retain a verified reason and patient", async () => {
  const { send, conversation } = chat([], true);
  for (const input of ["book appointment", "rash", "Asha Mehta", "28", "9876543210", "tomorrow"]) await send(input);
  const summary = await send("morning");
  assert.ok(summary.confirmationId, summary.response);
  await send("change age to 40");
  assert.equal(conversation.appointmentDraft.patientAge, 40);
  assert.equal(conversation.appointmentDraft.notes, "rash");
  assert.equal(conversation.appointmentDraft.patientName, "Asha Mehta");
});

test("unrelated questions bypass generation and a false answer cannot borrow real evidence", async () => {
  const { send, bot } = chat([], true);
  mock.method(require("../src/services/gemini-logger.service").GeminiLoggerService, "logCall", () => {});
  mock.method(ragKnowledgeService, "retrieveAuthorizedKnowledge", async () => [{ chunkText: "Parking beside the entrance." }]);
  const generateContent = mock.fn(async () => ({ text: JSON.stringify({ answer: "Free parking", evidence: "Parking beside the entrance." }) }));
  bot.client = { models: { generateContent } };
  await send("write a poem about Paris");
  assert.equal(generateContent.mock.callCount(), 0);
  assert.doesNotMatch((await send("Parking?")).response, /free parking/i);
  assert.equal(generateContent.mock.callCount(), 1);
});

test("scoped knowledge cannot import indexed doctor profiles or another affiliation", async () => {
  mock.method(ChatbotKnowledge, "find", (q: any) => {
    const filter = q.$and[0];
    assert.equal(String(filter.doctorId), a._id);
    assert.equal(filter.$and[0].organizationId, null);
    assert.deepEqual(filter.sourceType.$in, ["FAQ", "CUSTOM"]);
    return chain([]);
  });
  await ragKnowledgeService.retrieveAuthorizedKnowledge({ websiteType: "ONLY_DOCTOR", doctorId: a._id }, "parking");
});

test("a standalone website cannot resolve a doctor now attached to a hospital", async () => {
  mock.method(Website, "findOne", async () => ({ websiteType: "ONLY_DOCTOR", doctorId: a._id }));
  mock.method(Doctor, "findOne", async (q: any) => {
    assert.equal(q.organizationId, null);
    return null;
  });
  await assert.rejects(new PublicChatbotService().handlePublicMessage({ slug: "one", sessionId: "isolated", message: "fees" }), { code: "CHATBOT_DISABLED" });
});

test("shared booking service blocks invalid chatbot requests before reserving a slot", async () => {
  mock.method(Organization, "findById", () => chain(org));
  mock.method(Doctor, "findOne", () => chain(a));
  const base = { source: "AI_CHATBOT", chatbotBookingKey: id(), doctorId: a._id, organizationId: org._id,
    notes: "rash", reviewedDoctor: { name: a.doctorName, specialization: a.specialization } };
  for (const edit of [{ notes: "fever" }, { notes: "" }, { doctorId: "" }, { organizationId: null },
    { chatbotBookingKey: "" }, { reviewedDoctor: { name: a.doctorName, specialization: "ENT" } }]) {
    await assert.rejects(AppointmentBookingService.bookAppointment({ ...base, ...edit }), { code: "CHATBOT_REVIEW_REQUIRED" });
  }
});

for (const [phrase, name] of [
  ["अपॉइंटमेंट बुक, बुखार, नाम रीना शाह, उम्र २८, ९८७६५४३२१०, कल सुबह", "रीना शाह"],
  ["એપોઇન્ટમેન્ટ બુક, તાવ, નામ મીના પટેલ, ઉંમર ૨૮, ૯૮૭૬૫૪૩૨૧૦, કાલે સવારે", "મીના પટેલ"],
] as const) {
  test("multilingual hospital booking assigns a matching physician for " + name, async () => {
    const { send, conversation } = chat();
    const reply = await send(phrase);
    assert.ok(reply.confirmationId, reply.response);
    assert.equal(conversation.appointmentDraft.doctorId, c._id);
    assert.equal(conversation.appointmentDraft.patientName, name);
    assert.equal(conversation.appointmentDraft.patientPhone, "9876543210");
  });
}

test("a Gujarati date supplied separately stays in the active booking", async () => {
  const { send } = chat([c]);
  await send("એપોઇન્ટમેન્ટ બુક, તાવ, નામ મીના પટેલ, ઉંમર ૨૮, ૯૮૭૬૫૪૩૨૧૦");
  const result = await send("કાલે સવારે");
  assert.ok(result.confirmationId, result.response);
});

test("a hospital service can be displayed without granting it to every doctor", async () => {
  const { send } = chat([a]);
  mock.method(Service, "find", (q: any) => {
    assert.equal(q.organizationId, org._id);
    return chain(q.doctorId === null ? [{ name: "Chemical peel" }] : []);
  });
  mock.method(AIContent, "findOne", () => chain(null));
  mock.method(AIContent, "find", () => chain([]));
  assert.match((await send("hospital services")).response, /Chemical peel/);
  assert.equal((await send(full.replace("rash", "chemical peel"))).confirmationId, undefined);
});

test("fee lookup in a draft cannot silently switch the booked doctor", async () => {
  const { send, conversation } = chat([a,c]);
  const summary = await send(full);
  assert.ok(summary.confirmationId, summary.response);
  assert.match((await send("Dr. Nita Rao fees")).response, /400/);
  assert.equal(conversation.appointmentDraft.doctorId, a._id);
  const after = await send("yes", summary.confirmationId);
  assert.ok(after.confirmationId && after.confirmationId !== summary.confirmationId);
  assert.equal(after.isAppointmentBooked, undefined);
});

test("unlabeled patient data is preserved and an emergency cannot become the name", async () => {
  const { send, conversation } = chat([a]);
  const result = await send("Book appointment for Rahul Mehta, 34, 9876543210, rash, tomorrow 10am");
  assert.ok(result.confirmationId, result.response);
  assert.equal(conversation.appointmentDraft.patientName, "Rahul Mehta");
  const urgent = await send("heavy bleeding, 34, 9876543210, rash, tomorrow 10am");
  assert.match(urgent.response, /emergency/i);
  assert.equal(conversation.appointmentDraft, null);
});

test("doctor name, patient and reason can be provided together", async () => {
  const { send, conversation } = chat();
  const result = await send(full.replace("for rash", "with Dr. Rita Shah, rash"));
  assert.ok(result.confirmationId, result.response);
  assert.equal(conversation.appointmentDraft.patientName, "Rahul Mehta");
  assert.equal(conversation.appointmentDraft.doctorId, b._id);
});

test("a doctor page cannot route to a named peer or give their fees", async () => {
  const { send, book } = chat([], true);
  const answer = await send("Dr. Rita Shah fees?");
  assert.doesNotMatch(answer.response, /Rita Shah|900|700/);
  const request = await send(full.replace("for rash", "with Dr. Rita Shah, rash"));
  assert.equal(request.confirmationId, undefined);
  assert.equal(book.mock.callCount(), 0);
});

test("a withdrawn choice must not become automatic consent to a different doctor", async () => {
  const { send, roster, book } = chat();
  await send(full);
  roster[1]!.status = "INACTIVE";
  const waiting = await send("yes");
  assert.equal(waiting.confirmationId, undefined);
  assert.match(waiting.response, /Asha Shah/);
  assert.doesNotMatch(waiting.response, /Rita Shah/);
  assert.equal(book.mock.callCount(), 0);
});

test("a department requested on a previous turn cannot silently change", async () => {
  const { send, conversation, book } = chat([a,c]);
  const initial = await send(full.replace("rash", "dermatology"));
  assert.equal(initial.confirmationId, undefined);
  assert.equal(conversation.appointmentDraft.requestedDepartment, "Dermatology");
  const conflict = await send("fever");
  assert.equal(conflict.confirmationId, undefined);
  assert.equal(conversation.appointmentDraft.doctorId, undefined);
  assert.equal((await send("yes")).confirmationId, undefined);
  assert.equal(book.mock.callCount(), 0);
});

test("a date correction keeps the verified complaint", async () => {
  const { send, conversation } = chat([a]);
  const past = await send(full.replace("tomorrow", "yesterday"));
  assert.equal(past.confirmationId, undefined);
  assert.equal(conversation.appointmentDraft.notes, "rash");
  const revised = await send("tomorrow");
  assert.ok(revised.confirmationId, revised.response);
});
