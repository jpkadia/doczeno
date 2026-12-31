import { Router, Request, Response, NextFunction } from "express";
import multer from "multer";
import path from "path";
import fs from "fs";
import mongoose from "mongoose";
import { MediaService, MediaCategory } from "@/services/media.service";
import { requireAuthenticatedUser } from "@/middleware/auth";

export const mediaRouter = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB absolute ceiling
  },
});

// Request presigned upload authorization token
mediaRouter.post(
  "/upload-url",
  requireAuthenticatedUser,
  (req: Request, res: Response, next: NextFunction) => {
    try {
      const { category, fileName, fileSize, mimeType } = req.body;
      const ownerId =
        req.user?.doctorProfileId ||
        req.user?.organizationId ||
        req.user?.userId ||
        "anonymous";

      const authData = MediaService.generateUploadAuthorization({
        category: category as MediaCategory,
        fileName: fileName || "upload.jpg",
        fileSize: Number(fileSize) || 0,
        mimeType: mimeType || "image/jpeg",
        ownerId,
      });

      res.status(200).json({ success: true, data: authData });
    } catch (error) {
      next(error);
    }
  }
);

// Secure direct file upload with binary signature verification
mediaRouter.post(
  "/upload",
  upload.single("file"),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!req.file) {
        res.status(400).json({ success: false, error: "Please select an image file to upload", code: "FILE_MISSING" });
        return;
      }

      const category = (req.body.category || "DOCTOR_PHOTO") as MediaCategory;
      const ownerType = (req.body.ownerType || "DOCTOR") as "DOCTOR" | "ORGANIZATION";
      const ownerId =
        req.body.ownerId ||
        req.user?.doctorProfileId ||
        req.user?.organizationId ||
        req.user?.userId ||
        new mongoose.Types.ObjectId().toString();

      const asset = await MediaService.uploadMediaBuffer({
        buffer: req.file.buffer,
        originalName: req.file.originalname,
        category,
        ownerId,
        ownerType,
        altText: req.body.altText,
      });

      res.status(201).json({
        success: true,
        message: "File uploaded successfully",
        asset,
        data: { asset },
      });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * POST /api/v1/media/delete-asset
 * Deletes a photo. The website forms have no login, so a photo that no website uses yet needs none;
 * a photo of a live website needs a valid session of its own admin or the superadmin.
 */
mediaRouter.post(
  "/delete-asset",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
      const live = await MediaService.liveOwners(text(req.body.publicId), text(req.body.assetUrl));
      if (live.length) return await requireAuthenticatedUser(req, res, next);
      next();
    } catch (error) {
      next(error);
    }
  },
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { publicId, assetUrl, skipEntityUnset } = req.body;
      if (!publicId && !assetUrl) {
        res.status(400).json({ success: false, error: "publicId or assetUrl is required", code: "INVALID_IDENTIFIER" });
        return;
      }

      await MediaService.deleteAssetByPublicId(
        typeof publicId === "string" ? publicId.trim() : "",
        req.user,
        typeof assetUrl === "string" ? assetUrl.trim() : undefined,
        { skipEntityUnset: Boolean(skipEntityUnset) }
      );

      res.status(200).json({
        success: true,
        message: "Asset permanently removed from storage and database",
      });
    } catch (error) {
      next(error);
    }
  }
);

/**
 * POST /api/v1/media/cleanup-orphans
 * Authenticated: Superadmin manual trigger for cleaning up dangling Cloudinary uploads
 */
mediaRouter.post(
  "/cleanup-orphans",
  requireAuthenticatedUser,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (req.user?.role !== "SUPERADMIN") {
        res.status(403).json({ success: false, error: "Superadmin authority required", code: "FORBIDDEN" });
        return;
      }
      const hours = Number(req.body.hoursThreshold) || 24;
      const result = await MediaService.cleanupOrphanedMedia(hours);
      res.status(200).json({
        success: true,
        message: `Purged ${result.deletedCount} orphaned media assets from Cloudinary and database`,
        data: result,
      });
    } catch (error) {
      next(error);
    }
  }
);

// Serve locally stored media files securely
mediaRouter.get("/files/:category/:filename", (req: Request, res: Response) => {
  const categoryParam = String(req.params.category || "");
  const filenameParam = String(req.params.filename || "");
  const safeCategory = path.basename(categoryParam).toLowerCase();
  const safeFilename = path.basename(filenameParam);

  // Check all possible candidate locations regardless of cwd
  const candidates = [
    path.resolve(process.cwd(), "uploads", safeCategory, safeFilename),
    path.resolve(process.cwd(), "backend", "uploads", safeCategory, safeFilename),
    path.resolve(__dirname, "../../../uploads", safeCategory, safeFilename),
    path.resolve(__dirname, "../../uploads", safeCategory, safeFilename),
    path.resolve(__dirname, "../uploads", safeCategory, safeFilename),
  ];

  const filePath = candidates.find((candidate) => fs.existsSync(candidate));

  if (!filePath) {
    res.status(404).json({ success: false, error: "Media file not found", code: "NOT_FOUND" });
    return;
  }

  // Explicitly allow cross-origin embedding for all browsers & origins
  res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Cache-Control", "public, max-age=86400");
  res.sendFile(filePath);
});

// List media assets for owner
mediaRouter.get(
  "/owner/:ownerId",
  requireAuthenticatedUser,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const mediaList = await MediaService.listOwnerMedia(req.params.ownerId as string);
      res.status(200).json({ success: true, data: { media: mediaList } });
    } catch (error) {
      next(error);
    }
  }
);

// Delete media asset with tenant authorization
mediaRouter.delete(
  "/:id",
  requireAuthenticatedUser,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      await MediaService.deleteMedia(req.params.id as string, req.user!);
      res.status(200).json({ success: true, message: "Media deleted successfully" });
    } catch (error) {
      next(error);
    }
  }
);
