import { clock, minute, scheduledRanges, windows, VISIT_MINUTES, HOLD_MS } from "./appointment-plan";
import { AppointmentHold } from "@/models/AppointmentHold";
import { changed } from "./appointment-events";
import mongoose from "mongoose";
import { createHash } from "node:crypto";
import { fitReason } from "./chatbot-directory";
import { storedReason } from "./chatbot-specialty";
import { generateAppointmentId } from "@/utils/appointment-id";
import { Appointment, IAppointment, Doctor, SlotCounter } from "@/models";
import {
  DAY_NAMES,
  getISTDateParts,
  isDayClosed,
  parseDateInputToParts,
  validateAppointmentBookingDate,
} from "./appointment-schedule.service";
import { logAuditEvent } from "./audit.service";
import { resolveDoctorByIdOrSlug, resolveOrganizationByIdOrSlug } from "@/utils/entity-resolver";

export interface ResolvedSlotOption {
  paused?: boolean;
  resumeAt?: Date | null;
  availableStarts?: string[];
  conflict?: boolean;
  slotKey: string;
  startTime: string;
  endTime: string;
  displayLabel: string;
  maxPatients: number | null;
  bookedCount: number;
  remainingSeats: number | null;
  isFull: boolean;
  /** Today's slot whose end time has passed. */
  isPast: boolean;
  currentServingToken: number;
  lastTokenNumber: number;
}

export interface BookAppointmentInput {
  scheduledStart?: string;
  replaceId?: string;
  formHold?: string;
  // Server-assigned once per reviewed chatbot draft. Retries share MongoDB's unique _id.
  chatbotBookingKey?: string;
  reviewedDoctor?: { name: string; specialization: string };
  /** Departments the classifier chose for free text; empty when the clinic must decide. */
  reasonDepartments?: string[];
  /** Exact age of a baby, such as "6 months". */
  patientAgeText?: string;
  doctorId?: string | null;
  organizationId?: string | null;
  patientName: string;
  patientAge: number;
  patientPhone: string;
  patientEmail?: string;
  appointmentDate: Date | string;
  timeSlot?: string;
  notes: string;
  source?: "WEBSITE_FORM" | "AI_CHATBOT" | "SLUG_ADMIN" | "WALK_IN" | string;
}

export interface BookAppointmentResult {
  scheduledTime: string;
  appointment: IAppointment;
  appointmentId: string;
  tokenNumber: number;
  slotKey: string;
  timeSlot: string;
  dateKey: string;
  maxPatients: number | null;
  bookedCount: number;
  remainingSeats: number | null;
}

export interface AppointmentLiveQueueInfo {
  tokenNumber: number | null;
  slotKey: string;
  slotLabel: string;
  currentServingToken: number;
  patientsAhead: number;
  isYourTurn: boolean;
  isNext: boolean;
  queueMessage: string;
}

/**
 * Normalizes any Date or YYYY-MM-DD string into canonical "YYYY-MM-DD".
 * Handles UTC-midnight Dates consistently across IST and UTC servers.
 */
export function normalizeDateKey(dateInput?: Date | string | null): string {
  if (!dateInput) {
    return getISTDateParts(new Date()).dateStr;
  }
  if (typeof dateInput === "string") {
    const trimmed = dateInput.trim();
    const ymd = trimmed.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
    if (ymd && ymd[1] && ymd[2] && ymd[3]) {
      return `${ymd[1]}-${ymd[2].padStart(2, "0")}-${ymd[3].padStart(2, "0")}`;
    }
    const dmy = trimmed.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
    if (dmy && dmy[1] && dmy[2] && dmy[3]) {
      return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
    }
    const parsed = parseDateInputToParts(trimmed);
    if (parsed) return parsed.dateStr;
  }
  if (dateInput instanceof Date && !isNaN(dateInput.getTime())) {
    if (dateInput.getUTCHours() === 0 && dateInput.getUTCMinutes() === 0 && dateInput.getUTCSeconds() === 0) {
      const y = dateInput.getUTCFullYear();
      const m = String(dateInput.getUTCMonth() + 1).padStart(2, "0");
      const d = String(dateInput.getUTCDate()).padStart(2, "0");
      return `${y}-${m}-${d}`;
    }
    return getISTDateParts(dateInput).dateStr;
  }
  return getISTDateParts(new Date()).dateStr;
}

function buildDateDayQueryRange(dateKey: string): { $gte: Date; $lte: Date } {
  const parts = dateKey.split("-").map((n) => parseInt(n, 10));
  const y = parts[0] || 2026;
  const m = (parts[1] || 1) - 1;
  const d = parts[2] || 1;
  // Wide 36h UTC window then exact normalizeDateKey filter catches both IST local midnights and UTC midnights cleanly
  const start = new Date(Date.UTC(y, m, d, 0, 0, 0) - 6 * 60 * 60 * 1000);
  const end = new Date(Date.UTC(y, m, d, 23, 59, 59, 999) + 6 * 60 * 60 * 1000);
  return { $gte: start, $lte: end };
}

