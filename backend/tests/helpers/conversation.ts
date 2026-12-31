/**
 * Plays a whole patient conversation through the real public route and checks, after EVERY message:
 *  - every detail saved so far (name, age, mobile, reason, date, time, doctor, department), not only the new one;
 *  - every appointment row in the database, field by field, so a wrong booking, cancellation or change is always seen;
 *  - the seats taken for each doctor, date and slot;
 *  - the flags the website uses (review key, appointment ID, booked), and what the bot is waiting for;
 *  - that the reply names exactly the missing details, keeps the patient's language and never mentions another clinic.
 *
 * All people, numbers and clinics are invented. The model is off and the clock is fixed.
 */
import { isDeepStrictEqual } from "node:util";
import request from "supertest";
import { expect, vi } from "vitest";
import type { Application } from "express";
import { Appointment, ChatbotConversation, Doctor, SlotCounter } from "@/models";
import { clearChatbotRateLimitState } from "@/middleware/chatbot-rate-limit";
import { clearTriageCache } from "@/services/chatbot-triage.service";
import { publicChatbotService } from "@/services/public-chatbot.service";
import { clearTestDatabase } from "../setup";
import { createHospitalDoctorFixture, createHospitalFixture, createOnlyDoctorFixture } from "./fixtures";

// A Saturday morning that stays in the future, so MongoDB's expiry indexes never remove a test record.
const NOW = new Date("2030-06-15T08:30:00+05:30");
const days = { today: "2030-06-15", tomorrow: "2030-06-16", dayAfter: "2030-06-17" };
export type Page = "skin" | "gp" | "hospital" | "hospital/heart";
export type DoctorKey = "skin" | "gp" | "heart" | "general" | "bones";

const team = {
  skin: { name: "Karan Mehta", specialization: "Dermatology" },
  gp: { name: "Karan Mehta", specialization: "General Physician" },
  heart: { name: "Arjun Mehta", specialization: "Cardiology", slug: "h-card", gender: "MALE", yearsOfExperience: 12 },
  general: { name: "Nita Rao", specialization: "General Physician", slug: "h-gp", gender: "FEMALE", yearsOfExperience: 20 },
  bones: { name: "Ravi Iyer", specialization: "Orthopedics", slug: "h-orth", gender: "MALE", yearsOfExperience: 5 },
} as const;
const sessions = {
  morning: { from: "09:00", to: "13:00", label: "09:00 AM - 01:00 PM" },
  evening: { from: "17:00", to: "21:00", label: "05:00 PM - 09:00 PM" },
  wholeDay: { from: "09:00", to: "20:00", label: "09:00 AM - 08:00 PM" },
};
type Session = keyof typeof sessions;

/** What the clinic would write down. Leave a field out when the patient has not given it. */
export interface Details {
  name?: string;
  /** Years, or the exact words for a baby: "6 months". */
  age?: number | string;
  phone?: string;
  reason?: string | RegExp;
  date?: keyof typeof days;
  time?: Session;
  /** Hospital pages only. On a doctor's own page it is always that doctor. */
  doctor?: DoctorKey;
  /** Department the patient asked for before giving a reason. */
  department?: string;
  /** Label of the visit that this booking will replace. */
  moves?: string;
}
export interface Checks {
  /** Details that this message adds or changes; `undefined` clears one. `null` means no booking is in progress. */
  saves?: Details | null;
  /** Starts from nothing: no detail of the earlier booking may remain. */
  startsOver?: boolean;
  /** The reply must ask for exactly the details that are still missing. */
  asks?: boolean;
  /** The reply is the summary that waits for a yes, with every detail in it. */
  review?: boolean;
  /** This message stores a new visit under this label ... */
  books?: string;
  /** ... or cancels the visit with this label. Any other change of the database is an error. */
  cancels?: string;
  /** The reply may (and must) show the ID of this visit. */
  shows?: string;
  /** Request on an existing visit that is waiting: action/step. */
  waits?: `${"STATUS" | "CANCEL" | "RESCHEDULE"}/${"ID" | "PHONE" | "CONFIRM"}`;
  /** Consultation offered in place of a procedure that is not listed. */
  offers?: string;
  never?: RegExp;
}
export interface Step extends Checks { says: string; reply?: RegExp }
export interface Conversation {
  id: string;
  title: string;
  page: Page;
  /** One long session a day instead of a morning and an evening one. */
  wholeDay?: boolean;
  /** Visits that other patients' chats booked before this conversation, by label. */
  before?: Record<string, Details>;
  steps: Step[];
}

