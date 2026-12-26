import mongoose, { Schema, Model } from "mongoose";

/** Wrong ID/mobile attempts, shared by every server instance and removed by MongoDB when the lock ends. */
export interface IAppointmentAccessAttempt {
  _id: string;
  count: number;
  expiresAt: Date;
}

const AppointmentAccessAttemptSchema = new Schema<IAppointmentAccessAttempt>(
  {
    _id: { type: String, required: true },
    count: { type: Number, required: true },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false }
);
AppointmentAccessAttemptSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const AppointmentAccessAttempt: Model<IAppointmentAccessAttempt> =
  mongoose.models.AppointmentAccessAttempt ||
  mongoose.model<IAppointmentAccessAttempt>("AppointmentAccessAttempt", AppointmentAccessAttemptSchema);
