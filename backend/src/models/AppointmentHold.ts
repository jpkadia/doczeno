import { Schema, model, models, Model, Types } from "mongoose";
type Hold = {
  _id: string;
  doctorId: Types.ObjectId;
  owner: string;
  ip?: string;
  phoneKey?: string;
  dateKey: string;
  slotKey: string;
  start: string;
  expiresAt: Date;
};
const schema = new Schema<Hold>({
  _id: String,
  doctorId: Schema.Types.ObjectId,
  dateKey: String,
  slotKey: String,
  start: String,
  owner: String,
  ip: { type: String, index: true },
  phoneKey: { type: String, index: true },
  expiresAt: Date,
});
schema.index({ doctorId: 1, dateKey: 1, start: 1 }, { unique: true });
schema.index({ owner: 1 }, { unique: true });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
schema.index({ ip: 1, expiresAt: 1 });
schema.index({ doctorId: 1, phoneKey: 1, expiresAt: 1 });
export const AppointmentHold =
  (models.AppointmentHold as Model<Hold>) || model<Hold>("AppointmentHold", schema);
