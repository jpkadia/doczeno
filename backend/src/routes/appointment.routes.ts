import { Router, Request, Response, NextFunction } from "express";
import { Appointment, Website, Organization, Doctor, SlotCounter, type IAppointment } from "@/models";
import { appointmentCreateSchema } from "@/validations";
import { requireAuthenticatedUser } from "@/middleware/auth";
import { requireDoctorAccess } from "@/middleware/rbac";
import { UserRole } from "@/types";
import { logAuditEvent } from "@/services/audit.service";
import { getBookingWindowDays } from "@/services/appointment-schedule.service";
import { normalizeTenantSlugs } from "@/utils/slug";
import { createRateLimiter } from "@/middleware/rate-limiter";
import { getRateLimitIp } from "@/utils/client-info";
import {
  cancelByPatient,
  resolveStatusBoxScope,
  verifyPatientAccess,
  findForStatusForm,
  type AccessFailure,
} from "@/services/appointment-access.service";
import {
  resolveDoctorByIdOrSlug,
  resolveOrganizationByIdOrSlug,
} from "@/utils/entity-resolver";
import {
  AppointmentBookingService,
  inferSlotKeyFromLabel,
  normalizeDateKey,
} from "@/services/appointment-booking.service";

export const appointmentRouter = Router();

/**
 * GET /api/v1/appointments/available-days
 * Public: Returns the 4-day booking window (Day 0 to Day 3) with open/closed status for a doctor/org
 */
