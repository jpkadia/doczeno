import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createApp } from "@/app";
import {
  AIContent, AdminSession, Appointment, ChatbotConversation, ChatbotKnowledge, Department, Doctor, Media,
  OnboardingDraft, Organization, Otp, Review, Service, SlotCounter, User, Website,
} from "@/models";
import { MediaService } from "@/services/media.service";
import { clearLoginAttemptTracker } from "@/services/auth.service";
import { clearTestDatabase } from "./setup";
import {
  createHospitalDoctorFixture, createHospitalFixture, createOnlyDoctorFixture, createSuperadminFixture, OPEN_ALL_WEEK_HOURS,
} from "./helpers/fixtures";

const app = createApp();
const api = "/api/v1";
const PASSWORD = "Strong@123";
const photo = (id: string) => ({ url: "https://res.cloudinary.com/doczeno/image/upload/" + id + ".jpg", publicId: id });
const address = { street: "1 Road", country: "India", state: "Gujarat", city: "Ahmedabad", pincode: "380001" };
const hours = JSON.parse(OPEN_ALL_WEEK_HOURS);
type Kind = "only-doctor" | "hospital" | "hospital-doctor";
const FORM: Record<Kind, string> = { "only-doctor": "ONLY_DOCTOR", hospital: "HOSPITAL", "hospital-doctor": "HOSPITAL_DOCTOR" };

const form = (kind: Kind, over: Record<string, unknown> = {}) => ({
  ...(kind === "hospital"
    ? { hospitalName: "Sunrise Care", type: "HOSPITAL", specialties: ["Cardiology"], slug: "sunrise-care", phone: "9876500011", workingHours: hours,
        logo: photo("h-logo"), buildingPhoto: photo("h-building"), galleryPhotos: [photo("h-room")], adminName: "Sunrise Admin", about: "A hospital used only by the tests of this project." }
    : { doctorName: "Parth Kadiya", gender: "MALE", degree: "MBBS", specialization: "Cardiology", yearsOfExperience: 5, consultationHours: hours, doctorPhoto: photo("face") }),
  ...(kind === "only-doctor" ? { clinicName: "Test Clinic", clinicLogo: photo("logo"), clinicPhotos: [photo("room")] } : {}),
  address, whatsApp: "9876500012", weeklyOff: [], email: "contact@clinic.test", adminEmail: "admin@clinic.test",
  password: PASSWORD, confirmPassword: PASSWORD, ...over,
});
/** Publishes through the real form route, with the code that was sent to the admin email. */
async function publish(kind: Kind, over: Record<string, unknown> = {}) {
  const body: any = form(kind, over);
  await request(app).post(api + "/onboarding/send-otp").send({ email: body.adminEmail });
  const otp = (await Otp.findOne({ email: String(body.adminEmail).toLowerCase() }))?.otp;
  return request(app).post(api + "/onboarding/" + kind).send({ ...body, otp });
}
const login = async (email: string, extra: Record<string, unknown> = {}) =>
  (await request(app).post(api + "/auth/login").send({ email, password: PASSWORD, ...extra })).body.data?.token as string;
const as = (token: string) => ({ Authorization: "Bearer " + token });
const visit = (doctorId: unknown, organizationId: unknown = null, id = "DZ-OLD-1") => Appointment.create({
  appointmentId: id, doctorId, organizationId, patientName: "Old Patient", patientPhone: "9000000001", patientAge: 30,
  appointmentDate: new Date(), timeSlot: "10:00 AM", notes: "Old visit", status: "CONFIRMED", source: "WEBSITE_FORM",
} as any);

beforeEach(async () => {
  await clearTestDatabase();
  clearLoginAttemptTracker();
  vi.restoreAllMocks();
});

