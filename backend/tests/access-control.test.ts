import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createApp } from "@/app";
import { AdminSession, Doctor, Media, Organization, User } from "@/models";
import { MediaService } from "@/services/media.service";
import { AuthService, clearLoginAttemptTracker } from "@/services/auth.service";
import { clearTestDatabase } from "./setup";
import { createHospitalDoctorFixture, createHospitalFixture, createOnlyDoctorFixture, createSuperadminFixture } from "./helpers/fixtures";

const app = createApp();
const asset = (publicId: string) => ({ url: "https://res.cloudinary.com/doczeno/image/upload/" + publicId + ".jpg", publicId });
const upload = (publicId: string, ownerId?: unknown, createdAt = new Date()) => Media.create({
  ownerId: String(ownerId ?? "visitor"), ownerType: "DOCTOR", fileUrl: asset(publicId).url, publicId, fileName: publicId + ".jpg",
  mimeType: "image/jpeg", sizeBytes: 10, category: "DOCTOR_PHOTO", isAttached: Boolean(ownerId), createdAt,
} as any);
const remove = (body: Record<string, unknown>, token?: string) => {
  const call = request(app).post("/api/v1/media/delete-asset");
  return (token ? call.set("Authorization", "Bearer " + token) : call).send(body);
};
const patch = (path: string, token: string, body: Record<string, unknown>) =>
  request(app).patch("/api/v1" + path).set("Authorization", "Bearer " + token).send(body);

let destroyed: string[] = [];
beforeEach(async () => {
  await clearTestDatabase();
  clearLoginAttemptTracker();
  vi.restoreAllMocks();
  destroyed = [];
  vi.spyOn(MediaService, "destroyCloudinaryAsset").mockImplementation(async (id: string) => { destroyed.push(id); return true; });
});

describe("Accounts", () => {
  it.each(["SUPERADMIN", "HOSPITAL_ADMIN", "HOSPITAL_DOCTOR", "ONLY_DOCTOR", undefined])("nobody can register themselves as %s", async (role) => {
    const res = await request(app).post("/api/v1/auth/register").send({ email: "intruder@clinic.test", password: "Strong@123", name: "Intruder", role });
    expect(res.status).toBe(404);
    expect(res.headers["set-cookie"]).toBeUndefined();
    expect(JSON.stringify(res.body)).not.toContain("token");
    expect(await User.countDocuments()).toBe(0);
  });
});

