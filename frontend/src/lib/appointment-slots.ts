import type { BookingDayOption } from "./appointment-schedule";
import * as React from "react";
import { watchVisits } from "./appointment-live";
import { apiClient } from "@/lib/api-client";

export interface LiveSlotOption {
  availableStarts?: string[];
  scheduledStart?: string;
  sessionLabel?: string;
  slotKey: string;
  startTime: string;
  endTime: string;
  displayLabel: string;
  maxPatients: number | null;
  bookedCount: number;
  remainingSeats: number | null;
  isFull: boolean;
  /** The slot has already ended today. Patients cannot book it online. */
  isPast?: boolean;
  currentServingToken: number;
  lastTokenNumber: number;
}

export interface LiveSlotsResponse {
  days?: BookingDayOption[];
  doctorId: string;
  doctorName: string;
  dateKey: string;
  dayOfWeek: string;
  isOpen: boolean;
  closedReason?: string;
  slots: LiveSlotOption[];
}

/**
 * Fetches configured consultation slots & live remaining capacity for a doctor + date.
 */
export async function fetchDoctorLiveSlots(params: {
  doctorId?: string;
  organizationId?: string;
  date: string;
}): Promise<LiveSlotsResponse | null> {
  if (!params.date || (!params.doctorId && !params.organizationId)) return null;
  try {
    const res = await apiClient.get<{
      success: boolean;
      data?: LiveSlotsResponse;
    }>("/appointments/slots", {
      params: {
        doctorId: params.doctorId,
        organizationId: params.organizationId,
        date: params.date,
      },
    });
    if (res?.success && res.data) {
      return res.data;
    }
    return null;
  } catch {
    return null;
  }
}

export function formatSlotSelectLabel(slot: LiveSlotOption): string {
  if (slot.scheduledStart) return slot.displayLabel;
  if (slot.isFull && slot.maxPatients !== null) {
    return `${slot.displayLabel} — FULL (${slot.bookedCount}/${slot.maxPatients})`;
  }
  if (slot.maxPatients !== null && slot.remainingSeats !== null) {
    return `${slot.displayLabel} (${slot.bookedCount}/${slot.maxPatients} booked, ${slot.remainingSeats} left)`;
  }
  return `${slot.displayLabel}${slot.bookedCount > 0 ? ` (${slot.bookedCount} booked)` : ""}`;
}

function timeLabel(value: number) {
  const hour = Math.floor(value / 60);
  return (hour % 12 || 12) + ":" + String(value % 60).padStart(2, "0") + (hour < 12 ? " AM" : " PM");
}
export function useConsultationTimes(
  open: boolean,
  doctorId: string | undefined,
  organizationId: string | undefined,
  date: string | undefined,
  choose: (v: string) => void
) {
  const [days, setDays] = React.useState<BookingDayOption[]>();
  const [times, setTimes] = React.useState<LiveSlotOption[]>([]);
  const [loading, setLoading] = React.useState(false);
  React.useEffect(() => {
    choose("");
    setTimes([]);
    setDays(undefined);
    setLoading(false);
    if (!open || !date || (!doctorId && !organizationId)) return;
    let gone = false,
      sequence = 0;
    const load = async () => {
      const request = ++sequence;
      const res = await fetchDoctorLiveSlots({ doctorId, organizationId, date });
      if (gone || request !== sequence) return;
      const options = (res?.slots || []).flatMap((slot) =>
        (slot.availableStarts || []).map((start) => {
          const n = Number(start.slice(0, 2)) * 60 + Number(start.slice(3));
          return {
            ...slot,
            scheduledStart: start,
            slotKey: slot.slotKey + "@" + start,
            sessionLabel: slot.displayLabel,
            displayLabel: timeLabel(n) + " – " + timeLabel(n + 12),
          };
        })
      );
      setLoading(false);
      setTimes(options);
      setDays(res?.days);
    };
    setLoading(true);
    void load();
    const stop = watchVisits(doctorId, organizationId, load);
    return () => {
      gone = true;
      stop();
    };
  }, [open, doctorId, organizationId, date, choose]);
  return { times, loading, days };
}
