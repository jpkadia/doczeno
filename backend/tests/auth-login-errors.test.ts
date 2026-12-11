import { describe, it, expect, beforeEach, afterEach } from "vitest";
import request from "supertest";
import { createApp } from "@/app";
import { clearTestDatabase } from "./setup";
import { createOnlyDoctorFixture } from "./helpers/fixtures";

const app = createApp();

describe("Admin Login Invalid Credentials Error Handling", () => {
  const originalNodeEnv = process.env.NODE_ENV;

  beforeEach(async () => {
    await clearTestDatabase();
  });

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
  });

  it("returns 401 'Invalid email or password' (not 500 Internal server error) in production mode", async () => {
    await createOnlyDoctorFixture({
      slug: "login-test-doc",
      email: "valid-doc@test.com",
    });

    process.env.NODE_ENV = "production";

    const wrongEmailRes = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: "nonexistent@test.com", password: "Password@123" });

    expect(wrongEmailRes.status).toBe(401);
    expect(wrongEmailRes.body.error).toBe("Invalid email or password");
    expect(wrongEmailRes.body.code).toBe("INVALID_CREDENTIALS");

    const wrongPasswordRes = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: "valid-doc@test.com", password: "WrongPassword@999" });

    expect(wrongPasswordRes.status).toBe(401);
    expect(wrongPasswordRes.body.error).toBe("Invalid email or password");
    expect(wrongPasswordRes.body.code).toBe("INVALID_CREDENTIALS");
  });
});
