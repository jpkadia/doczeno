import mongoose from "mongoose";
import { Doctor, Organization } from "@/models";
import { normalizeTenantSlugs } from "./slug";

/**
 * Safely resolves an Organization document by Mongo ObjectId or public slug.
 * Never throws a Mongoose CastError when a slug string is passed instead of an ObjectId.
 */
export async function resolveOrganizationByIdOrSlug(
  idOrSlug: string | mongoose.Types.ObjectId | null | undefined,
  options?: { lean?: boolean; select?: string }
): Promise<any | null> {
  if (!idOrSlug) return null;

  if (idOrSlug instanceof mongoose.Types.ObjectId || mongoose.Types.ObjectId.isValid(String(idOrSlug))) {
    const q = Organization.findById(String(idOrSlug));
    if (options?.select) q.select(options.select);
    const orgById = options?.lean ? await q.lean() : await q.exec();
    if (orgById) return orgById;
  }

  const { slug: cleanSlug } = normalizeTenantSlugs(String(idOrSlug));
  if (!cleanSlug) return null;

  const q = Organization.findOne({ slug: cleanSlug });
  if (options?.select) q.select(options.select);
  return options?.lean ? await q.lean() : await q.exec();
}

/**
 * Safely resolves a Doctor document by Mongo ObjectId, doctor slug, or combined "orgSlug/doctorSlug".
 * When `organizationIdOrSlug` is provided, enforces or narrows scope to that parent organization.
 * Never throws a Mongoose CastError on slug strings.
 */
export async function resolveDoctorByIdOrSlug(
  idOrSlug: string | mongoose.Types.ObjectId | null | undefined,
  organizationIdOrSlug?: string | mongoose.Types.ObjectId | null,
  options?: { lean?: boolean; select?: string }
): Promise<any | null> {
  if (!idOrSlug) return null;

  const raw = String(idOrSlug).trim();
  if (!raw) return null;

  let resolvedOrgId: string | null = null;
  if (organizationIdOrSlug) {
    if (
      organizationIdOrSlug instanceof mongoose.Types.ObjectId ||
      mongoose.Types.ObjectId.isValid(String(organizationIdOrSlug))
    ) {
      resolvedOrgId = String(organizationIdOrSlug);
    } else {
      const parentOrg = await resolveOrganizationByIdOrSlug(String(organizationIdOrSlug), {
        lean: true,
        select: "_id",
      });
      if (!parentOrg) return null;
      resolvedOrgId = parentOrg._id.toString();
    }
  }

  if (idOrSlug instanceof mongoose.Types.ObjectId || mongoose.Types.ObjectId.isValid(raw)) {
    const query: Record<string, any> = { _id: raw };
    if (resolvedOrgId) {
      query.organizationId = resolvedOrgId;
    }
    const q = Doctor.findOne(query);
    if (options?.select) q.select(options.select);
    const docById = options?.lean ? await q.lean() : await q.exec();
    if (docById) return docById;
  }

  // Handle combined "orgSlug/doctorSlug" or standalone slug
  if (raw.includes("/")) {
    const { slug: orgSlug, doctorSlug } = normalizeTenantSlugs(raw);
    if (orgSlug && doctorSlug) {
      const parentOrg = await Organization.findOne({ slug: orgSlug }).select("_id").lean();
      if (!parentOrg) return null;
      if (resolvedOrgId && parentOrg._id.toString() !== resolvedOrgId) return null;

      const q = Doctor.findOne({ organizationId: parentOrg._id, slug: doctorSlug });
      if (options?.select) q.select(options.select);
      return options?.lean ? await q.lean() : await q.exec();
    }
  }

  const cleanSlug = raw.toLowerCase();
  if (resolvedOrgId) {
    const q = Doctor.findOne({ organizationId: resolvedOrgId, slug: cleanSlug });
    if (options?.select) q.select(options.select);
    return options?.lean ? await q.lean() : await q.exec();
  }

  // Prefer independent doctor on ambiguous single slug, then fall back to any matching slug
  const soloQ = Doctor.findOne({
    slug: cleanSlug,
    $or: [{ organizationId: null }, { organizationId: { $exists: false } }],
  });
  if (options?.select) soloQ.select(options.select);
  const soloDoc = options?.lean ? await soloQ.lean() : await soloQ.exec();
  if (soloDoc) return soloDoc;

  const fallbackQ = Doctor.findOne({ slug: cleanSlug });
  if (options?.select) fallbackQ.select(options.select);
  return options?.lean ? await fallbackQ.lean() : await fallbackQ.exec();
}
