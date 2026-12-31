import {scheduleWrite} from "@/services/appointment-schedule-guard";
import { Router, Request, Response, NextFunction } from "express";
import mongoose from "mongoose";
import { DoctorService } from "@/services/doctor.service";
import { MediaService } from "@/services/media.service";
import { checkDoctorSlugChange, childWebsiteSlug, saveDoctorSlug } from "@/services/slug.service";
import { deleteDoctorWebsites } from "@/services/tenant-deletion.service";
import { doctorCreateSchema, doctorUpdateSchema } from "@/validations";
import { requireAuthenticatedUser } from "@/middleware/auth";
import {
  requireRole,
  requireDoctorAccess,
  preventHospitalDoctorInheritedFieldMutation,
} from "@/middleware/rbac";
import { UserRole } from "@/types";
import {
  Organization,
  Website,
  Doctor,
  User,
  Media,
} from "@/models";
import {
  resolveDoctorByIdOrSlug,
  resolveOrganizationByIdOrSlug,
} from "@/utils/entity-resolver";
import { logAuditEvent } from "@/services/audit.service";

export const doctorRouter = Router();

/**
 * Resolves the target Doctor profile for /me endpoints:
 * - For ONLY_DOCTOR / HOSPITAL_DOCTOR: strictly scoped to their own linked profile (with DB userId fallback).
 * - For SUPERADMIN: resolves via explicit doctorId / targetSlug context when managing a tenant admin portal.
 */
async function resolveTargetDoctorForMe(req: Request): Promise<any | null> {
  const user = req.user!;
  if (user.role === UserRole.SUPERADMIN) {
    const rawTarget =
      (typeof req.query.doctorId === "string" && req.query.doctorId.trim()) ||
      (typeof req.body?.targetDoctorId === "string" && req.body.targetDoctorId.trim()) ||
      (typeof req.headers["x-tenant-doctor-id"] === "string" && req.headers["x-tenant-doctor-id"].trim()) ||
      (typeof req.query.targetSlug === "string" && req.query.targetSlug.trim()) ||
      "";
    if (!rawTarget) return null;
    return resolveDoctorByIdOrSlug(rawTarget);
  }

  if (user.doctorProfileId) {
    const byToken = await Doctor.findById(user.doctorProfileId);
    if (byToken) return byToken;
  }

  const dbUser = await User.findById(user.userId).select("doctorProfileId");
  if (dbUser?.doctorProfileId) {
    const byDbUser = await Doctor.findById(dbUser.doctorProfileId);
    if (byDbUser) return byDbUser;
  }

  const byOwner = await Doctor.findOne({ userId: user.userId });
  if (byOwner && dbUser && !dbUser.doctorProfileId) {
    dbUser.doctorProfileId = byOwner._id as any;
    await dbUser.save().catch(() => {});
  }
  return byOwner || null;
}

/**
 * GET /api/v1/doctors/me
 * Authenticated: Resolves the current doctor's full profile and any inherited hospital branding
 */
