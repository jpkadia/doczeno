import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import { createApp } from "@/app";
import { AdminSession } from "@/models";
import { clearTestDatabase } from "./setup";
import {
  createSuperadminFixture,
  createHospitalFixture,
  createHospitalDoctorFixture,
  createOnlyDoctorFixture,
} from "./helpers/fixtures";

const app = createApp();

describe("Per-Admin Admin Log Strict Isolation", () => {
  beforeEach(async () => {
    await clearTestDatabase();
  });

  it("shows each admin (Superadmin, Hospital Admin, Only Doctor, Hospital Doctor) ONLY their own logs and blocks cross-admin revokes", async () => {
    const { user: superUser, token: superToken } = await createSuperadminFixture();
    const { org, user: hospAdminUser, token: hospToken } = await createHospitalFixture({ slug: "iso-hosp" });
    const { doctor: hospDoc, user: hospDocUser, token: hospDocToken } = await createHospitalDoctorFixture(
      org._id,
      org.slug,
      { slug: "iso-hosp-doc" }
    );
    const { doctor: onlyDoc, user: onlyDocUser, token: onlyDocToken } = await createOnlyDoctorFixture({
      slug: "iso-only-doc",
    });

    await AdminSession.create([
      {
        sessionId: "sess-super",
        userId: superUser._id,
        userEmail: superUser.email,
        userRole: superUser.role,
        expiresAt: new Date(Date.now() + 3600_000),
        status: "ACTIVE",
      },
      {
        sessionId: "sess-hosp-admin",
        userId: hospAdminUser._id,
        userEmail: hospAdminUser.email,
        userRole: hospAdminUser.role,
        organizationId: org._id,
        expiresAt: new Date(Date.now() + 3600_000),
        status: "ACTIVE",
      },
      {
        sessionId: "sess-hosp-doc",
        userId: hospDocUser._id,
        userEmail: hospDocUser.email,
        userRole: hospDocUser.role,
        organizationId: org._id,
        doctorId: hospDoc._id,
        expiresAt: new Date(Date.now() + 3600_000),
        status: "ACTIVE",
      },
      {
        sessionId: "sess-only-doc",
        userId: onlyDocUser._id,
        userEmail: onlyDocUser.email,
        userRole: onlyDocUser.role,
        doctorId: onlyDoc._id,
        expiresAt: new Date(Date.now() + 3600_000),
        status: "ACTIVE",
      },
    ]);

    const [superLogs, hospLogs, hospDocLogs, onlyDocLogs] = await Promise.all([
      request(app).get("/api/v1/auth/admin-logs").set("Authorization", `Bearer ${superToken}`),
      request(app).get("/api/v1/auth/admin-logs").set("Authorization", `Bearer ${hospToken}`),
      request(app).get("/api/v1/auth/admin-logs").set("Authorization", `Bearer ${hospDocToken}`),
      request(app).get("/api/v1/auth/admin-logs").set("Authorization", `Bearer ${onlyDocToken}`),
    ]);

    expect(superLogs.status).toBe(200);
    expect(superLogs.body.data.logs.map((l: any) => l.sessionId)).toEqual(["sess-super"]);

    expect(hospLogs.status).toBe(200);
    expect(hospLogs.body.data.logs.map((l: any) => l.sessionId)).toEqual(["sess-hosp-admin"]);

    expect(hospDocLogs.status).toBe(200);
    expect(hospDocLogs.body.data.logs.map((l: any) => l.sessionId)).toEqual(["sess-hosp-doc"]);

    expect(onlyDocLogs.status).toBe(200);
    expect(onlyDocLogs.body.data.logs.map((l: any) => l.sessionId)).toEqual(["sess-only-doc"]);

    // Cross-admin session revoke is strictly forbidden (including Superadmin trying to revoke another admin here)
    const crossSuperRevoke = await request(app)
      .post("/api/v1/auth/admin-logs/sess-only-doc/revoke")
      .set("Authorization", `Bearer ${superToken}`);
    expect(crossSuperRevoke.status).toBe(403);

    const crossHospRevoke = await request(app)
      .post("/api/v1/auth/admin-logs/sess-hosp-doc/revoke")
      .set("Authorization", `Bearer ${hospToken}`);
    expect(crossHospRevoke.status).toBe(403);

    // Own session revoke succeeds
    const ownRevoke = await request(app)
      .post("/api/v1/auth/admin-logs/sess-only-doc/revoke")
      .set("Authorization", `Bearer ${onlyDocToken}`);
    expect(ownRevoke.status).toBe(200);
  });
});