appointmentRouter.get(
  "/available-days",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { doctorId, organizationId } = req.query;

      let scheduleRaw: string | undefined;
      let weeklyOffRaw: string | undefined;
      let entityName = "Doctor/Clinic";

      if (doctorId && typeof doctorId === "string") {
        const doc = await resolveDoctorByIdOrSlug(doctorId, undefined, {
          lean: true,
          select: "doctorName consultationHours weeklyOff",
        });
        if (doc) {
          scheduleRaw = doc.consultationHours;
          weeklyOffRaw = doc.weeklyOff;
          entityName = `Dr. ${doc.doctorName}`;
        }
      }

      if (!scheduleRaw && organizationId && typeof organizationId === "string") {
        const org = await resolveOrganizationByIdOrSlug(organizationId, {
          lean: true,
          select: "name workingHours weeklyOff",
        });
        if (org) {
          scheduleRaw = org.workingHours;
          if (!weeklyOffRaw) weeklyOffRaw = org.weeklyOff;
          if (entityName === "Doctor/Clinic") entityName = org.name;
        }
      }

      const days = getBookingWindowDays(scheduleRaw, weeklyOffRaw);
      res.json({
        success: true,
        data: {
          entityName,
          days,
        },
      });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /api/v1/appointments/slots
 * Public: Returns configured consultation slots & real-time remaining capacity for a doctor + date
 */
appointmentRouter.get(
  "/slots",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { doctorId, organizationId, slug, doctorSlug, date } = req.query;

      let doctor: any = null;
      let org: any = null;

      if (doctorId && typeof doctorId === "string") {
        doctor = await resolveDoctorByIdOrSlug(
          doctorId,
          typeof organizationId === "string" ? organizationId : undefined,
          { lean: true }
        );
      } else if (slug && typeof slug === "string") {
        const { slug: cleanSlug, doctorSlug: cleanDocSlug } = normalizeTenantSlugs(
          slug,
          typeof doctorSlug === "string" ? doctorSlug : undefined
        );
        if (cleanDocSlug) {
          org = await Organization.findOne({ slug: cleanSlug }).lean();
          if (org) {
            doctor = await Doctor.findOne({
              organizationId: org._id,
              slug: cleanDocSlug,
            }).lean();
          }
        } else {
          const site = await Website.findOne({ slug: cleanSlug }).lean();
          if (site?.doctorId) {
            doctor = await Doctor.findById(site.doctorId).lean();
          } else if (site?.organizationId) {
            org = await Organization.findById(site.organizationId).lean();
          }
        }
      }

      if (!org && organizationId && typeof organizationId === "string") {
        org = await resolveOrganizationByIdOrSlug(organizationId, { lean: true });
      }
      if (!doctor && org) {
        doctor = await Doctor.findOne({
          organizationId: org._id,
          status: "ACTIVE",
          approvalStatus: { $nin: ["PENDING", "REJECTED"] },
        }).lean();
      }
      if (doctor && !org && doctor.organizationId) {
        org = await resolveOrganizationByIdOrSlug(doctor.organizationId, { lean: true });
      }

      if (!doctor) {
        res.status(404).json({
          success: false,
          error: "Doctor profile not found",
          code: "DOCTOR_NOT_FOUND",
        });
        return;
      }

      const dateInput = typeof date === "string" && date.trim() ? date.trim() : new Date();
      const result = await AppointmentBookingService.resolveDoctorSlotsForDate({
        doctor,
        org,
        dateInput,
      });

      res.json({
        success: true,
        data: {
          doctorId: doctor._id.toString(),
          doctorName: doctor.doctorName,
          ...result,
        },
      });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /api/v1/appointments/public-live-queue
 * Public (privacy-safe): Live currently serving token badge for Doctor website
 */
appointmentRouter.get(
  "/public-live-queue",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { slug, doctorSlug, doctorId } = req.query;
      let doctor: any = null;

      if (doctorId && typeof doctorId === "string") {
        doctor = await resolveDoctorByIdOrSlug(doctorId, undefined, { lean: true });
      } else if (slug && typeof slug === "string") {
        const { slug: cleanSlug, doctorSlug: cleanDocSlug } = normalizeTenantSlugs(
          slug,
          typeof doctorSlug === "string" ? doctorSlug : undefined
        );
        if (cleanDocSlug) {
          const org = await Organization.findOne({ slug: cleanSlug }).select("_id").lean();
          if (org) {
            doctor = await Doctor.findOne({
              organizationId: org._id,
              slug: cleanDocSlug,
            }).lean();
          }
        } else {
          const site = await Website.findOne({ slug: cleanSlug }).lean();
          if (site?.doctorId) {
            doctor = await Doctor.findById(site.doctorId).lean();
          } else {
            doctor = await Doctor.findOne({ slug: cleanSlug, organizationId: null }).lean();
          }
        }
      }

      if (!doctor) {
        res.status(404).json({ success: false, error: "Doctor not found", code: "NOT_FOUND" });
        return;
      }

      const summary = await AppointmentBookingService.getLiveQueueSummary({
        doctorId: doctor._id.toString(),
      });

      res.json({
        success: true,
        data: {
          doctorName: summary.doctorName,
          dateKey: summary.dateKey,
          currentServingToken: summary.currentServingToken,
          nextTokenNumber: summary.nextTokenNumber,
          waitingCount: summary.waitingCount,
          slots: summary.slots.map((s) => ({
            slotKey: s.slotKey,
            displayLabel: s.displayLabel,
            currentServingToken: s.currentServingToken,
            maxPatients: s.maxPatients,
            bookedCount: s.bookedCount,
            remainingSeats: s.remainingSeats,
            isFull: s.isFull,
          })),
        },
      });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * Desk bookings skip the online-booking switch and the "slot has ended" rule, so only a
 * signed-in admin of that doctor may create them. The public form needs no login.
 */
const isDeskBooking = (req: Request) => req.body?.source === "SLUG_ADMIN" || req.body?.source === "WALK_IN";

/**
 * POST /api/v1/appointments
 * Public & Admin: Atomic slot-locked booking endpoint
 */
appointmentRouter.post(
  "/",
  (req, res, next) => isDeskBooking(req) ? requireAuthenticatedUser(req, res, next) : next(),
  async (req, res, next) => {
    if (!isDeskBooking(req)) return next();
    try {
      // The desk may send a slug, while access is checked by ID.
      const doctor = await resolveDoctorByIdOrSlug(req.body.doctorId, req.body.organizationId || undefined, { lean: true, select: "_id" });
      if (doctor) req.body.doctorId = String(doctor._id);
      return await requireDoctorAccess(req, res, next);
    } catch (error) {
      return next(error);
    }
  },
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const validated = appointmentCreateSchema.parse(req.body);
      const bookingSource = validated.source || "WEBSITE_FORM";

      // Enforce public website form booking control (Admin panel walk-in booking remains active)
      if (bookingSource === "WEBSITE_FORM") {
        if (validated.doctorId) {
          const doc = await resolveDoctorByIdOrSlug(validated.doctorId, undefined, { lean: true });
          if (doc && doc.isFormBookingEnabled === false) {
            res.status(403).json({
              success: false,
              error: "Online form booking is currently turned off. Please call or WhatsApp the clinic directly.",
              code: "FORM_BOOKING_DISABLED",
            });
            return;
          }
          if (doc?.organizationId) {
            const parentOrg = await resolveOrganizationByIdOrSlug(doc.organizationId, { lean: true });
            if (parentOrg && parentOrg.isFormBookingEnabled === false) {
              res.status(403).json({
                success: false,
                error: "Online form booking is currently turned off by the hospital. Please call or WhatsApp directly.",
                code: "FORM_BOOKING_DISABLED",
              });
              return;
            }
          }
        } else if (validated.organizationId) {
          const org = await resolveOrganizationByIdOrSlug(validated.organizationId, { lean: true });
          if (org && org.isFormBookingEnabled === false) {
            res.status(403).json({
              success: false,
              error: "Online form booking is currently turned off. Please call or WhatsApp the hospital directly.",
              code: "FORM_BOOKING_DISABLED",
            });
            return;
          }
        }
      }

      const booking = await AppointmentBookingService.bookAppointment({
        doctorId: validated.doctorId || null,
        organizationId: validated.organizationId || null,
        patientName: validated.patientName,
        patientAge: validated.patientAge,
        patientPhone: validated.patientPhone,
        patientEmail: validated.patientEmail,
        appointmentDate: validated.appointmentDate,
        timeSlot: validated.timeSlot,
        notes: validated.notes,
        source: bookingSource,
      });

      res.status(201).json({
        success: true,
        message: "Appointment request submitted successfully",
        data: {
          appointment: booking.appointment,
          appointmentId: booking.appointmentId,
          tokenNumber: booking.tokenNumber,
          slotKey: booking.slotKey,
          timeSlot: booking.timeSlot,
          maxPatients: booking.maxPatients,
          bookedCount: booking.bookedCount,
          remainingSeats: booking.remainingSeats,
        },
      });
    } catch (error: any) {
      if (error?.status && error?.code) {
        res.status(error.status).json({
          success: false,
          error: error.message,
          code: error.code,
          data: {
            availableOptions: error.availableOptions,
            availableSlots: error.availableSlots,
          },
        });
        return;
      }
      next(error);
    }
  }
);

// Per-address ceiling on top of the per-appointment lock in the access service.
const statusBoxLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 30,
  message: "Too many requests. Please wait a minute and try again.",
});