describe("One admin email, one website per category", () => {
  it("never links an existing login to a new website", async () => {
    expect((await publish("only-doctor", { customSlug: "dr-old-doctor", email: "old@clinic.test" })).status).toBe(201);
    const old = await Doctor.findOne({ slug: "dr-old-doctor" });
    await visit(old!._id);
    const account = await User.findOne({ email: "admin@clinic.test" }).lean();

    // Same admin email in any letter case, different contact email.
    const again = await publish("only-doctor", { customSlug: "dr-new-doctor", email: "new@clinic.test", adminEmail: "Admin@Clinic.test", password: "Other@123", confirmPassword: "Other@123" });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("EMAIL_ALREADY_EXISTS");
    expect(await Doctor.countDocuments()).toBe(1);
    expect(await Website.countDocuments()).toBe(1);
    expect(await User.findOne({ email: "admin@clinic.test" }).lean()).toEqual(account);
  });

  it("allows the same admin email once in each of the other categories", async () => {
    expect((await publish("only-doctor")).status).toBe(201);
    expect((await publish("hospital")).status).toBe(201);
    const org = await Organization.findOne();
    expect((await publish("hospital-doctor", { organizationId: String(org!._id) })).status).toBe(201);
    expect(await User.countDocuments({ email: "admin@clinic.test" })).toBe(3);

    expect((await publish("hospital", { slug: "other-care" })).status).toBe(409);
    expect((await publish("hospital-doctor", { organizationId: String(org!._id), customSlug: "dr-second" })).status).toBe(409);
    expect(await Organization.countDocuments()).toBe(1);
    expect(await Doctor.countDocuments()).toBe(2);
  });

  it("lets two websites show the same contact email", async () => {
    expect((await publish("only-doctor", { customSlug: "dr-one", adminEmail: "one@clinic.test" })).status).toBe(201);
    expect((await publish("only-doctor", { customSlug: "dr-two", adminEmail: "two@clinic.test" })).status).toBe(201);
    // Neither admin can enter the other panel, even one whose login is the other website's contact email.
    const third = await publish("only-doctor", { customSlug: "dr-three", adminEmail: "contact@clinic.test", email: "x@clinic.test" });
    expect(third.status).toBe(201);
    const token = await login("contact@clinic.test");
    expect((await request(app).get(api + "/auth/me").set(as(token)).query({ targetSlug: "dr-one" })).status).toBe(403);
    expect((await request(app).get(api + "/auth/me").set(as(token)).query({ targetSlug: "dr-one", doctorSlug: "dr-one" })).status).toBe(403);
    expect((await request(app).get(api + "/auth/me").set(as(token)).query({ targetSlug: "dr-three" })).status).toBe(200);
  });

  it("a draft can never create or change a login", async () => {
    expect((await publish("hospital")).status).toBe(201);
    const before = await User.findOne({ email: "admin@clinic.test" }).lean();
    await request(app).post(api + "/onboarding/hospital").send(form("hospital", { slug: "draft-care", isDraft: true, password: "Other@123", confirmPassword: "Other@123" }));
    expect(await User.find().lean()).toEqual([before]);
  });
});

describe("Emails and OTP in the website forms", () => {
  it.each(["only-doctor", "hospital", "hospital-doctor"] as Kind[])("%s needs both emails and the code sent to the admin email", async (kind) => {
    const { org } = await createHospitalFixture({ slug: "parent-care", specialties: ["Cardiology"] });
    const over = kind === "hospital-doctor" ? { organizationId: String(org._id) } : {};
    const post = (body: object) => request(app).post(api + "/onboarding/" + kind).send(body);
    const count = async () => (await Doctor.countDocuments()) + (await Organization.countDocuments());
    const start = await count();

    for (const missing of ["email", "adminEmail"]) for (const value of ["", undefined]) {
      const res = await post(form(kind, { ...over, [missing]: value, otp: "123456" }));
      expect(res.status, missing).toBe(400);
      expect(res.body.code).toBe("VALIDATION_ERROR");
    }
    expect((await post(form(kind, over))).body.code).toBe("OTP_REQUIRED");

    // A code that reached the contact email proves nothing about the admin email.
    await request(app).post(api + "/onboarding/send-otp").send({ email: "contact@clinic.test" });
    const contactCode = (await Otp.findOne({ email: "contact@clinic.test" }))!.otp;
    expect((await post(form(kind, { ...over, otp: contactCode }))).status).toBe(400);
    expect(await count()).toBe(start);

    expect((await publish(kind, over)).status).toBe(201);
    expect((await User.findOne({ email: "admin@clinic.test" }))!.role).toBe(kind === "hospital" ? "HOSPITAL_ADMIN" : FORM[kind]);
    expect(await User.countDocuments({ email: "contact@clinic.test" })).toBe(0);

    // The form learns that the email is taken before a code is sent.
    const early = await request(app).post(api + "/onboarding/send-otp").send({ email: "ADMIN@clinic.test", formType: FORM[kind] });
    expect(early.status).toBe(409);
    expect(await Otp.countDocuments({ email: "admin@clinic.test" })).toBe(0);
  });
});

