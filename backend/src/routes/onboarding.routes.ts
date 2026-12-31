import { Router, Request, Response, NextFunction } from "express";
import crypto from "crypto";
import mongoose from "mongoose";
import {
  onlyDoctorOnboardingSchema,
  hospitalOnboardingSchema,
  hospitalDoctorOnboardingSchema,
} from "@/validations/onboarding";
import { Organization, Doctor, Website, User, OnboardingDraft } from "@/models";
import { AuthService } from "@/services/auth.service";
import { OtpService } from "@/services/otp.service";
import { PlatformConfigService } from "@/services/platform-config.service";
import { MediaService } from "@/services/media.service";
import { geminiService } from "@/services/gemini.service";
import { UserRole, WebsiteType } from "@/types";
import { RESERVED_SLUGS } from "@/constants/healthcare";
import { authRateLimiter } from "@/middleware/rate-limiter";
import { AppError } from "@/utils/api-error";
import {
  childWebsiteSlug,
  doctorSlugFromName,
  isSlugTaken,
  parseSlug,
  type SlugOwner,
} from "@/services/slug.service";
import {
  resolveDoctorByIdOrSlug,
  resolveOrganizationByIdOrSlug,
} from "@/utils/entity-resolver";

const TEMP_SLUG_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

/**
 * Generates a unique 10-character lowercase alphanumeric temporary slug
 * that has never been used as a slug or tempSlug before.
 */
async function generateUniqueTempSlug(): Promise<string> {
  for (let attempt = 0; attempt < 15; attempt++) {
    let candidate = "";
    for (let i = 0; i < 10; i++) {
      candidate += TEMP_SLUG_ALPHABET[crypto.randomInt(0, TEMP_SLUG_ALPHABET.length)];
    }

    if (RESERVED_SLUGS.includes(candidate as any)) continue;

    const [existingDoc, existingOrg, existingWebsite] = await Promise.all([
      Doctor.findOne({ $or: [{ slug: candidate }, { tempSlug: candidate }] }).select("_id"),
      Organization.findOne({ slug: candidate }).select("_id"),
      Website.findOne({ slug: candidate }).select("_id"),
    ]);

    if (!existingDoc && !existingOrg && !existingWebsite) {
      return candidate;
    }
  }
  throw new Error("Failed to generate a unique temporary preview slug. Please try again.");
}

const CATEGORY = {
  ONLY_DOCTOR: { role: UserRole.ONLY_DOCTOR, name: "an individual doctor website" },
  HOSPITAL: { role: UserRole.HOSPITAL_ADMIN, name: "a hospital or clinic website" },
  HOSPITAL_DOCTOR: { role: UserRole.HOSPITAL_DOCTOR, name: "a hospital doctor website" },
} as const;
type Category = keyof typeof CATEGORY;

const cleanEmail = (email: string) => email.trim().toLowerCase();
const adminEmailTaken = (category: Category) =>
  new AppError(
    `This admin email already has ${CATEGORY[category].name}. Please use another admin email or log in.`,
    409,
    "EMAIL_ALREADY_EXISTS"
  );

/** An admin email can own one website in each category. */
async function assertAdminEmailFree(category: Category, email: string): Promise<void> {
  if (await User.exists({ email: cleanEmail(email), role: CATEGORY[category].role })) throw adminEmailTaken(category);
}

/** Checks a website form before publishing: a free admin email, proved with the code sent to it. */
async function verifyAdminEmail(category: Category, email: string, otp?: string): Promise<void> {
  await assertAdminEmailFree(category, email);
  if (!otp) throw new AppError("Please enter the verification code sent to your admin email.", 400, "OTP_REQUIRED");
  await OtpService.verifyOtp({ email, otp, purpose: "ONBOARDING" });
}

/**
 * Creates the login of a new website. It never changes an existing account: that would hand the old
 * website's login, and everything reachable with it, to the new one.
 */
async function createAdminLogin(
  category: Category,
  data: { name: string; email: string; password: string; doctorProfileId?: unknown; organizationId?: unknown }
): Promise<any> {
  const { password, ...account } = data;
  const passwordHash = await AuthService.hashPassword(password);
  try {
    return await User.create({ ...account, email: cleanEmail(data.email), passwordHash, role: CATEGORY[category].role, isActive: true } as any);
  } catch (error: any) {
    throw error?.code === 11000 ? adminEmailTaken(category) : error;
  }
}

/** Removes what a failed form already created, newest first, so that it can simply be sent again. */
async function rollBack(undo: Array<() => Promise<unknown>>): Promise<void> {
  for (const step of undo.reverse()) await step().catch(() => {});
}

export const onboardingRouter = Router();

/**
 * Public: Get active platform root domain and configuration
 */