const accessErrors: Record<AccessFailure, { status: number; error: string }> = {
  PHONE_REQUIRED: { status: 400, error: "Please enter the mobile number used for this booking." },
  NOT_MATCHED: { status: 404, error: "The Appointment ID or mobile number does not match. Please check both and try again." },
  LOCKED: { status: 429, error: "Too many attempts. Please try again after 15 minutes or contact the clinic." },
};

/** Validates the request, finds the tenant and proves ownership. Sends the error response itself. */
async function openPatientAppointment(req: Request, res: Response, level: "VIEW" | "CHANGE") {
  const { appointmentId, slug, doctorSlug, phone } = req.body ?? {};
  const fail = (status: number, error: string, code: string) => {
    res.status(status).json({ success: false, error, code });
    return null;
  };
  if (typeof appointmentId !== "string" || !appointmentId.trim()) return fail(400, "Appointment ID is required", "INVALID_APPOINTMENT_ID");
  if (!slug || typeof slug !== "string") return fail(400, "Website slug is required", "INVALID_SLUG");
  const tenant = await resolveStatusBoxScope(slug, doctorSlug ? String(doctorSlug) : undefined);
  if (!("scope" in tenant)) return fail(tenant.status, tenant.error, tenant.code);
  const access = await verifyPatientAccess({
    appointmentId, scope: tenant.scope, level, ip: getRateLimitIp(req),
    phone: typeof phone === "string" || typeof phone === "number" ? String(phone) : null,
  });
  if (!access.ok) return fail(accessErrors[access.code].status, accessErrors[access.code].error, access.code);
  return access.appointment;
}

