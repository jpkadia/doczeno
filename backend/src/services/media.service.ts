import crypto from "crypto";
import path from "path";
import fs from "fs";
import mongoose from "mongoose";
import { Media, IMedia, Doctor, OnboardingDraft, Organization, Website } from "@/models";
import { getEnv } from "@/config/env";
import { MediaAsset, AuthUserPayload } from "@/types";
import { v2 as cloudinary } from "cloudinary";
import { AppError } from "@/utils/api-error";

export type MediaCategory = "DOCTOR_PHOTO" | "CLINIC_LOGO" | "LOGO" | "GALLERY" | "DOCUMENT" | "BUILDING_PHOTO";

export const CATEGORY_LIMITS: Record<MediaCategory, { maxSizeBytes: number; allowedMimes: string[] }> = {
  DOCTOR_PHOTO: {
    maxSizeBytes: 10 * 1024 * 1024, // 10 MB
    allowedMimes: ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"],
  },
  CLINIC_LOGO: {
    maxSizeBytes: 10 * 1024 * 1024, // 10 MB
    allowedMimes: ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"],
  },
  LOGO: {
    maxSizeBytes: 10 * 1024 * 1024, // 10 MB
    allowedMimes: ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"],
  },
  BUILDING_PHOTO: {
    maxSizeBytes: 10 * 1024 * 1024, // 10 MB
    allowedMimes: ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"],
  },
  GALLERY: {
    maxSizeBytes: 10 * 1024 * 1024, // 10 MB
    allowedMimes: ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"],
  },
  DOCUMENT: {
    maxSizeBytes: 10 * 1024 * 1024, // 10 MB
    allowedMimes: ["application/pdf", "image/jpeg", "image/png"],
  },
};

/**
 * Validates actual binary magic bytes / file signatures to prevent extension spoofing
 */
export function verifyImageFileSignature(buffer: Buffer): { valid: boolean; detectedMime?: string } {
  if (buffer.length < 12) {
    return { valid: false };
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { valid: true, detectedMime: "image/jpeg" };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return { valid: true, detectedMime: "image/png" };
  }

  // WebP: RIFF (52 49 46 46) ... WEBP (57 45 42 50)
  if (
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  ) {
    return { valid: true, detectedMime: "image/webp" };
  }

  // HEIC / HEIF (iPhone): ISO Base Media File Format "ftyp" at offset 4..7 + brand at 8..11
  const boxType = buffer.subarray(4, 8).toString("ascii");
  if (boxType === "ftyp") {
    const brand = buffer.subarray(8, 12).toString("ascii").toLowerCase();
    if (["heic", "heix", "hevc", "hevx", "mif1", "msf1"].includes(brand)) {
      return { valid: true, detectedMime: brand === "mif1" || brand === "msf1" ? "image/heif" : "image/heic" };
    }
  }

  return { valid: false };
}

let cloudinaryConfigured = false;
function ensureStorageConfig(): void {
  if (cloudinaryConfigured) return;
  const env = getEnv();

  const cloudName = env.CLOUDINARY_CLOUD_NAME || "dinj82leu";
  const apiKey = env.CLOUDINARY_API_KEY;
  const apiSecret = env.CLOUDINARY_API_SECRET;

  if (cloudName && apiKey && apiSecret) {
    cloudinary.config({
      cloud_name: cloudName,
      api_key: apiKey,
      api_secret: apiSecret,
      secure: true,
    });
    cloudinaryConfigured = true;
  }
}

