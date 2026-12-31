import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import { createApp } from "@/app";
import { AdminSession, User } from "@/models";
import { AuthService } from "@/services/auth.service";
import { clearTestDatabase } from "./setup";
import {
  createSuperadminFixture,
  createHospitalFixture,
  createHospitalDoctorFixture,
  createOnlyDoctorFixture,
} from "./helpers/fixtures";

const app = createApp();

describe("Superadmin isolation from tenant /admin portals", () => {
  beforeEach(async () => {
    await clearTestDatabase();
  });

  it("blocks Superadmin from auto-logging into or signing into hospital, hospital-doctor, and solo-doctor /admin portals", async () => {
    const { user: superUser, token: superToken } = await createSuperadminFixture();
    const superPassword = "SuperStrongPassword@1";
    await User.findByIdAndUpdate(superUser._id, {
      passwordHash: await AuthService.hashPassword(superPassword),
    });

    const { org, token: hospToken } = await createHospitalFixture({ slug: "city-hosp" });
    const { doctor: hospDoc, token: hospDocToken } = await createHospitalDoctorFixture(org._id, org.slug, {
      slug: "dr-hosp-child",
    });
    const { doctor: soloDoc, token: soloToken } = await createOnlyDoctorFixture({ slug: "dr-solo-own" });

    // 1. Superadmin's own /superadmin portal and APIs continue to work normally
    const superMe = await request(app)
      .get("/api/v1/auth/me?requiredRole=SUPERADMIN")
      .set("Authorization", `Bearer ${superToken}`);
    expect(superMe.status).toBe(200);
    expect(superMe.body.data.authorized).toBe(true);

    // 2. Superadmin session MUST be rejected on every tenant /admin check
    const hospAttempt = await request(app)
      .get(`/api/v1/auth/me?targetSlug=${org.slug}`)
      .set("Authorization", `Bearer ${superToken}`);
    expect(hospAttempt.status).toBe(403);
    expect(hospAttempt.body.code).toBe("TENANT_MISMATCH");

    const hospDocAttempt = await request(app)
      .get(`/api/v1/auth/me?targetSlug=${org.slug}&doctorSlug=${hospDoc.slug}`)
      .set("Authorization", `Bearer ${superToken}`);
    expect(hospDocAttempt.status).toBe(403);
    expect(hospDocAttempt.body.code).toBe("TENANT_MISMATCH");

    const soloAttempt = await request(app)
      .get(`/api/v1/auth/me?targetSlug=${soloDoc.slug}`)
      .set("Authorization", `Bearer ${superToken}`);
    expect(soloAttempt.status).toBe(403);
    expect(soloAttempt.body.code).toBe("TENANT_MISMATCH");

    // 3. Superadmin credentials MUST also be rejected on tenant /auth/login forms (no session left behind)
    for (const body of [
      { email: superUser.email, password: superPassword, targetSlug: org.slug },
      { email: superUser.email, password: superPassword, targetSlug: org.slug, doctorSlug: hospDoc.slug },
      { email: superUser.email, password: superPassword, targetSlug: soloDoc.slug },
    ]) {
      const loginRes = await request(app).post("/api/v1/auth/login").send(body);
      expect(loginRes.status).toBe(403);
      expect(loginRes.body.code).toBe("TENANT_MISMATCH");
    }
    expect(await AdminSession.countDocuments({ userId: superUser._id })).toBe(0);

    // 4. Legitimate tenant admins continue to access their own /admin portals cleanly
    expect(
      (await request(app).get(`/api/v1/auth/me?targetSlug=${org.slug}`).set("Authorization", `Bearer ${hospToken}`))
        .status
    ).toBe(200);
    expect(
      (
        await request(app)
          .get(`/api/v1/auth/me?targetSlug=${org.slug}&doctorSlug=${hospDoc.slug}`)
          .set("Authorization", `Bearer ${hospDocToken}`)
      ).status
    ).toBe(200);
    expect(
      (
        await request(app)
          .get(`/api/v1/auth/me?targetSlug=${soloDoc.slug}`)
          .set("Authorization", `Bearer ${soloToken}`)
      ).status
    ).toBe(200);
  });
});