describe("Deleting photos", () => {
  it("lets the form remove its own unused upload without a login", async () => {
    await upload("draft");
    expect((await remove({ publicId: "draft", assetUrl: asset("draft").url })).status).toBe(200);
    expect(destroyed).toEqual(["draft"]);
    expect(await Media.countDocuments()).toBe(0);
  });

  it("never deletes a live photo without a login, however it is addressed", async () => {
    const { doctor } = await createOnlyDoctorFixture({ slug: "dr-live" });
    const { org } = await createHospitalFixture({ slug: "live-hospital" });
    await Doctor.updateOne({ _id: doctor._id }, { $set: { doctorPhoto: asset("face"), clinicPhotos: [asset("room")] } });
    await Organization.updateOne({ _id: org._id }, { $set: { logo: asset("h-logo"), buildingPhoto: asset("h-building"), faviconUrl: asset("icon").url } });
    // "room" and the favicon were never recorded as in use, "h-building" has no record at all.
    await Promise.all([upload("face", doctor._id), upload("room"), upload("h-logo", org._id), upload("icon"), upload("mine")]);
    for (const id of ["face", "room", "h-logo", "h-building", "icon"]) {
      expect((await remove({ publicId: id })).status, id).toBe(401);
      expect((await remove({ assetUrl: asset(id).url, skipEntityUnset: true })).status, id).toBe(401);
      expect((await remove({ publicId: "mine", assetUrl: asset(id).url })).status, id).toBe(401);
    }
    expect(destroyed).toEqual([]);
    expect(await Media.countDocuments()).toBe(5);
    expect((await Doctor.findById(doctor._id).lean())?.doctorPhoto?.publicId).toBe("face");
    // A guessed id that no record knows is not passed on to the photo storage.
    expect((await remove({ publicId: "some/other/file" })).status).toBe(200);
    expect(destroyed).toEqual([]);
  });

  it("allows only the website's own admin, its hospital and the superadmin", async () => {
    const { org, token: hospital } = await createHospitalFixture({ slug: "care" });
    const { doctor, token: own } = await createHospitalDoctorFixture(org._id, { slug: "dr-own" } as any);
    const { token: colleague } = await createHospitalDoctorFixture(org._id, { slug: "dr-colleague", email: "colleague@care.test" } as any);
    const { token: stranger } = await createOnlyDoctorFixture({ slug: "dr-stranger" });
    const { token: otherHospital } = await createHospitalFixture({ slug: "other", email: "other@other.test" } as any);
    const { token: superadmin } = await createSuperadminFixture();
    await Organization.updateOne({ _id: org._id }, { $set: { logo: asset("h-logo") } });
    await upload("h-logo", org._id);
    for (const token of [stranger, colleague, otherHospital]) {
      await Media.deleteMany({ publicId: "face" });
      await upload("face", doctor._id);
      expect((await remove({ publicId: "face" }, token)).status).toBe(403);
    }
    // A doctor of the hospital does not manage the hospital's own photos.
    expect((await remove({ publicId: "h-logo" }, own)).status).toBe(403);
    expect(destroyed).toEqual([]);
    for (const token of [own, hospital, superadmin]) {
      await Media.deleteMany({ publicId: "face" });
      await upload("face", doctor._id);
      expect((await remove({ publicId: "face" }, token)).status).toBe(200);
    }
    expect((await remove({ publicId: "h-logo" }, hospital)).status).toBe(200);
    expect((await Organization.findById(org._id).lean())?.logo?.publicId).toBeUndefined();
  });

  it("does not accept a session that was logged out", async () => {
    const { doctor, user } = await createOnlyDoctorFixture({ slug: "dr-live" });
    await upload("face", doctor._id);
    const token = AuthService.generateToken(user, "ended-session");
    expect(await AdminSession.countDocuments()).toBe(0);
    expect((await remove({ publicId: "face" }, token)).status).toBe(401);
    expect(destroyed).toEqual([]);
  });

  it("does not let a website take over another website's photo", async () => {
    const { doctor: victim } = await createOnlyDoctorFixture({ slug: "dr-victim" });
    const { doctor: thief, token } = await createOnlyDoctorFixture({ slug: "dr-thief", email: "thief@clinic.test" } as any);
    await Doctor.updateOne({ _id: victim._id }, { $set: { doctorPhoto: asset("face") } });
    await upload("face", victim._id);
    const res = await patch("/doctors/" + thief._id, token, { doctorPhoto: asset("face") });
    expect([res.status, res.body.code]).toEqual([403, "PHOTO_NOT_YOURS"]);
    await patch("/doctors/" + thief._id, token, { faviconUrl: asset("face").url });
    expect((await remove({ publicId: "face" }, token)).status).toBe(403);
    expect((await Media.findOne({ publicId: "face" }))?.ownerId).toBe(String(victim._id));
    expect(destroyed).toEqual([]);
  });

  it("keeps photos added later in the admin panel when unused uploads are cleaned up", async () => {
    const { doctor, token } = await createOnlyDoctorFixture({ slug: "dr-live" });
    const { org } = await createHospitalFixture({ slug: "care" });
    const old = new Date(Date.now() - 3 * 86400000);
    await Promise.all(["room", "icon", "h-room", "unused"].map((id) => upload(id, undefined, old)));
    expect((await patch("/doctors/" + doctor._id, token, { clinicPhotos: [asset("room")], faviconUrl: asset("icon").url })).status).toBe(200);
    expect((await Media.find({ isAttached: true }).distinct("publicId")).sort()).toEqual(["icon", "room"]);
    // Saved before this fix: in use, but not recorded.
    await Organization.updateOne({ _id: org._id }, { $set: { galleryPhotos: [asset("h-room")] } });
    await MediaService.cleanupOrphanedMedia(24);
    expect(destroyed).toEqual(["unused"]);
    expect((await Media.find().distinct("publicId")).sort()).toEqual(["h-room", "icon", "room"]);
  });
});