describe("Website link (slug)", () => {
  const available = async (query: object) => (await request(app).get(api + "/onboarding/check-slug").query(query)).body.available;

  it("always keeps dr- for doctors, in the forms and in the admin panels", async () => {
    expect((await publish("only-doctor", { customSlug: "parth-kadiya" })).body.data.doctor.slug).toBe("dr-parth-kadiya");
    const token = await login("admin@clinic.test");
    const change = (slug: string) => request(app).patch(api + "/doctors/me").set(as(token)).send({ slug });

    expect((await change("heart-expert")).body.data.doctor.slug).toBe("dr-heart-expert");
    expect((await Website.findOne())!.slug).toBe("dr-heart-expert");
    expect((await change("dr-Heart-Care")).body.data.doctor.slug).toBe("dr-heart-care");
    for (const bad of ["dr-", "dr", "a b", "dr--x", "dr-" + "a".repeat(60)]) expect((await change(bad)).status, bad).toBe(400);
    expect((await Doctor.findOne())!.slug).toBe("dr-heart-care");
    expect(await available({ type: "ONLY_DOCTOR", slug: "heart-care" })).toBe(false);
    expect((await request(app).get(api + "/auth/me").set(as(token)).query({ targetSlug: "dr-heart-care" })).status).toBe(200);
    expect((await request(app).get(api + "/auth/me").set(as(token)).query({ targetSlug: "dr-parth-kadiya" })).status).toBe(403);
  });

  it("allows the same doctor name once per category and once per hospital", async () => {
    const { org, token: orgToken } = await createHospitalFixture({ slug: "care-one", specialties: ["Cardiology"] });
    const { org: other } = await createHospitalFixture({ slug: "care-two", specialties: ["Cardiology"] });
    const inHospital = (id: unknown, n: string) => publish("hospital-doctor", { organizationId: String(id), customSlug: "dr-parth-kadiya", adminEmail: n + "@clinic.test" });
    expect((await inHospital(org._id, "a")).status).toBe(201); // Hospital doctor first: it must not hide the individual one.
    expect((await inHospital(other._id, "b")).status).toBe(201);
    expect((await publish("only-doctor", { customSlug: "dr-parth-kadiya", adminEmail: "solo@clinic.test" })).status).toBe(201);
    expect((await inHospital(org._id, "c")).status).toBe(409);
    expect((await publish("only-doctor", { customSlug: "dr-parth-kadiya", adminEmail: "d@clinic.test" })).status).toBe(409);

    // Each login opens its own panel only.
    const solo = await login("solo@clinic.test", { targetSlug: "dr-parth-kadiya" });
    expect((await request(app).get(api + "/auth/me").set(as(solo)).query({ targetSlug: "dr-parth-kadiya" })).status).toBe(200);
    expect((await request(app).get(api + "/auth/me").set(as(solo)).query({ targetSlug: "care-one", doctorSlug: "dr-parth-kadiya" })).status).toBe(403);

    // The hospital admin renames only their own doctor.
    const mine = await Doctor.findOne({ organizationId: org._id });
    expect((await request(app).patch(api + "/doctors/" + mine!._id).set(as(orgToken)).send({ slug: "parth-heart" })).body.data.doctor.slug).toBe("dr-parth-heart");
    expect(await Doctor.countDocuments({ slug: "dr-parth-kadiya" })).toBe(2);
    expect((await Website.findOne({ doctorId: mine!._id }))!.slug).toBe("care-one-dr-parth-heart");
  });

  it("does not let a hospital take a doctor's link, and moves its doctors with it", async () => {
    expect(await available({ type: "HOSPITAL", slug: "dr-care" })).toBe(false);
    expect((await publish("hospital", { slug: "dr-care" })).status).toBe(400);
    const { org, token } = await createHospitalFixture({ slug: "care-one" });
    const { doctor } = await createHospitalDoctorFixture(org._id, "care-one", { slug: "dr-a" });
    const change = (slug: string) => request(app).patch(api + "/organizations/me").set(as(token)).send({ slug });
    expect((await change("dr-care")).status).toBe(400);
    expect((await change("care-new")).status).toBe(200);
    expect((await Website.findOne({ doctorId: doctor._id }))!.slug).toBe("care-new-dr-a");
    expect((await Website.findOne({ websiteType: "HOSPITAL_CLINIC" }))!.slug).toBe("care-new");
  });

  it("changes nothing when the new link is taken", async () => {
    await createOnlyDoctorFixture({ slug: "dr-taken" });
    const { doctor, token } = await createOnlyDoctorFixture({ slug: "dr-mine" });
    expect((await request(app).patch(api + "/doctors/me").set(as(token)).send({ slug: "taken" })).status).toBe(409);
    expect((await Doctor.findById(doctor._id))!.slug).toBe("dr-mine");
    expect((await Website.findOne({ doctorId: doctor._id }))!.slug).toBe("dr-mine");
  });
});

