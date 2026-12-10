import mongoose, { Document, Schema, Model } from "mongoose";

export interface IOnboardingCategoriesConfig {
  portalEnabled: boolean;
  onlyDoctor: boolean;
  hospital: boolean;
  hospitalDoctor: boolean;
}

export interface IDefaultWebsiteControlsConfig {
  isWebsiteChatbotEnabled: boolean;
  isAdminChatbotEnabled: boolean;
  isFormBookingEnabled: boolean;
  isChatbotBookingEnabled: boolean;
  isAppointmentTrackingBoxEnabled: boolean;
  isChatbotTrackingEnabled: boolean;
  isAiRegenerateEnabled: boolean;
}

export interface IPlatformConfig extends Document {
  platformDomain: string;
  platformName: string;
  supportEmail?: string;
  deletedDoctorsCount: number;
  onboardingCategories: IOnboardingCategoriesConfig;
  defaultWebsiteControls: IDefaultWebsiteControlsConfig;
  updatedBy?: mongoose.Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const PlatformConfigSchema = new Schema<IPlatformConfig>(
  {
    platformDomain: {
      type: String,
      required: true,
      default: "doczeno.vercel.app",
      trim: true,
      lowercase: true,
    },
    platformName: {
      type: String,
      required: true,
      default: "Doczeno",
      trim: true,
    },
    supportEmail: {
      type: String,
      default: "support@doczeno.vercel.app",
      trim: true,
      lowercase: true,
    },
    deletedDoctorsCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    onboardingCategories: {
      portalEnabled: { type: Boolean, default: true },
      onlyDoctor: { type: Boolean, default: true },
      hospital: { type: Boolean, default: true },
      hospitalDoctor: { type: Boolean, default: true },
    },
    defaultWebsiteControls: {
      isWebsiteChatbotEnabled: { type: Boolean, default: true },
      isAdminChatbotEnabled: { type: Boolean, default: true },
      isFormBookingEnabled: { type: Boolean, default: true },
      isChatbotBookingEnabled: { type: Boolean, default: true },
      isAppointmentTrackingBoxEnabled: { type: Boolean, default: true },
      isChatbotTrackingEnabled: { type: Boolean, default: true },
      isAiRegenerateEnabled: { type: Boolean, default: false },
    },
    updatedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

export const PlatformConfig: Model<IPlatformConfig> =
  mongoose.models.PlatformConfig ||
  mongoose.model<IPlatformConfig>("PlatformConfig", PlatformConfigSchema);