export const step = (says: string, reply: RegExp | undefined, checks: Checks = {}): Step => ({ says, reply, ...checks });
/** The bot saves the given details and asks for the rest. */
export const ask = (says: string, saves: Details = {}, reply?: RegExp, checks: Checks = {}) => step(says, reply, { saves, asks: true, ...checks });
/** Everything is known: the bot shows the summary. */
export const review = (says: string, saves: Details = {}, reply?: RegExp, checks: Checks = {}) => step(says, reply, { saves, review: true, ...checks });
export const book = (says: string, label: string, checks: Checks = {}) => step(says, undefined, { books: label, ...checks });
/** A question on the side: the answer, then the missing details again. */
export const aside = (says: string, reply: RegExp, checks: Checks = {}) => step(says, reply, { asks: true, ...checks });

const fields = {
  name: /full name|poora naam|puru naam|पूरा नाम|પૂરું નામ/i,
  age: /\bage\b|\bumar\b|उम्र|ઉંમર/i,
  phone: /mobile number|मोबाइल नंबर|મોબાઇલ નંબર/i,
  reason: /reason for visit|medical concern|तकलीफ|कारण|તકલીફ|કારણ/i,
  date: /preferred date|tarikh|तारीख|તારીખ/i,
  time: /time slot|preferred time|samay|समय|સમય/i,
};
type Field = keyof typeof fields;

/** The patient's language as a person would hear it. Only clear cases; "yes", "45" or "khujli" say nothing. */
export function spokenLanguage(text: string) {
  if (/[\u0A80-\u0AFF]/.test(text)) return "Gujarati";
  if (/[\u0900-\u097F]/.test(text)) return "Hindi";
  if (/\b(?:chhe|mane|tamara|savare|nathi|shu)\b/i.test(text)) return "Gujlish";
  if (/\b(?:hai|hain|mujhe|mera|meri|kya|kaun|kaunse|kitn[aei]|karna|karo|karwan[ai]|chahiye|aur|dono|bhi|ke liye|ka|ki|ko|me|nahi|rehne do|kar do|subah|shaam|parso|batao|batayein|baje|haan|ruko)\b/i.test(text)
    && !/\b(?:i|my|the|is|are|you|for|with|please|want|name|age|tomorrow|book appointment)\b/i.test(text)) return "Hinglish";
  return null;
}
const roman = { Hinglish: /\b(?:hai|hain|kripya|aap|aapk[aei]|karein|batayein|ke|ki|ka|mein|liye|bhejein|likhein|nahi)\b/i,
  Gujlish: /\b(?:chhe|kripa|tamar[aiou]|karva|mate|nu|no|ni|janavo|lakho|moklo)\b/i };
const english = /\b(?:please|your|you|the|this|is|are|was|has|been|nothing|okay|provide|would|for|to|and)\b/i;
export function answersIn(reply: string, language: NonNullable<ReturnType<typeof spokenLanguage>>) {
  if (language === "Gujarati") return /[\u0A80-\u0AFF]/.test(reply);
  if (language === "Hindi") return /[\u0900-\u097F]/.test(reply);
  // A plain list of doctors has no language of its own.
  return roman[language].test(reply) || !english.test(reply);
}

interface Visit { id: string; name: string; age: number; phone: string; reason: string; date: string; slot: string; doctor: string; hospital: boolean; token: number; status: string }
interface World { app: Application; page: Page; doctors: Record<DoctorKey, string>; wholeDay: boolean }

