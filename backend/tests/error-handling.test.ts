import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import request from "supertest";
import { z } from "zod";
import { createApp } from "@/app";
import { errorHandler } from "@/middleware/error";
import { AppError } from "@/utils/api-error";
import { OtpService } from "@/services/otp.service";
import { clearTestDatabase } from "./setup";

const app = createApp();

function createMockRes() {
  const res: any = {
    statusCode: 200,
    body: null,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

describe("Doctor-Friendly English Error Handling & Validation", () => {
  const originalNodeEnv = process.env.NODE_ENV;

  beforeEach(async () => {
    await clearTestDatabase();
  });

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
  });

  it("maps MulterError, CastError, ValidationError, Duplicate Key 11000, and ZodError to clear English messages", () => {
    const next = vi.fn();

    // Multer file too large
    const multerErr: any = new Error("File too large");
    multerErr.name = "MulterError";
    multerErr.code = "LIMIT_FILE_SIZE";
    const multerRes = createMockRes();
    errorHandler(multerErr, {} as any, multerRes, next);
    expect(multerRes.statusCode).toBe(400);
    expect(multerRes.body.code).toBe("FILE_TOO_LARGE");
    expect(multerRes.body.error).toContain("smaller than 10 MB");

    // Mongoose CastError
    const castErr: any = new Error("Cast to ObjectId failed");
    castErr.name = "CastError";
    const castRes = createMockRes();
    errorHandler(castErr, {} as any, castRes, next);
    expect(castRes.statusCode).toBe(400);
    expect(castRes.body.code).toBe("INVALID_ID");

    // Duplicate email 11000
    const dupEmailErr: any = new Error("E11000");
    dupEmailErr.code = 11000;
    dupEmailErr.keyPattern = { email: 1 };
    const dupEmailRes = createMockRes();
    errorHandler(dupEmailErr, {} as any, dupEmailRes, next);
    expect(dupEmailRes.statusCode).toBe(409);
    expect(dupEmailRes.body.error).toContain("email address is already registered");

    // Duplicate slug 11000
    const dupSlugErr: any = new Error("E11000");
    dupSlugErr.code = 11000;
    dupSlugErr.keyPattern = { slug: 1 };
    const dupSlugRes = createMockRes();
    errorHandler(dupSlugErr, {} as any, dupSlugRes, next);
    expect(dupSlugRes.statusCode).toBe(409);
    expect(dupSlugRes.body.error).toContain("website link is already taken");

    // ZodError surfaces first specific field message at top level
    const schema = z.object({ phone: z.string().min(10, "Please enter a valid 10-digit phone number.") });
    const parsed = schema.safeParse({ phone: "123" });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      const zodRes = createMockRes();
      errorHandler(parsed.error as any, {} as any, zodRes, next);
      expect(zodRes.statusCode).toBe(400);
      expect(zodRes.body.error).toBe("Please enter a valid 10-digit phone number.");
    }
  });

  it("preserves AppError status and clear English message in production mode", async () => {
    process.env.NODE_ENV = "production";

    const err = new AppError("Please select at least 1 medical specialty or department.", 400, "SPECIALTY_REQUIRED");
    const res = createMockRes();
    errorHandler(err, {} as any, res, vi.fn());
    expect(res.statusCode).toBe(400);
    expect(res.body.error).toBe("Please select at least 1 medical specialty or department.");
    expect(res.body.code).toBe("SPECIALTY_REQUIRED");

    // OtpService expired OTP throws AppError with 400 (not 500)
    await expect(
      OtpService.verifyOtp({ email: "missing@clinic.com", otp: "123456", purpose: "ONBOARDING" })
    ).rejects.toMatchObject({
      status: 400,
      code: "OTP_EXPIRED",
    });

    // Public API malformed JSON returns 400 INVALID_JSON instead of 500
    const badJsonRes = await request(app)
      .post("/api/v1/auth/login")
      .set("Content-Type", "application/json")
      .send("{bad-json");
    expect(badJsonRes.status).toBe(400);
    expect(badJsonRes.body.code).toBe("INVALID_JSON");
  });
});
