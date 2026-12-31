import mongoose from "mongoose";
import {
  AIContent, AdminSession, Appointment, ChatbotConversation, ChatbotKnowledge, Department, Doctor, GeminiApiLog,
  OnboardingDraft, Organization, PlatformConfig, Review, Service, SlotCounter, User, Website,
} from "@/models";
import { AppointmentHold } from "@/models/AppointmentHold";
import { changed } from "./appointment-events";
import { UserRole } from "@/types";
import { CustomDomainService } from "./custom-domain.service";
import { MediaService } from "./media.service";

type Id = mongoose.Types.ObjectId;
const DRAFT_OF: Record<string, string> = {
  [UserRole.ONLY_DOCTOR]: "ONLY_DOCTOR",
  [UserRole.HOSPITAL_ADMIN]: "HOSPITAL",
  [UserRole.HOSPITAL_DOCTOR]: "HOSPITAL_DOCTOR",
};

/**
 * Permanently deletes websites with everything that belongs to them: logins, sessions, chats, appointments,
 * reviews, AI data, drafts and photos. Every "delete website" action must use this, so that nothing of an old
 * website is left for a new one. The audit log keeps only its own 30-day record of who did what.
 */
async function deleteTenant(doctors: any[], organization: any | null): Promise<void> {
  const doctorIds: Id[] = doctors.map((d) => d._id);
  const orgId: Id | null = organization?._id ?? null;
  const owner = [{ doctorId: { $in: doctorIds } }, ...(orgId ? [{ organizationId: orgId }] : [])];

  // 1. Close the website first, so nothing new arrives while it is being deleted.
  await Doctor.updateMany({ _id: { $in: doctorIds } }, { $set: { status: "INACTIVE" } });
  if (orgId) await Organization.updateOne({ _id: orgId }, { $set: { status: "INACTIVE" } });

  // 2. Logins. An account that already belongs to another website is not this website's account.
  const candidates = await User.find({
    role: { $ne: UserRole.SUPERADMIN },
    $or: [
      { doctorProfileId: { $in: doctorIds } },
      { _id: { $in: doctors.map((d) => d.userId).filter(Boolean) } },
      ...(orgId ? [{ organizationId: orgId }] : []),
    ],
  }).select("_id email role doctorProfileId organizationId").lean();
  const linked = candidates.map((u) => u.doctorProfileId).filter(Boolean);
  const elsewhere = new Set((await Doctor.find({ _id: { $in: linked, $nin: doctorIds } } as any).distinct("_id")).map(String));
  const users = candidates.filter((u) => !elsewhere.has(String(u.doctorProfileId)));
  const userIds = users.map((u) => u._id);
  await AdminSession.deleteMany({ $or: [{ userId: { $in: userIds } }, ...owner] });
  await User.deleteMany({ _id: { $in: userIds } });

  // 3. Websites, after releasing their custom domains.
  const sites = { $or: [...owner, { ownerId: { $in: [...doctorIds, ...userIds, ...(orgId ? [orgId] : [])] } }] };
  for (const site of await Website.find({ ...sites, customDomain: { $exists: true, $nin: [null, ""] } })) {
    await CustomDomainService.removeCustomDomain(site).catch(() => {});
  }
  await Website.deleteMany(sites);

  // 4. Everything patients, admins and the AI stored for them.
  const scopes = [{ "scope.doctorId": { $in: doctorIds.map(String) } }, ...(orgId ? [{ "scope.organizationId": String(orgId) }] : [])];
  await Promise.all([
    Appointment.deleteMany({ $or: owner }),
    Review.deleteMany({ $or: owner }),
    ChatbotConversation.deleteMany({ $or: [...owner, ...scopes, { userId: { $in: userIds } }] }),
    ChatbotKnowledge.deleteMany({ $or: owner }),
    AIContent.deleteMany({ $or: [...owner, { targetId: { $in: [...doctorIds, ...(orgId ? [orgId] : [])] } }] }),
    Service.deleteMany({ $or: owner }),
    SlotCounter.deleteMany({ $or: owner }),
    AppointmentHold.deleteMany({ doctorId: { $in: doctorIds } }),
    ...(orgId ? [Department.deleteMany({ organizationId: orgId })] : []),
    // Platform-wide Gemini usage totals stay correct, without a link to the deleted website.
    GeminiApiLog.updateMany({ $or: [...owner, { userId: { $in: userIds } }] }, { $set: { doctorId: null, organizationId: null, userId: null }, $unset: { metadata: 1 } }),
  ]);

  // 5. Photos: the ones in use, every other upload of these owners, and those of unfinished forms.
  const photos = [
    ...doctors.flatMap((d) => [d.doctorPhoto, d.clinicLogo, ...(d.clinicPhotos || [])]),
    ...(organization ? [organization.logo, organization.buildingPhoto, ...(organization.galleryPhotos || [])] : []),
  ].map((p) => p?.publicId).filter(Boolean);
  await MediaService.purgeAllTenantMedia([...doctorIds, ...userIds, ...(orgId ? [orgId] : [])], photos);

  // 6. The records themselves go last: if anything above fails, the same delete can be repeated.
  await Doctor.deleteMany({ _id: { $in: doctorIds } });
  if (orgId) await Organization.deleteOne({ _id: orgId });

  for (const user of users) {
    for (const draft of await OnboardingDraft.find({ formType: DRAFT_OF[user.role], email: user.email } as any)) {
      await MediaService.deleteDraft(draft);
    }
  }
  await PlatformConfig.findOneAndUpdate({}, { $inc: { deletedDoctorsCount: doctors.length || 1 } }, { upsert: true }).catch(() => {});
  for (const id of doctorIds) changed(id, orgId);
  if (orgId) changed("", orgId);
}

export const deleteDoctorWebsites = (doctors: any[]): Promise<void> => deleteTenant(doctors, null);

export async function deleteHospitalWebsite(organization: any): Promise<void> {
  await deleteTenant(await Doctor.find({ organizationId: organization._id }), organization);
}