onboardingRouter.get(
  "/platform-config",
  async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const config = await PlatformConfigService.getConfig();
      res.status(200).json({
        success: true,
        data: config,
      });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * Public: Send the verification code to the applicant's admin (login) email
 */
onboardingRouter.post(
  "/send-otp",
  authRateLimiter,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { onboardingCategories } = await PlatformConfigService.getConfig();
      if (!onboardingCategories.portalEnabled) {
        res.status(403).json({
          success: false,
          error: "This Services is off by admin...",
          code: "SERVICE_OFF_BY_ADMIN",
        });
        return;
      }

      const { email, name } = req.body;
      if (!email || typeof email !== "string" || !email.includes("@")) {
        res.status(400).json({
          success: false,
          error: "Please enter a valid email address.",
          code: "INVALID_EMAIL",
        });
        return;
      }

      // Say so before sending a code, not after the visitor has typed it.
      const formType = req.body.formType as Category;
      if (typeof formType === "string" && Object.hasOwn(CATEGORY, formType)) await assertAdminEmailFree(formType, email);

      const result = await OtpService.generateAndSendOtp({
        email,
        name,
        purpose: "ONBOARDING",
      });

      res.status(200).json({
        success: true,
        message: result.message,
      });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * Public: Verify entered 6-digit OTP code
 */
onboardingRouter.post(
  "/verify-otp",
  authRateLimiter,
  async (req: Request, res: Response, _next: NextFunction) => {
    try {
      const { email, otp } = req.body;
      if (!email || !otp) {
        res.status(400).json({
          success: false,
          error: "Email and 6-digit verification code are required.",
          code: "MISSING_FIELDS",
        });
        return;
      }

      await OtpService.verifyOtp({ email, otp, purpose: "ONBOARDING" });

      res.status(200).json({
        success: true,
        message: "Email verified successfully.",
      });
    } catch (error: any) {
      res.status(400).json({
        success: false,
        error: error.message || "Invalid or expired verification code.",
        code: "INVALID_OTP",
      });
    }
  }
);

/**
 * Public: List active eligible hospitals for the hospital-doctor selection dropdown
 */
onboardingRouter.get(
  "/eligible-hospitals",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
      const filter: Record<string, any> = {
        status: "ACTIVE",
        isVisibleInDoctorOnboarding: { $ne: false },
      };

      if (q) {
        filter.$or = [
          { name: { $regex: q, $options: "i" } },
          { "address.city": { $regex: q, $options: "i" } },
          { slug: { $regex: q, $options: "i" } },
        ];
      }

      const hospitals = await Organization.find(
        filter,
        "_id name slug type address.city address.state logo specialties workingHours weeklyOff"
      ).sort({ name: 1 });

      res.status(200).json({ success: true, data: { hospitals }, hospitals });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * Public: Check if a website slug is valid and available
 */
onboardingRouter.get(
  "/check-slug",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const type: SlugOwner =
        req.query.type === "HOSPITAL" || req.query.type === "HOSPITAL_DOCTOR" ? req.query.type : "ONLY_DOCTOR";
      const rawOrgId = typeof req.query.orgId === "string" ? req.query.orgId.trim() : "";
      const rawExcludeId = typeof req.query.excludeId === "string" ? req.query.excludeId.trim() : "";

      let orgId: string | undefined;
      if (rawOrgId) {
        if (mongoose.isValidObjectId(rawOrgId)) {
          orgId = rawOrgId;
        } else {
          const resolvedOrg = await resolveOrganizationByIdOrSlug(rawOrgId, {
            lean: true,
            select: "_id",
          });
          orgId = resolvedOrg?._id?.toString();
        }
      }

      let excludeId: string | undefined;
      if (rawExcludeId) {
        if (mongoose.isValidObjectId(rawExcludeId)) {
          excludeId = rawExcludeId;
        } else if (type === "HOSPITAL") {
          const resolvedOrg = await resolveOrganizationByIdOrSlug(rawExcludeId, {
            lean: true,
            select: "_id",
          });
          excludeId = resolvedOrg?._id?.toString();
        } else {
          const resolvedDoc = await resolveDoctorByIdOrSlug(rawExcludeId, orgId, {
            lean: true,
            select: "_id",
          });
          excludeId = resolvedDoc?._id?.toString();
        }
      }

      if (type === "HOSPITAL_DOCTOR" && !orgId) {
        res.status(200).json({ available: false, error: "Please select a parent hospital first" });
        return;
      }

      let slug: string;
      try {
        slug = parseSlug(type, typeof req.query.slug === "string" ? req.query.slug : "");
      } catch (error) {
        res.status(200).json({ available: false, error: (error as Error).message });
        return;
      }

      const inHospital = type === "HOSPITAL_DOCTOR";
      const taken = await isSlugTaken(type, slug, { organizationId: orgId, excludeId });
      res.status(200).json(
        taken
          ? {
              available: false,
              error: inHospital
                ? "This doctor URL slug is already taken in this hospital"
                : "This website URL is already taken. Please choose another.",
            }
          : { available: true, message: inHospital ? "URL slug is available in this hospital" : "Website URL is available" }
      );
    } catch (error) {
      next(error);
    }
  }
);

/**
 * Public: Save or update an onboarding draft
 */
onboardingRouter.post(
  "/draft",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { formType, currentStep, formData, email, phone, name, draftId } = req.body;

      if (!formType || !["ONLY_DOCTOR", "HOSPITAL", "HOSPITAL_DOCTOR"].includes(formType)) {
        res.status(400).json({
          success: false,
          error: "Invalid or missing formType. Must be ONLY_DOCTOR, HOSPITAL, or HOSPITAL_DOCTOR.",
        });
        return;
      }

      const stepNum = typeof currentStep === "number" && currentStep >= 1 ? currentStep : 1;
      const cleanFormData = typeof formData === "object" && formData !== null ? formData : {};
      const cleanEmail = typeof email === "string" && email.trim() ? email.trim().toLowerCase() : null;
      const cleanPhone = typeof phone === "string" && phone.trim() ? phone.trim() : null;
      const cleanName = typeof name === "string" && name.trim() ? name.trim() : null;
      const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30-day retention

      let draft = null;

      // Try finding by draftId if provided and valid ObjectId
      if (draftId && mongoose.isValidObjectId(draftId)) {
        draft = await OnboardingDraft.findById(draftId);
      }

      // If not found and email is provided, try finding by formType + email
      if (!draft && cleanEmail) {
        draft = await OnboardingDraft.findOne({ formType, email: cleanEmail });
      }

      if (draft) {
        draft.currentStep = stepNum;
        draft.formData = cleanFormData;
        if (cleanEmail) draft.email = cleanEmail;
        if (cleanPhone) draft.phone = cleanPhone;
        if (cleanName) draft.name = cleanName;
        draft.expiresAt = expiresAt;
        await draft.save();
      } else {
        draft = await OnboardingDraft.create({
          formType,
          currentStep: stepNum,
          formData: cleanFormData,
          email: cleanEmail,
          phone: cleanPhone,
          name: cleanName,
          expiresAt,
        });
      }

      res.status(200).json({
        success: true,
        message: "Draft saved successfully",
        data: {
          draftId: draft._id,
          currentStep: draft.currentStep,
          updatedAt: draft.updatedAt,
        },
      });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * Public: Retrieve saved onboarding draft
 */
onboardingRouter.get(
  "/draft",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { email, formType, draftId } = req.query;

      let draft = null;

      if (draftId && typeof draftId === "string" && mongoose.isValidObjectId(draftId)) {
        draft = await OnboardingDraft.findById(draftId);
      } else if (email && formType && typeof email === "string" && typeof formType === "string") {
        draft = await OnboardingDraft.findOne({
          formType,
          email: email.trim().toLowerCase(),
        }).sort({ updatedAt: -1 });
      }

      if (!draft) {
        res.status(404).json({
          success: false,
          error: "No saved draft found",
        });
        return;
      }

      res.status(200).json({
        success: true,
        data: {
          draftId: draft._id,
          formType: draft.formType,
          currentStep: draft.currentStep,
          formData: draft.formData,
          email: draft.email,
          phone: draft.phone,
          name: draft.name,
          updatedAt: draft.updatedAt,
        },
      });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * Public: Delete an onboarding draft and purge any unattached uploaded media
 */
onboardingRouter.delete(
  "/draft",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const email = (req.query.email || req.body?.email) as string | undefined;
      const formType = (req.query.formType || req.body?.formType) as string | undefined;
      const draftId = (req.query.draftId || req.body?.draftId) as string | undefined;
      const extraPublicIds = (req.body?.publicIds || []) as string[];

      let draftsToDelete: any[] = [];
      if (draftId && typeof draftId === "string" && mongoose.isValidObjectId(draftId)) {
        const d = await OnboardingDraft.findById(draftId);
        if (d) draftsToDelete.push(d);
      } else if (email && formType && typeof email === "string" && typeof formType === "string") {
        draftsToDelete = await OnboardingDraft.find({
          formType,
          email: email.trim().toLowerCase(),
        });
      }

      // Purge media assets uploaded during this abandoned draft session
      for (const draft of draftsToDelete) {
        await MediaService.deleteDraft(draft);
      }

      // If client supplied any extra public IDs directly, purge those as well
      if (Array.isArray(extraPublicIds) && extraPublicIds.length > 0) {
        for (const pid of extraPublicIds) {
          if (typeof pid === "string" && pid.trim()) {
            await MediaService.deleteDraftAsset(pid.trim()).catch(() => {});
          }
        }
      }

      res.status(200).json({
        success: true,
        message: "Draft and unattached media deleted successfully",
      });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * Form A: Only Doctor Onboarding
 */
onboardingRouter.post(
  "/only-doctor",
  async (req: Request, res: Response, next: NextFunction) => {
    const undo: Array<() => Promise<unknown>> = [];
    try {
      const validated = onlyDoctorOnboardingSchema.parse(req.body);
      await MediaService.assertPhotosFree([validated.doctorPhoto, validated.clinicLogo, ...(validated.clinicPhotos || [])]);

      if (!validated.isDraft) {
        const { onboardingCategories } = await PlatformConfigService.getConfig();
        if (!onboardingCategories.portalEnabled || !onboardingCategories.onlyDoctor) {
          res.status(403).json({
            success: false,
            error: !onboardingCategories.portalEnabled
              ? "This Services is off by admin..."
              : "This service is temporarily disabled from the admin.",
            code: "SERVICE_TEMPORARILY_DISABLED",
          });
          return;
        }
      }

      if (!validated.isDraft) await verifyAdminEmail("ONLY_DOCTOR", validated.adminEmail, validated.otp);

      // Generate or validate slug
      let finalSlug = parseSlug("ONLY_DOCTOR", validated.customSlug || doctorSlugFromName(validated.doctorName));
      if (await isSlugTaken("ONLY_DOCTOR", finalSlug)) {
        if (validated.customSlug) {
          res.status(409).json({
            success: false,
            error: "The chosen website URL slug is already taken. Please choose another.",
            code: "SLUG_ALREADY_EXISTS",
          });
          return;
        }
        finalSlug = `${finalSlug.slice(0, 50)}-${crypto.randomInt(1000, 10000)}`;
      }

      const platformCfg = await PlatformConfigService.getConfig();
      const defControls = platformCfg.defaultWebsiteControls;

      // Create Doctor Record (autonomous clinician)
      const doctor = await Doctor.create({
        doctorName: validated.doctorName,
        gender: validated.gender,
        degree: validated.degree,
        specialization: validated.specialization,
        yearsOfExperience: validated.yearsOfExperience,
        whatsApp: validated.whatsApp,
        email: validated.email,
        consultationHours: JSON.stringify(validated.consultationHours),
        weeklyOff: validated.weeklyOff.join(", "),
        appointmentRequired: validated.appointmentRequired,
        doctorPhoto: validated.doctorPhoto,
        clinicName: validated.clinicName,
        address: validated.address,
        clinicLogo: validated.clinicLogo,
        clinicPhotos: validated.clinicPhotos,
        newCaseFee: validated.newCaseFee,
        oldCaseFee: validated.oldCaseFee,
        slug: finalSlug,
        status: validated.isDraft ? "INACTIVE" : "ACTIVE",
        organizationId: null, // Autonomous
        isWebsiteChatbotEnabled: defControls.isWebsiteChatbotEnabled,
        isAdminChatbotEnabled: defControls.isAdminChatbotEnabled,
        isFormBookingEnabled: defControls.isFormBookingEnabled,
        isChatbotBookingEnabled: defControls.isChatbotBookingEnabled,
        isAppointmentTrackingBoxEnabled: defControls.isAppointmentTrackingBoxEnabled,
        isChatbotTrackingEnabled: defControls.isChatbotTrackingEnabled,
        isAiRegenerateEnabled: defControls.isAiRegenerateEnabled,
      });

      undo.push(() => Doctor.deleteOne({ _id: doctor._id }));

      // Create Associated Website Record
      const website = await Website.create({
        websiteType: WebsiteType.ONLY_DOCTOR,
        ownerType: "DOCTOR",
        ownerId: doctor._id,
        doctorId: doctor._id,
        slug: finalSlug,
        templateId: validated.selectedTheme,
        publishStatus: validated.isDraft ? "DRAFT" : "PUBLISHED",
        seoMetadata: {
          title: `Dr. ${doctor.doctorName} — ${doctor.specialization}`,
          description: `Consult Dr. ${doctor.doctorName} (${doctor.degree}), specialist in ${doctor.specialization} at ${validated.clinicName}.`,
        },
      });

      undo.push(() => Website.deleteOne({ _id: website._id }));
      doctor.websiteId = website._id;
      await doctor.save();

      // Create the login of this website
      let userRecord: any;

      if (!validated.isDraft && validated.password) {
        userRecord = await createAdminLogin("ONLY_DOCTOR", {
          name: validated.doctorName,
          email: validated.adminEmail,
          password: validated.password,
          doctorProfileId: doctor._id,
        });
        undo.push(() => User.deleteOne({ _id: userRecord._id }));

        if (userRecord) {
          doctor.userId = userRecord._id;
          await doctor.save();
        }

        // Security: Do NOT issue an automatic session token on public website creation.
        // The doctor must authenticate with their email and password on their first admin login.
        const isProd = process.env.NODE_ENV === "production";
        res.clearCookie("doczeno_session", {
          httpOnly: true,
          secure: isProd,
          sameSite: isProd ? "none" : "lax",
        });
      }

      // Mark uploaded media assets as attached permanently
      const doctorAssets = [
        doctor.doctorPhoto,
        doctor.clinicLogo,
        ...(doctor.clinicPhotos || []),
      ];
      await MediaService.markMediaAsAttached(doctorAssets, doctor._id, "DOCTOR");

      if (!validated.isDraft) {
        await OnboardingDraft.deleteMany({ formType: "ONLY_DOCTOR", email: cleanEmail(validated.adminEmail) }).catch(() => {});
      }

      const { platformDomain } = await PlatformConfigService.getConfig();
      const publicUrl = `${platformDomain}/${finalSlug}`;

      res.status(201).json({
        success: true,
        message: validated.isDraft
          ? "Only doctor profile saved as draft"
          : "Only doctor website published successfully",
        publicUrl,
        data: {
          doctor,
          website,
          user: userRecord
            ? {
                id: userRecord._id,
                email: userRecord.email,
                role: userRecord.role,
              }
            : undefined,
          token: undefined,
          publicUrl,
        },
      });
    } catch (error) {
      await rollBack(undo);
      next(error);
    }
  }
);

/**
 * Form B: Hospital / Clinic Organization Onboarding
 */
onboardingRouter.post(
  "/hospital",
  async (req: Request, res: Response, next: NextFunction) => {
    const undo: Array<() => Promise<unknown>> = [];
    try {
      const validated = hospitalOnboardingSchema.parse(req.body);
      await MediaService.assertPhotosFree([validated.logo, validated.buildingPhoto, ...(validated.galleryPhotos || [])]);

      if (!validated.isDraft) {
        const { onboardingCategories } = await PlatformConfigService.getConfig();
        if (!onboardingCategories.portalEnabled || !onboardingCategories.hospital) {
          res.status(403).json({
            success: false,
            error: !onboardingCategories.portalEnabled
              ? "This Services is off by admin..."
              : "This service is temporarily disabled from the admin.",
            code: "SERVICE_TEMPORARILY_DISABLED",
          });
          return;
        }
      }

      if (!validated.isDraft) await verifyAdminEmail("HOSPITAL", validated.adminEmail, validated.otp);

      const slug = parseSlug("HOSPITAL", validated.slug);
      if (await isSlugTaken("HOSPITAL", slug)) {
        res.status(409).json({
          success: false,
          error: "This website URL slug is already taken. Please choose another.",
          code: "SLUG_ALREADY_EXISTS",
        });
        return;
      }

      // Generate AI About narrative based on specialties if not supplied
      let finalAbout = validated.about?.trim();
      if (!finalAbout) {
        const specs =
          validated.specialties && validated.specialties.length > 0
            ? validated.specialties.join(", ")
            : "general medicine and clinical healthcare services";

        try {
          const aiAbout = await geminiService.generateHospitalAbout({
            hospitalName: validated.hospitalName,
            type: validated.type,
            specialties: validated.specialties,
            city: validated.address?.city,
          });
          if (aiAbout && aiAbout.trim().length >= 20) {
            finalAbout = aiAbout.trim();
          }
        } catch (aiErr) {
          console.warn("[Onboarding] AI About generation warning:", aiErr);
        }

        if (!finalAbout) {
          finalAbout = `${validated.hospitalName} is a leading ${validated.type === "CLINIC" ? "healthcare clinic" : "multispecialty hospital"} committed to delivering patient-centric medical excellence and advanced clinical care. With dedicated medical departments specializing in ${specs}, our facility provides modern diagnostic facilities, compassionate healthcare, and experienced clinicians to ensure high-quality care for our community.`;
        }
      }

      const platformCfg = await PlatformConfigService.getConfig();
      const defControls = platformCfg.defaultWebsiteControls;

      // Create Hospital Organization
      const organization = await Organization.create({
        name: validated.hospitalName,
        type: validated.type,
        slug,
        specialties: validated.specialties || [],
        about: finalAbout,
        phone: validated.phone,
        whatsApp: validated.whatsApp,
        email: validated.email,
        address: validated.address,
        workingHours: JSON.stringify(validated.workingHours),
        weeklyOff: validated.weeklyOff.join(", "),
        appointmentRequired: validated.appointmentRequired,
        logo: validated.logo,
        buildingPhoto: validated.buildingPhoto,
        galleryPhotos: validated.galleryPhotos,
        selectedTheme: validated.selectedTheme,
        browserTabTitle: `${validated.hospitalName} — Healthcare & Clinics`,
        status: validated.isDraft ? "INACTIVE" : "ACTIVE",
        isWebsiteChatbotEnabled: defControls.isWebsiteChatbotEnabled,
        isAdminChatbotEnabled: defControls.isAdminChatbotEnabled,
        isFormBookingEnabled: defControls.isFormBookingEnabled,
        isChatbotBookingEnabled: defControls.isChatbotBookingEnabled,
        isAppointmentTrackingBoxEnabled: defControls.isAppointmentTrackingBoxEnabled,
        isChatbotTrackingEnabled: defControls.isChatbotTrackingEnabled,
        isAiRegenerateEnabled: defControls.isAiRegenerateEnabled,
      });

      undo.push(() => Organization.deleteOne({ _id: organization._id }));

      // Create the hospital's login. A draft has no verified email yet, so it gets none.
      let adminUser: any;
      const password = validated.password || validated.adminPassword;
      if (!validated.isDraft && password) {
        adminUser = await createAdminLogin("HOSPITAL", {
          name: validated.adminName,
          email: validated.adminEmail,
          password,
          organizationId: organization._id,
        });
        undo.push(() => User.deleteOne({ _id: adminUser._id }));
      }

      // Create Hospital Website
      const website = await Website.create({
        websiteType: WebsiteType.HOSPITAL_CLINIC,
        ownerType: "ORGANIZATION",
        ownerId: organization._id,
        organizationId: organization._id,
        slug,
        templateId: validated.selectedTheme,
        publishStatus: validated.isDraft ? "DRAFT" : "PUBLISHED",
        seoMetadata: {
          title: organization.name,
          description: organization.about,
        },
      });

      // Mark uploaded hospital assets as attached permanently
      const hospitalAssets = [
        organization.logo,
        organization.buildingPhoto,
        ...(organization.galleryPhotos || []),
      ];
      await MediaService.markMediaAsAttached(hospitalAssets, organization._id, "ORGANIZATION");

      // Security: Do NOT issue an automatic session token on public website creation.
      // The hospital admin must authenticate with email & password on first login.
      const isProd = process.env.NODE_ENV === "production";
      res.clearCookie("doczeno_session", {
        httpOnly: true,
        secure: isProd,
        sameSite: isProd ? "none" : "lax",
      });

      if (!validated.isDraft) {
        await OnboardingDraft.deleteMany({ formType: "HOSPITAL", email: cleanEmail(validated.adminEmail) }).catch(() => {});
      }

      const { platformDomain } = await PlatformConfigService.getConfig();
      const publicUrl = `${platformDomain}/${organization.slug}`;

      res.status(201).json({
        success: true,
        message: validated.isDraft
          ? "Hospital profile saved as draft"
          : "Hospital website created successfully",
        publicUrl,
        data: {
          organization,
          website,
          adminUser: adminUser
            ? {
                id: adminUser._id,
                email: adminUser.email,
                role: adminUser.role,
              }
            : undefined,
          token: undefined,
          publicUrl,
        },
      });
    } catch (error) {
      await rollBack(undo);
      next(error);
    }
  }
);

/**
 * Form C: Hospital Doctor Onboarding (Affiliated Clinician)
 */
onboardingRouter.post(
  "/hospital-doctor",
  async (req: Request, res: Response, next: NextFunction) => {
    const undo: Array<() => Promise<unknown>> = [];
    try {
      const validated = hospitalDoctorOnboardingSchema.parse(req.body);
      await MediaService.assertPhotosFree([validated.doctorPhoto]);

      const isAdminActor = Boolean(
        req.user &&
          (req.user.role === UserRole.HOSPITAL_ADMIN || req.user.role === UserRole.SUPERADMIN)
      );
      if (!validated.isDraft && !isAdminActor) {
        const { onboardingCategories } = await PlatformConfigService.getConfig();
        if (!onboardingCategories.portalEnabled || !onboardingCategories.hospitalDoctor) {
          res.status(403).json({
            success: false,
            error: !onboardingCategories.portalEnabled
              ? "This Services is off by admin..."
              : "This service is temporarily disabled from the admin.",
            code: "SERVICE_TEMPORARILY_DISABLED",
          });
          return;
        }
      }

      if (!validated.isDraft) {
        // A signed-in hospital admin or superadmin vouches for the doctor; everyone else proves the admin email.
        if (isAdminActor) await assertAdminEmailFree("HOSPITAL_DOCTOR", validated.adminEmail);
        else await verifyAdminEmail("HOSPITAL_DOCTOR", validated.adminEmail, validated.otp);
      }

      // 1. Re-verify organization exists and is active
      const parentHospital = await Organization.findById(validated.organizationId);
      if (!parentHospital || parentHospital.status !== "ACTIVE") {
        res.status(400).json({
          success: false,
          error: "Selected hospital organization is invalid or inactive",
          code: "INVALID_ORGANIZATION_ID",
        });
        return;
      }

      if (!validated.isDraft && !isAdminActor && parentHospital.isVisibleInDoctorOnboarding === false) {
        res.status(403).json({
          success: false,
          error: "This hospital/clinic is currently hidden from public doctor registration. Please contact the administrator.",
          code: "HOSPITAL_HIDDEN_FROM_ONBOARDING",
        });
        return;
      }

      // 1b. Enforce doctor specialization belongs to parent hospital's registered departments
      if (
        Array.isArray(parentHospital.specialties) &&
        parentHospital.specialties.length > 0 &&
        !parentHospital.specialties.includes(validated.specialization)
      ) {
        res.status(400).json({
          success: false,
          error: `Selected specialization '${validated.specialization}' is not offered by ${parentHospital.name}. Please select an offered department.`,
          code: "INVALID_SPECIALIZATION_FOR_HOSPITAL",
        });
        return;
      }

      // 1c. Enforce doctor consultation hours cannot be scheduled on days when parent hospital is closed (weekly off)
      const hospitalOffDays = new Set<string>();
      if (parentHospital.weeklyOff) {
        parentHospital.weeklyOff
          .split(",")
          .map((d: string) => d.trim().toLowerCase())
          .filter(Boolean)
          .forEach((d: string) => hospitalOffDays.add(d));
      }
      if (parentHospital.workingHours) {
        try {
          const parsed = JSON.parse(parentHospital.workingHours);
          if (Array.isArray(parsed)) {
            parsed.forEach((s: any) => {
              if (s.isClosed && s.day) {
                hospitalOffDays.add(String(s.day).trim().toLowerCase());
              }
            });
          }
        } catch {}
      }

      if (hospitalOffDays.size > 0 && Array.isArray(validated.consultationHours)) {
        for (const sched of validated.consultationHours) {
          if (!sched.isClosed && sched.day && hospitalOffDays.has(sched.day.trim().toLowerCase())) {
            res.status(400).json({
              success: false,
              error: `Doctor cannot set consultation hours on ${sched.day} because ${parentHospital.name} is closed on this day (Hospital Weekly Off).`,
              code: "HOSPITAL_CLOSED_ON_SELECTED_DAY",
            });
            return;
          }
        }
      }

      // 2. Cross-tenant check: If created by an authenticated Hospital Admin, ensure match
      if (req.user && req.user.role === UserRole.HOSPITAL_ADMIN) {
        if (!req.user.organizationId || req.user.organizationId !== validated.organizationId) {
          res.status(403).json({
            success: false,
            error: "Forbidden: You cannot register a doctor to a different hospital",
            code: "CROSS_TENANT_ORGANIZATION_ASSIGNMENT",
          });
          return;
        }
      }

      // 3. Generate child slug: <hospital-slug>/<doctor-slug>
      let finalDocSlug = parseSlug("HOSPITAL_DOCTOR", validated.customSlug || doctorSlugFromName(validated.doctorName));
      if (await isSlugTaken("HOSPITAL_DOCTOR", finalDocSlug, { organizationId: parentHospital._id })) {
        if (validated.customSlug) {
          res.status(409).json({
            success: false,
            error: "This doctor URL slug is already taken in this hospital. Please choose another.",
            code: "SLUG_ALREADY_EXISTS",
          });
          return;
        }
        finalDocSlug = `${finalDocSlug.slice(0, 50)}-${crypto.randomInt(1000, 10000)}`;
      }
      const childWebSlug = await childWebsiteSlug(parentHospital.slug, finalDocSlug);

      const isCreatedByHospitalAdmin = Boolean(
        req.user &&
          req.user.role === UserRole.HOSPITAL_ADMIN &&
          req.user.organizationId === validated.organizationId
      );
      const requiresApproval = !validated.isDraft && !isCreatedByHospitalAdmin;
      const tempSlug = requiresApproval ? await generateUniqueTempSlug() : undefined;

      const platformCfg = await PlatformConfigService.getConfig();
      const defControls = platformCfg.defaultWebsiteControls;

      // 4. Create child Doctor record WITHOUT duplicating hospital address, logo, gallery, or theme
      const doctor = await Doctor.create({
        doctorName: validated.doctorName,
        gender: validated.gender,
        degree: validated.degree,
        specialization: validated.specialization,
        yearsOfExperience: validated.yearsOfExperience,
        whatsApp: validated.whatsApp,
        email: validated.email,
        consultationHours: JSON.stringify(validated.consultationHours),
        weeklyOff: validated.weeklyOff.join(", "),
        appointmentRequired: validated.appointmentRequired,
        doctorPhoto: validated.doctorPhoto,
        newCaseFee: validated.newCaseFee,
        oldCaseFee: validated.oldCaseFee,
        organizationId: parentHospital._id, // Child relation
        slug: finalDocSlug,
        tempSlug,
        approvalStatus: requiresApproval ? "PENDING" : "APPROVED",
        approvedAt: requiresApproval ? undefined : new Date(),
        status: validated.isDraft || requiresApproval ? "INACTIVE" : "ACTIVE",
        isWebsiteChatbotEnabled:
          parentHospital.isWebsiteChatbotEnabled === false ? false : defControls.isWebsiteChatbotEnabled,
        isAdminChatbotEnabled:
          parentHospital.isAdminChatbotEnabled === false ? false : defControls.isAdminChatbotEnabled,
        isFormBookingEnabled:
          parentHospital.isFormBookingEnabled === false ? false : defControls.isFormBookingEnabled,
        isChatbotBookingEnabled:
          parentHospital.isChatbotBookingEnabled === false ? false : defControls.isChatbotBookingEnabled,
        isAppointmentTrackingBoxEnabled:
          parentHospital.isAppointmentTrackingBoxEnabled === false
            ? false
            : defControls.isAppointmentTrackingBoxEnabled,
        isChatbotTrackingEnabled:
          parentHospital.isChatbotTrackingEnabled === false ? false : defControls.isChatbotTrackingEnabled,
        isAiRegenerateEnabled:
          parentHospital.isAiRegenerateEnabled === true ? true : defControls.isAiRegenerateEnabled,
      });

      undo.push(() => Doctor.deleteOne({ _id: doctor._id }));

      // 5. Create Child Website Entity
      const website = await Website.create({
        websiteType: WebsiteType.HOSPITAL_DOCTOR,
        ownerType: "DOCTOR",
        ownerId: doctor._id,
        doctorId: doctor._id,
        organizationId: parentHospital._id,
        slug: childWebSlug,
        templateId: parentHospital.selectedTheme, // Inherited theme
        publishStatus: validated.isDraft ? "DRAFT" : requiresApproval ? "REVIEW" : "PUBLISHED",
        seoMetadata: {
          title: `Dr. ${doctor.doctorName} — ${parentHospital.name}`,
          description: `Consult Dr. ${doctor.doctorName} (${doctor.specialization}) at ${parentHospital.name}, ${parentHospital.address.city}.`,
        },
      });

      undo.push(() => Website.deleteOne({ _id: website._id }));
      doctor.websiteId = website._id;
      await doctor.save();

      // Create the login of this doctor
      let docUserRecord: any;

      if (!validated.isDraft && validated.password) {
        docUserRecord = await createAdminLogin("HOSPITAL_DOCTOR", {
          name: validated.doctorName,
          email: validated.adminEmail,
          password: validated.password,
          organizationId: parentHospital._id,
          doctorProfileId: doctor._id,
        });
        undo.push(() => User.deleteOne({ _id: docUserRecord._id }));

        if (docUserRecord) {
          doctor.userId = docUserRecord._id;
          await doctor.save();
        }

        // Security: Do NOT issue an automatic session token on public website creation.
        // The doctor must authenticate with email & password on first login.
        const isProd = process.env.NODE_ENV === "production";
        res.clearCookie("doczeno_session", {
          httpOnly: true,
          secure: isProd,
          sameSite: isProd ? "none" : "lax",
        });
      }

      // Mark uploaded doctor photo as attached permanently
      await MediaService.markMediaAsAttached([doctor.doctorPhoto], doctor._id, "DOCTOR");

      if (!validated.isDraft) {
        await OnboardingDraft.deleteMany({ formType: "HOSPITAL_DOCTOR", email: cleanEmail(validated.adminEmail) }).catch(() => {});
      }

      const { platformDomain } = await PlatformConfigService.getConfig();
      const publicUrl = requiresApproval ? "" : `${platformDomain}/${parentHospital.slug}/${finalDocSlug}`;

      // Never expose tempSlug in the public onboarding response
      const safeDoctorResponse = doctor.toObject();
      delete (safeDoctorResponse as any).tempSlug;

      res.status(201).json({
        success: true,
        pendingApproval: requiresApproval,
        message: validated.isDraft
          ? "Hospital doctor profile saved as draft"
          : requiresApproval
          ? "Your request is sent to the admin for approval, kindly wait some time."
          : "Hospital doctor profile published successfully",
        publicUrl,
        data: {
          doctor: safeDoctorResponse,
          website,
          pendingApproval: requiresApproval,
          requestedSlug: finalDocSlug,
          user: docUserRecord
            ? {
                id: docUserRecord._id,
                email: docUserRecord.email,
                role: docUserRecord.role,
              }
            : undefined,
          token: undefined,
          publicUrl,
        },
      });
    } catch (error) {
      await rollBack(undo);
      next(error);
    }
  }
);
