import { createHmac, timingSafeEqual } from "node:crypto";
import { getEnv } from "@/config/env";
import { Appointment, AppointmentAccessAttempt, Doctor, Organization, Website, type IAppointment } from "@/models";
import { WebsiteType } from "@/types";
import { appointmentIdVariants } from "@/utils/appointment-id";
import { normalizeTenantSlugs } from "@/utils/slug";
import { getISTDateParts } from "./appointment-schedule.service";
import { AppointmentBookingService } from "./appointment-booking.service";
import { logAuditEvent } from "./audit.service";

export function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeMobile10(raw?: string | number | null): string {
  const digits = String(raw ?? "").replace(/\D/g, "").replace(/^(?:0|91)(?=\d{10}$)/, "");
  return /^\d{10}$/.test(digits) ? digits : "";
}

function buildPhoneRegex(phone10: string): string {
  return "^\\D*(?:0|91)?\\D*" + phone10.split("").join("\\D*") + "\\D*$";
}

/**
 * The only door to an appointment for someone who is not signed in. The ID says
 * which appointment, the mobile number proves whose it is. Used by the website
 * status form and by the chatbot.
 */
const LOCK_MS = 15 * 60 * 1000;
const MAX_PER_APPOINTMENT = 5;
// Clinic Wi-Fi and mobile networks put many patients behind one address.
const MAX_PER_IP = 20;
// A mobile number is not a secret, so searches by number are counted even when they succeed.
const MAX_PHONE_SEARCHES_PER_IP = 30;
const MAX_PHONE_RESULTS = 10;

export type AccessFailure = "PHONE_REQUIRED" | "NOT_MATCHED" | "LOCKED";
export type AccessResult = { ok: true; appointment: IAppointment } | { ok: false; code: AccessFailure };

const secretHash = (value: string) => createHmac("sha256", getEnv().AUTH_SECRET).update(value).digest();
const attemptKey = (kind: "appt" | "ip" | "tel", value: string) => kind + ":" + secretHash(kind + value).toString("hex").slice(0, 40);

/** Counts the attempt before checking it, so parallel guesses cannot exceed the limit. */
async function reserveAttempt(key: string, limit: number): Promise<boolean> {
  const now = new Date();
  const until = new Date(now.getTime() + LOCK_MS);
  const expired = { $lte: [{ $ifNull: ["$expiresAt", new Date(0)] }, now] };
  const update = [
    { $set: { count: { $cond: [expired, 1, { $min: [{ $add: ["$count", 1] }, limit + 1] }] }, wasExpired: expired } },
    { $set: { expiresAt: { $cond: [{ $or: ["$wasExpired", { $eq: ["$count", limit] }] }, until, "$expiresAt"] } } },
    { $unset: "wasExpired" },
  ];
  for (let attempt = 0; ; attempt++) {
    try {
      const row = await AppointmentAccessAttempt.findOneAndUpdate({ _id: key }, update, { upsert: true, new: true }).lean();
      return !!row && row.count <= limit;
    } catch (error: any) {
      // Two first attempts at the same moment race to create the row.
      if (error?.code !== 11000 || attempt > 2) throw error;
    }
  }
}

