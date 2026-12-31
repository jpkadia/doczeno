import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "@/app";
import { Doctor, Media, OnboardingDraft, Organization } from "@/models";
import { clearTestDatabase } from "./setup";
import { createHospitalFixture, createOnlyDoctorFixture } from "./helpers/fixtures";

const app = createApp();
const asset = (publicId: string) => ({ url: "https://res.cloudinary.com/doczeno/image/upload/" + publicId + ".jpg", publicId });
const media = (publicId: string, isAttached: boolean) => Media.create({
  ownerId: "someone", ownerType: "DOCTOR", fileUrl: asset(publicId).url, publicId, fileName: publicId + ".jpg",
  mimeType: "image/jpeg", sizeBytes: 10, category: "DOCTOR_PHOTO", isAttached,
});
const discard = (email: string, formType = "ONLY_DOCTOR") => request(app).delete("/api/v1/onboarding/draft").query({ formType, email });

beforeEach(clearTestDatabase);

describe("Photos after a website is published", () => {
  // The form saves itself while the website is being published and then clears its draft.
  it("keeps a published doctor's photo, logo and gallery when the draft is cleared", async () => {
    const { doctor } = await createOnlyDoctorFixture({ slug: "photo-clinic" });
    const photos = { doctorPhoto: asset("face"), clinicLogo: asset("logo"), clinicPhotos: [asset("room")] };
    await Doctor.updateOne({ _id: doctor._id }, { $set: photos });
    // "logo" is not marked as attached yet: the doctor's own record must be enough.
    await Promise.all([media("face", true), media("logo", false), media("room", true), media("unused", false)]);
    await OnboardingDraft.create({ formType: "ONLY_DOCTOR", email: "a@clinic.test", currentStep: 6,
      formData: { ...photos, old: asset("unused") }, expiresAt: new Date(Date.now() + 86400000) });

    expect((await discard("a@clinic.test")).status).toBe(200);
    expect(await Doctor.findById(doctor._id).lean()).toMatchObject(photos);
    expect((await Media.find().distinct("publicId")).sort()).toEqual(["face", "logo", "room"]);
    expect(await OnboardingDraft.countDocuments()).toBe(0);

    await request(app).delete("/api/v1/onboarding/draft").send({ publicIds: ["face"] });
    expect((await Doctor.findById(doctor._id).lean())?.doctorPhoto?.url).toBe(photos.doctorPhoto.url);
  });

  it("keeps a published hospital's logo and gallery when the draft is cleared", async () => {
    const { org } = await createHospitalFixture({ slug: "photo-hospital" });
    const photos = { logo: asset("h-logo"), galleryPhotos: [asset("h-room")] };
    await Organization.updateOne({ _id: org._id }, { $set: photos });
    await Promise.all([media("h-logo", false), media("h-room", false)]);
    await OnboardingDraft.create({ formType: "HOSPITAL", email: "h@clinic.test", currentStep: 4, formData: photos, expiresAt: new Date(Date.now() + 86400000) });
    await discard("h@clinic.test", "HOSPITAL");
    expect(await Organization.findById(org._id).lean()).toMatchObject(photos);
    expect(await Media.countDocuments()).toBe(2);
  });

  it("removes only the photo that was deleted, not the other one", async () => {
    const { doctor, token } = await createOnlyDoctorFixture({ slug: "photo-clinic" });
    await Doctor.updateOne({ _id: doctor._id }, { $set: { doctorPhoto: asset("face"), clinicLogo: asset("logo") } });
    await request(app).post("/api/v1/media/delete-asset").set("Authorization", "Bearer " + token).send({ publicId: "logo", assetUrl: asset("logo").url });
    const after = await Doctor.findById(doctor._id).lean();
    expect(after?.doctorPhoto?.publicId).toBe("face");
    expect(after?.clinicLogo?.publicId).toBeUndefined();
  });
});
