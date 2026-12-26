import { AIContent, Doctor, Service } from "@/models";
import { isOwnSpecialty, namesProcedure, narrowReason, rankDoctors, seesCondition, words, type VisitCondition, type VisitReason } from "./chatbot-specialty";

export const publicDoctor = { status: "ACTIVE", approvalStatus: "APPROVED" } as const;

export function connectedDoctors(organizationId: string, doctorId?: string) {
  return Doctor.find({ organizationId, ...publicDoctor, ...(doctorId ? { _id: doctorId } : {}) })
    .select("_id doctorName specialization organizationId slug degree yearsOfExperience newCaseFee oldCaseFee consultationHours weeklyOff phone whatsApp gender address clinicName bio isChatbotBookingEnabled isWebsiteChatbotEnabled isFormBookingEnabled appointmentRequired")
    .sort({ doctorName: 1, _id: 1 }).lean();
}

type Provider = { _id: unknown; doctorName: string; specialization?: string; slug?: string };
export function doctorLabel(d: Provider) {
  return "Dr. " + d.doctorName.replace(/^dr\.?\s+/i, "") + (d.specialization ? " – " + d.specialization : "");
}

// A title or an exact full name can select a doctor. Never match a substring
// of another name. Explicit patient names are not doctor requests.
export function doctorReference<T extends Provider>(message: string, doctors: T[]) {
  const input = words(message.replace(/\b(?:patient\s+)?(?:name|naam|nam)\b\s*[:=-]?\s*[^,;\n\d]+?(?=,|;|\n|\d|\bdr\b|$)/gi, " "));
  const doctorSegment = message.split(/[,;\n]/).find(part => /(?:^|\s)(?:dr\b|डॉ|ડૉ|ડો)/iu.test(part));
  const titled = words(doctorSegment || input).match(/(?:^| )(?:dr|डॉ|ડૉ|ડો) (.+)$/u);
  const handles = [...message.matchAll(/(?:^|\s)@([\w-]+)/gi)];
  if (handles.length > 1 || (handles.length && titled)) return { named: true, matches: [] as T[] };
  const handle = handles[0]?.[1];
  if (handle) return { named: true, matches: doctors.filter(d => d.slug === handle.toLowerCase()) };
  if (titled && (input.match(/\bdr\b/g) || []).length > 1) return { named: true, matches: [] as T[] };
  // "dr available hai kal?" and "dr ka experience" name nobody.
  const fragment = titled && (" " + titled[1]).split(/ (?:s|sahab|saheb|saab|sab|hours|fees?|kab|kaun|kon|kya|kyare|kitne|kitni|kitna|ketli|ketla|kaise|kahan|kaha|kidhar|baith\w*|aate|aata|aave|aati|milte|milenge|mil|hain|he|che|chhe|is|are|when|where|what|how|does|do|can|will|kal|aaj|parso|tomorrow|today|appointment|book|male|female|lady|timings?|charges?|hours?|schedule|price|slots?|contact|phone|address|experience|degree|availability|available|qualification|speciali[sz]ation|profile|details|age|name|reason|book|for|with|appointment|please|offers?|provides?|gives?|treats?|sees?|has|have|works?|services?|treatments?|to|on|at|and|from|sir|madam|ji|ka|ki|ko|ke|se|hai|ne|ni|na|nu|no|ma|mate|फीस|की|के|को|ની|ના|નો|ફી|\d+)(?= |$)/u)[0]!.trim();
  const simpleName = input.match(/^(?:what (?:is|are) )?(\p{L}[\p{L}\p{M}]+) (?:s |ki |ke |ka )?(?:fees?|timings?|hours|profile|experience|degree)\b/u)?.[1];
  const matches = doctors.filter(d => {
    const name = words(d.doctorName).replace(/^dr /, "");
    if (!name) return false;
    if (fragment) return name === fragment || (!fragment.includes(" ") && name.split(" ").includes(fragment));
    if (simpleName && name.split(" ").includes(simpleName)) return true;
    return input === name || (name.includes(" ") && (" " + input + " ").includes(" " + name + " "));
  });
  return { named: !!fragment || !!matches.length, matches };
}

/**
 * Website content that a person published. New profiles also get automatic starter
 * content with the same PUBLISHED status, but its services and answers are examples,
 * not facts about the clinic. Only a person's save or publish leaves an actor behind.
 */
const publishedByPerson = {
  status: "PUBLISHED",
  $or: [
    { publishedBy: { $ne: null } },
    { history: { $elemMatch: { status: "PUBLISHED", actorRole: { $exists: true, $nin: [null, ""] } } } },
  ],
};