export async function verifyPatientAccess(params: {
  appointmentId: string;
  /** Tenant boundary: organization and doctor of the page the visitor is on. */
  scope: Record<string, unknown>;
  phone?: string | null;
  /** Reading needs the last 4 digits; changing an appointment needs the full number. */
  level: "VIEW" | "CHANGE";
  ip?: string;
}): Promise<AccessResult> {
  const digits = String(params.phone ?? "").replace(/\D/g, "");
  const full = digits.length >= 10 ? digits.slice(-10) : "";
  const given = full || (params.level === "VIEW" && digits.length === 4 ? digits : "");
  if (!given) return { ok: false, code: "PHONE_REQUIRED" };

  const variants = appointmentIdVariants(params.appointmentId);
  const canonical = variants[0]!.toUpperCase().replace(/^APT-/, "");
  const apptKey = attemptKey("appt", String(params.scope.organizationId ?? params.scope.doctorId) + canonical);
  const ipKey = params.ip ? attemptKey("ip", params.ip) : null;
  const allowed = await Promise.all([
    reserveAttempt(apptKey, MAX_PER_APPOINTMENT),
    ipKey ? reserveAttempt(ipKey, MAX_PER_IP) : true,
  ]);
  if (allowed.includes(false)) return { ok: false, code: "LOCKED" };

  const appointment = await Appointment.findOne({
    $and: [params.scope, { appointmentId: variants.length === 1 ? variants[0] : { $in: variants } }],
  });
  const onRecord = (appointment?.patientPhone || "").replace(/\D/g, "").slice(-10);
  const matches = timingSafeEqual(secretHash(onRecord.slice(-given.length) || "none"), secretHash(given));
  // One answer for a wrong ID and a wrong number, so neither can be probed.
  if (!appointment || onRecord.length !== 10 || !matches) return { ok: false, code: "NOT_MATCHED" };

  await Promise.all([
    AppointmentAccessAttempt.deleteOne({ _id: apptKey }),
    ipKey ? AppointmentAccessAttempt.updateOne({ _id: ipKey, count: { $gt: 0 } }, { $inc: { count: -1 } }) : null,
  ]);
  return { ok: true, appointment };
}

export type SearchResult =
  | { ok: true; by: "ID" | "PHONE"; appointments: IAppointment[] }
  | { ok: false; code: AccessFailure | "NO_VISIT" };

/**
 * Website status form: the ID or the full mobile number is enough to READ a status.
 * - A DZ ID is random, so knowing it is proof. Older IDs can be guessed and still need the number.
 * - A mobile number opens the visits from today onwards (rate-limited per IP).
 */
export async function findForStatusForm(params: {
  appointmentId?: string; phone?: string; scope: Record<string, unknown>; ip?: string;
}): Promise<SearchResult> {
  const typedId = params.appointmentId?.trim() ?? "", phone = params.phone?.trim() ?? "";
  if (typedId && phone) {
    const access = await verifyPatientAccess({ appointmentId: typedId, phone, scope: params.scope, level: "VIEW", ip: params.ip });
    return access.ok ? { ok: true, by: "ID", appointments: [access.appointment] } : access;
  }
  if (typedId) {
    const [id] = appointmentIdVariants(typedId);
    if (!id?.startsWith("DZ-")) return { ok: false, code: "PHONE_REQUIRED" };
    const ipKey = params.ip ? attemptKey("ip", params.ip) : null;
    if (ipKey && !(await reserveAttempt(ipKey, MAX_PER_IP))) return { ok: false, code: "LOCKED" };
    const appointment = await Appointment.findOne({ $and: [params.scope, { appointmentId: id }] });
    if (!appointment) return { ok: false, code: "NOT_MATCHED" };
    if (ipKey) await AppointmentAccessAttempt.updateOne({ _id: ipKey, count: { $gt: 0 } }, { $inc: { count: -1 } });
    return { ok: true, by: "ID", appointments: [appointment] };
  }
  const digits = normalizeMobile10(phone);
  if (!digits) return { ok: false, code: "PHONE_REQUIRED" };
  if (params.ip && !(await reserveAttempt(attemptKey("tel", params.ip), MAX_PHONE_SEARCHES_PER_IP))) {
    return { ok: false, code: "LOCKED" };
  }
  // Numbers are stored as typed, for example "+91 98765 43210".
  const appointments = await Appointment.find({
    $and: [
      params.scope,
      {
        patientPhone: { $regex: buildPhoneRegex(digits) },
        appointmentDate: { $gte: new Date(getISTDateParts().dateStr + "T00:00:00.000Z") },
      },
    ],
  })
    .sort({ appointmentDate: 1, createdAt: 1 })
    .limit(MAX_PHONE_RESULTS);
  return appointments.length ? { ok: true, by: "PHONE", appointments } : { ok: false, code: "NO_VISIT" };
}