export class MediaService {
  /**
   * Generates secure upload authorization for presigned direct upload flow
   */
  static generateUploadAuthorization(params: {
    category: MediaCategory;
    fileName: string;
    fileSize: number;
    mimeType: string;
    ownerId: string;
  }): {
    uploadToken: string;
    uploadUrl: string;
    fields: Record<string, string>;
    targetCategory: MediaCategory;
    expiresAt: number;
    maxSizeBytes: number;
  } {
    const limits = CATEGORY_LIMITS[params.category];
    if (!limits) {
      throw new AppError(`Invalid media category: ${params.category}`, 400, "INVALID_MEDIA_CATEGORY");
    }
    if (!limits.allowedMimes.includes(params.mimeType)) {
      throw new AppError("Unsupported image format. Please upload a JPEG, PNG, or WebP image.", 400, "UNSUPPORTED_IMAGE_FORMAT");
    }
    if (params.fileSize > limits.maxSizeBytes) {
      const maxMb = (limits.maxSizeBytes / (1024 * 1024)).toFixed(0);
      throw new AppError(`The uploaded image is too large. Maximum allowed size is ${maxMb} MB.`, 400, "FILE_TOO_LARGE");
    }

    const expiresAt = Date.now() + 15 * 60 * 1000; // 15 mins
    const secret = getEnv().AUTH_SECRET;
    const dataToSign = `${params.ownerId}:${params.category}:${params.fileName}:${expiresAt}`;
    const signature = crypto.createHmac("sha256", secret).update(dataToSign).digest("hex");
    const uploadToken = Buffer.from(JSON.stringify({ signature, expiresAt, ...params })).toString("base64");
    const cloudName = getEnv().CLOUDINARY_CLOUD_NAME || "doczeno";
    const uploadUrl = `https://api.cloudinary.com/v1_1/${cloudName}/image/upload`;

    return {
      uploadToken,
      uploadUrl,
      fields: {
        "X-Upload-Token": uploadToken,
        public_id: `doczeno/${params.category.toLowerCase()}/${path.basename(params.fileName, path.extname(params.fileName))}`,
      },
      targetCategory: params.category,
      expiresAt,
      maxSizeBytes: limits.maxSizeBytes,
    };
  }

  /**
   * Processes buffer upload with binary signature verification and storage upload
   */
  static async uploadMediaBuffer(params: {
    buffer: Buffer;
    originalName: string;
    category: MediaCategory;
    ownerId: string;
    ownerType: "DOCTOR" | "ORGANIZATION";
    altText?: string;
  }): Promise<MediaAsset> {
    const limits = CATEGORY_LIMITS[params.category];

    // Check size limit
    if (params.buffer.length > limits.maxSizeBytes) {
      const maxMb = (limits.maxSizeBytes / (1024 * 1024)).toFixed(0);
      throw new AppError(`The uploaded image is too large. Maximum allowed size is ${maxMb} MB.`, 400, "FILE_TOO_LARGE");
    }

    // Binary file signature check (prevent extension spoofing)
    const signatureResult = verifyImageFileSignature(params.buffer);
    if (!signatureResult.valid || !signatureResult.detectedMime) {
      throw new AppError("Invalid image file. Please upload a valid JPEG, PNG, or WebP image.", 400, "INVALID_IMAGE_FILE");
    }

    const detectedMime = signatureResult.detectedMime;

    if (!limits.allowedMimes.includes(detectedMime)) {
      throw new AppError("Unsupported image format. Please upload a JPEG, PNG, or WebP image.", 400, "UNSUPPORTED_IMAGE_FORMAT");
    }

    // Gallery count limit verification
    if (params.category === "GALLERY") {
      const existingCount = await Media.countDocuments({
        ownerId: params.ownerId,
        category: "GALLERY",
      });
      if (existingCount >= 6) {
        throw new AppError("You can upload up to 6 gallery photos. Please remove an existing photo first.", 400, "GALLERY_LIMIT_REACHED");
      }
    }

    // Normalize filename
    const ext = path.extname(params.originalName) || `.${detectedMime.split("/")[1]}`;
    const safeBase = path.basename(params.originalName, ext).replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 40);
    const uniqueId = crypto.randomBytes(6).toString("hex");
    const finalFilename = `${safeBase}_${uniqueId}${ext}`;
    const safePublicId = `doczeno/${params.category.toLowerCase()}/${safeBase}_${uniqueId}`;

    ensureStorageConfig();

    let uploadResult: {
      secure_url: string;
      public_id: string;
      bytes: number;
      width?: number;
      height?: number;
    } | null = null;

