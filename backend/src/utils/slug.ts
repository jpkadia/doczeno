/**
 * Normalizes public tenant & hospital-doctor slug pairs.
 * Handles cases where `slug` or `doctorSlug` accidentally contains a combined `"orgSlug/doctorSlug"` path.
 */
export function normalizeTenantSlugs(
  rawSlug: string,
  rawDoctorSlug?: string
): { slug: string; doctorSlug?: string } {
  let cleanSlug = (rawSlug || "").trim().toLowerCase();
  let cleanDocSlug = rawDoctorSlug ? String(rawDoctorSlug).trim().toLowerCase() : undefined;

  if (cleanSlug.includes("/")) {
    const parts = cleanSlug.split("/").filter(Boolean);
    cleanSlug = parts[0] || cleanSlug;
    if (!cleanDocSlug && parts[1]) {
      cleanDocSlug = parts[1];
    }
  }

  if (cleanDocSlug && cleanDocSlug.includes("/")) {
    const docParts = cleanDocSlug.split("/").filter(Boolean);
    if (docParts.length >= 2) {
      cleanDocSlug = docParts[docParts.length - 1];
    }
  }

  return {
    slug: cleanSlug,
    doctorSlug: cleanDocSlug || undefined,
  };
}
