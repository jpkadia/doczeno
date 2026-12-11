import { Request, Response, NextFunction } from "express";
import { ZodError } from "zod";

export interface CustomApiError extends Error {
  status?: number;
  code?: string | number;
  details?: unknown;
  keyPattern?: Record<string, unknown>;
  keyValue?: Record<string, unknown>;
  errors?: Record<string, { message?: string }>;
}

function resolveDuplicateKeyMessage(err: CustomApiError): string {
  const keys = [
    ...Object.keys(err.keyPattern || {}),
    ...Object.keys(err.keyValue || {}),
  ].map((k) => k.toLowerCase());

  if (keys.some((k) => k.includes("email"))) {
    return "This email address is already registered. Please use a different email or sign in.";
  }
  if (keys.some((k) => k.includes("slug"))) {
    return "This website link is already taken. Please choose a different link.";
  }
  if (keys.some((k) => k.includes("phone"))) {
    return "This phone number is already registered.";
  }
  if (keys.some((k) => k.includes("appointmentid"))) {
    return "A booking conflict occurred. Please try again.";
  }

  return "A record with these details already exists. Please use different information.";
}

export function errorHandler(
  err: CustomApiError,
  _req: Request,
  res: Response,
  _next: NextFunction
): void {
  // 1. Zod Validation Error
  if (err instanceof ZodError) {
    const firstIssue = err.errors[0];
    const message =
      firstIssue?.message || "Please check the entered details and try again.";

    res.status(400).json({
      success: false,
      error: message,
      code: "VALIDATION_ERROR",
      details: err.errors.map((e) => ({
        path: e.path.join("."),
        message: e.message,
      })),
    });
    return;
  }

  // 2. Multer File Upload Errors
  if (err.name === "MulterError") {
    const multerCode = String(err.code || "");
    const message =
      multerCode === "LIMIT_FILE_SIZE"
        ? "The uploaded file is too large. Please upload a file smaller than 10 MB."
        : multerCode === "LIMIT_FILE_COUNT" || multerCode === "LIMIT_UNEXPECTED_FILE"
        ? "Too many or unexpected files uploaded. Please try again."
        : "File upload failed. Please check the file type and size.";

    res.status(400).json({
      success: false,
      error: message,
      code: multerCode === "LIMIT_FILE_SIZE" ? "FILE_TOO_LARGE" : "INVALID_FILE_UPLOAD",
    });
    return;
  }

  // 3. Malformed JSON Request Body
  if (err instanceof SyntaxError && "body" in err) {
    res.status(400).json({
      success: false,
      error: "Invalid request format. Please refresh the page and try again.",
      code: "INVALID_JSON",
    });
    return;
  }

  // 4. Mongoose Invalid ObjectId CastError
  if (err.name === "CastError") {
    res.status(400).json({
      success: false,
      error: "The requested record ID is invalid. Please refresh and try again.",
      code: "INVALID_ID",
    });
    return;
  }

  // 5. Mongoose Schema ValidationError
  if (err.name === "ValidationError" && err.errors) {
    const firstFieldError = Object.values(err.errors).find((e) => e?.message);
    res.status(400).json({
      success: false,
      error: firstFieldError?.message || "Please check the entered details and try again.",
      code: "VALIDATION_ERROR",
    });
    return;
  }

  // 6. Mongoose Duplicate Key Error (code 11000)
  if ((err as unknown as { code?: number }).code === 11000) {
    res.status(409).json({
      success: false,
      error: resolveDuplicateKeyMessage(err),
      code: "DUPLICATE_KEY_ERROR",
    });
    return;
  }

  const statusCode = err.status || 500;
  const message =
    statusCode === 500 && process.env.NODE_ENV === "production"
      ? "Something went wrong on our server. Please try again in a moment."
      : err.message || "An unexpected error occurred. Please try again.";

  res.status(statusCode).json({
    success: false,
    error: message,
    code: typeof err.code === "string" ? err.code : "INTERNAL_ERROR",
    ...(err.details ? { details: err.details } : {}),
  });
}