async function build(app: Application, conversation: Conversation): Promise<World> {
  await clearTestDatabase();
  clearTriageCache();
  (publicChatbotService as any).client = null;
  vi.setSystemTime(NOW);
  const open = conversation.wholeDay ? ["wholeDay" as const] : ["morning" as const, "evening" as const];
  const consultationHours = JSON.stringify(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"].map(day =>
    ({ day, isClosed: false, slots: open.map(s => ({ startTime: sessions[s].from, endTime: sessions[s].to, maxPatients: 5 })) })));
  const doctors = {} as World["doctors"];
  for (const key of ["skin", "gp"] as const) {
    const { doctor } = await createOnlyDoctorFixture({ slug: key + "-clinic", doctorName: team[key].name, specialization: team[key].specialization });
    await Doctor.updateOne({ _id: doctor._id }, { $set: { consultationHours, whatsApp: "9000000011" } });
    doctors[key] = String(doctor._id);
  }
  const { org } = await createHospitalFixture({ slug: "city-hospital" });
  // The hospital must be open during the doctors’ 8–9 PM visits too.
  org.workingHours=consultationHours;
  await org.save();
  for (const key of ["heart", "general", "bones"] as const) {
    const { name, specialization, slug, gender, yearsOfExperience } = team[key];
    const { doctor } = await createHospitalDoctorFixture(org._id, "city-hospital", { slug, doctorName: name, specialization });
    await Doctor.updateOne({ _id: doctor._id }, { $set: { consultationHours, gender, yearsOfExperience } });
    doctors[key] = String(doctor._id);
  }
  // Never to be mentioned: another hospital, with the specialists that the pages above lack.
  const other = await createHospitalFixture({ slug: "other-hospital", name: "Other Hospital" });
  for (const [slug, specialization] of [["z-skin", "Dermatology"], ["z-teeth", "Dentistry"]] as const) {
    await createHospitalDoctorFixture(other.org._id, "other-hospital", { slug, doctorName: "Zubin Zaveri", specialization });
  }
  return { app, page: conversation.page, doctors, wholeDay: !!conversation.wholeDay };
}

async function send(world: World, sessionId: string, message: string, confirmationId: string | null) {
  clearChatbotRateLimitState();
  const [page, doctor] = world.page.split("/");
  const res = await request(world.app).post("/api/v1/chatbot/public/message").set("X-Forwarded-For", "10.0.0.1").send({
    slug: page === "hospital" ? "city-hospital" : page + "-clinic", ...(doctor ? { doctorSlug: team[doctor as "heart"].slug } : {}),
    sessionId, message, confirmationId,
  });
  expect(res.status, message + " → " + JSON.stringify(res.body)).toBe(200);
  return res.body as { response: string; confirmationId?: string; appointmentId?: string; tokenNumber?: number; isAppointmentBooked?: boolean };
}

/** "Evening", "05:30 PM" or a full slot label, as the session it falls in. */
function sessionOf(raw: string | undefined, inferred: boolean | undefined, wholeDay: boolean): Session | string | undefined {
  if (!raw) return undefined;
  for (const [key, s] of Object.entries(sessions)) if (raw === s.label) return key;
  if (wholeDay) return "wholeDay";
  if (/^any time$/i.test(raw) || /^morning$/i.test(raw)) return "morning"; // "any time" is the first free slot
  if (/^evening$/i.test(raw)) return "evening";
  const at = /^(\d{1,2}):(\d\d)\s*(AM|PM)$/i.exec(raw);
  if (!at) return raw;
  const time = (pm: boolean) => String(Number(at[1]) % 12 + (pm ? 12 : 0)).padStart(2, "0") + ":" + at[2];
  const within = (value: string) => (["morning", "evening"] as const).find(s => value >= sessions[s].from && value < sessions[s].to);
  const pm = /pm/i.test(at[3]!);
  return within(time(pm)) ?? (inferred ? within(time(!pm)) : undefined) ?? raw;
}

const same = (wanted: string | RegExp | undefined, actual: string | undefined) =>
  wanted instanceof RegExp ? (actual !== undefined && wanted.test(actual) ? actual : String(wanted)) : wanted;
const shownDate = (date: string) => date.split("-").reverse().join("/");