/** What the status form shows: the whole visit, also in a search by number (the owner's decision). Contact details are not repeated. */
async function publicStatus(appointment: IAppointment) {
  await appointment.populate([
    { path: "doctorId", select: "doctorName specialization" },
    { path: "organizationId", select: "name" },
  ]);
  const docObj = appointment.doctorId as any;
  const orgObj = appointment.organizationId as any;
  const queueInfo = await AppointmentBookingService.getAppointmentLiveQueueStatus({
    doctorId: docObj?._id ?? appointment.doctorId,
    appointmentDate: appointment.appointmentDate,
    timeSlot: appointment.timeSlot,
    slotKey: appointment.slotKey,
    tokenNumber: appointment.tokenNumber,
    status: appointment.status,
  });
  return {
    appointmentId: appointment.appointmentId,
    tokenNumber: appointment.tokenNumber ?? null,
    slotKey: appointment.slotKey || queueInfo.slotKey,
    status: appointment.status,
    patientName: appointment.patientName,
    patientAge: appointment.patientAge,
    notes: appointment.notes || undefined,
    doctorName: docObj?.doctorName || "Doctor",
    doctorSpecialization: docObj?.specialization || "General Medicine",
    hospitalName: orgObj?.name || undefined,
    appointmentDate: appointment.appointmentDate,
    timeSlot: appointment.timeSlot,
    createdAt: appointment.createdAt,
    queueInfo,
  };
}

/**
 * POST /api/v1/appointments/check-status
 * Public: the Appointment ID, or the full booking mobile number, or both.
 * `data` is the first visit; `appointments` holds all of them, because a family may share one number.
 */
