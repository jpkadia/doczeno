import { apiClient } from "./api-client";
import { watchVisits } from "./appointment-live";

type Row = { _id: string; appointmentDate: string };
type Page = { success: boolean; data?: { appointments: Row[]; totalPages: number } };

// Older history stays paginated. Always include every current and future appointment,
// even when tomorrow's bookings fill the first page before today's OPD starts.
export function watchAdminVisits(
  doctor: string | undefined,
  org: string | undefined,
  apply: (rows: Row[]) => void
) {
  let closed = false,
    serial = 0;
  const load = async () => {
    const request = ++serial;
    const rows = new Map<string, Row>();
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    const cutoff = Date.parse(today + "T00:00:00+05:30");
    try {
      for (let page = 1; ; page++) {
        const res = await apiClient.get<Page>("/appointments", { params: { page, limit: 100 } });
        if (closed || serial !== request || !res.success || !res.data) return;
        const { appointments, totalPages } = res.data;
        for (const row of appointments) rows.set(row._id, row);
        if (
          !appointments.length ||
          !Number.isInteger(totalPages) ||
          page >= totalPages ||
          Date.parse(appointments[appointments.length - 1]!.appointmentDate) < cutoff
        )
          break;
      }
      apply(Array.from(rows.values()));
    } catch {
      /* Retain the last complete list until reconnect. */
    }
  };
  void load();
  const stop = watchVisits(doctor, org, load);
  return () => {
    closed = true;
    stop();
  };
}