doctorRouter.get(
  "/me",
  requireAuthenticatedUser,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const doctor = await resolveTargetDoctorForMe(req);
      if (!doctor) {
        res.status(404).json({
          success: false,
          error: "No doctor profile associated with current user",
          code: "DOCTOR_PROFILE_NOT_FOUND",
        });
        return;
      }

      // Check if this doctor is affiliated with a parent hospital
      let inheritedHospitalData = null;
      if (doctor.organizationId) {
        const parentOrg = await Organization.findById(doctor.organizationId);
        if (parentOrg) {
          inheritedHospitalData = {
            organizationId: parentOrg._id,
            organizationName: parentOrg.name,
            organizationSlug: parentOrg.slug,
            organizationType: parentOrg.type,
            address: parentOrg.address,
            logo: parentOrg.logo,
            galleryPhotos: parentOrg.galleryPhotos || [],
            selectedTheme: parentOrg.selectedTheme,
            faviconUrl: parentOrg.faviconUrl,
            browserTabTitle: parentOrg.browserTabTitle,
            workingHours: parentOrg.workingHours,
            weeklyOff: parentOrg.weeklyOff,
            isLocked: true,
            lockMessage: "Managed by Hospital Admin",
          };
        }
      }

      // Fetch the website record for this doctor
      const website = await Website.findOne({ doctorId: doctor._id });

      res.status(200).json({
        success: true,
        data: {
          doctor,
          inheritedHospitalData,
          website,
        },
      });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * PATCH /api/v1/doctors/me
 * Authenticated: Updates current doctor's profile and theme (for independent doctors)
 * Enforces rule: Hospital-affiliated doctors CANNOT change theme. Theme is strictly inherited from hospital.
 */
doctorRouter.patch(
  "/me",
  requireAuthenticatedUser,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = req.user!;
      const doctor = await resolveTargetDoctorForMe(req);
      if (!doctor) {
        res.status(404).json({
          success: false,
          error: "No doctor profile associated with current user",
          code: "DOCTOR_PROFILE_NOT_FOUND",
        });
        return;
      }

      const updateData = req.body;

      // Strict validation: Hospital-affiliated doctors cannot change theme
      if (doctor.organizationId && updateData.selectedTheme) {
        res.status(403).json({
          success: false,
          error: "Hospital-affiliated doctors cannot change website theme. The theme is automatically inherited from your hospital.",
          code: "THEME_INHERITED_FROM_HOSPITAL",
        });
        return;
      }

      // Independent doctor: Update theme in Website record
      if (!doctor.organizationId && updateData.selectedTheme) {
        await Website.updateMany(
          { doctorId: doctor._id },
          { $set: { templateId: updateData.selectedTheme } }
        );
      }

      // Sync SEO and branding with Website record
      if (updateData.browserTabTitle || updateData.faviconUrl) {
        const seoUpdates: Record<string, unknown> = {};
        if (updateData.browserTabTitle) {
          seoUpdates["browserTabTitle"] = updateData.browserTabTitle;
          seoUpdates["seoMetadata.title"] = updateData.browserTabTitle;
        }
        if (updateData.faviconUrl) {
          seoUpdates["faviconUrl"] = updateData.faviconUrl;
          seoUpdates["seoMetadata.ogImage"] = updateData.faviconUrl;
        }
        await Website.updateMany({ doctorId: doctor._id }, { $set: seoUpdates });
      }

      const newSlug = await checkDoctorSlugChange(doctor, updateData.slug);

      await MediaService.attachUpdatedPhotos(updateData, doctor._id, "DOCTOR");

      // Doctor photo replacement: Clean up old photo permanently from Cloudinary & Media collection
      if (
        updateData.doctorPhoto &&
        updateData.doctorPhoto.publicId &&
        doctor.doctorPhoto &&
        doctor.doctorPhoto.publicId &&
        updateData.doctorPhoto.publicId !== doctor.doctorPhoto.publicId
      ) {
        const oldPublicId = doctor.doctorPhoto.publicId;
        await MediaService.destroyCloudinaryAsset(oldPublicId);
        await Media.deleteMany({ publicId: oldPublicId });
      }

      // Disallow deleting/emptying doctorPhoto (doctor photo can only be replaced, never emptied)
      if (
        updateData.doctorPhoto === null ||
        (typeof updateData.doctorPhoto === "object" && !updateData.doctorPhoto?.url && !updateData.doctorPhoto?.publicId)
      ) {
        delete updateData.doctorPhoto;
      }

      // Validate hospital doctor consultation schedule against parent hospital's operational hours / weekly off
      if (doctor.organizationId && updateData.consultationHours) {
        const parentOrg = await Organization.findById(doctor.organizationId);
        if (parentOrg) {
          const hospitalOffDays = new Set<string>();
          if (parentOrg.weeklyOff) {
            parentOrg.weeklyOff
              .split(",")
              .map((d: string) => d.trim().toLowerCase())
              .filter(Boolean)
              .forEach((d: string) => hospitalOffDays.add(d));
          }
          if (parentOrg.workingHours) {
            try {
              const parsed = JSON.parse(parentOrg.workingHours);
              if (Array.isArray(parsed)) {
                parsed.forEach((s: any) => {
                  if (s.isClosed && s.day) hospitalOffDays.add(String(s.day).trim().toLowerCase());
                });
              }
            } catch {}
          }

          if (hospitalOffDays.size > 0) {
            let schedules: any[] = [];
            if (typeof updateData.consultationHours === "string") {
              try {
                schedules = JSON.parse(updateData.consultationHours);
              } catch {}
            } else if (Array.isArray(updateData.consultationHours)) {
              schedules = updateData.consultationHours;
            }

            for (const sched of schedules) {
              if (!sched.isClosed && sched.day && hospitalOffDays.has(String(sched.day).trim().toLowerCase())) {
                res.status(400).json({
                  success: false,
                  error: `Doctor cannot set consultation hours on ${sched.day} because ${parentOrg.name} is closed on this day (Hospital Weekly Off).`,
                  code: "HOSPITAL_CLOSED_ON_SELECTED_DAY",
                });
                return;
              }
            }
          }
        }
      }

      // Update doctor fields (excluding restricted organizationId or raw id tampering)
      delete updateData.organizationId;
      delete updateData.slug;
      delete updateData._id;

      if (newSlug) {
        await saveDoctorSlug(doctor, newSlug);
        doctor.slug = newSlug;
      }
      delete updateData.bookingRevision;
      Object.assign(doctor, updateData);
      await scheduleWrite("doctor", doctor._id,updateData,async()=>doctor.save());

      await logAuditEvent({
        userId: user.userId,
        userEmail: user.email,
        userRole: user.role,
        action: "DOCTOR_UPDATED",
        entityType: "Doctor",
        entityId: doctor._id.toString(),
        organizationId: doctor.organizationId ? doctor.organizationId.toString() : null,
        doctorId: doctor._id.toString(),
        details: { fields: [...Object.keys(updateData), ...(newSlug ? ["slug"] : [])] },
      });

      res.status(200).json({
        success: true,
        message: "Doctor profile and website settings updated successfully",
        data: { doctor },
      });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * Public: Get doctor by slug
 */
doctorRouter.get(
  "/slug/:slug",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const doctor = await DoctorService.getBySlug(req.params.slug as string);
      if (!doctor) {
        res.status(404).json({ success: false, error: "Doctor not found", code: "NOT_FOUND" });
        return;
      }
      res.status(200).json({ success: true, data: { doctor } });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * Authenticated: List all doctors (including PENDING approval requests & tempSlug) for a hospital
 * Guard: HOSPITAL_ADMIN (own org) or SUPERADMIN
 */
doctorRouter.get(
  "/hospital-directory",
  requireAuthenticatedUser,
  requireRole([UserRole.HOSPITAL_ADMIN, UserRole.SUPERADMIN]),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const targetOrgId =
        req.user!.role === UserRole.SUPERADMIN && typeof req.query.organizationId === "string"
          ? req.query.organizationId
          : req.user!.organizationId?.toString();

      if (!targetOrgId) {
        res.status(400).json({
          success: false,
          error: "Organization ID is required",
          code: "BAD_REQUEST",
        });
        return;
      }

      const doctors = await Doctor.find({ organizationId: targetOrgId }).sort({ createdAt: -1 });
      res.status(200).json({ success: true, data: { doctors } });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * Public / Authenticated: List doctors with filters and pagination
 */
doctorRouter.get(
  "/",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await DoctorService.listDoctors({
        organizationId: req.query.organizationId as string,
        specialization: req.query.specialization as string,
        status: req.query.status as string,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
        skip: req.query.skip ? Number(req.query.skip) : undefined,
      });
      res.status(200).json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * Authenticated: Get doctor by ID
 */
doctorRouter.get(
  "/:id",
  requireAuthenticatedUser,
  requireDoctorAccess,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const doctor = await DoctorService.getById(req.params.id as string);
      if (!doctor) {
        res.status(404).json({ success: false, error: "Doctor not found", code: "NOT_FOUND" });
        return;
      }

      // Check for inherited hospital details
      let inheritedHospitalData = null;
      if (doctor.organizationId) {
        const parentOrg = await Organization.findById(doctor.organizationId);
        if (parentOrg) {
          inheritedHospitalData = {
            organizationName: parentOrg.name,
            organizationSlug: parentOrg.slug,
            address: parentOrg.address,
            logo: parentOrg.logo,
            galleryPhotos: parentOrg.galleryPhotos || [],
            selectedTheme: parentOrg.selectedTheme,
            faviconUrl: parentOrg.faviconUrl,
            browserTabTitle: parentOrg.browserTabTitle,
            workingHours: parentOrg.workingHours,
            weeklyOff: parentOrg.weeklyOff,
            isLocked: true,
          };
        }
      }

      res.status(200).json({ success: true, data: { doctor, inheritedHospitalData } });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * Protected: Register doctor under a hospital or as only doctor
 * Guard: SUPERADMIN or HOSPITAL_ADMIN for their organization
 */
doctorRouter.post(
  "/",
  requireAuthenticatedUser,
  requireRole([UserRole.SUPERADMIN, UserRole.HOSPITAL_ADMIN]),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const validated = doctorCreateSchema.parse(req.body);

      // Hospital Admin can only create doctors under their own organization
      if (req.user?.role === UserRole.HOSPITAL_ADMIN) {
        if (!req.user.organizationId) {
          res.status(403).json({
            success: false,
            error: "Forbidden: You can only register doctors under your own hospital organization",
            code: "ORGANIZATION_MISMATCH",
          });
          return;
        }
        if (validated.organizationId) {
          const resolvedOrg = await resolveOrganizationByIdOrSlug(validated.organizationId, {
            lean: true,
            select: "_id",
          });
          if (!resolvedOrg || resolvedOrg._id.toString() !== req.user.organizationId.toString()) {
            res.status(403).json({
              success: false,
              error: "Forbidden: You can only register doctors under your own hospital organization",
              code: "ORGANIZATION_MISMATCH",
            });
            return;
          }
          validated.organizationId = resolvedOrg._id.toString();
        } else {
          validated.organizationId = req.user.organizationId.toString();
        }
      }

      const doctor = await DoctorService.createDoctor(validated, req.user);

      // Automatically initialize website record if under hospital
      if (doctor.organizationId) {
        const parentOrg = await Organization.findById(doctor.organizationId);
        if (parentOrg) {
          await Website.create({
            slug: await childWebsiteSlug(parentOrg.slug, doctor.slug),
            websiteType: "HOSPITAL_DOCTOR",
            ownerType: "DOCTOR",
            ownerId: doctor._id,
            doctorId: doctor._id,
            organizationId: parentOrg._id,
            templateId: parentOrg.selectedTheme,
            publishStatus: "PUBLISHED",
          });
        }
      }

      res.status(201).json({ success: true, message: "Doctor registered successfully", data: { doctor } });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * Protected: Update doctor profile
 * Guard: requireDoctorAccess + preventHospitalDoctorInheritedFieldMutation
 */
doctorRouter.put(
  "/:id",
  requireAuthenticatedUser,
  requireDoctorAccess,
  preventHospitalDoctorInheritedFieldMutation,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const validated = doctorUpdateSchema.parse(req.body);
      const doctor = await DoctorService.updateDoctor(
        req.params.id as string,
        validated,
        req.user
      );
      if (!doctor) {
        res.status(404).json({ success: false, error: "Doctor not found", code: "NOT_FOUND" });
        return;
      }
      res.status(200).json({ success: true, message: "Doctor profile updated", data: { doctor } });
    } catch (error) {
      next(error);
    }
  }
);

doctorRouter.patch(
  "/:id",
  requireAuthenticatedUser,
  requireDoctorAccess,
  preventHospitalDoctorInheritedFieldMutation,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const validated = doctorUpdateSchema.parse(req.body);
      const doctor = await DoctorService.updateDoctor(
        req.params.id as string,
        validated,
        req.user
      );
      if (!doctor) {
        res.status(404).json({ success: false, error: "Doctor not found", code: "NOT_FOUND" });
        return;
      }
      res.status(200).json({ success: true, message: "Doctor profile updated", data: { doctor } });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * PATCH /api/v1/doctors/:id/approve
 * Protected: Approve a pending hospital-affiliated doctor request.
 * Activates the doctor's requested slug and expires the temporary preview slug.
 */
doctorRouter.patch(
  "/:id/approve",
  requireAuthenticatedUser,
  requireRole([UserRole.HOSPITAL_ADMIN, UserRole.SUPERADMIN]),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const paramId = String(req.params.id || "");
      let doctor: any = null;
      if (mongoose.Types.ObjectId.isValid(paramId)) {
        doctor = await Doctor.findById(paramId);
      }
      if (!doctor) {
        res.status(404).json({ success: false, error: "Doctor request not found", code: "NOT_FOUND" });
        return;
      }

      if (
        req.user!.role === UserRole.HOSPITAL_ADMIN &&
        (!doctor.organizationId || doctor.organizationId.toString() !== req.user!.organizationId?.toString())
      ) {
        res.status(403).json({
          success: false,
          error: "Forbidden: You can only approve doctors affiliated with your hospital",
          code: "FORBIDDEN",
        });
        return;
      }

      doctor.approvalStatus = "APPROVED";
      doctor.status = "ACTIVE";
      doctor.approvedAt = new Date();
      // Keep doctor.tempSlug in DB (unique sparse index) so the code can NEVER be reused,
      // while approvalStatus === "APPROVED" automatically expires the preview URL.
      await doctor.save();

      await Website.updateMany(
        { doctorId: doctor._id },
        { $set: { publishStatus: "PUBLISHED" } }
      );

      await logAuditEvent({
        userId: req.user!.userId,
        userEmail: req.user!.email,
        userRole: req.user!.role,
        action: "DOCTOR_APPROVED",
        entityType: "Doctor",
        entityId: doctor._id.toString(),
        organizationId: doctor.organizationId ? doctor.organizationId.toString() : null,
        doctorId: doctor._id.toString(),
        details: { doctorName: doctor.doctorName, slug: doctor.slug, expiredTempSlug: doctor.tempSlug },
      });

      res.status(200).json({
        success: true,
        message: "Doctor approved and live website activated!",
        data: { doctor },
      });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * PATCH /api/v1/doctors/:id/status
 * Protected: Activate or Deactivate doctor (Hospital Admin for their doctors or Superadmin)
 */
doctorRouter.patch(
  "/:id/status",
  requireAuthenticatedUser,
  requireDoctorAccess,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { status } = req.body;
      if (!["ACTIVE", "INACTIVE", "SUSPENDED"].includes(status)) {
        res.status(400).json({
          success: false,
          error: "Invalid status. Must be ACTIVE, INACTIVE, or SUSPENDED",
          code: "INVALID_STATUS",
        });
        return;
      }

      const paramId = String(req.params.id || "");
      const doctor = await resolveDoctorByIdOrSlug(
        paramId,
        req.user?.role === UserRole.HOSPITAL_ADMIN ? req.user.organizationId : undefined
      );
      if (!doctor) {
        res.status(404).json({ success: false, error: "Doctor not found", code: "NOT_FOUND" });
        return;
      }

      const actorRole = req.user!.role;
      const normalizedDoctorStatus = status === "ACTIVE" ? "ACTIVE" : "INACTIVE";

      // Strict hierarchy: Hospital Admin CANNOT reactivate a doctor/website deactivated by Superadmin
      if (actorRole === UserRole.HOSPITAL_ADMIN && normalizedDoctorStatus === "ACTIVE") {
        const superadminLockedSite = await Website.findOne({
          doctorId: doctor._id,
          deactivatedByRole: "SUPERADMIN",
        })
          .select("_id")
          .lean();

        if (doctor.deactivatedByRole === "SUPERADMIN" || superadminLockedSite) {
          res.status(403).json({
            success: false,
            error: "Deactive by Superadmin — Only Superadmin can reactivate this doctor's website.",
            code: "DEACTIVATED_BY_SUPERADMIN",
          });
          return;
        }
      }

      const deactivatedByRole =
        normalizedDoctorStatus === "ACTIVE"
          ? null
          : actorRole === UserRole.SUPERADMIN
          ? "SUPERADMIN"
          : "HOSPITAL_ADMIN";

      doctor.status = normalizedDoctorStatus;
      doctor.deactivatedByRole = deactivatedByRole;
      await doctor.save();

      // Sync website publish status & deactivation authority
      const publishStatus =
        normalizedDoctorStatus === "ACTIVE"
          ? "PUBLISHED"
          : actorRole === UserRole.SUPERADMIN
          ? "SUSPENDED"
          : "DRAFT";
      await Website.updateMany(
        { doctorId: doctor._id },
        { $set: { publishStatus, deactivatedByRole } }
      );

      await logAuditEvent({
        userId: req.user!.userId,
        userEmail: req.user!.email,
        userRole: req.user!.role,
        action: "DOCTOR_STATUS_TOGGLED",
        entityType: "Doctor",
        entityId: doctor._id.toString(),
        organizationId: doctor.organizationId ? doctor.organizationId.toString() : null,
        doctorId: doctor._id.toString(),
        details: { newStatus: status, doctorName: doctor.doctorName },
      });

      res.status(200).json({
        success: true,
        message: `Doctor status updated to ${status}`,
        data: { doctor },
      });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * DELETE /api/v1/doctors/:id
 * Protected: Safe soft delete / deactivate doctor
 */
doctorRouter.delete(
  "/:id",
  requireAuthenticatedUser,
  requireDoctorAccess,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const paramId = String(req.params.id || "");
      const doctor = await resolveDoctorByIdOrSlug(
        paramId,
        req.user?.role === UserRole.HOSPITAL_ADMIN ? req.user.organizationId : undefined
      );
      if (!doctor) {
        res.status(404).json({ success: false, error: "Doctor not found", code: "NOT_FOUND" });
        return;
      }

      const isPermanent = req.query.permanent === "true" || req.body?.permanent === true;

      if (isPermanent) {
        // Strict boundary: Only Superadmin or the parent Hospital Admin can permanently delete a hospital doctor.
        // Hospital Admin CANNOT permanently delete an Only Doctor (organizationId is null).
        if (req.user!.role === UserRole.HOSPITAL_ADMIN) {
          if (!doctor.organizationId || doctor.organizationId.toString() !== req.user!.organizationId?.toString()) {
            res.status(403).json({
              success: false,
              error: "Forbidden: Hospital admins can only permanently delete doctors belonging to their hospital",
              code: "FORBIDDEN",
            });
            return;
          }
        } else if (req.user!.role !== UserRole.SUPERADMIN) {
          res.status(403).json({
            success: false,
            error: "Forbidden: Insufficient permissions to permanently delete this doctor",
            code: "FORBIDDEN",
          });
          return;
        }

        await deleteDoctorWebsites([doctor]);

        await logAuditEvent({
          userId: req.user!.userId,
          userEmail: req.user!.email,
          userRole: req.user!.role,
          action: "DOCTOR_PERMANENTLY_DELETED",
          entityType: "Doctor",
          entityId: doctor._id.toString(),
          organizationId: doctor.organizationId ? doctor.organizationId.toString() : null,
          doctorId: doctor._id.toString(),
          details: { doctorName: doctor.doctorName, permanent: true },
        });

        res.status(200).json({
          success: true,
          message: "Doctor and affiliated website permanently deleted successfully",
          data: { doctorId: doctor._id },
        });
        return;
      }

      // Safe deactivation
      const deactivatedBy =
        req.user!.role === UserRole.SUPERADMIN ? "SUPERADMIN" : "HOSPITAL_ADMIN";
      doctor.status = "INACTIVE";
      doctor.deactivatedByRole = deactivatedBy;
      await doctor.save();

      // Unpublish website
      await Website.updateMany(
        { doctorId: doctor._id },
        {
          $set: {
            publishStatus: deactivatedBy === "SUPERADMIN" ? "SUSPENDED" : "DRAFT",
            deactivatedByRole: deactivatedBy,
          },
        }
      );

      await logAuditEvent({
        userId: req.user!.userId,
        userEmail: req.user!.email,
        userRole: req.user!.role,
        action: "DOCTOR_DEACTIVATED",
        entityType: "Doctor",
        entityId: doctor._id.toString(),
        organizationId: doctor.organizationId ? doctor.organizationId.toString() : null,
        doctorId: doctor._id.toString(),
        details: { doctorName: doctor.doctorName },
      });

      res.status(200).json({
        success: true,
        message: "Doctor deactivated and public website unpublished",
        data: { doctorId: doctor._id },
      });
    } catch (error) {
      next(error);
    }
  }
);