    if (process.env.NODE_ENV === "test") {
      uploadResult = {
        secure_url: `https://res.cloudinary.com/doczeno/image/upload/${safePublicId}${ext}`,
        public_id: safePublicId,
        bytes: params.buffer.length,
        width: 800,
        height: 600,
      };
    } else {
      uploadResult = await new Promise<{
        secure_url: string;
        public_id: string;
        bytes: number;
        width?: number;
        height?: number;
      }>((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(
          {
            public_id: safePublicId,
            resource_type: "image",
            format: detectedMime.split("/")[1],
          },
          (error, result) => {
            if (error || !result) {
              const msg = error?.message || "Storage upload failed";
              if (msg.includes('actions=["create"]')) {
                return reject(
                  new Error(
                    "Cloudinary upload rejected: Missing 'create' permission on Cloudinary API Key. Please enable write/create permission in Cloudinary Console (Settings > Access Keys)."
                  )
                );
              }
              return reject(error || new Error("Cloudinary upload failed"));
            }
            resolve(result);
          }
        );
        stream.end(params.buffer);
      });
    }

    if (!uploadResult) {
      throw new Error("Failed to upload image to Cloudinary storage");
    }

    // Register in MongoDB Media collection
    await Media.create({
      ownerId: params.ownerId,
      ownerType: params.ownerType,
      fileUrl: uploadResult.secure_url,
      publicId: uploadResult.public_id,
      fileName: finalFilename,
      mimeType: detectedMime,
      sizeBytes: uploadResult.bytes,
      category: params.category,
    });