/** "Ramesh Modi" -> "R**** M****" */
export function maskName(name?: string | null) {
  return (name || "").trim().split(/\s+/).filter(Boolean).slice(0, 4).map(part => Array.from(part)[0] + "•••").join(" ") || "Patient";
}

export type CancelResult = "CANCELLED" | "ALREADY_CANCELLED" | "ALREADY_COMPLETED";
export async function cancelByPatient(appointment: IAppointment, reason: string): Promise<CancelResult> {
  if (appointment.status === "CANCELLED") return "ALREADY_CANCELLED";
  if (appointment.status === "COMPLETED") return "ALREADY_COMPLETED";
  const previousStatus = appointment.status;
  if (!(await AppointmentBookingService.releaseSlotOnCancellation(appointment, "PATIENT"))) return "ALREADY_CANCELLED";
  await logAuditEvent({
    userId: null,
    userEmail: appointment.patientEmail || appointment.patientPhone,
    action: "APPOINTMENT_CANCELLED_BY_PATIENT",
    entityType: "Appointment",
    entityId: appointment._id!.toString(),
    organizationId: appointment.organizationId ? appointment.organizationId.toString() : null,
    doctorId: appointment.doctorId.toString(),
    details: {
      previousStatus, newStatus: "CANCELLED", patientName: appointment.patientName,
      appointmentId: appointment.appointmentId, tokenNumber: appointment.tokenNumber, reason,
    },
  });
  return "CANCELLED";
}

type ScopeResult = { scope: Record<string, unknown> } | { status: 403 | 404; error: string; code: string };
/** Appointments that belong to the website the visitor is on, or why the status box is unavailable there. */
export async function resolveStatusBoxScope(slug: string, doctorSlug?: string): Promise<ScopeResult> {
  const { slug: cleanSlug, doctorSlug: cleanDoctorSlug } = normalizeTenantSlugs(slug, doctorSlug);
  const missing = (error: string): ScopeResult => ({ status: 404, error, code: "NOT_FOUND" });
  let org: any = null;
  let doctor: any = null;
  if (cleanDoctorSlug) {
    org = await Organization.findOne({ slug: cleanSlug });
    if (!org) return missing("Hospital not found");
    doctor = await Doctor.findOne({ organizationId: org._id, slug: cleanDoctorSlug });
    if (!doctor) return missing("Doctor not found under this hospital");
  } else {
    const website = await Website.findOne({ slug: cleanSlug });
    if (website?.websiteType === WebsiteType.ONLY_DOCTOR) {
      doctor = await Doctor.findById(website.doctorId || website.ownerId);
      if (!doctor) return missing("Doctor profile not found");
    } else if (website?.websiteType === WebsiteType.HOSPITAL_CLINIC) {
      org = await Organization.findById(website.organizationId || website.ownerId);
      if (!org) return missing("Hospital not found");
    } else {
      doctor = await Doctor.findOne({ slug: cleanSlug });
      if (doctor?.organizationId) org = await Organization.findById(doctor.organizationId);
      if (!doctor) org = await Organization.findOne({ slug: cleanSlug });
    }
  }
  if (!org && !doctor) return missing("Healthcare practice website not found");
  if (org?.isAppointmentTrackingBoxEnabled === false || doctor?.isAppointmentTrackingBoxEnabled === false) {
    return { status: 403, error: "Appointment status tracking is currently disabled by the administrator.", code: "TRACKING_BOX_DISABLED" };
  }
  return { scope: { ...(doctor ? { doctorId: doctor._id } : {}), ...(org || doctor ? { organizationId: org?._id ?? null } : {}) } };
}