// Query only the provider IDs obtained from this tenant's live directory.
// Hospital-wide services stay separate from a doctor's.
export async function doctorServices(doctors: Provider[], organizationId?: string) {
  const ids = doctors.map(d => String(d._id));
  const result = new Map<string, string[]>();
  if (!ids.length) return result;
  const scope = { doctorId: { $in: ids }, organizationId: organizationId || null };
  const [active, reviewed] = await Promise.all([
    Service.find({ ...scope, isActive: true }).select("doctorId name").lean(),
    AIContent.find({ ...scope, targetId: { $in: ids }, targetType: organizationId ? "HOSPITAL_DOCTOR" : "ONLY_DOCTOR",
      ...publishedByPerson })
      .select("targetId doctorId publishedContent.services.title").lean(),
  ]);
  function add(id: unknown, title: unknown) {
    if (typeof title !== "string" || !title.trim()) return;
    const key = String(id);
    const titles = result.get(key) || [];
    if (!titles.includes(title.trim())) titles.push(title.trim());
    result.set(key, titles);
  }
  for (const service of active) add(service.doctorId, service.name);
  for (const record of reviewed) {
    if (String(record.targetId) !== String(record.doctorId)) continue;
    const services = record.publishedContent?.services;
    if (Array.isArray(services)) for (const service of services) add(record.doctorId, service?.title);
  }
  return result;
}

/** Decides for one roster which doctor may be booked for which complaint. Procedures need the doctor's own service list. */
async function bookable<T extends Provider>(reason: VisitReason, doctors: T[], organizationId?: string) {
  const procedures = reason.conditions.filter(c => c.serviceTitles);
  const services = procedures.length ? await doctorServices(doctors.filter(d => procedures.some(c => seesCondition(d.specialization, c))), organizationId) : undefined;
  const listed = (doctor: T, c: VisitCondition) => !c.serviceTitles || isOwnSpecialty(doctor.specialization, c)
    || !!services?.get(String(doctor._id))?.some(name => namesProcedure(name, c));
  return { listed, fits: (doctor: T, c: VisitCondition) => seesCondition(doctor.specialization, c) && listed(doctor, c) };
}

/**
 * Doctors who can take the whole visit. `certain` means one group clearly fits best,
 * so the hospital desk may assign it; otherwise the patient chooses. `each` lists the
 * doctors per complaint, and who works in that department without listing the procedure.
 */
export async function eligibleDoctors<T extends Provider>(reason: VisitReason, doctors: T[], organizationId?: string) {
  const { fits } = await bookable(reason, doctors, organizationId);
  const only = (condition: VisitCondition): VisitReason => ({ ...reason, notes: condition.text, conditions: [condition] });
  return {
    ...rankDoctors(reason, doctors, fits),
    each: reason.conditions.map(condition => {
      const able = rankDoctors(only(condition), doctors, fits).doctors;
      return { condition, doctors: able, unlisted: able.length || !condition.serviceTitles ? [] : rankDoctors(only(condition), doctors).doctors };
    }),
  };
}

/** The part of the reason this doctor can be booked for, and what is left with the cause. */
export async function fitReason(reason: VisitReason, doctor: Provider, organizationId?: string) {
  const { fits, listed } = await bookable(reason, [doctor], organizationId);
  const { reason: fitting, rest } = narrowReason(reason, c => fits(doctor, c));
  return { reason: fitting, rest: rest.map(condition => ({ condition, unlisted: seesCondition(doctor.specialization, condition) && !listed(doctor, condition) })) };
}

export async function hospitalServices(organizationId: string) {
  const [active, reviewed] = await Promise.all([
    Service.find({ organizationId, doctorId: null, isActive: true }).select("name").lean(),
    AIContent.findOne({ organizationId, targetId: organizationId, doctorId: null, targetType: "HOSPITAL",
      ...publishedByPerson })
      .select("publishedContent.services.title").lean(),
  ]);
  const titles = new Set(active.map(s => s.name));
  const published = reviewed?.publishedContent?.services;
  if (Array.isArray(published)) for (const item of published) {
    if (typeof item?.title === "string" && item.title.trim()) titles.add(item.title.trim());
  }
  return [...titles];
}

/** Questions and answers the clinic has published on its own website. */
export async function publishedFaqs(organizationId?: string, doctorId?: string): Promise<{ question: string; answer: string }[]> {
  const targetId = doctorId || organizationId;
  if (!targetId) return [];
  const record = await AIContent.findOne({
    targetId, organizationId: organizationId || null, doctorId: doctorId || null, ...publishedByPerson,
    targetType: doctorId ? (organizationId ? "HOSPITAL_DOCTOR" : "ONLY_DOCTOR") : "HOSPITAL",
  }).select("publishedContent.faqs").lean();
  const faqs = record?.publishedContent?.faqs;
  return Array.isArray(faqs) ? faqs.filter(f => typeof f?.question === "string" && typeof f?.answer === "string" && f.answer.trim()) : [];
}