export function formatTime24To12(time24: string): string {
  const match = time24.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match || !match[1] || !match[2]) return time24;
  const h = parseInt(match[1], 10);
  const m = parseInt(match[2], 10);
  if (isNaN(h) || isNaN(m)) return time24;
  const ampm = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${String(h12).padStart(2, "0")}:${String(m).padStart(2, "0")} ${ampm}`;
}

export function parseTimeToMinutes(timeStr: string): number | null {
  const t = timeStr.trim().toLowerCase();
  const m12 = t.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i);
  if (m12 && m12[1] && m12[3]) {
    let h = parseInt(m12[1], 10);
    const min = m12[2] ? parseInt(m12[2], 10) : 0;
    const mer = m12[3].toLowerCase();
    if (h < 1 || h > 12 || min > 59) return null;
    if (mer === "pm" && h < 12) h += 12;
    if (mer === "am" && h === 12) h = 0;
    return h * 60 + min;
  }
  const m24 = t.match(/\b(\d{1,2}):(\d{2})\b/);
  if (m24 && m24[1] && m24[2]) {
    const h = parseInt(m24[1], 10);
    const min = parseInt(m24[2], 10);
    if (h >= 0 && h <= 23 && min >= 0 && min <= 59) return h * 60 + min;
  }
  const baje = t.match(/\b(\d{1,2})\s*baje\b/i);
  if (baje && baje[1]) {
    let h = parseInt(baje[1], 10);
    if (h >= 1 && h <= 7 && /(sham|evening|rat|raat|pm)/i.test(t)) h += 12;
    else if (h >= 1 && h <= 6) h += 12; // clinic evening heuristic (1-6 baje without morning)
    return h * 60;
  }
  return null;
}

export function buildSlotKey(startTime: string, endTime: string): string {
  const s = startTime.trim();
  const e = endTime.trim();
  if (!s || !e) return "REGULAR";
  return `${s}-${e}`;
}

export function buildSlotDisplayLabel(startTime: string, endTime: string): string {
  const s = startTime.trim();
  const e = endTime.trim();
  if (!s || !e) return "Regular Consultation";
  return `${formatTime24To12(s)} - ${formatTime24To12(e)}`;
}

export function inferSlotKeyFromLabel(timeSlot?: string): string {
  const raw = (timeSlot || "").trim();
  if (!raw || raw.toLowerCase() === "regular consultation") return "REGULAR";
  const range24 = raw.match(/^(\d{1,2}:\d{2})\s*[-to]+\s*(\d{1,2}:\d{2})$/i);
  if (range24 && range24[1] && range24[2]) {
    return `${range24[1].padStart(5, "0")}-${range24[2].padStart(5, "0")}`;
  }
  const rangeAny = raw.match(/(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\s*[-–—]\s*(\d{1,2}(?::\d{2})?\s*(?:am|pm)?)/i);
  if (rangeAny && rangeAny[1] && rangeAny[2]) {
    const startMin = parseTimeToMinutes(rangeAny[1]);
    const endMin = parseTimeToMinutes(rangeAny[2]);
    if (startMin !== null && endMin !== null && endMin > startMin) {
      return `${clock(startMin)}-${clock(endMin)}`;
    }
  }
  return raw.toUpperCase().replace(/\s+/g, "_");
}

function createApiError(message: string, status: number, code: string, extra?: Record<string, any>): Error {
  const err: any = new Error(message);
  err.status = status;
  err.code = code;
  if (extra) Object.assign(err, extra);
  return err;
}

function istNow() {
  const minutes = new Date(Date.now() + 330 * 60000);
  return { dateKey: getISTDateParts().dateStr, minute: minutes.getUTCHours() * 60 + minutes.getUTCMinutes() };
}

// Serialize writes for one doctor. The document write makes concurrent MongoDB
// transactions retry against a fresh schedule, also across processes.
mongoose.set("transactionAsyncLocalStorage", true);
const localWrites = new Map<string, Promise<void>>();
export async function appointmentWrite<T>(doctorId: string, work: () => Promise<T>): Promise<T> {
  const previous = localWrites.get(doctorId) ?? Promise.resolve();
  let unlock!: () => void;
  const gate = new Promise<void>((resolve) => {
    unlock = resolve;
  });
  localWrites.set(doctorId, gate);
  await previous;
  try {
    await Promise.all([Appointment.init(), SlotCounter.init(), AppointmentHold.init()]);
    let org: unknown;
    const result = await mongoose.connection.transaction(
      async () => {
        const row = await Doctor.findOneAndUpdate(
          { _id: doctorId },
          { $inc: { bookingRevision: 1 } },
          { timestamps: false }
        )
          .select("organizationId")
          .lean();
        if (!row) throw createApiError("Doctor not found", 404, "DOCTOR_NOT_FOUND");
        org = row.organizationId;
        return work();
      },
      { readPreference: "primary", writeConcern: { w: "majority" } }
    );
    changed(doctorId, org);
    return result;
  } finally {
    unlock();
    if (localWrites.get(doctorId) === gate) localWrites.delete(doctorId);
  }
}

export function labelForStart(start: string) {
  return buildSlotDisplayLabel(start, clock(minute(start) + VISIT_MINUTES));
}

export class AppointmentBookingService {
  /**
   * Resolves a doctor's configured slots + real-time active booking counts for a target date.
   */
  public static async resolveDoctorSlotsForDate(params: {
    doctor: any;
    org?: any;
    dateInput: Date | string;
    ignoreHold?: string;
  }): Promise<{
    dateKey: string;
    dayOfWeek: string;
    isOpen: boolean;
    closedReason?: string;
    slots: ResolvedSlotOption[];
  }> {
    const { doctor, org, dateInput } = params;
    const dateKey = normalizeDateKey(dateInput);
    const parts = dateKey.split("-").map((n) => parseInt(n, 10));
    const dateObj = new Date(Date.UTC(parts[0] || 2026, (parts[1] || 1) - 1, parts[2] || 1));
    const dayOfWeek = DAY_NAMES[dateObj.getUTCDay()] || "Monday";

    const scheduleRaw: string | undefined = doctor?.consultationHours || org?.workingHours;
    const weeklyOffRaw: string | undefined = doctor?.weeklyOff || org?.weeklyOff;

    const closedCheck = isDayClosed(dayOfWeek, scheduleRaw, weeklyOffRaw);
    if (closedCheck.isClosed) {
      return {
        dateKey,
        dayOfWeek,
        isOpen: false,
        closedReason: closedCheck.reason,
        slots: [],
      };
    }

    const ranges = scheduledRanges(doctor?.consultationHours, org?.workingHours, dayOfWeek);
    const orgClosed = org && isDayClosed(dayOfWeek, org.workingHours, org.weeklyOff).isClosed;
    const inactive =
      (doctor?.status && doctor.status !== "ACTIVE") ||
      (org?.status && org.status !== "ACTIVE") ||
      (doctor?.approvalStatus && doctor.approvalStatus !== "APPROVED");
    if (!ranges.length || orgClosed || inactive) {
      return { dateKey, dayOfWeek, isOpen: false, closedReason: "No valid consultation schedule", slots: [] };
    }
    const scope = { doctorId: doctor._id, dateKey };
    const counters = await SlotCounter.find(scope).lean();
    const rows = (
      await Appointment.find({
        doctorId: doctor._id,
        appointmentDate: buildDateDayQueryRange(dateKey),
        status: { $ne: "CANCELLED" },
      })
        .select("appointmentDate slotKey timeSlot tokenNumber scheduledStart status startedAt")
        .sort({ tokenNumber: 1 })
        .lean()
    ).filter((a) => normalizeDateKey(a.appointmentDate) === dateKey);
    const holds = await AppointmentHold.find({
      ...scope,
      expiresAt: { $gt: new Date() },
      ...(params.ignoreHold ? { _id: { $ne: params.ignoreHold } } : {}),
    }).lean();
    const now = istNow();
    const today = now.dateKey === dateKey;
    const unknownSession = rows.some(
      (a) =>
        !ranges.some(
          (r) => buildSlotKey(r.startTime, r.endTime) === (a.slotKey || inferSlotKeyFromLabel(a.timeSlot))
        )
    );
    const slots = ranges.map((range) => {
      const { startTime, endTime } = range;
      const slotKey = buildSlotKey(startTime, endTime);
      const counter = counters.find((c) => c.slotKey === slotKey);
      const visits = rows.filter((a) => (a.slotKey || inferSlotKeyFromLabel(a.timeSlot)) === slotKey);
      const reservations = holds.filter((h) => h.slotKey === slotKey);
      const grid = windows(range);
      const maxPatients = Math.min(range.maxPatients ?? grid.length, grid.length);
      const reserved = new Set([...visits.map((a) => a.scheduledStart), ...reservations.map((h) => h.start)]);
      // Old tickets have just a session. Reserve one window for each, without changing their receipt.
      for (let i = visits.filter((v) => !v.scheduledStart).length; i > 0; i--) {
        const start = grid.find((t) => !reserved.has(t));
        if (start) reserved.add(start);
      }
      const bookedCount = visits.length;
      const isPast = dateKey < now.dateKey || (today && now.minute >= minute(endTime));
      const remaining = Math.max(0, maxPatients - bookedCount - reservations.length);
      const currentServingToken = counter?.currentServingToken || 0;
      const unfinished = visits.filter((v) => v.status === "PENDING" || v.status === "CONFIRMED");
      const running = unfinished.find((a) => a.tokenNumber === currentServingToken);
      const elapsed = running?.startedAt
        ? Math.max(0, Math.floor((Date.now() - running.startedAt.getTime()) / 60000))
        : 0;
      const pendingMinutes = unfinished.length * VISIT_MINUTES - Math.min(elapsed, VISIT_MINUTES - 1);
      const delay = counter?.resumeAt
        ? Math.max(0, Math.ceil((counter.resumeAt.getTime() - Date.now()) / 60000))
        : 0;
      const earliest = Math.max(minute(startTime), now.minute + delay);
      const overtime = today && earliest + pendingMinutes + VISIT_MINUTES > minute(endTime);
      const conflict =
        unknownSession || visits.some((v) => v.scheduledStart && !grid.includes(v.scheduledStart));
      // On today's schedule, never offer a clock time earlier than the live backlog
      // ahead of it (e.g., when a doctor is delayed or running behind schedule).
      const isReachableToday = (t: string) => {
        if (!today) return true;
        const cand = minute(t);
        if (cand < earliest) return false;
        const runningFreeAt =
          running && running.scheduledStart && running.scheduledStart !== t
            ? now.minute + delay + Math.max(1, VISIT_MINUTES - elapsed)
            : earliest;
        const aheadCount = unfinished.filter(
          (v) =>
            v.tokenNumber !== currentServingToken &&
            v.scheduledStart &&
            minute(v.scheduledStart) < cand
        ).length;
        return Math.max(earliest, runningFreeAt) + aheadCount * VISIT_MINUTES <= cand;
      };
      const times = grid.filter(
        (t) => !reserved.has(t) && !isPast && isReachableToday(t)
      );
      const remainingSeats =
        conflict || overtime || counter?.paused
          ? 0
          : Math.min(
              remaining,
              times.length,
              today
                ? Math.max(
                    0,
                    Math.floor((minute(endTime) - earliest - pendingMinutes) / VISIT_MINUTES) -
                      reservations.length
                  )
                : times.length
            );
      return {
        slotKey,
        startTime,
        endTime,
        displayLabel: buildSlotDisplayLabel(startTime, endTime),
        maxPatients,
        bookedCount,
        remainingSeats,
        isFull: remainingSeats === 0,
        isPast,
        currentServingToken,
        lastTokenNumber: counter?.lastTokenNumber || 0,
        availableStarts: remainingSeats ? times : [],
        conflict,
        paused: counter?.paused,
        resumeAt: counter?.resumeAt,
      };
    });
    return { dateKey, dayOfWeek, isOpen: true, slots };
  }

  /**
   * Matches visitor/form/chatbot timeSlot text against the doctor's real schedule slots for that day.
   */
  public static matchRequestedSlot(
    slots: ResolvedSlotOption[],
    requestedTimeSlot?: string
  ): ResolvedSlotOption | null {
    if (!slots || slots.length === 0) return null;
    const req = (requestedTimeSlot || "").trim();
    const reqLower = req.toLowerCase();

    // 1. Exact slotKey or displayLabel match
    if (req) {
      const exact = slots.find(
        (s) =>
          s.slotKey.toLowerCase() === reqLower ||
          s.displayLabel.toLowerCase() === reqLower ||
          `${s.startTime} - ${s.endTime}`.toLowerCase() === reqLower ||
          `${s.startTime}-${s.endTime}`.toLowerCase() === reqLower
      );
      if (exact) return exact;
    }

    // Never downgrade a stale session range to its first clock time.
    if (/\d\s*(?:am|pm)?\s*[-–—]\s*\d/i.test(req)) return null;

    // 2. If only 1 slot exists and user gave generic label or blank
    if (slots.length === 1) {
      if (
        !req ||
        reqLower === "regular consultation" ||
        /(morning|afternoon|evening|any|first)/i.test(reqLower)
      ) {
        return slots[0] || null;
      }
    }

    // 3. Generic "Regular Consultation" with multiple slots -> pick first non-full slot
    if (!req || reqLower === "regular consultation") {
      return slots.find((s) => !s.isFull) || slots[0] || null;
    }

    // 4. Specific time e.g. "10:30 AM" or "17:30" or "5 baje" -> match slot interval containing that minute
    const targetMin = parseTimeToMinutes(req);
    if (targetMin !== null) {
      const intervalMatch = slots.find((s) => {
        if (!s.startTime || !s.endTime) return false;
        const startMin = parseTimeToMinutes(s.startTime);
        const endMin = parseTimeToMinutes(s.endTime);
        if (startMin === null || endMin === null) return false;
        return targetMin >= startMin && targetMin < endMin;
      });
      if (intervalMatch) return intervalMatch;
    }

    // 5. Part-of-day keywords ("Morning" / "Afternoon" / "Evening")
    if (/(morning|subah|savare)/i.test(reqLower)) {
      const morningSlot = slots.find((s) => {
        const startMin = parseTimeToMinutes(s.startTime);
        return startMin !== null && startMin < 12 * 60;
      });
      if (morningSlot) return morningSlot;
    }
    if (/(afternoon|dopahar|bapor)/i.test(reqLower)) {
      const afternoonSlot = slots.find((s) => {
        const startMin = parseTimeToMinutes(s.startTime);
        return startMin !== null && startMin >= 12 * 60 && startMin < 17 * 60;
      });
      if (afternoonSlot) return afternoonSlot;
    }
    if (/(evening|night|sham|saanj)/i.test(reqLower)) {
      const eveningSlot = slots.find((s) => {
        const startMin = parseTimeToMinutes(s.startTime);
        return startMin !== null && startMin >= 16 * 60;
      });
      if (eveningSlot) return eveningSlot;
    }

    return null;
  }

  /** A review is a short lease, not a booking. The same conversation can hold one time. */
  public static async reserveReview(input: {
    doctorId: string;
    date: string;
    slotKey: string;
    owner: string;
    key: string;
    preferred?: string;
    exact?: boolean;
    ip?: string;
    phone?: string;
  }) {
    const held = await appointmentWrite(input.doctorId, async () => {
      const doctor = await Doctor.findById(input.doctorId).lean();
      if (!doctor) return null;
      const org = doctor.organizationId
        ? await resolveOrganizationByIdOrSlug(doctor.organizationId, { lean: true })
        : null;
      const now = new Date();
      await AppointmentHold.deleteMany({
        $or: [{ owner: input.owner }, { doctorId: doctor._id, expiresAt: { $lte: now } }],
      });
      const digits = (input.phone || "").replace(/\D/g, "").slice(-10);
      const phoneKey =
        digits.length === 10
          ? createHash("sha256").update(`hold-phone:${String(doctor._id)}:${digits}`).digest("hex").slice(0, 32)
          : undefined;
      if (phoneKey) {
        const phoneActive = await AppointmentHold.exists({
          doctorId: doctor._id,
          phoneKey,
          owner: { $ne: input.owner },
          expiresAt: { $gt: now },
        });
        if (phoneActive) {
          throw createApiError(
            "You already have a time slot on hold for this doctor. Please complete or cancel that hold first.",
            429,
            "HOLD_PHONE_LIMIT"
          );
        }
      }
      if (input.ip) {
        const ipHolds = await AppointmentHold.countDocuments({
          ip: input.ip,
          owner: { $ne: input.owner },
          expiresAt: { $gt: now },
        });
        if (ipHolds >= 3) {
          throw createApiError(
            "Too many active slot holds from your network. Please finish your current booking or wait 2 minutes.",
            429,
            "HOLD_LIMIT_EXCEEDED"
          );
        }
      }
      if (
        !validateAppointmentBookingDate(
          input.date,
          doctor.consultationHours || org?.workingHours,
          doctor.weeklyOff || org?.weeklyOff,
          doctor.doctorName
        ).isValid ||
        (input.exact && (doctor.isFormBookingEnabled === false || org?.isFormBookingEnabled === false))
      )
        return null;
      const day = await this.resolveDoctorSlotsForDate({ doctor, org, dateInput: input.date });
      const slot = day.slots.find((s) => s.slotKey === input.slotKey || s.displayLabel === input.slotKey);
      const starts = slot?.availableStarts || [];
      const wanted = input.preferred;
      const start =
        wanted && starts.includes(wanted)
          ? wanted
          : input.exact
            ? undefined
            : wanted
              ? (starts.find((s) => s >= wanted) ?? starts.at(-1))
              : starts[0];
      if (!start || !slot) return null;
      await AppointmentHold.create({
        _id: input.key,
        owner: input.owner,
        ip: input.ip || undefined,
        phoneKey,
        doctorId: doctor._id,
        dateKey: day.dateKey,
        slotKey: slot.slotKey,
        start,
        expiresAt: new Date(Date.now() + HOLD_MS),
      });
      return start;
    });
    if (held) setTimeout(() => changed(input.doctorId), HOLD_MS).unref();
    return held;
  }

  public static async bookAppointment(input: BookAppointmentInput): Promise<BookAppointmentResult> {
    return this.saveBooking(input, false);
  }

  private static async saveBooking(
    input: BookAppointmentInput,
    locked: boolean
  ): Promise<BookAppointmentResult> {
    const chatbot = input.source === "AI_CHATBOT";
    const reviewError = () =>
      createApiError(
        "Please review the doctor and reason for this appointment again.",
        409,
        "CHATBOT_REVIEW_REQUIRED"
      );
    if (
      chatbot &&
      (!input.doctorId || !input.reviewedDoctor || !/^[a-f0-9]{24}$/i.test(input.chatbotBookingKey || ""))
    ) {
      throw reviewError();
    }
    let targetDoctorId = input.doctorId ? String(input.doctorId).trim() : "";
    let orgDoc: any = null;

    if (input.organizationId) {
      orgDoc = await resolveOrganizationByIdOrSlug(input.organizationId);
      if (!orgDoc) {
        throw createApiError("Hospital / Clinic not found.", 404, "ORGANIZATION_NOT_FOUND");
      }
      if (orgDoc.status !== "ACTIVE") {
        throw createApiError(
          "This hospital is currently inactive and cannot accept appointments.",
          403,
          "ORGANIZATION_INACTIVE"
        );
      }
    }

    let doctor: any = null;
    if (targetDoctorId) {
      doctor = await resolveDoctorByIdOrSlug(targetDoctorId, orgDoc?._id || null);
      if (!doctor) {
        throw createApiError("Doctor not found.", 404, "DOCTOR_NOT_FOUND");
      }
    } else if (orgDoc) {
      doctor = await Doctor.findOne({
        organizationId: orgDoc._id,
        status: "ACTIVE",
        approvalStatus: { $nin: ["PENDING", "REJECTED"] },
      });
    }

    if (!doctor) {
      throw createApiError("Doctor ID is required to schedule an appointment.", 400, "DOCTOR_REQUIRED");
    }
    if (doctor.status !== "ACTIVE") {
      throw createApiError(
        `Dr. ${doctor.doctorName} is currently inactive and cannot accept appointments.`,
        403,
        "DOCTOR_INACTIVE"
      );
    }

    if (chatbot) {
      const reason = storedReason(input.notes, input.reasonDepartments);
      const orgId = String(orgDoc?._id || "");
      if (
        !reason ||
        !targetDoctorId ||
        String(doctor._id) !== targetDoctorId ||
        String(input.organizationId || "") !== orgId ||
        String(doctor.organizationId || "") !== orgId ||
        doctor.approvalStatus !== "APPROVED" ||
        doctor.doctorName !== input.reviewedDoctor?.name ||
        doctor.specialization !== input.reviewedDoctor?.specialization ||
        [doctor, orgDoc].some(
          (entity) => entity?.isWebsiteChatbotEnabled === false || entity?.isChatbotBookingEnabled === false
        ) ||
        (await fitReason(reason, doctor, orgId || undefined)).rest.length
      ) {
        throw reviewError();
      }
    }

    if (!locked)
      return appointmentWrite(String(doctor._id), () =>
        this.saveBooking({ ...input, doctorId: String(doctor._id) }, true)
      );

    if (doctor.organizationId && !orgDoc) {
      orgDoc = await resolveOrganizationByIdOrSlug(doctor.organizationId);
      if (orgDoc && orgDoc.status !== "ACTIVE") {
        throw createApiError(
          "Parent hospital is currently inactive and cannot accept appointments.",
          403,
          "ORGANIZATION_INACTIVE"
        );
      }
    }

    if (
      String(doctor.organizationId || "") !== String(orgDoc?._id || "") ||
      doctor.approvalStatus !== "APPROVED"
    )
      throw createApiError("Doctor is not available at this clinic", 403, "DOCTOR_UNAVAILABLE");
    if (input.source === "WEBSITE_FORM" && [doctor, orgDoc].some((d) => d?.isFormBookingEnabled === false))
      throw createApiError("Booking disabled", 403, "FORM_BOOKING_DISABLED");
    const finalOrgId = doctor.organizationId ? doctor.organizationId : null;
    const scheduleRaw = doctor.consultationHours || orgDoc?.workingHours;
    const weeklyOffRaw = doctor.weeklyOff || orgDoc?.weeklyOff;
    const entityName = `Dr. ${doctor.doctorName}`;

    // Validate 4-day advance window & clinic schedule
    const dateCheck = validateAppointmentBookingDate(
      input.appointmentDate,
      scheduleRaw,
      weeklyOffRaw,
      entityName
    );
    if (!dateCheck.isValid) {
      throw createApiError(
        dateCheck.errorMessage || "Selected appointment date is unavailable.",
        400,
        dateCheck.errorCode || "INVALID_DATE",
        { availableOptions: dateCheck.availableOptions }
      );
    }

    const dateKey = dateCheck.dateStr || normalizeDateKey(input.appointmentDate);

    // Resolve live slots and match requested time slot
    const daySlotsResult = await this.resolveDoctorSlotsForDate({
      doctor,
      org: orgDoc,
      dateInput: dateKey,
      ignoreHold: input.chatbotBookingKey || input.formHold,
    });

    // A lost HTTP response can trigger a retry after the lease has been consumed.
    // A fresh lease or a changed patient/time must never replay someone else's receipt.
    const formId =
      input.formHold && input.source === "WEBSITE_FORM"
        ? new mongoose.Types.ObjectId(
            createHash("sha256")
              .update(
                JSON.stringify([
                  "form",
                  input.formHold,
                  String(doctor._id),
                  dateKey,
                  input.timeSlot,
                  input.scheduledStart,
                  input.patientName,
                  input.patientAge,
                  input.patientPhone,
                  input.patientEmail,
                  input.notes,
                ])
              )
              .digest("hex")
              .slice(0, 24)
          )
        : undefined;
    if (formId) {
      const previous = await Appointment.findOne({
        _id: formId,
        doctorId: doctor._id,
        source: "WEBSITE_FORM",
      });
      if (previous && previous.status !== "CANCELLED") {
        const slot = daySlotsResult.slots.find((s) => s.slotKey === previous.slotKey);
        return {
          appointment: previous,
          appointmentId: previous.appointmentId,
          tokenNumber: previous.tokenNumber!,
          dateKey,
          timeSlot: previous.timeSlot,
          slotKey: previous.slotKey!,
          scheduledTime: previous.scheduledTime!,
          maxPatients: slot?.maxPatients ?? 0,
          bookedCount: slot?.bookedCount ?? 0,
          remainingSeats: slot?.remainingSeats ?? 0,
        };
      }
    }

    if (!daySlotsResult.isOpen || daySlotsResult.slots.length === 0) {
      throw createApiError(
        `${entityName} has no available consultation slots on ${daySlotsResult.dayOfWeek}.`,
        400,
        "CLINIC_CLOSED"
      );
    }

    const matchedSlot = this.matchRequestedSlot(
      daySlotsResult.slots.filter((s) => !s.isPast),
      input.timeSlot
    );
    const endedSlot = matchedSlot ? null : this.matchRequestedSlot(daySlotsResult.slots, input.timeSlot);
    if (endedSlot?.isPast) {
      const later = daySlotsResult.slots.filter((s) => !s.isFull && !s.isPast);
      throw createApiError(
        `The ${endedSlot.displayLabel} slot has already ended today. ` +
          (later.length
            ? `Available slots: ${later.map((s) => s.displayLabel).join(", ")}.`
            : "Please choose another date."),
        400,
        "SLOT_ENDED",
        { availableSlots: later }
      );
    }
    if (
      !matchedSlot ||
      (input.source === "AI_CHATBOT" &&
        input.chatbotBookingKey &&
        matchedSlot.displayLabel !== input.timeSlot)
    ) {
      const openOptionsText = daySlotsResult.slots
        .filter((s) => !s.isFull && !s.isPast)
        .map((s) =>
          s.maxPatients !== null ? `${s.displayLabel} (${s.remainingSeats} left)` : s.displayLabel
        )
        .join(", ");
      throw createApiError(
        openOptionsText
          ? `Requested time slot "${input.timeSlot || ""}" does not match Dr. ${doctor.doctorName}'s schedule. Available slots: ${openOptionsText}.`
          : `All consultation slots for Dr. ${doctor.doctorName} on ${dateKey} are full.`,
        400,
        "INVALID_SLOT",
        { availableSlots: daySlotsResult.slots }
      );
    }

    if (input.replaceId && chatbot) {
      const prior = await Appointment.findOne({
        _id: input.replaceId,
        doctorId: doctor._id,
        status: { $in: ["PENDING", "CONFIRMED"] },
      });
      if (
        !prior ||
        prior.patientName.trim().toLowerCase().split(/\s+/)[0] !==
          input.patientName.trim().toLowerCase().split(/\s+/)[0] ||
        prior.patientPhone.replace(/\D/g, "").slice(-10) !==
          input.patientPhone.replace(/\D/g, "").slice(-10) ||
        prior.patientAge !== input.patientAge ||
        prior.startedAt
      )
        throw reviewError();
      await this.removeSeat(prior, "PATIENT", false);
      if (prior.slotKey === matchedSlot.slotKey && normalizeDateKey(prior.appointmentDate) === dateKey)
        matchedSlot.bookedCount--;
    }
    const available = matchedSlot.availableStarts || [];
    const requestedTime = input.timeSlot?.trim() || "";
    const parsedTime = parseTimeToMinutes(requestedTime);
    const specific = parsedTime !== null && !/[-–—]/.test(requestedTime) ? clock(parsedTime) : undefined;
    if (specific && input.scheduledStart && input.scheduledStart !== specific)
      throw createApiError("Selected time does not match the request.", 409, "INVALID_SLOT");
    const requested = input.scheduledStart ?? specific;
    if (input.formHold && (!input.scheduledStart || input.source !== "WEBSITE_FORM"))
      throw createApiError("Invalid reservation", 409, "INVALID_SLOT");
    if ((chatbot && input.scheduledStart) || input.formHold) {
      const hold = await AppointmentHold.findOne({
        _id: input.chatbotBookingKey || input.formHold,
        doctorId: doctor._id,
        dateKey,
        slotKey: matchedSlot.slotKey,
        start: input.scheduledStart,
        expiresAt: { $gt: new Date() },
      });
      if (!hold)
        throw createApiError(
          "Your 2-minute hold expired. Please choose an available time again.",
          409,
          "INVALID_SLOT"
        );
      await AppointmentHold.deleteOne({ _id: hold._id });
    }
    if (!available.length || matchedSlot.isFull) {
      throw createApiError("This session is full. Please choose a different time.", 409, "SLOT_FULL", {
        availableSlots: daySlotsResult.slots,
      });
    }
    const scheduledStart = requested ?? available[0]!;
    if (!available.includes(scheduledStart))
      throw createApiError("This time is unavailable. Please choose another time.", 409, "INVALID_SLOT", {
        availableSlots: daySlotsResult.slots,
      });
    const scheduledTime = labelForStart(scheduledStart);
    const maxCap = matchedSlot.maxPatients!;
    const counterFilter = { doctorId: doctor._id, dateKey, slotKey: matchedSlot.slotKey };
    const claimedSlot = await SlotCounter.findOneAndUpdate(
      counterFilter,
      {
        $set: {
          activeCount: matchedSlot.bookedCount + 1,
          slotLabel: matchedSlot.displayLabel,
          organizationId: finalOrgId,
        },
        $inc: { lastTokenNumber: 1 },
      },
      { upsert: true, new: true }
    );
    const tokenNumber = claimedSlot.lastTokenNumber;
    const bookedCount = claimedSlot.activeCount;
    const remainingSeats = Math.max(0, matchedSlot.remainingSeats! - 1);

    {
      const dateParts = dateKey.split("-").map((n) => parseInt(n, 10));
      const normalizedApptDate = new Date(
        Date.UTC(dateParts[0] || 2026, (dateParts[1] || 1) - 1, dateParts[2] || 1)
      );

      const notes = input.notes.trim() + (input.patientAgeText ? ` (Age: ${input.patientAgeText})` : "");
      const effectiveSource = input.source || "WEBSITE_FORM";
      const isPublicSelfBooking = effectiveSource === "AI_CHATBOT" || effectiveSource === "WEBSITE_FORM";
      const isDesk = effectiveSource === "SLUG_ADMIN" || effectiveSource === "WALK_IN";
      const visitKey = isPublicSelfBooking
        ? createHash("sha256")
            .update(
              JSON.stringify([
                String(doctor._id),
                dateKey,
                matchedSlot.slotKey,
                input.patientPhone.replace(/\D/g, "").slice(-10),
                input.patientName.trim().toLowerCase().replace(/\s+/g, " "),
              ])
            )
            .digest("hex")
        : undefined;
      const createWithId = (appointmentId: string) =>
        Appointment.create({
          ...(formId ? { _id: formId } : {}),
          ...(input.source === "AI_CHATBOT" && input.chatbotBookingKey
            ? { _id: new mongoose.Types.ObjectId(input.chatbotBookingKey) }
            : {}),
          appointmentId,
          doctorId: doctor._id,
          organizationId: finalOrgId,
          patientName: input.patientName.trim(),
          patientAge: input.patientAge,
          patientPhone: input.patientPhone.trim(),
          patientEmail: input.patientEmail?.trim() || undefined,
          appointmentDate: normalizedApptDate,
          timeSlot: matchedSlot.displayLabel,
          scheduledTime,
          scheduledStart,
          slotKey: matchedSlot.slotKey,
          tokenNumber,
          notes,
          source: effectiveSource,
          status: isDesk ? "CONFIRMED" : "PENDING",
          visitKey,
        });
      let appointment: IAppointment | undefined;
      for (let attempt = 0; !appointment; attempt++) {
        try {
          appointment = await createWithId(generateAppointmentId());
        } catch (error: any) {
          if (error?.code === 11000 && error.keyPattern?.visitKey) {
            throw createApiError(
              "This patient already has an appointment for this visit.",
              409,
              "DUPLICATE_VISIT"
            );
          }
          // Another appointment already has this random ID: draw a new one.
          if (error?.code !== 11000 || !error.keyPattern?.appointmentId || attempt >= 4) throw error;
        }
      }

      return {
        appointment,
        scheduledTime,
        appointmentId: appointment.appointmentId,
        tokenNumber,
        slotKey: matchedSlot.slotKey,
        timeSlot: matchedSlot.displayLabel,
        dateKey,
        maxPatients: maxCap,
        bookedCount,
        remainingSeats,
      };
    }
  }

  /**
   * Releases slot capacity atomically when an appointment is cancelled (never mutates other tickets' numbers).
   */
  public static async releaseSlotOnCancellation(appointment: IAppointment, role: string): Promise<boolean> {
    const result = await appointmentWrite(String(appointment.doctorId), async () =>
      this.removeSeat(appointment, role, false)
    );
    if (result) appointment.status = "CANCELLED";
    return result;
  }

  /** All removal paths use the same scoped transition; never decrement an already released seat. */
  private static async removeSeat(appointment: IAppointment, role: string, deleting: boolean) {
    const row = await Appointment.findOne({ _id: appointment._id, doctorId: appointment.doctorId });
    if (!row) return false;
    const open = row.status === "CONFIRMED" || row.status === "PENDING";
    if (!deleting && !open) {
      if (row.status === "CANCELLED") return false;
      throw createApiError("Visit already finished", 409, "VISIT_FINISHED");
    }
    if (deleting) await row.deleteOne();
    else {
      row.status = "CANCELLED";
      row.cancelledByRole = role;
      row.cancelledAt = new Date();
      await row.save();
    }
    if (open || (deleting && row.status !== "CANCELLED")) {
      const key = {
        doctorId: row.doctorId,
        dateKey: normalizeDateKey(row.appointmentDate),
        slotKey: row.slotKey || inferSlotKeyFromLabel(row.timeSlot),
      };
      await SlotCounter.updateOne({ ...key, activeCount: { $gt: 0 } }, { $inc: { activeCount: -1 } });
      await this.syncQueueAfterManualStatusFinish(row);
    }
    return true;
  }

  public static async deleteVisit(appointment: IAppointment, role: string) {
    return appointmentWrite(String(appointment.doctorId), () => this.removeSeat(appointment, role, true));
  }

  public static async updateVisit(
    appointment: IAppointment,
    status: IAppointment["status"] | "CHECKED_IN",
    role: string
  ) {
    return appointmentWrite(String(appointment.doctorId), async () => {
      const row = await Appointment.findOne({ _id: appointment._id, doctorId: appointment.doctorId });
      if (!row) throw createApiError("Appointment not found", 404, "NOT_FOUND");
      const isReAdmitFromNoShow =
        row.status === "PATIENT_NOT_COME" &&
        (status === "CHECKED_IN" || status === "PENDING" || status === "CONFIRMED");
      if (!["PENDING", "CONFIRMED"].includes(row.status) && !isReAdmitFromNoShow)
        throw createApiError("Visit already closed", 409, "VISIT_FINISHED");
      if (isReAdmitFromNoShow) {
        if (normalizeDateKey(row.appointmentDate) < istNow().dateKey) {
          throw createApiError("Only today's or upcoming appointments can be restored.", 409, "WRONG_DAY");
        }
        row.finishedAt = undefined;
      }
      if (status === "CANCELLED") {
        await this.removeSeat(row, role, false);
        return Appointment.findById(row._id).orFail();
      }
      if (status === "CHECKED_IN") {
        if (normalizeDateKey(row.appointmentDate) !== istNow().dateKey)
          throw createApiError("Only today's patients can check in", 409, "WRONG_DAY");
        if (isReAdmitFromNoShow) row.status = "CONFIRMED";
        row.checkedInAt ||= new Date();
      } else row.status = status;
      const finished = row.status === "COMPLETED" || row.status === "PATIENT_NOT_COME";
      if (finished) row.finishedAt = new Date();
      await row.save();
      if (finished) await this.syncQueueAfterManualStatusFinish(row);
      return row;
    });
  }

  // Within today's due visits, give a patient five minutes to check in.
  // An absent patient keeps their booking and can rejoin when they arrive.
  private static ordered<T extends { scheduledStart?: string; checkedInAt?: Date; startedAt?: Date }>(
    rows: T[],
    dateKey: string
  ) {
    const now = istNow();
    if (dateKey !== now.dateKey) return rows;
    const delayed: T[] = [],
      ready: T[] = [],
      future: T[] = [];
    for (const row of rows) {
      const due = minute(row.scheduledStart || "");
      if (due > now.minute) future.push(row);
      else if (due >= 0 && !row.startedAt && !row.checkedInAt && now.minute >= due + 5) delayed.push(row);
      else ready.push(row);
    }
    if (ready.some((row) => row.checkedInAt && !row.startedAt)) {
      return [...ready, ...delayed, ...future];
    }
    const earlyCheckedIn = future.filter((row) => row.checkedInAt && !row.startedAt);
    if (!ready.length && delayed.length && earlyCheckedIn.length) {
      const laterUnchecked = future.filter((row) => !(row.checkedInAt && !row.startedAt));
      return [...earlyCheckedIn, ...delayed, ...laterUnchecked];
    }
    return rows;
  }

  private static async waiting(doctorId: unknown, dateKey: string, slotKey: string) {
    const rows = await Appointment.find({
      doctorId,
      appointmentDate: buildDateDayQueryRange(dateKey),
      status: { $in: ["PENDING", "CONFIRMED"] },
    }).sort({ scheduledStart: 1, tokenNumber: 1 });
    return this.ordered(
      rows.filter(
        (a) =>
          normalizeDateKey(a.appointmentDate) === dateKey &&
          (a.slotKey || inferSlotKeyFromLabel(a.timeSlot)) === slotKey
      ),
      dateKey
    );
  }

  public static async getAppointmentLiveQueueStatus(
    appt: Pick<
      IAppointment,
      "doctorId" | "appointmentDate" | "timeSlot" | "slotKey" | "tokenNumber" | "status"
    >
  ): Promise<AppointmentLiveQueueInfo> {
    const dateKey = normalizeDateKey(appt.appointmentDate);
    const slotKey = appt.slotKey || inferSlotKeyFromLabel(appt.timeSlot);
    const slotLabel = appt.timeSlot || "Regular Consultation";
    const myToken = typeof appt.tokenNumber === "number" ? appt.tokenNumber : null;

    const counter = await SlotCounter.findOne({
      doctorId: appt.doctorId,
      dateKey,
      slotKey,
    }).lean();

    const currentServingToken = Number(counter?.currentServingToken || 0);

    if (appt.status === "CANCELLED") {
      return {
        tokenNumber: myToken,
        slotKey,
        slotLabel,
        currentServingToken,
        patientsAhead: 0,
        isYourTurn: false,
        isNext: false,
        queueMessage: "This appointment was cancelled.",
      };
    }

    if (appt.status === "COMPLETED") {
      return {
        tokenNumber: myToken,
        slotKey,
        slotLabel,
        currentServingToken,
        patientsAhead: 0,
        isYourTurn: false,
        isNext: false,
        queueMessage: "Consultation completed.",
      };
    }

    if (appt.status === "PATIENT_NOT_COME") {
      return {
        tokenNumber: myToken,
        slotKey,
        slotLabel,
        currentServingToken,
        patientsAhead: 0,
        isYourTurn: false,
        isNext: false,
        queueMessage: "Marked as patient did not arrive.",
      };
    }

    if (myToken === null) {
      return {
        tokenNumber: null,
        slotKey,
        slotLabel,
        currentServingToken,
        patientsAhead: 0,
        isYourTurn: false,
        isNext: false,
        queueMessage:
          currentServingToken > 0
            ? `Currently serving Token #${currentServingToken}.`
            : "OPD queue has not started yet.",
      };
    }

    if (currentServingToken > 0 && myToken === currentServingToken) {
      return {
        tokenNumber: myToken,
        slotKey,
        slotLabel,
        currentServingToken,
        patientsAhead: 0,
        isYourTurn: true,
        isNext: false,
        queueMessage: `It is your turn now! Token #${myToken} is currently being served.`,
      };
    }

    const ordered = await this.waiting(appt.doctorId, dateKey, slotKey);
    const waiting = ordered.filter((a) => a.tokenNumber !== currentServingToken);
    const myIndex = waiting.findIndex((a) => a.tokenNumber === myToken);
    if (myIndex === -1) {
      return {
        tokenNumber: myToken,
        slotKey,
        slotLabel,
        currentServingToken,
        patientsAhead: 0,
        isYourTurn: false,
        isNext: false,
        queueMessage: "Please check with reception for your current queue position.",
      };
    }
    const patientsAhead = myIndex;
    const isNext = patientsAhead === 0;

    let queueMessage = "";
    if (currentServingToken === 0) {
      queueMessage =
        patientsAhead === 0
          ? `You are #1 in line for ${slotLabel}.`
          : `OPD queue starts soon. ${patientsAhead} patient(s) ahead of you.`;
    } else if (isNext) {
      queueMessage = `You are Next! Currently serving Token #${currentServingToken}.`;
    } else {
      queueMessage = `Currently serving Token #${currentServingToken} — ${patientsAhead} patient(s) waiting ahead of you.`;
    }

    const now = istNow();
    if (now.dateKey === dateKey && waiting[patientsAhead]?.scheduledStart) {
      const current = ordered.find((a) => a.tokenNumber === currentServingToken);
      const elapsed = current?.startedAt ? Math.floor((Date.now() - current.startedAt.getTime()) / 60000) : 0;
      const delay = counter?.resumeAt
        ? Math.max(0, Math.ceil((counter.resumeAt.getTime() - Date.now()) / 60000))
        : 0;
      let eta = now.minute + delay + (current ? Math.max(1, VISIT_MINUTES - elapsed) : 0);
      for (const item of waiting) {
        eta = Math.max(eta, minute(item.scheduledStart || ""));
        if (item.tokenNumber === myToken) break;
        eta += VISIT_MINUTES;
      }
      queueMessage +=
        " Estimated turn: " +
        (eta < 1440 ? formatTime24To12(clock(eta)) + " IST." : "Please contact reception.");
    }
    return {
      tokenNumber: myToken,
      slotKey,
      slotLabel,
      currentServingToken,
      patientsAhead,
      isYourTurn: false,
      isNext,
      queueMessage,
    };
  }

  /**
   * Builds live OPD queue state for Doctor / Hospital Admin console.
   */
  public static async getLiveQueueSummary(params: { doctorId: string; dateStr?: string; slotKey?: string }) {
    const doctor = await resolveDoctorByIdOrSlug(params.doctorId, undefined, { lean: true });
    if (!doctor) {
      throw createApiError("Doctor not found.", 404, "DOCTOR_NOT_FOUND");
    }
    const org = doctor.organizationId
      ? await resolveOrganizationByIdOrSlug(doctor.organizationId, { lean: true })
      : null;
    const dateKey = normalizeDateKey(params.dateStr);

    const resolvedDay = await this.resolveDoctorSlotsForDate({
      doctor,
      org,
      dateInput: dateKey,
    });

    const dayAppts = await Appointment.find({
      doctorId: doctor._id,
      appointmentDate: buildDateDayQueryRange(dateKey),
    })
      .sort({ scheduledStart: 1, tokenNumber: 1, createdAt: 1 })
      .lean();

    const exactDayAppts = dayAppts.filter((a) => normalizeDateKey(a.appointmentDate) === dateKey);

    const targetSlotKey = params.slotKey
      ? params.slotKey
      : resolvedDay.slots.find((s) => s.currentServingToken > 0)?.slotKey ||
        resolvedDay.slots.find((s) => !s.isPast)?.slotKey ||
        resolvedDay.slots[0]?.slotKey ||
        "REGULAR";

    const counter = await SlotCounter.findOne({
      doctorId: doctor._id,
      dateKey,
      slotKey: targetSlotKey,
    }).lean();

    const slotAppts = exactDayAppts.filter((a) => {
      const ak = a.slotKey || inferSlotKeyFromLabel(a.timeSlot);
      return ak === targetSlotKey;
    });

    const waitingList = this.ordered(
      slotAppts.filter((a) => a.status === "PENDING" || a.status === "CONFIRMED"),
      dateKey
    );
    const completedList = slotAppts.filter((a) => a.status === "COMPLETED");
    const cancelledList = slotAppts.filter((a) => a.status === "CANCELLED");
    const noShowList = slotAppts.filter((a) => a.status === "PATIENT_NOT_COME");

    const currentServingToken = Number(counter?.currentServingToken || 0);
    const currentAppointment =
      currentServingToken > 0
        ? waitingList.find((a) => Number(a.tokenNumber) === currentServingToken) || null
        : null;

    const nextCandidate = waitingList.find((a) => a.tokenNumber !== currentServingToken);

    return {
      doctorId: doctor._id.toString(),
      doctorName: doctor.doctorName,
      dateKey,
      activeSlotKey: targetSlotKey,
      currentServingToken,
      currentPatientName: currentAppointment?.patientName || null,
      nextTokenNumber: nextCandidate?.tokenNumber || null,
      nextPatientName: nextCandidate?.patientName || null,
      waitingCount: waitingList.filter((a) => Number(a.tokenNumber) !== currentServingToken).length,
      completedCount: completedList.length,
      cancelledCount: cancelledList.length,
      noShowCount: noShowList.length,
      slots: resolvedDay.slots,
    };
  }

  /**
   * Advances Live OPD queue: completes current serving token (if still pending/confirmed)
   * and activates the next non-cancelled waiting token.
   */
  public static async callNextToken(params: {
    doctorId: string;
    dateStr?: string;
    slotKey?: string;
    operation?: "pause" | "resume" | "delay";
    expectedToken?: number;
    expectedNext?: number | null;
    completeCurrent?: boolean;
    actor?: { userId?: string; email?: string; role?: string };
  }) {
    const target = await resolveDoctorByIdOrSlug(params.doctorId, undefined, { lean: true });
    if (!target) throw createApiError("Doctor not found", 404, "DOCTOR_NOT_FOUND");
    return appointmentWrite(String(target._id), async () => {
      const before = await this.getLiveQueueSummary(params);
      const {
        doctorId: resolvedDoctorId,
        dateKey,
        activeSlotKey: resolvedSlotKey,
        currentServingToken,
      } = before;
      if (!before.slots.some((s) => s.slotKey === resolvedSlotKey) || dateKey !== istNow().dateKey)
        throw createApiError("Select a valid session for today.", 409, "INVALID_SLOT");
      if (params.operation) {
        if (!["pause", "resume", "delay"].includes(params.operation))
          throw createApiError("Unknown queue action", 400, "INVALID_ACTION");
        const slot = before.slots.find((s) => s.slotKey === resolvedSlotKey)!;
        const delay = params.operation === "delay";
        await SlotCounter.updateOne(
          { doctorId: target._id, slotKey: resolvedSlotKey, dateKey },
          {
            $set: delay
              ? { resumeAt: new Date(Math.max(Date.now(), slot.resumeAt?.getTime() || 0) + 15 * 60000) }
              : { paused: params.operation === "pause", resumeAt: null },
            $setOnInsert: {
              slotLabel: slot.displayLabel,
              organizationId: target.organizationId,
              lastTokenNumber: slot.lastTokenNumber,
              activeCount: slot.bookedCount,
            },
          },
          { upsert: true }
        );
        return this.getLiveQueueSummary(params);
      }
      if (
        (params.expectedToken !== undefined && params.expectedToken !== currentServingToken) ||
        (params.expectedNext !== undefined && params.expectedNext !== before.nextTokenNumber)
      )
        throw createApiError("Queue changed. Review the updated list.", 409, "QUEUE_CHANGED");
      const waiting = await this.waiting(target._id, dateKey, resolvedSlotKey);
      const current = waiting.find((a) => a.tokenNumber === currentServingToken);
      if (current) {
        if (params.completeCurrent === false) return before;
        current.status = "COMPLETED";
        current.finishedAt = new Date();
        await current.save();
      }
      const next = waiting.find((a) => a.tokenNumber !== currentServingToken);
      const nextServingToken = next?.tokenNumber || 0;
      if (next) {
        next.startedAt = new Date();
        next.checkedInAt ||= new Date();
        await next.save();
      }
      await SlotCounter.updateOne(
        { doctorId: target._id, dateKey, slotKey: resolvedSlotKey },
        { $set: { currentServingToken: nextServingToken } }
      );
      if (params.actor?.userId) {
        await logAuditEvent({
          userId: params.actor.userId,
          userEmail: params.actor.email || "",
          userRole: (params.actor.role as any) || "ONLY_DOCTOR",
          action: "OPD_QUEUE_NEXT_CALLED",
          entityType: "Doctor",
          entityId: resolvedDoctorId,
          doctorId: resolvedDoctorId,
          details: {
            dateKey,
            slotKey: resolvedSlotKey,
            previousToken: currentServingToken,
            nextToken: nextServingToken,
          },
        }).catch(() => {});
      }

      return this.getLiveQueueSummary({
        doctorId: resolvedDoctorId,
        dateStr: dateKey,
        slotKey: resolvedSlotKey,
      });
    });
  }

  public static async syncQueueAfterManualStatusFinish(row: IAppointment): Promise<void> {
    const dateKey = normalizeDateKey(row.appointmentDate),
      slotKey = row.slotKey || inferSlotKeyFromLabel(row.timeSlot);
    const filter = { doctorId: row.doctorId, slotKey, dateKey, currentServingToken: row.tokenNumber };
    if (!row.tokenNumber || !(await SlotCounter.exists(filter))) return;
    const waiting = await this.waiting(row.doctorId, dateKey, slotKey);
    const next = waiting[0];
    await SlotCounter.updateOne(filter, { $set: { currentServingToken: next?.tokenNumber || 0 } });
    if (next) {
      next.startedAt = new Date();
      next.checkedInAt ||= new Date();
      await next.save();
    }
  }
}