describe("Deleting a website removes all of its data", () => {
  /** One row in every collection that can hold a website's data. */
  async function fill(doctorId: any, organizationId: any, tag: string) {
    const ref = { doctorId, organizationId };
    await visit(doctorId, organizationId, "DZ-" + tag);
    await ChatbotConversation.create({ ...ref, sessionId: "s-" + tag, conversationType: "PUBLIC", messages: [{ role: "user", content: "hello" }] } as any);
    await Review.collection.insertOne({ ...ref, patientName: tag } as any);
    await AIContent.collection.insertOne({ ...ref, targetId: doctorId, targetType: tag } as any);
    await ChatbotKnowledge.collection.insertOne({ ...ref, title: tag } as any);
    await Service.collection.insertOne({ ...ref, name: tag } as any);
    await SlotCounter.collection.insertOne({ ...ref, dateKey: tag, slotKey: "a" } as any);
    await Media.collection.insertOne({ ownerId: String(doctorId), publicId: "extra-" + tag } as any);
  }
  const DATA = { Appointment, ChatbotConversation, Review, AIContent, ChatbotKnowledge, Service, SlotCounter, Media, Website, Doctor, User, AdminSession, OnboardingDraft, Organization, Department };
  async function left() {
    const rows = await Promise.all(Object.entries(DATA).map(async ([name, model]) => [name, await (model as any).countDocuments()] as const));
    return Object.fromEntries(rows.filter(([, n]) => n > 0));
  }

  it.each(["self", "superadmin"])("individual doctor, deleted by %s; the same emails then start empty", async (by) => {
    const destroyed: string[] = [];
    vi.spyOn(MediaService, "destroyCloudinaryAsset").mockImplementation(async (id) => { destroyed.push(id); return true; });
    await publish("only-doctor", { customSlug: "dr-old-doctor" });
    const old = await Doctor.findOne();
    await fill(old!._id, null, "old");
    await OnboardingDraft.create({ formType: "ONLY_DOCTOR", email: "admin@clinic.test", currentStep: 2, formData: {}, expiresAt: new Date(Date.now() + 86400000) });
    const oldToken = await login("admin@clinic.test");
    await ChatbotConversation.create({ sessionId: "admin-chat", conversationType: "ADMIN", userId: old!.userId, messages: [{ role: "user", content: "today" }] } as any);

    const res = by === "self"
      ? await request(app).delete(api + "/auth/delete-account").set(as(oldToken)).send({ password: PASSWORD })
      : await request(app).delete(api + "/superadmin/doctors/" + old!._id).set(as((await createSuperadminFixture()).token));
    expect(res.status).toBe(200);
    if (by === "superadmin") await User.deleteMany({ role: "SUPERADMIN" });
    expect(await left()).toEqual({});
    expect(destroyed.sort()).toEqual(["extra-old", "face", "logo", "room"]);

    // A new doctor on the same emails and link.
    expect((await publish("only-doctor", { customSlug: "dr-old-doctor", doctorName: "New Doctor" })).status).toBe(201);
    expect((await request(app).get(api + "/appointments").set(as(oldToken))).status).toBe(401); // The old browser session is over.
    const token = await login("admin@clinic.test");
    expect((await request(app).get(api + "/appointments").set(as(token))).body.data.total).toBe(0);
    for (const conversationType of ["PUBLIC", "ADMIN"])
      expect((await request(app).get(api + "/chatbot/conversations").set(as(token)).query({ conversationType })).body.data.pagination.total).toBe(0);
    expect((await request(app).get(api + "/doctors/me").set(as(token))).body.data.doctor.doctorName).toBe("New Doctor");
  });

  it("deletes only the chosen category when one admin email has all three websites", async () => {
    await publish("only-doctor");
    await publish("hospital");
    const org = await Organization.findOne();
    await publish("hospital-doctor", { organizationId: String(org!._id) });
    const [solo, member] = [await Doctor.findOne({ organizationId: null }), await Doctor.findOne({ organizationId: org!._id })];
    await fill(solo!._id, null, "solo");
    await fill(member!._id, org!._id, "member");
    const { token } = await createSuperadminFixture();

    expect((await request(app).delete(api + "/superadmin/doctors/" + solo!._id).set(as(token))).status).toBe(200);
    expect((await User.find({ role: { $ne: "SUPERADMIN" } }).distinct("role")).sort()).toEqual(["HOSPITAL_ADMIN", "HOSPITAL_DOCTOR"]);
    expect(await Appointment.distinct("appointmentId")).toEqual(["DZ-member"]);
    expect(await ChatbotConversation.distinct("sessionId")).toEqual(["s-member"]);
    expect(await Website.countDocuments()).toBe(2);
  });

  it("removes one doctor of a hospital without touching the others", async () => {
    const { org, token } = await createHospitalFixture({ slug: "care-one" });
    const a = await createHospitalDoctorFixture(org._id, "care-one", { slug: "dr-a" });
    const b = await createHospitalDoctorFixture(org._id, "care-one", { slug: "dr-b" });
    await fill(a.doctor._id, org._id, "a");
    await fill(b.doctor._id, org._id, "b");
    expect((await request(app).delete(api + "/doctors/" + a.doctor._id).query({ permanent: "true" }).set(as(token))).status).toBe(200);
    for (const model of [Appointment, ChatbotConversation, Review, AIContent, ChatbotKnowledge, Service, SlotCounter])
      expect(await (model as any).distinct("doctorId"), (model as any).modelName).toEqual([b.doctor._id]);
    expect(await Doctor.countDocuments()).toBe(1);
    expect(await Organization.countDocuments()).toBe(1);
  });

  it.each(["self", "superadmin"])("hospital with its doctors, deleted by %s", async (by) => {
    const destroyed: string[] = [];
    vi.spyOn(MediaService, "destroyCloudinaryAsset").mockImplementation(async (id) => { destroyed.push(id); return true; });
    await publish("hospital");
    const org = await Organization.findOne();
    await publish("hospital-doctor", { organizationId: String(org!._id), adminEmail: "doc@clinic.test" });
    await fill((await Doctor.findOne())!._id, org!._id, "h");
    await Department.create({ organizationId: org!._id, name: "Cardiology", description: "Heart care" } as any);
    const token = await login("admin@clinic.test");
    const res = by === "self"
      ? await request(app).delete(api + "/auth/delete-account").set(as(token)).send({ password: PASSWORD })
      : await request(app).delete(api + "/superadmin/organizations/" + org!._id).set(as((await createSuperadminFixture()).token));
    expect(res.status).toBe(200);
    if (by === "superadmin") await User.deleteMany({ role: "SUPERADMIN" });
    expect(await left()).toEqual({});
    expect(destroyed.sort()).toEqual(["extra-h", "face", "h-building", "h-logo", "h-room"]);
  });

  it("keeps the login of another website whose admin email is this doctor's contact email", async () => {
    await publish("only-doctor", { customSlug: "dr-one", adminEmail: "one@clinic.test", email: "two@clinic.test" });
    await publish("only-doctor", { customSlug: "dr-two", adminEmail: "two@clinic.test" });
    const one = await Doctor.findOne({ slug: "dr-one" });
    await request(app).delete(api + "/superadmin/doctors/" + one!._id).set(as((await createSuperadminFixture()).token));
    expect(await login("two@clinic.test")).toBeTruthy();
    expect(await User.countDocuments({ email: "one@clinic.test" })).toBe(0);
  });

  it("retries a photo that Cloudinary did not delete", async () => {
    await publish("only-doctor");
    await Media.create({ ownerId: "x", ownerType: "DOCTOR", fileUrl: photo("face").url, publicId: "face", fileName: "f", mimeType: "image/jpeg", sizeBytes: 1, category: "DOCTOR_PHOTO", isAttached: true });
    const cloud = vi.spyOn(MediaService, "destroyCloudinaryAsset").mockResolvedValue(false);
    await request(app).delete(api + "/superadmin/doctors/" + (await Doctor.findOne())!._id).set(as((await createSuperadminFixture()).token));
    expect((await Media.find().lean()).map((m) => [m.publicId, m.isAttached])).toEqual([["face", false]]);
    await MediaService.cleanupOrphanedMedia(-1);
    expect(await Media.countDocuments()).toBe(1);
    cloud.mockResolvedValue(true);
    await MediaService.cleanupOrphanedMedia(-1);
    expect(await Media.countDocuments()).toBe(0);
  });
});