    return {
      url: uploadResult.secure_url,
      publicId: uploadResult.public_id,
      sizeBytes: uploadResult.bytes,
      mimeType: detectedMime,
      width: uploadResult.width,
      height: uploadResult.height,
      altText: params.altText,
    };
  }

  static async listOwnerMedia(ownerId: string): Promise<IMedia[]> {
    return Media.find({ ownerId }).sort({ createdAt: -1 });
  }

  static async deleteMedia(mediaId: string, actor: AuthUserPayload): Promise<boolean> {
    const record = await Media.findById(mediaId);
    if (!record) return false;

    // Check ownership
    if (record.ownerId.toString() !== actor.userId && !(await this.canManage(actor, [record.ownerId.toString()]))) {
      throw new AppError("You do not have permission to delete this photo.", 403, "FORBIDDEN");
    }

    if (process.env.NODE_ENV !== "test" && record.publicId) {
      if (record.publicId.startsWith("local/")) {
        const localPath = path.resolve(
          process.cwd(),
          "uploads",
          record.category.toLowerCase(),
          path.basename(record.fileName)
        );
        if (fs.existsSync(localPath)) {
          try {
            fs.unlinkSync(localPath);
          } catch {
            // Ignore error
          }
        }
      } else {
        ensureStorageConfig();
        try {
          await cloudinary.uploader.destroy(record.publicId);
        } catch {
          // Continue DB deletion even if remote storage destroy warns
        }
      }
    }

    if (record.publicId) {
      const cleanPublicId = record.publicId;
      for (const field of ["doctorPhoto", "clinicLogo"]) {
        await Doctor.updateMany({ [field + ".publicId"]: cleanPublicId }, { $unset: { [field]: 1 } });
      }
      await Doctor.updateMany(
        { "clinicPhotos.publicId": cleanPublicId },
        { $pull: { clinicPhotos: { publicId: cleanPublicId } } }
      );
      await Organization.updateMany(
        { "logo.publicId": cleanPublicId },
        { $unset: { logo: 1 } }
      );
      await Organization.updateMany(
        { "galleryPhotos.publicId": cleanPublicId },
        { $pull: { galleryPhotos: { publicId: cleanPublicId } } }
      );
    }

    await Media.findByIdAndDelete(mediaId);
    return true;
  }

  /**
   * Permanently destroys an asset in Cloudinary by publicId
   */
  static async destroyCloudinaryAsset(publicId: string): Promise<boolean> {
    if (!publicId || process.env.NODE_ENV === "test") return true;
    ensureStorageConfig();
    try {
      await cloudinary.uploader.destroy(publicId);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Permanently deletes all media assets in Cloudinary and DB for a set of ownerIds and direct publicIds
   */
  static async purgeAllTenantMedia(
    ownerIds: (string | mongoose.Types.ObjectId)[],
    additionalPublicIds: string[] = []
  ): Promise<number> {
    const validOwnerIds = ownerIds.filter(Boolean).map((id) => id.toString());
    const mediaRecords = await Media.find({
      $or: [
        { ownerId: { $in: validOwnerIds } },
        { publicId: { $in: additionalPublicIds.filter(Boolean) } },
      ],
    });

    const publicIdsToDestroy = new Set<string>();
    for (const rec of mediaRecords) {
      if (rec.publicId) publicIdsToDestroy.add(rec.publicId);
    }
    for (const pid of additionalPublicIds) {
      if (pid) publicIdsToDestroy.add(pid);
    }

    // Destroy on Cloudinary or local disk
    const failed: string[] = [];
    for (const pid of publicIdsToDestroy) {
      if (pid.startsWith("local/")) {
        const localPath = path.resolve(
          process.cwd(),
          "uploads",
          path.basename(pid)
        );
        if (fs.existsSync(localPath)) {
          try {
            fs.unlinkSync(localPath);
          } catch {
            // Ignore error
          }
        }
      } else if (!(await this.destroyCloudinaryAsset(pid))) {
        failed.push(pid);
      }
    }

    // A photo that Cloudinary did not delete keeps its record, so the 12-hourly cleanup tries again.
    if (failed.length) {
      console.warn(`[Media] ${failed.length} photo(s) could not be deleted from Cloudinary yet.`);
      await Media.updateMany({ publicId: { $in: failed } }, { $set: { isAttached: false, ownerId: "deleted" } });
    }

    // Delete DB records
    const res = await Media.deleteMany({
      $or: [
        { ownerId: { $in: validOwnerIds } },
        { publicId: { $in: Array.from(publicIdsToDestroy).filter((pid) => !failed.includes(pid)) } },
      ],
    });

    return res.deletedCount || 0;
  }

  /** The doctors and hospitals whose live website uses this photo. Empty for a photo of an unfinished form. */
  static async liveOwners(publicId = "", url = ""): Promise<string[]> {
    const wanted = [...(publicId ? [{ publicId }] : []), ...(url ? [{ fileUrl: url }] : [])];
    if (!wanted.length) return [];
    const records = await Media.find({ $or: wanted }).select("publicId fileUrl isAttached ownerId").lean();

    // The recorded owner decides, so nobody gains rights over a photo by linking to it.
    const attached = records.filter((r) => r.isAttached);
    const recorded = await this.existing(attached.map((r) => String(r.ownerId)));
    const settled = attached.filter((r) => recorded.has(String(r.ownerId)));
    const open = <T,>(values: T[], done: T[]) => [...new Set(values)].filter((v) => v && !done.includes(v));
    const ids = open([publicId, ...records.map((r) => r.publicId)], settled.map((r) => r.publicId));
    const urls = open([url, ...records.map((r) => r.fileUrl)], settled.map((r) => r.fileUrl));
    const uses = (fields: string[], links: string[] = []) => ({
      $or: [
        ...fields.flatMap((f) => [{ [f + ".publicId"]: { $in: ids } }, { [f + ".url"]: { $in: urls } }]),
        ...links.map((f) => ({ [f]: { $in: urls } })),
      ],
    });
    const [doctors, organizations, sites] = await Promise.all([
      Doctor.find(uses(["doctorPhoto", "clinicLogo", "clinicPhotos"])).distinct("_id"),
      Organization.find(uses(["logo", "buildingPhoto", "galleryPhotos"], ["faviconUrl"])).distinct("_id"),
      Website.find(uses([], ["faviconUrl", "seoMetadata.ogImage"])).distinct("ownerId"),
    ]);
    return [...new Set([...recorded, ...[...doctors, ...organizations, ...sites].map(String)])];
  }

  /** Which of these ids belong to a doctor or hospital that still exists. */
  private static async existing(ownerIds: string[]): Promise<Set<string>> {
    const valid = ownerIds.filter((id) => /^[a-f\d]{24}$/i.test(id));
    if (!valid.length) return new Set();
    const found = await Promise.all([
      Doctor.find({ _id: { $in: valid } }).distinct("_id"),
      Organization.find({ _id: { $in: valid } }).distinct("_id"),
    ]);
    return new Set(found.flat().map(String));
  }

  /** A doctor manages their own photos; a hospital admin also those of the hospital's doctors. */
  static async canManage(actor: AuthUserPayload, ownerIds: string[]): Promise<boolean> {
    if (actor.role === "SUPERADMIN") return true;
    const others = ownerIds.filter((id) => id !== actor.doctorProfileId);
    if (!others.length) return true;
    if (actor.role !== "HOSPITAL_ADMIN" || !actor.organizationId) return false;
    const doctors = others.filter((id) => id !== actor.organizationId);
    if (doctors.some((id) => !/^[a-f\d]{24}$/i.test(id))) return false;
    return (await Doctor.countDocuments({ _id: { $in: doctors }, organizationId: actor.organizationId })) === new Set(doctors).size;
  }

  /** Stops a website from taking over a photo that belongs to another website. */
  static async assertPhotosFree(assets: Array<MediaAsset | undefined | null>, entityId?: unknown): Promise<void> {
    const ids = assets.map((a) => a?.publicId).filter((p): p is string => typeof p === "string" && Boolean(p.trim()));
    if (!ids.length) return;
    const taken = (await Media.find({ publicId: { $in: ids }, isAttached: true }).distinct("ownerId")).map(String)
      .filter((id) => id !== String(entityId));
    if ((await this.existing(taken)).size) {
      throw new AppError("One of these photos belongs to another website. Please upload it again.", 403, "PHOTO_NOT_YOURS");
    }
  }

  /** Records every photo of a profile update as in use, so that the cleanup of unused uploads never removes it. */
  static async attachUpdatedPhotos(update: any, entityId: unknown, entityType: "DOCTOR" | "ORGANIZATION"): Promise<void> {
    const lists = [update?.clinicPhotos, update?.galleryPhotos].filter(Array.isArray).flat();
    const assets = [update?.doctorPhoto, update?.clinicLogo, update?.logo, update?.buildingPhoto, ...lists].filter(Boolean);
    await this.assertPhotosFree(assets, entityId);
    await this.markMediaAsAttached(assets, entityId, entityType);
    if (typeof update?.faviconUrl === "string" && update.faviconUrl) {
      await Media.updateMany(
        { fileUrl: update.faviconUrl, isAttached: { $ne: true } },
        { $set: { isAttached: true, attachedEntityId: entityId, attachedEntityType: entityType, ownerId: String(entityId) } }
      );
    }
  }

  /**
   * Deletes an unattached draft asset or user-owned asset by publicId and removes all references from DB
   */
  static async deleteAssetByPublicId(
    publicId: string,
    actor?: AuthUserPayload,
    assetUrl?: string,
    options?: { skipEntityUnset?: boolean }
  ): Promise<boolean> {
    if (!publicId && !assetUrl) return false;
    const cleanPublicId = typeof publicId === "string" ? publicId.trim() : "";
    const cleanUrl = typeof assetUrl === "string" ? assetUrl.trim() : "";

    let record = null;
    if (cleanPublicId) {
      record = await Media.findOne({ publicId: cleanPublicId });
    }
    if (!record && cleanUrl) {
      record = await Media.findOne({ fileUrl: cleanUrl });
    }

    // A photo of a live website may only be deleted by the admin of that website or the superadmin.
    const owners = await this.liveOwners(cleanPublicId, cleanUrl);
    if (owners.length && !(actor && (await this.canManage(actor, owners)))) {
      throw new AppError("You do not have permission to delete this photo.", 403, "FORBIDDEN");
    }

    // Without a record or a website that uses it, an id is only a guess and nothing is removed from storage.
    const targetPublicId = record?.publicId || (owners.length ? cleanPublicId : "");
    const destroyed = !targetPublicId || (await this.destroyCloudinaryAsset(targetPublicId));
    if (record && destroyed) {
      await Media.findByIdAndDelete(record._id);
    } else if (record) {
      // The 12-hourly cleanup tries again.
      await Media.updateOne({ _id: record._id }, { $set: { isAttached: false, ownerId: "deleted" } });
    }

    // If skipEntityUnset is true (e.g. when replacing a photo), do NOT unset the entity fields!
    if (options?.skipEntityUnset) {
      return true;
    }

    // Clean up references in Doctor collection
    // Each photo on its own: deleting the logo must not remove the doctor's photo.
    for (const field of ["doctorPhoto", "clinicLogo"]) {
      const match: any[] = [];
      if (cleanPublicId) match.push({ [field + ".publicId"]: cleanPublicId });
      if (cleanUrl) match.push({ [field + ".url"]: cleanUrl });
      await Doctor.updateMany({ $or: match }, { $unset: { [field]: 1 } });
    }

    if (cleanPublicId) {
      await Doctor.updateMany(
        { "clinicPhotos.publicId": cleanPublicId },
        { $pull: { clinicPhotos: { publicId: cleanPublicId } } }
      );
    }
    if (cleanUrl) {
      await Doctor.updateMany(
        { "clinicPhotos.url": cleanUrl },
        { $pull: { clinicPhotos: { url: cleanUrl } } }
      );
    }

    // Clean up references in Organization collection
    for (const field of ["logo", "buildingPhoto"]) {
      const match: any[] = [];
      if (cleanPublicId) match.push({ [field + ".publicId"]: cleanPublicId });
      if (cleanUrl) match.push({ [field + ".url"]: cleanUrl });
      await Organization.updateMany({ $or: match }, { $unset: { [field]: 1 } });
    }

    if (cleanPublicId) {
      await Organization.updateMany(
        { "galleryPhotos.publicId": cleanPublicId },
        { $pull: { galleryPhotos: { publicId: cleanPublicId } } }
      );
    }
    if (cleanUrl) {
      await Organization.updateMany(
        { "galleryPhotos.url": cleanUrl },
        { $pull: { galleryPhotos: { url: cleanUrl } } }
      );
    }

    return true;
  }

  /**
   * Deletes a photo of an abandoned draft. A photo that a doctor or hospital uses is never touched:
   * the form saves its draft once more while the website is being published, so a draft may hold live photos.
   */
  static async deleteDraftAsset(publicId: string): Promise<boolean> {
    const id = publicId.trim();
    if (!id) return false;
    if ((await this.liveOwners(id)).length) return false;
    return this.deleteAssetByPublicId(id);
  }

  /** Deletes an unfinished form together with the photos that no website uses. */
  static async deleteDraft(draft: { _id: unknown; formData?: unknown }): Promise<void> {
    const ids = new Set<string>();
    const collect = (value: any): void => {
      if (!value || typeof value !== "object") return;
      if (typeof value.publicId === "string" && value.publicId.trim()) ids.add(value.publicId.trim());
      Object.values(value).forEach(collect);
    };
    collect(draft.formData);
    for (const id of ids) await this.deleteDraftAsset(id).catch(() => {});
    await OnboardingDraft.findByIdAndDelete(draft._id);
  }

  /**
   * Marks uploaded media assets as permanently attached when a Doctor/Hospital website is successfully created
   */
  static async markMediaAsAttached(
    assets: Array<MediaAsset | undefined | null>,
    entityId: string | any,
    entityType: "DOCTOR" | "ORGANIZATION"
  ): Promise<void> {
    const publicIds = assets
      .map((a) => a?.publicId)
      .filter((p): p is string => Boolean(p && typeof p === "string" && p.trim()));

    if (publicIds.length === 0) return;

    await Media.updateMany(
      { publicId: { $in: publicIds } },
      {
        $set: {
          isAttached: true,
          attachedEntityId: entityId,
          attachedEntityType: entityType,
          ownerId: entityId.toString(),
        },
      }
    );
  }

  /**
   * Automated cleanup of orphaned (unattached) media assets older than hoursThreshold
   * Removes dangling files from Cloudinary and purges MongoDB records
   */
  static async cleanupOrphanedMedia(hoursThreshold: number = 24): Promise<{ deletedCount: number; errors: string[] }> {
    const thresholdDate = new Date(Date.now() - hoursThreshold * 60 * 60 * 1000);
    const orphaned = await Media.find({
      isAttached: false,
      createdAt: { $lt: thresholdDate },
    });

    let deletedCount = 0;
    const errors: string[] = [];

    for (const item of orphaned) {
      try {
        // Saved by an older version without being recorded as in use.
        if ((await this.liveOwners(item.publicId, item.fileUrl)).length) continue;
        if (item.publicId && !(await this.destroyCloudinaryAsset(item.publicId))) {
          errors.push(`Failed to purge ${item.publicId}: Cloudinary did not delete it`);
          continue;
        }
        await Media.findByIdAndDelete(item._id);
        deletedCount++;
      } catch (err: any) {
        errors.push(`Failed to purge ${item.publicId || item._id}: ${err?.message}`);
      }
    }

    return { deletedCount, errors };
  }
}
