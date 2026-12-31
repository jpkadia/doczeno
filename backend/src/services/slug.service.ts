import crypto from "crypto";
import { Doctor, Organization, Website } from "@/models";
import { RESERVED_SLUGS } from "@/constants/healthcare";
import { AppError } from "@/utils/api-error";

export type SlugOwner = "ONLY_DOCTOR" | "HOSPITAL" | "HOSPITAL_DOCTOR";
const DOCTOR_PREFIX = /^dr(?:-|$)/;
const trimSlug = (raw: string) => raw.trim().toLowerCase().replace(/^-+|-+$/g, "");

/** Every doctor link starts with "dr-". Returns "" when nothing follows it. */
export function toDoctorSlug(raw: string): string {
  const name = trimSlug(raw).replace(DOCTOR_PREFIX, "");
  return name ? "dr-" + name : "";
}

/** The link a doctor gets when they did not choose one. */
export function doctorSlugFromName(name: string): string {
  return toDoctorSlug(name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 50)) || "dr-doctor";
}

/** Returns the link as it will be stored, or throws with a message that can be shown to the user. */
export function parseSlug(owner: SlugOwner, raw: string): string {
  const slug = owner === "HOSPITAL" ? trimSlug(raw) : toDoctorSlug(raw);
  if (slug.length < 2 || slug.length > 60 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    throw new AppError("Website link must be 2–60 lowercase letters, numbers, or single hyphens.", 400, "INVALID_SLUG");
  }
  if (owner === "HOSPITAL" && DOCTOR_PREFIX.test(slug)) {
    throw new AppError("A hospital or clinic link cannot start with \"dr-\". It is kept for doctors.", 400, "INVALID_SLUG");
  }
  if ((RESERVED_SLUGS as readonly string[]).includes(slug)) {
    throw new AppError("This website link is reserved. Please choose another link.", 400, "RESERVED_SLUG");
  }
  return slug;
}

/** Hospital doctors are unique inside their hospital; hospitals and individual doctors share the main address. */
export async function isSlugTaken(owner: SlugOwner, slug: string, ids: { organizationId?: unknown; excludeId?: unknown } = {}): Promise<boolean> {
  const other = ids.excludeId ? { _id: { $ne: ids.excludeId } } : {};
  if (owner === "HOSPITAL_DOCTOR") {
    return Boolean(await Doctor.exists({ organizationId: ids.organizationId, $or: [{ slug }, { tempSlug: slug }], ...other } as any));
  }
  const ownSite = !ids.excludeId ? {} : owner === "HOSPITAL" ? { organizationId: { $ne: ids.excludeId } } : { doctorId: { $ne: ids.excludeId } };
  const found = await Promise.all([
    Organization.exists({ slug, ...(owner === "HOSPITAL" ? other : {}) } as any),
    Doctor.exists({ organizationId: null, slug, ...(owner === "ONLY_DOCTOR" ? other : {}) } as any),
    Website.exists({ slug, ...ownSite } as any),
  ]);
  return found.some(Boolean);
}

/** Internal website key of a hospital doctor. "a" + "b-c" and "a-b" + "c" would otherwise be the same key. */
export async function childWebsiteSlug(hospitalSlug: string, doctorSlug: string, doctorId?: unknown): Promise<string> {
  const slug = hospitalSlug + "-" + doctorSlug;
  const used = await Website.exists({ slug, ...(doctorId ? { doctorId: { $ne: doctorId } } : {}) } as any);
  return used ? slug + "-" + crypto.randomBytes(3).toString("hex") : slug;
}

/** Checks a requested change. Returns the new link, or null when the doctor already has it. */
export async function checkDoctorSlugChange(doctor: any, raw: unknown): Promise<string | null> {
  if (typeof raw !== "string" || !raw.trim() || trimSlug(raw) === doctor.slug) return null;
  const owner: SlugOwner = doctor.organizationId ? "HOSPITAL_DOCTOR" : "ONLY_DOCTOR";
  const slug = parseSlug(owner, raw);
  if (slug === doctor.slug) return null;
  if (await isSlugTaken(owner, slug, { organizationId: doctor.organizationId, excludeId: doctor._id })) {
    throw new AppError(
      doctor.organizationId ? "This doctor website link is already used in this hospital." : "This website link is already taken. Please choose another link.",
      409, "SLUG_TAKEN"
    );
  }
  return slug;
}

/** Saves a checked link on the doctor and on the doctor's website, or on neither. */
export async function saveDoctorSlug(doctor: any, slug: string): Promise<void> {
  const previous = doctor.slug;
  const parent = doctor.organizationId ? await Organization.findById(doctor.organizationId).select("slug").lean() : null;
  await Doctor.updateOne({ _id: doctor._id }, { $set: { slug } });
  try {
    await Website.updateMany({ doctorId: doctor._id }, { $set: { slug: parent ? await childWebsiteSlug(parent.slug, slug, doctor._id) : slug } });
  } catch (error) {
    await Doctor.updateOne({ _id: doctor._id }, { $set: { slug: previous } });
    throw error;
  }
}