/** Runs the conversation and returns every problem, in order. An empty list means that all checks passed. */
export async function play(app: Application, conversation: Conversation): Promise<string[]> {
  const world = await build(app, conversation);
  const visits = new Map<string, Visit>();
  const issued = new Map<string, number>();
  const pageDoctor = conversation.page === "hospital" ? undefined : conversation.page === "hospital/heart" ? "heart" : conversation.page;
  const doctorName = (key: DoctorKey) => "Dr. " + team[key].name;

  const expectVisit = (label: string, want: Details, row: any) => {
    const doctor = (pageDoctor ?? want.doctor) as DoctorKey, slot = want.time ? sessions[want.time].label : "?", date = want.date ? days[want.date] : "?";
    const seat = [doctor, date, slot].join("|");
    issued.set(seat, (issued.get(seat) ?? 0) + 1);
    const baby = typeof want.age === "string";
    visits.set(label, { id: row?.appointmentId ?? "(nothing was booked)", name: want.name!, age: baby ? 0 : want.age as number, phone: want.phone!,
      reason: same(want.reason, row?.notes?.replace(/ \(Age: [^)]+\)$/, "")) + (baby ? " (Age: " + want.age + ")" : ""), date, slot, doctor,
      hospital: conversation.page.startsWith("hospital"), token: issued.get(seat)!, status: "PENDING" });
  };
  const storedVisits = async () => (await Appointment.find().sort({ _id: 1 }).lean()).map((row: any): Visit => ({
    id: row.appointmentId, name: row.patientName, age: row.patientAge, phone: row.patientPhone, reason: row.notes,
    date: row.appointmentDate.toISOString().slice(0, 10), slot: row.timeSlot, hospital: !!row.organizationId, token: row.tokenNumber, status: row.status,
    doctor: Object.entries(world.doctors).find(([, id]) => id === String(row.doctorId))?.[0] ?? "another clinic's doctor",
  }));
  const byId = (list: Visit[]) => [...list].sort((a, b) => a.id.localeCompare(b.id));

  for (const [label, details] of Object.entries(conversation.before ?? {})) {
    const other = await send(world, "earlier-" + label, "Book appointment for " + details.reason + ", name " + details.name + ", age " + details.age + ", phone "
      + details.phone + ", " + details.date + " " + (details.time === "evening" ? "6 PM" : "10 AM"), null);
    const done = await send(world, "earlier-" + label, "yes", other.confirmationId ?? null);
    expectVisit(label, details, await Appointment.findOne({ appointmentId: done.appointmentId }).lean());
  }

  const problems: string[] = [];
  let want: Details = {};
  let shown: string | null = null;
  for (const [index, now] of conversation.steps.entries()) {
    const message = now.says.replace(/\{(\w+)\}/g, (_, label) => visits.get(label)!.id);
    const answer = await send(world, "the-patient", message, shown);
    shown = answer.confirmationId ?? null;
    const reply = answer.response;

    // --- What should be true now ---
    if (now.saves === null) want = {};
    else if (now.startsOver) want = { ...now.saves };
    else want = { ...want, ...now.saves };
    if (now.books) expectVisit(now.books, want, await Appointment.findOne({ appointmentId: answer.appointmentId ?? "none" }).lean());
    if (now.cancels) visits.get(now.cancels)!.status = "CANCELLED";
    const complete = want;
    if (now.books || (now.cancels && !now.books && want.moves)) want = {};

    if (now.books && !(await Appointment.exists({ appointmentId: answer.appointmentId ?? "none" }))) {
      const unsaved = (Object.keys(fields) as Field[]).filter(field => complete[field] === undefined);
      problems.push(["", "Message " + (index + 1) + " of " + conversation.steps.length + ": \"" + message + "\"",
        "  • nothing was booked" + (unsaved.length ? ", because this was never saved: " + unsaved.join(", ") : ""), "  Reply: " + reply.replace(/\s*\n\s*/g, " | "),
        ...(index + 1 < conversation.steps.length ? ["  (The " + (conversation.steps.length - index - 1) + " later messages were not checked.)"] : [])].join("\n"));
      break;
    }

    const conversationRow = await ChatbotConversation.findOne({ sessionId: /the-patient/ }).lean();
    const stored = (conversationRow?.appointmentDraft?.step === "BOOKED" ? undefined : conversationRow?.appointmentDraft) as any;
    const pending = conversationRow?.pendingAccess;
    const inProgress = Object.values(want).some(value => value !== undefined);
    const doctorId = stored?.doctorId as string | undefined;
    const seats = (list: { doctor: string; date: string; slot: string; taken: number }[]) => list.filter(s => s.taken)
      .map(s => [s.doctor, s.date, s.slot, s.taken + " taken"].join(" ")).sort();
    const active = [...visits.values()].filter(v => v.status !== "CANCELLED");

    const actualState = {
      name: stored?.patientName, age: stored?.patientAge === undefined ? undefined : stored.patientAgeText ?? stored.patientAge, phone: stored?.patientPhone, reason: stored?.notes, date: stored?.appointmentDate,
      time: sessionOf(stored?.timeSlot, stored?.timeInferred, world.wholeDay), department: stored?.requestedDepartment, moves: stored?.rescheduleId, offers: stored?.offeredReason,
      doctor: Object.entries(world.doctors).find(([, id]) => id === doctorId)?.[0] ?? doctorId,
      specialty: doctorId ? stored?.specialization : undefined, doctorName: doctorId ? stored?.doctorName : undefined,
      visits: byId(await storedVisits()),
      seats: seats((await SlotCounter.find().lean()).map((s: any) => ({ doctor: Object.entries(world.doctors).find(([, id]) => id === String(s.doctorId))?.[0] ?? "?",
        date: s.dateKey, slot: s.slotLabel, taken: s.activeCount }))),
      waits: pending ? pending.action + "/" + pending.step : undefined,
    };
    // A doctor's own page may or may not store its doctor while the request is still empty.
    const doctor = pageDoctor ? (inProgress || doctorId ? pageDoctor as DoctorKey : undefined) : want.doctor;
    const wantedState: typeof actualState = {
      name: want.name, age: want.age, phone: want.phone, reason: same(want.reason, stored?.notes), date: want.date && days[want.date], time: want.time,
      department: want.department, moves: want.moves && visits.get(want.moves)!.id, offers: now.offers,
      doctor, specialty: doctor && team[doctor].specialization, doctorName: doctor && team[doctor].name,
      visits: byId([...visits.values()]),
      seats: seats([...new Set(active.map(v => [v.doctor, v.date, v.slot].join("|")))].map(key => {
        const [d, date, slot] = key.split("|") as [string, string, string];
        return { doctor: d, date, slot, taken: active.filter(v => v.doctor === d && v.date === date && v.slot === slot).length };
      })),
      waits: now.waits,
    };

    // --- What the patient reads ---
    const wrong: string[] = [];
    const say = (ok: boolean, problem: string) => { if (!ok) wrong.push(problem); };
    say(conversationRow?.messages.at(-1)?.content === reply, "this reply is missing from the saved chat");
    if (now.reply) say(now.reply.test(reply), "the reply does not match " + now.reply);
    if (now.never) say(!now.never.test(reply), "the reply must not contain " + now.never);
    say(!/undefined|\bnull\b|\bNaN\b|\[object|:\s*[.।]?\s*$|:\s*(?:batayein|janavo)/.test(reply), "the reply has an empty or broken part");
    say(!/Zaveri|Other Hospital|other-hospital/i.test(reply), "the reply mentions another hospital");
    const language = spokenLanguage(message);
    if (language) say(answersIn(reply, language), "the patient wrote " + language + " but the reply is in English");

    const missing = (Object.keys(fields) as Field[]).filter(field => complete[field] === undefined);
    if (now.asks) {
      // The reply may repeat a known word ("time" in a question about hours), so look at the last paragraph only.
      const request = reply.split(/\n\s*\n/).at(-1)!;
      for (const field of missing) say(fields[field].test(request), "the reply does not ask for the missing " + field);
      for (const field of Object.keys(fields) as Field[]) if (!missing.includes(field)) say(!fields[field].test(request), "the reply asks again for the known " + field);
    }
    const summaryDoctor = (pageDoctor ?? complete.doctor) as DoctorKey | undefined;
    if (now.review || now.books) {
      if (missing.length || !summaryDoctor) say(false, "the patient should be at the " + (now.books ? "booking" : "summary") + " now, but this was never saved: " + (missing.join(", ") || "doctor"));
      else for (const [field, text] of Object.entries({ doctor: doctorName(summaryDoctor), name: complete.name!, phone: complete.phone!,
        age: typeof complete.age === "string" ? complete.age : String(complete.age) + " ", date: shownDate(days[complete.date!]), time: sessions[complete.time!].label,
        ...(now.review ? { specialty: team[summaryDoctor].specialization, reason: typeof complete.reason === "string" ? complete.reason : stored?.notes ?? "" } : {}) })) {
        say(reply.includes(text), "the " + (now.books ? "receipt" : "summary") + " does not show the " + field + " \"" + text + "\"");
      }
    }
    say(!!answer.confirmationId === !!now.review, now.review ? "no summary to confirm was given" : "a summary to confirm was given too early");
    if (now.review) say(stored?.step === "AWAITING_CONFIRMATION" && stored?.bookingKey === answer.confirmationId, "the summary on screen is not the one saved");

    // IDs: the visit this step is about must be named, and a visit from another chat never may be.
    const about = [now.books, now.cancels, now.shows].flatMap(label => label ? [visits.get(label)!.id] : []);
    for (const id of about) say(reply.includes(id), "the reply does not show the appointment ID " + id);
    const own = [...visits].filter(([label]) => !conversation.before?.[label]).map(([, visit]) => visit.id);
    for (const id of reply.match(/\bDZ-\w{4}-\w{4}\b/g) ?? []) say(own.includes(id) || id === "DZ-AB12-CD34", "the reply shows an appointment ID that is not theirs: " + id);
    if (answer.appointmentId) say(about.includes(answer.appointmentId), "the website got the unexpected appointment ID " + answer.appointmentId);
    if (now.books) {
      const visit = visits.get(now.books)!;
      say(/^DZ-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/.test(visit.id), "the appointment ID has a wrong format: " + visit.id);
      say(answer.appointmentId === visit.id && answer.isAppointmentBooked === true, "the website was not told that the visit is booked");
      say(answer.tokenNumber === visit.token && reply.includes("#" + visit.token), "the token number is not " + visit.token);
    } else {
      const active = now.shows && visits.get(now.shows)!.status !== "CANCELLED";
      say(!answer.isAppointmentBooked || !!active, "the website was told that a visit is booked");
    }

    const different = (Object.keys(wantedState) as (keyof typeof wantedState)[]).filter(key => !isDeepStrictEqual(actualState[key], wantedState[key]));
    const text = (value: unknown) => JSON.stringify(value) ?? "nothing";
    if (wrong.length || different.length) {
      problems.push(["", "Message " + (index + 1) + " of " + conversation.steps.length + ": \"" + message + "\"", ...wrong.map(w => "  • " + w),
        ...different.flatMap(key => ["  • saved " + key + " is wrong", "      expected: " + text(wantedState[key]), "      saved:    " + text(actualState[key])]),
        "  Reply: " + reply.replace(/\s*\n\s*/g, " | ")].join("\n"));
    }
    if (different.length) {
      const left = conversation.steps.length - index - 1;
      if (different.includes("visits") || different.includes("seats")) {
        if (left) problems.push("  (The visits differ, so the " + left + " later messages were not checked.)");
        break;
      }
      // Go on from what was really saved, so that one wrong detail is reported once and the rest is still checked.
      const kept = actualState as unknown as Details & { moves?: string };
      want = { name: kept.name, age: kept.age, phone: kept.phone, reason: kept.reason, department: kept.department, time: kept.time,
        date: (Object.keys(days) as (keyof typeof days)[]).find(day => days[day] === actualState.date), doctor: pageDoctor ? undefined : kept.doctor,
        moves: [...visits].find(([, visit]) => visit.id === kept.moves)?.[0] };
    }
  }
  return problems;
}
