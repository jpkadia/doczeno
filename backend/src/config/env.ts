import path from "path";
import dotenv from "dotenv";
import { z } from "zod";

// Load environment variables from backend/.env
dotenv.config({ path: path.resolve(process.cwd(), ".env") });
dotenv.config({ path: path.resolve(process.cwd(), "backend/.env") });
dotenv.config({ path: path.resolve(__dirname, "../../.env") });

const DEFAULT_DEV_AUTH_SECRET = "doczeno-secure-default-auth-secret-key-32chars";

const envSchema = z.object({
  PORT: z.coerce.number().default(5000),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  MONGODB_URI: z
    .string({ required_error: "MONGODB_URI is required" })
    .min(1, "MONGODB_URI is required"),
  AUTH_SECRET: z
    .string()
    .min(16, "AUTH_SECRET must be at least 16 characters")
    .default(DEFAULT_DEV_AUTH_SECRET),
  FRONTEND_URL: z.string().default("http://localhost:3000"),

  // Cloudinary credentials
  CLOUDINARY_URL: z.string().optional(),
  CLOUDINARY_CLOUD_NAME: z.string().optional(),
  CLOUDINARY_API_KEY: z.string().optional(),
  CLOUDINARY_API_SECRET: z.string().optional(),

  // Cloudflare R2 / S3 storage credentials (optional path)
  R2_ACCOUNT_ID: z.string().optional(),
  R2_ACCESS_KEY_ID: z.string().optional(),
  R2_SECRET_ACCESS_KEY: z.string().optional(),
  R2_BUCKET_NAME: z.string().optional(),
  R2_PUBLIC_BASE_URL: z.string().optional(),

  // Transactional Email
  BREVO_API_KEY: z.string().optional(),
  BREVO_SENDER_EMAIL: z.string().email().optional(),

  // Gemini AI configuration
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().default("gemini-3.5-flash-lite"),

  // Initial Platform Superadmin
  SUPERADMIN_EMAIL: z.string().email().optional(),
  SUPERADMIN_PASSWORD: z.string().min(6).optional(),

  // Vercel Domains API (for automated custom domain attachment & SSL)
  VERCEL_API_TOKEN: z.string().optional(),
  VERCEL_PROJECT_ID: z.string().optional(),
  VERCEL_TEAM_ID: z.string().optional(),
});

export type Env = z.infer<typeof envSchema>;

let parsedEnv: Env | null = null;

export function getEnv(): Env {
  if (parsedEnv && process.env.NODE_ENV !== "test") return parsedEnv;

  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    const errorDetails = result.error.issues
      .map((issue) => `[${issue.path.join(".")}]: ${issue.message}`)
      .join("; ");
    throw new Error(`[Doczeno Backend Config Error]: ${errorDetails}`);
  }

  if (
    result.data.NODE_ENV === "production" &&
    process.env.VITEST !== "true" &&
    (!process.env.AUTH_SECRET || result.data.AUTH_SECRET === DEFAULT_DEV_AUTH_SECRET)
  ) {
    throw new Error(
      "[Doczeno Backend Config Error]: AUTH_SECRET must be explicitly set to a secure secret in production."
    );
  }

  if (process.env.NODE_ENV !== "test") {
    parsedEnv = result.data;
  }
  return result.data;
}
