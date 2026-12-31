"use client";
import * as React from "react";
import { watchVisits } from "./appointment-live";
import { apiClient } from "./api-client";

type Receipt = { status: string; queueInfo: { queueMessage: string } };
export function useVisitReceipt(ticket?: string, doctor?: string, enabled = true) {
  const [live, setLive] = React.useState<Receipt>();
  React.useEffect(() => {
    setLive(undefined);
    if (!ticket || !enabled) return;
    let closed = false,
      generation = 0;
    const refresh = async () => {
      const request = ++generation;
      try {
        const next = await apiClient.post<Receipt>("/appointments/live-status", { ticket });
        if (!closed && generation === request) setLive(next);
      } catch (e: any) {
        if (closed || generation !== request) return;
        if (e.status === 404)
          setLive({ status: "REMOVED", queueInfo: { queueMessage: "Appointment removed." } });
        else
          setLive({
            status: "UNAVAILABLE",
            queueInfo: { queueMessage: "Live tracking is unavailable. Save your appointment ID." },
          });
      }
    };
    const stop = watchVisits(doctor, undefined, refresh);
    void refresh();
    return () => {
      closed = true;
      stop();
    };
  }, [ticket, doctor, enabled]);
  return live;
}