appointmentRouter.post(
  "/check-status",
  statusBoxLimiter,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { appointmentId, slug, doctorSlug, phone } = req.body ?? {};
      const fail = (status: number, error: string, code: string) => { res.status(status).json({ success: false, error, code }); };
      const text = (value: unknown) => (typeof value === "string" || typeof value === "number" ? String(value).trim().slice(0, 40) : "");
      const id = text(appointmentId), mobile = text(phone);
      if (!id && !mobile) return fail(400, "Please enter your Appointment ID or the full mobile number used for the booking.", "INVALID_APPOINTMENT_ID");
      if (!slug || typeof slug !== "string") return fail(400, "Website slug is required", "INVALID_SLUG");
      const tenant = await resolveStatusBoxScope(slug, doctorSlug ? String(doctorSlug) : undefined);
      if (!("scope" in tenant)) return fail(tenant.status, tenant.error, tenant.code);
      const found = await findForStatusForm({ appointmentId: id, phone: mobile, scope: tenant.scope, ip: getRateLimitIp(req) });
      if (!found.ok) {
        if (found.code === "NO_VISIT") return fail(404, "No appointment from today onwards was found for this mobile number. For an older visit, please use the Appointment ID.", found.code);
        if (found.code === "PHONE_REQUIRED") return fail(400, id ? "For this Appointment ID, please also enter the mobile number used for the booking." : "Please enter the full 10-digit mobile number.", found.code);
        if (found.code === "NOT_MATCHED" && !mobile) return fail(404, "No appointment was found with this Appointment ID. Please check it and try again.", found.code);
        return fail(accessErrors[found.code].status, accessErrors[found.code].error, found.code);
      }
      const appointments = await Promise.all(found.appointments.map(publicStatus));
      res.status(200).json({ success: true, foundBy: found.by, data: appointments[0], appointments });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * POST /api/v1/appointments/cancel
 * Public: Patient cancels their own appointment with the Appointment ID + full mobile number
 */
appointmentRouter.post(
  "/cancel",
  statusBoxLimiter,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const appointment = await openPatientAppointment(req, res, "CHANGE");
      if (!appointment) return;
      const reason = typeof req.body.reason === "string" ? req.body.reason.trim().slice(0, 300) : "";
      const result = await cancelByPatient(appointment, reason || "Cancelled by patient via website status portal");
      if (result !== "CANCELLED") {
        res.status(400).json({
          success: false,
          error: result === "ALREADY_COMPLETED"
            ? "Completed appointments cannot be cancelled."
            : "This appointment is already cancelled and cannot be modified.",
          code: result,
        });
        return;
      }
      res.status(200).json({
        success: true,
        message: "Your appointment has been cancelled successfully.",
        data: {
          appointmentId: appointment.appointmentId,
          status: "CANCELLED",
        },
      });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /api/v1/appointments
 * Authenticated: Strict role-based and tenant-scoped appointment queries
 */
appointmentRouter.get(
  "/",
  requireAuthenticatedUser,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = req.user!;
      const filter: Record<string, unknown> = {};
      const { status, doctorId, search, page = "1", limit = "20" } = req.query;

      // 1. Role-based scoping authority:
      if (user.role === UserRole.SUPERADMIN) {
        // Platform wide, optional filter
        if (req.query.organizationId) filter.organizationId = req.query.organizationId;
        if (doctorId) filter.doctorId = doctorId;
      } else if (user.role === UserRole.HOSPITAL_ADMIN) {
        if (!user.organizationId) {
          res.status(403).json({ success: false, error: "Hospital admin missing organization assignment", code: "FORBIDDEN" });
          return;
        }

        // Strict boundary: Resolve doctors belonging to this hospital only
        const hospitalDocs = await Doctor.find({ organizationId: user.organizationId }).select("_id").lean();
        const hospitalDocIds = hospitalDocs.map((d) => d._id);

        if (doctorId) {
          const belongs = hospitalDocIds.some((id) => id.toString() === doctorId.toString());
          if (!belongs) {
            res.status(403).json({
              success: false,
              error: "Forbidden: You cannot view appointments of a doctor outside your hospital",
              code: "FORBIDDEN",
            });
            return;
          }
          filter.doctorId = doctorId;
          filter.organizationId = user.organizationId;
        } else {
          filter.$or = [
            { organizationId: user.organizationId },
            { doctorId: { $in: hospitalDocIds } },
          ];
        }
      } else if (user.role === UserRole.HOSPITAL_DOCTOR) {
        if (!user.doctorProfileId) {
          res.status(403).json({ success: false, error: "Doctor user missing profile link", code: "FORBIDDEN" });
          return;
        }
        // Strict boundary: Hospital Doctor sees ONLY their own appointments
        filter.doctorId = user.doctorProfileId;
        if (user.organizationId) {
          filter.organizationId = user.organizationId;
        }
      } else if (user.role === UserRole.ONLY_DOCTOR) {
        if (!user.doctorProfileId) {
          res.status(403).json({ success: false, error: "Doctor user missing profile link", code: "FORBIDDEN" });
          return;
        }
        // Strict boundary: Only Doctor sees ONLY their own appointments and NEVER any hospital appointments
        filter.doctorId = user.doctorProfileId;
        filter.$or = [{ organizationId: null }, { organizationId: { $exists: false } }];
      } else {
        res.status(403).json({ success: false, error: "Access denied", code: "FORBIDDEN" });
        return;
      }

      // 2. Query filters
      if (status && status !== "ALL") {
        filter.status = status;
      }

      if (search) {
        filter.$or = [
          { patientName: { $regex: search, $options: "i" } },
          { patientPhone: { $regex: search, $options: "i" } },
        ];
      }

      const pageNum = Math.max(1, parseInt(page as string, 10));
      const limitNum = Math.min(100, Math.max(1, parseInt(limit as string, 10)));
      const skip = (pageNum - 1) * limitNum;

      const [appointments, total] = await Promise.all([
        Appointment.find(filter)
          .populate("doctorId", "doctorName specialization slug")
          .populate("organizationId", "name slug")
          .sort({ appointmentDate: -1, createdAt: -1 })
          .skip(skip)
          .limit(limitNum),
        Appointment.countDocuments(filter),
      ]);

      res.status(200).json({
        success: true,
        data: {
          appointments,
          total,
          page: pageNum,
          totalPages: Math.ceil(total / limitNum),
        },
      });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * GET /api/v1/appointments/queue
 * Authenticated: Live OPD Queue & Slot capacity overview for Doctor / Hospital Admin
 */
appointmentRouter.get(
  "/queue",
  requireAuthenticatedUser,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = req.user!;
      const requestedDoctorId =
        typeof req.query.doctorId === "string" ? req.query.doctorId : undefined;
      const dateStr = typeof req.query.date === "string" ? req.query.date : undefined;
      const slotKey = typeof req.query.slotKey === "string" ? req.query.slotKey : undefined;

      let targetDoctorId = "";
      if (user.role === UserRole.SUPERADMIN) {
        targetDoctorId = requestedDoctorId || "";
      } else if (user.role === UserRole.HOSPITAL_ADMIN) {
        if (!user.organizationId) {
          res.status(403).json({ success: false, error: "Forbidden", code: "FORBIDDEN" });
          return;
        }
        if (requestedDoctorId) {
          const doc = await resolveDoctorByIdOrSlug(requestedDoctorId, user.organizationId, {
            lean: true,
            select: "_id",
          });
          if (!doc) {
            res.status(403).json({
              success: false,
              error: "Forbidden: Doctor does not belong to your hospital",
              code: "FORBIDDEN",
            });
            return;
          }
          targetDoctorId = doc._id.toString();
        } else {
          const firstDoc = await Doctor.findOne({ organizationId: user.organizationId })
            .select("_id")
            .lean();
          targetDoctorId = firstDoc ? firstDoc._id.toString() : "";
        }
      } else if (
        user.role === UserRole.ONLY_DOCTOR ||
        user.role === UserRole.HOSPITAL_DOCTOR
      ) {
        targetDoctorId = user.doctorProfileId ? user.doctorProfileId.toString() : "";
      }

      if (!targetDoctorId) {
        res.status(400).json({
          success: false,
          error: "Doctor profile is required to view OPD queue",
          code: "DOCTOR_REQUIRED",
        });
        return;
      }

      const summary = await AppointmentBookingService.getLiveQueueSummary({
        doctorId: targetDoctorId,
        dateStr,
        slotKey,
      });

      res.status(200).json({
        success: true,
        data: summary,
      });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * POST /api/v1/appointments/queue/next
 * Authenticated: Call Next Patient / Advance Live OPD Queue Token
 */
appointmentRouter.post(
  "/queue/next",
  requireAuthenticatedUser,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = req.user!;
      const { doctorId: bodyDoctorId, date, slotKey, completeCurrent } = req.body || {};

      let targetDoctorId = "";
      if (user.role === UserRole.SUPERADMIN) {
        targetDoctorId = bodyDoctorId || "";
      } else if (user.role === UserRole.HOSPITAL_ADMIN) {
        if (!user.organizationId || !bodyDoctorId) {
          res.status(403).json({ success: false, error: "Hospital Doctor ID required", code: "FORBIDDEN" });
          return;
        }
        const doc = await resolveDoctorByIdOrSlug(bodyDoctorId, user.organizationId, {
          lean: true,
          select: "_id",
        });
        if (!doc) {
          res.status(403).json({
            success: false,
            error: "Forbidden: Doctor does not belong to your hospital",
            code: "FORBIDDEN",
          });
          return;
        }
        targetDoctorId = doc._id.toString();
      } else if (
        user.role === UserRole.ONLY_DOCTOR ||
        user.role === UserRole.HOSPITAL_DOCTOR
      ) {
        targetDoctorId = user.doctorProfileId ? user.doctorProfileId.toString() : "";
      }

      if (!targetDoctorId) {
        res.status(403).json({ success: false, error: "Access denied", code: "FORBIDDEN" });
        return;
      }

      const updated = await AppointmentBookingService.callNextToken({
        doctorId: targetDoctorId,
        dateStr: typeof date === "string" ? date : undefined,
        slotKey: typeof slotKey === "string" ? slotKey : undefined,
        completeCurrent: completeCurrent !== false,
        actor: { userId: user.userId, email: user.email, role: user.role },
      });

      res.status(200).json({
        success: true,
        message: updated.currentServingToken > 0
          ? `Now serving Token #${updated.currentServingToken}`
          : "Queue completed for selected slot",
        data: updated,
      });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * PATCH /api/v1/appointments/:id/status
 * Authenticated: Update appointment status with strict tenant ownership validation
 */
appointmentRouter.patch(
  "/:id/status",
  requireAuthenticatedUser,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { status } = req.body;
      const validStatuses = ["PENDING", "CONFIRMED", "CANCELLED", "COMPLETED", "PATIENT_NOT_COME"];
      if (!validStatuses.includes(status)) {
        res.status(400).json({
          success: false,
          error: `Invalid status. Must be one of [${validStatuses.join(", ")}]`,
          code: "INVALID_STATUS",
        });
        return;
      }

      const user = req.user!;
      const appointment = await Appointment.findById(req.params.id);
      if (!appointment) {
        res.status(404).json({ success: false, error: "Appointment not found", code: "NOT_FOUND" });
        return;
      }

      // Check tenant ownership boundary:
      if (user.role === UserRole.SUPERADMIN) {
        // Allowed
      } else if (user.role === UserRole.HOSPITAL_ADMIN) {
        let isAuthorized = false;
        if (user.organizationId && appointment.organizationId?.toString() === user.organizationId.toString()) {
          isAuthorized = true;
        } else if (user.organizationId && appointment.doctorId) {
          const doc = await Doctor.findOne({ _id: appointment.doctorId, organizationId: user.organizationId });
          if (doc) isAuthorized = true;
        }

        if (!isAuthorized) {
          res.status(403).json({
            success: false,
            error: "Forbidden: Not an appointment for your hospital organization",
            code: "FORBIDDEN",
          });
          return;
        }
      } else if (user.role === UserRole.ONLY_DOCTOR) {
        if (
          !user.doctorProfileId ||
          appointment.doctorId.toString() !== user.doctorProfileId.toString() ||
          appointment.organizationId
        ) {
          res.status(403).json({
            success: false,
            error: "Forbidden: You can only manage your own patient appointments",
            code: "FORBIDDEN",
          });
          return;
        }
      } else if (user.role === UserRole.HOSPITAL_DOCTOR) {
        if (!user.doctorProfileId || appointment.doctorId.toString() !== user.doctorProfileId.toString()) {
          res.status(403).json({
            success: false,
            error: "Forbidden: You can only manage your own patient appointments",
            code: "FORBIDDEN",
          });
          return;
        }
      } else {
        res.status(403).json({ success: false, error: "Access denied", code: "FORBIDDEN" });
        return;
      }

      // Permanent lock: Once cancelled, cannot be reactivated or changed to any other status
      if (appointment.status === "CANCELLED") {
        res.status(400).json({
          success: false,
          error: "Cancelled appointments are permanently locked and cannot be modified or reactivated.",
          code: "APPOINTMENT_ALREADY_CANCELLED",
        });
        return;
      }

      const previousStatus = appointment.status;
      if (status === "CANCELLED") {
        await AppointmentBookingService.releaseSlotOnCancellation(appointment, user.role);
      } else {
        appointment.status = status;
        await appointment.save();
        if (status === "COMPLETED" || status === "PATIENT_NOT_COME") {
          await AppointmentBookingService.syncQueueAfterManualStatusFinish(appointment);
        }
      }

      await logAuditEvent({
        userId: user.userId,
        userEmail: user.email,
        userRole: user.role,
        action: "APPOINTMENT_STATUS_UPDATED",
        entityType: "Appointment",
        entityId: appointment._id.toString(),
        organizationId: appointment.organizationId ? appointment.organizationId.toString() : null,
        doctorId: appointment.doctorId.toString(),
        details: { previousStatus, newStatus: status, patientName: appointment.patientName },
      });

      res.status(200).json({
        success: true,
        message: "Appointment status updated",
        data: { appointment },
      });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * DELETE /api/v1/appointments/:id
 * Authenticated: Cancel / soft delete appointment
 */
appointmentRouter.delete(
  "/:id",
  requireAuthenticatedUser,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = req.user!;
      const appointment = await Appointment.findById(req.params.id);
      if (!appointment) {
        res.status(404).json({ success: false, error: "Appointment not found", code: "NOT_FOUND" });
        return;
      }

      // Check tenant authorization
      if (user.role === UserRole.SUPERADMIN) {
        // Allowed
      } else if (user.role === UserRole.HOSPITAL_ADMIN) {
        let isAuthorized = false;
        if (user.organizationId && appointment.organizationId?.toString() === user.organizationId.toString()) {
          isAuthorized = true;
        } else if (user.organizationId && appointment.doctorId) {
          const doc = await Doctor.findOne({ _id: appointment.doctorId, organizationId: user.organizationId });
          if (doc) isAuthorized = true;
        }
        if (!isAuthorized) {
          res.status(403).json({ success: false, error: "Forbidden: Not an appointment for your hospital organization", code: "FORBIDDEN" });
          return;
        }
      } else if (user.role === UserRole.ONLY_DOCTOR) {
        if (!user.doctorProfileId || appointment.doctorId.toString() !== user.doctorProfileId.toString() || appointment.organizationId) {
          res.status(403).json({ success: false, error: "Forbidden: You can only delete your own appointments", code: "FORBIDDEN" });
          return;
        }
      } else if (user.role === UserRole.HOSPITAL_DOCTOR) {
        if (!user.doctorProfileId || appointment.doctorId.toString() !== user.doctorProfileId.toString()) {
          res.status(403).json({ success: false, error: "Forbidden: You can only delete your own appointments", code: "FORBIDDEN" });
          return;
        }
      }

      if (appointment.status !== "CANCELLED") {
        const dateKey = normalizeDateKey(appointment.appointmentDate);
        const slotKey = appointment.slotKey || inferSlotKeyFromLabel(appointment.timeSlot);
        await SlotCounter.updateOne(
          { doctorId: appointment.doctorId, dateKey, slotKey, activeCount: { $gt: 0 } },
          { $inc: { activeCount: -1 } }
        ).catch(() => {});
      }

      await Appointment.findByIdAndDelete(req.params.id);

      await logAuditEvent({
        userId: user.userId,
        userEmail: user.email,
        userRole: user.role,
        action: "APPOINTMENT_DELETED",
        entityType: "Appointment",
        entityId: appointment._id.toString(),
        organizationId: appointment.organizationId ? appointment.organizationId.toString() : null,
        doctorId: appointment.doctorId.toString(),
        details: { patientName: appointment.patientName, patientPhone: appointment.patientPhone },
      });

      res.status(200).json({
        success: true,
        message: "Appointment permanently deleted from database",
        data: { appointmentId: appointment._id },
      });
    } catch (error) {
      next(error);
    }
  }
);
