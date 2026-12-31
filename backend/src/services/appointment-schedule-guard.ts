import mongoose from "mongoose";
import { Appointment, Doctor, Organization } from "@/models";
import { AppointmentHold } from "@/models/AppointmentHold";
import { DAY_NAMES, getISTDateParts, isDayClosed } from "./appointment-schedule.service";
import { scheduledRanges, validWeek } from "./appointment-plan";
import { changed } from "./appointment-events";

mongoose.set("transactionAsyncLocalStorage", true);
function reject(message: string): never {
  throw Object.assign(new Error(message), { code: "SCHEDULE_CONFLICT", status: 409 });
}

/** Serialize against booking transactions. Don't silently move existing patients to an edited timetable. */
export async function scheduleWrite<T>(
  kind: "doctor" | "hospital",
  id: unknown,
  updates: { workingHours?: string; consultationHours?: string; weeklyOff?: string },
  save: () => Promise<T>
): Promise<T> {
  const raw = kind === "doctor" ? updates.consultationHours : updates.workingHours;
  if (raw === undefined && updates.weeklyOff === undefined) return save();
  if (raw !== undefined) {
    let days;
    try {
      days = JSON.parse(raw);
    } catch {
      reject("Use the weekly schedule editor.");
    }
    if (!validWeek(days)) reject("Use unique days and valid non-overlapping consultation hours.");
  }
  const result = await mongoose.connection.transaction(async () => {
    const filter = kind === "doctor" ? { _id: id } : { organizationId: id };
    await Doctor.updateMany(filter, { $inc: { bookingRevision: 1 } }, { timestamps: false });
    const doctors = await Doctor.find(filter).select("consultationHours organizationId weeklyOff").lean();
    const orgId = kind === "hospital" ? id : doctors[0]?.organizationId;
    const parent = orgId ? await Organization.findById(orgId).lean() : null;
    const today = getISTDateParts().dateStr;
    const doctorIds = doctors.map((d) => d._id);
    const bookings = await Appointment.find({
      doctorId: { $in: doctorIds },
      appointmentDate: { $gte: new Date(today + "T00:00:00+05:30") },
      status: { $ne: "CANCELLED" },
    })
      .select("doctorId slotKey appointmentDate status")
      .lean();
    const holds = await AppointmentHold.find({
      doctorId: { $in: doctorIds },
      dateKey: { $gte: today },
      expiresAt: { $gt: new Date() },
    }).lean();
    const counts = new Map<string, number>();
    for (const item of [...bookings, ...holds]) {
      const dayKey = "dateKey" in item ? item.dateKey : getISTDateParts(item.appointmentDate).dateStr;
      const day = DAY_NAMES[new Date(dayKey + "T00:00:00Z").getUTCDay()]!;
      const doc = doctors.find((d) => String(d._id) === String(item.doctorId))!;
      const own = kind === "doctor" ? { ...doc, ...updates } : doc;
      const hospital = kind === "hospital" ? { ...parent, ...updates } : parent;
      const ranges = scheduledRanges(own.consultationHours, hospital?.workingHours, day);
      const slot = ranges.find((r) => r.startTime + "-" + r.endTime === item.slotKey);
      const group = String(doc._id) + dayKey + item.slotKey;
      const total = (counts.get(group) || 0) + 1;
      counts.set(group, total);
      if (
        !slot ||
        total > (slot.maxPatients ?? 0) ||
        isDayClosed(day, own.consultationHours || hospital?.workingHours, own.weeklyOff).isClosed ||
        (hospital && isDayClosed(day, hospital.workingHours, hospital.weeklyOff).isClosed)
      ) {
        reject(
          "Schedule conflicts with bookings or a temporary hold on " +
            dayKey +
            ". Keep these hours or reschedule affected visits first."
        );
      }
    }
    return save();
  });
  changed(kind === "doctor" ? id : "", kind === "hospital" ? id : "");
  return result;
}
