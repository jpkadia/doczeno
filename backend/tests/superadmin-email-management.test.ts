import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import { createApp } from "@/app";
import { AdminSession, Doctor, Organization, Otp, User } from "@/models";
import { clearTestDatabase } from "./setup";
import {
  createSuperadminFixture,
  createHospitalFixture,
  createHospitalDoctorFixture,
  createOnlyDoctorFixture,
} from "./helpers/fixtures";

const app = createApp();

describe("Superadmin Admin Email & Password Management for Hospitals & Doctors", () => {
  beforeEach(async () => {
    await clearTestDatabase();
  });

  it("enforces Superadmin RBAC on organization and doctor email/password endpoints", async () => {
    const { org, token: hospToken } = await createHospitalFixture({ slug: "rbac-hosp" });
    const { doctor, token: docToken } = await createOnlyDoctorFixture({ slug: "rbac-doc" });

    expect(
      (await request(app).patch(`/api/v1/superadmin/organizations/${org._id}/email`).send({ adminEmail: "a@b.com" })).status
    ).toBe(401);
    expect(
      (await request(app).patch(`/api/v1/superadmin/organizations/${org._id}/password`).send({ newPassword: "NewPass1!" })).status
    ).toBe(401);

    expect(
      (
        await request(app)
          .patch(`/api/v1/superadmin/organizations/${org._id}/email`)
          .set("Authorization", `Bearer ${hospToken}`)
          .send({ adminEmail: "a@b.com" })
      ).status
    ).toBe(403);

    expect(
      (
        await request(app)
          .patch(`/api/v1/superadmin/doctors/${doctor._id}/password`)
          .set("Authorization", `Bearer ${docToken}`)
          .send({ newPassword: "NewPass1!" })
      ).status
    ).toBe(403);
  });

  it("updates ONLY admin login email (leaving contact email unchanged) and updates admin password so login works end-to-end", async () => {
    const { token: superToken } = await createSuperadminFixture();
    const { org, user: orgAdminUser } = await createHospitalFixture({
      slug: "alpha-hosp",
      email: "public-alpha@hospital.test",
    });
    const { doctor: hospDoc, user: hospDocUser } = await createHospitalDoctorFixture(
      org._id,
      org.slug,
      { slug: "dr-alpha-cardio" }
    );
    const { doctor: onlyDoc, user: onlyDocUser } = await createOnlyDoctorFixture({
      slug: "dr-solo-care",
    });

    await AdminSession.create([
      {
        sessionId: "sess-org-1",
        userId: orgAdminUser._id,
        userEmail: orgAdminUser.email,
        userRole: orgAdminUser.role,
        organizationId: org._id,
        browser: "Chrome",
        os: "Windows",
        deviceType: "Desktop",
        deviceLabel: "Chrome on Windows",
        expiresAt: new Date(Date.now() + 3600_000),
        status: "ACTIVE",
      },
      {
        sessionId: "sess-doc-1",
        userId: onlyDocUser._id,
        userEmail: onlyDocUser.email,
        userRole: onlyDocUser.role,
        doctorId: onlyDoc._id,
        browser: "Chrome",
        os: "Windows",
        deviceType: "Desktop",
        deviceLabel: "Chrome on Windows",
        expiresAt: new Date(Date.now() + 3600_000),
        status: "ACTIVE",
      },
    ]);

    // 1. Require OTP before updating Hospital admin login email
    const noOtpRes = await request(app)
      .patch(`/api/v1/superadmin/organizations/${org._id}/email`)
      .set("Authorization", `Bearer ${superToken}`)
      .send({ adminEmail: "NewLogin@AlphaHospital.com " });
    expect(noOtpRes.status).toBe(400);
    expect(noOtpRes.body.code).toBe("OTP_REQUIRED");

    const sendOrgOtpRes = await request(app)
      .post(`/api/v1/superadmin/organizations/${org._id}/email/send-otp`)
      .set("Authorization", `Bearer ${superToken}`)
      .send({ adminEmail: "NewLogin@AlphaHospital.com " });
    expect(sendOrgOtpRes.status).toBe(200);

    const orgOtpRec = await Otp.findOne({
      email: "newlogin@alphahospital.com",
      purpose: "EMAIL_CHANGE",
    }).lean();
    expect(orgOtpRec?.otp).toMatch(/^\d{6}$/);

    // Wrong OTP must fail
    const wrongOtpRes = await request(app)
      .patch(`/api/v1/superadmin/organizations/${org._id}/email`)
      .set("Authorization", `Bearer ${superToken}`)
      .send({ adminEmail: "newlogin@alphahospital.com", otp: "000000" });
    expect(wrongOtpRes.status).toBe(400);
    expect(wrongOtpRes.body.code).toBe("INVALID_OTP");

    // Valid OTP updates ONLY admin login email -> contact email MUST remain "public-alpha@hospital.test"
    const orgEmailRes = await request(app)
      .patch(`/api/v1/superadmin/organizations/${org._id}/email`)
      .set("Authorization", `Bearer ${superToken}`)
      .send({ adminEmail: "NewLogin@AlphaHospital.com ", otp: orgOtpRec!.otp });
    expect(orgEmailRes.status).toBe(200);
    expect(orgEmailRes.body.data.adminEmail).toBe("newlogin@alphahospital.com");

    const [updatedOrg, updatedOrgAdmin, orgSess] = await Promise.all([
      Organization.findById(org._id).lean(),
      User.findById(orgAdminUser._id).lean(),
      AdminSession.findOne({ sessionId: "sess-org-1" }).lean(),
    ]);
    expect(updatedOrg?.email).toBe("public-alpha@hospital.test");
    expect(updatedOrgAdmin?.email).toBe("newlogin@alphahospital.com");
    expect(orgSess?.status).toBe("LOGGED_OUT");
    expect(orgSess?.logoutReason).toBe("REVOKED");

    // 2. Update Hospital admin password and verify real login succeeds with new email + new password
    const orgPwdRes = await request(app)
      .patch(`/api/v1/superadmin/organizations/${org._id}/password`)
      .set("Authorization", `Bearer ${superToken}`)
      .send({ newPassword: "HospLogin@2026", confirmPassword: "HospLogin@2026" });
    expect(orgPwdRes.status).toBe(200);

    const hospLoginRes = await request(app)
      .post("/api/v1/auth/login")
      .send({
        email: "newlogin@alphahospital.com",
        password: "HospLogin@2026",
        targetSlug: org.slug,
      });
    expect(hospLoginRes.status).toBe(200);
    expect(hospLoginRes.body.data.user.email).toBe("newlogin@alphahospital.com");

    // 3. Update Only Doctor admin login email (via OTP) & password (direct) -> contact email stays unchanged, login works with new credentials
    const originalOnlyDocContactEmail = onlyDoc.email;
    const sendDocOtpRes = await request(app)
      .post(`/api/v1/superadmin/doctors/${onlyDoc._id}/email/send-otp`)
      .set("Authorization", `Bearer ${superToken}`)
      .send({ adminEmail: "Dr.NewSolo@Clinic.in" });
    expect(sendDocOtpRes.status).toBe(200);
    const docOtpRec = await Otp.findOne({
      email: "dr.newsolo@clinic.in",
      purpose: "EMAIL_CHANGE",
    }).lean();

    const onlyDocEmailRes = await request(app)
      .patch(`/api/v1/superadmin/doctors/${onlyDoc._id}/email`)
      .set("Authorization", `Bearer ${superToken}`)
      .send({ adminEmail: "Dr.NewSolo@Clinic.in", otp: docOtpRec!.otp });
    expect(onlyDocEmailRes.status).toBe(200);
    expect(onlyDocEmailRes.body.data.adminEmail).toBe("dr.newsolo@clinic.in");

    const onlyDocPwdRes = await request(app)
      .patch(`/api/v1/superadmin/doctors/${onlyDoc._id}/password`)
      .set("Authorization", `Bearer ${superToken}`)
      .send({ newPassword: "SoloDoc@2026", confirmPassword: "SoloDoc@2026" });
    expect(onlyDocPwdRes.status).toBe(200);

    const [updatedOnlyDoc, docSess] = await Promise.all([
      Doctor.findById(onlyDoc._id).lean(),
      AdminSession.findOne({ sessionId: "sess-doc-1" }).lean(),
    ]);
    expect(updatedOnlyDoc?.email).toBe(originalOnlyDocContactEmail);
    expect(docSess?.status).toBe("LOGGED_OUT");

    const soloLoginRes = await request(app)
      .post("/api/v1/auth/login")
      .send({
        email: "dr.newsolo@clinic.in",
        password: "SoloDoc@2026",
        targetSlug: onlyDoc.slug,
      });
    expect(soloLoginRes.status).toBe(200);
    expect(soloLoginRes.body.data.user.email).toBe("dr.newsolo@clinic.in");

    // 4. Update Hospital Doctor admin email (via OTP) & password (direct) -> verify login on dual slug
    const sendHospDocOtpRes = await request(app)
      .post(`/api/v1/superadmin/doctors/${hospDoc._id}/email/send-otp`)
      .set("Authorization", `Bearer ${superToken}`)
      .send({ adminEmail: "dr.cardio.admin@alphahospital.com" });
    expect(sendHospDocOtpRes.status).toBe(200);
    const hospDocOtpRec = await Otp.findOne({
      email: "dr.cardio.admin@alphahospital.com",
      purpose: "EMAIL_CHANGE",
    }).lean();

    const hospDocEmailRes = await request(app)
      .patch(`/api/v1/superadmin/doctors/${hospDoc._id}/email`)
      .set("Authorization", `Bearer ${superToken}`)
      .send({ adminEmail: "dr.cardio.admin@alphahospital.com", otp: hospDocOtpRec!.otp });
    expect(hospDocEmailRes.status).toBe(200);

    const hospDocPwdRes = await request(app)
      .patch(`/api/v1/superadmin/doctors/${hospDoc._id}/password`)
      .set("Authorization", `Bearer ${superToken}`)
      .send({ newPassword: "CardioDoc@2026", confirmPassword: "CardioDoc@2026" });
    expect(hospDocPwdRes.status).toBe(200);

    const hospDocLoginRes = await request(app)
      .post("/api/v1/auth/login")
      .send({
        email: "dr.cardio.admin@alphahospital.com",
        password: "CardioDoc@2026",
        targetSlug: org.slug,
        doctorSlug: hospDoc.slug,
      });
    expect(hospDocLoginRes.status).toBe(200);
    expect(hospDocLoginRes.body.data.user.email).toBe("dr.cardio.admin@alphahospital.com");
    expect(hospDocUser._id.toString()).toBe(hospDocLoginRes.body.data.user.id);
  });

  it("rejects duplicate admin emails within the same role and weak/mismatched passwords", async () => {
    const { token: superToken } = await createSuperadminFixture();
    const { org: org1 } = await createHospitalFixture({ slug: "hosp-one" });
    const { user: org2Admin } = await createHospitalFixture({ slug: "hosp-two" });
    const { doctor: doc1 } = await createOnlyDoctorFixture({ slug: "doc-one" });
    const { user: doc2User } = await createOnlyDoctorFixture({ slug: "doc-two" });

    // Invalid email -> 400
    const badEmailRes = await request(app)
      .patch(`/api/v1/superadmin/doctors/${doc1._id}/email`)
      .set("Authorization", `Bearer ${superToken}`)
      .send({ adminEmail: "not-an-email" });
    expect(badEmailRes.status).toBe(400);
    expect(badEmailRes.body.code).toBe("VALIDATION_ERROR");

    // Weak password -> 400
    const weakPwdRes = await request(app)
      .patch(`/api/v1/superadmin/doctors/${doc1._id}/password`)
      .set("Authorization", `Bearer ${superToken}`)
      .send({ newPassword: "weak", confirmPassword: "weak" });
    expect(weakPwdRes.status).toBe(400);
    expect(weakPwdRes.body.code).toBe("VALIDATION_ERROR");

    // Mismatched confirmPassword -> 400
    const mismatchPwdRes = await request(app)
      .patch(`/api/v1/superadmin/organizations/${org1._id}/password`)
      .set("Authorization", `Bearer ${superToken}`)
      .send({ newPassword: "StrongPassword1!", confirmPassword: "StrongPassword2!" });
    expect(mismatchPwdRes.status).toBe(400);
    expect(mismatchPwdRes.body.code).toBe("VALIDATION_ERROR");

    // Duplicate HOSPITAL_ADMIN email -> 409
    const orgConflictRes = await request(app)
      .patch(`/api/v1/superadmin/organizations/${org1._id}/email`)
      .set("Authorization", `Bearer ${superToken}`)
      .send({ adminEmail: org2Admin.email });
    expect(orgConflictRes.status).toBe(409);
    expect(orgConflictRes.body.code).toBe("EMAIL_ALREADY_IN_USE");

    // Duplicate ONLY_DOCTOR email -> 409
    const docConflictRes = await request(app)
      .patch(`/api/v1/superadmin/doctors/${doc1._id}/email`)
      .set("Authorization", `Bearer ${superToken}`)
      .send({ adminEmail: doc2User.email });
    expect(docConflictRes.status).toBe(409);
    expect(docConflictRes.body.code).toBe("EMAIL_ALREADY_IN_USE");
  });
});
