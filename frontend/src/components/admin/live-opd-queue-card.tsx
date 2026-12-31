"use client";
import {watchVisits} from "@/lib/appointment-live";

import * as React from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { apiClient } from "@/lib/api-client";
import { toast } from "sonner";
import { Activity, ArrowRight, RefreshCw, Users, CheckCircle2, XCircle } from "lucide-react";

interface LiveQueueSlot {
  paused?:boolean;
  conflict?:boolean;
  resumeAt?:string;
  slotKey: string;
  displayLabel: string;
  maxPatients: number | null;
  bookedCount: number;
  remainingSeats: number | null;
  isFull: boolean;
  currentServingToken: number;
}

interface LiveQueueSummary {
  doctorId: string;
  doctorName: string;
  dateKey: string;
  activeSlotKey: string;
  currentServingToken: number;
  currentPatientName: string | null;
  nextTokenNumber: number | null;
  nextPatientName: string | null;
  waitingCount: number;
  completedCount: number;
  cancelledCount: number;
  noShowCount: number;
  slots: LiveQueueSlot[];
}

interface LiveOpdQueueCardProps {
  doctorId?: string;
  doctorOptions?: Array<{ id: string; doctorName: string; specialization?: string }>;
  onDoctorChange?: (doctorId: string) => void;
  refreshTrigger?: number;
  onQueueAdvanced?: () => void;
}

export function LiveOpdQueueCard({
  doctorId,
  doctorOptions,
  onDoctorChange,
  refreshTrigger = 0,
  onQueueAdvanced,
}: LiveOpdQueueCardProps) {
  const [selectedDoctorId, setSelectedDoctorId] = React.useState<string>(
    doctorId || doctorOptions?.[0]?.id || ""
  );
  const [selectedSlotKey, setSelectedSlotKey] = React.useState<string>("");
  const [summary, setSummary] = React.useState<LiveQueueSummary | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [advancing, setAdvancing] = React.useState(false);

  React.useEffect(() => {
    if (doctorId) {
      setSelectedDoctorId(doctorId);
    } else if (!selectedDoctorId && doctorOptions && doctorOptions.length > 0) {
      setSelectedDoctorId(doctorOptions[0]?.id || "");
    }
  }, [doctorId, doctorOptions, selectedDoctorId]);

  const effectiveDoctorId = doctorId || selectedDoctorId;

  const generation=React.useRef(0);
  const fetchQueue = React.useCallback(async (silent=false) => {
    const request=++generation.current;
    if (!effectiveDoctorId) return;
    if(!silent)setLoading(true);
    try {
      const res = await apiClient.get<{ success: boolean; data?: LiveQueueSummary }>(
        "/appointments/queue",
        {
          params: {
            doctorId: effectiveDoctorId,
            slotKey: selectedSlotKey || undefined,
          },
        }
      );
      if (res?.success && res.data && request===generation.current) {
        setSummary(res.data);
        if (selectedSlotKey && !res.data.slots.some(s=>s.slotKey===selectedSlotKey)) {
          setSelectedSlotKey(res.data.activeSlotKey);
        }
      }
    } catch {
      // Silent fallback if no appointments yet
    } finally {
      setLoading(false);
    }
  }, [effectiveDoctorId, selectedSlotKey]);

  React.useEffect(() => {
    void fetchQueue();
    return effectiveDoctorId ? watchVisits(effectiveDoctorId,undefined,()=>fetchQueue(true)) : undefined;
  }, [fetchQueue, refreshTrigger,effectiveDoctorId]);

  const handleCallNext = async () => {
    if (!effectiveDoctorId) return;
    ++generation.current;
    setAdvancing(true);
    try {
      const res = await apiClient.post<{
        success: boolean;
        message?: string;
        data?: LiveQueueSummary;
      }>("/appointments/queue/next", {
        doctorId: effectiveDoctorId,
        date: summary?.dateKey,
        slotKey: selectedSlotKey || summary?.activeSlotKey,
        expectedToken:summary?.currentServingToken, expectedNext:summary?.nextTokenNumber,
        completeCurrent: true,
      });

      if (res?.success && res.data) {
        setSummary(res.data);
        toast.success(
          res.data.currentServingToken > 0
            ? `Now serving Token #${res.data.currentServingToken}${res.data.currentPatientName ? ` (${res.data.currentPatientName})` : ""}`
            : "OPD queue cleared for current slot."
        );
        onQueueAdvanced?.();
      }
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to advance OPD queue");
    } finally {
      setAdvancing(false);
      void fetchQueue(true);
    }
  };

  const adjust=async(operation:"pause"|"resume"|"delay")=>{
    if(!effectiveDoctorId || !summary)return;
    setAdvancing(true);
    try{
      const res=await apiClient.post<{data:LiveQueueSummary}>("/appointments/queue/next",{
        doctorId:effectiveDoctorId,slotKey:summary.activeSlotKey,operation,date:summary.dateKey,
      });
      setSummary(res.data);
    }catch(e){toast.error(e instanceof Error?e.message:"Unable to update queue");}
    finally{setAdvancing(false);}
  };
  if (!effectiveDoctorId) return null;

  const activeSlotObj = summary?.slots.find((s) => s.slotKey === (selectedSlotKey || summary.activeSlotKey));

  return (
    <Card className="bg-white border-slate-200 rounded-xl shadow-2xs overflow-hidden">
      <CardContent className="p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div className="flex items-center gap-3 flex-wrap">
            <div className="h-10 w-10 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center shrink-0">
              <Activity className="h-5 w-5 text-[#1a76d1]" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-sm font-bold text-slate-900 tracking-tight">Live OPD Queue</h3>
                <Badge variant="outline" className="bg-blue-50 text-[#1560aa] border-blue-200 text-[10px] font-semibold">
                  Today • {summary?.dateKey || "Live"}
                </Badge>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                12 minutes per visit · Ordered by reserved time · Tokens stay with their patients
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {activeSlotObj && <>
              {activeSlotObj.conflict && <span className="text-xs text-red-700">Schedule conflict. Review existing visits.</span>}
              <Button size="sm" variant="outline" disabled={advancing} onClick={()=>adjust(activeSlotObj.paused?"resume":"pause")}>
                {activeSlotObj.paused?"Reopen bookings":"Pause bookings"}
              </Button>
              {!activeSlotObj.paused && <Button size="sm" variant="outline" disabled={advancing} onClick={()=>adjust("delay")}>Delay +15 min</Button>}
              {activeSlotObj.resumeAt && Date.parse(activeSlotObj.resumeAt)>Date.now() && <Button size="sm" variant="outline" disabled={advancing} onClick={()=>adjust("resume")}>
                Clear delay · {new Date(activeSlotObj.resumeAt).toLocaleTimeString("en-IN",{timeZone:"Asia/Kolkata",hour:"numeric",minute:"2-digit"})}
              </Button>}
            </>}
            {doctorOptions && doctorOptions.length > 0 && (
              <select
                disabled={advancing}
                value={effectiveDoctorId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setSummary(null);
                  setSelectedDoctorId(nextId);
                  setSelectedSlotKey("");
                  onDoctorChange?.(nextId);
                }}
                aria-label="Select doctor for Live OPD Queue"
                className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 outline-none focus:ring-1 focus:ring-[#1a76d1] focus:border-[#1a76d1]"
              >
                {doctorOptions.map((doc) => (
                  <option key={doc.id} value={doc.id}>
                    Dr. {doc.doctorName}{doc.specialization ? ` (${doc.specialization})` : ""}
                  </option>
                ))}
              </select>
            )}

            {summary && summary.slots.length > 0 && (
              <select
                value={selectedSlotKey || summary.activeSlotKey}
                disabled={advancing}
                onChange={(e) => {setSummary(null);setSelectedSlotKey(e.target.value);}}
                aria-label="Select time slot for Live OPD Queue"
                className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 outline-none focus:ring-1 focus:ring-[#1a76d1] focus:border-[#1a76d1]"
              >
                {summary.slots.map((sl) => (
                  <option key={sl.slotKey} value={sl.slotKey}>
                    {sl.displayLabel}
                    {sl.maxPatients !== null ? ` (${sl.bookedCount}/${sl.maxPatients})` : ` (${sl.bookedCount} booked)`}
                  </option>
                ))}
              </select>
            )}

            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={loading}
              onClick={()=>void fetchQueue()}
              className="h-8 w-8 p-0 border-slate-200 text-slate-600 hover:text-[#1560aa] hover:bg-blue-50"
              title="Refresh live queue"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin text-[#1a76d1]" : ""}`} />
            </Button>

            <Button
              type="button"
              size="sm"
              disabled={advancing || (!summary?.nextTokenNumber && !summary?.currentServingToken)}
              onClick={handleCallNext}
              className="h-8 px-3.5 rounded-lg bg-[#1a76d1] hover:bg-[#1560aa] text-white font-semibold text-xs flex items-center gap-1.5 shadow-xs disabled:opacity-50"
            >
              <span>
                {advancing
                  ? "Calling..."
                  : summary?.nextTokenNumber
                  ? `Call Next (#${summary.nextTokenNumber})`
                  : summary?.currentServingToken
                  ? `Finish Token #${summary.currentServingToken}`
                  : "No Waiting Tokens"}
              </span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="rounded-xl bg-blue-50/60 border border-blue-200 px-3.5 py-2.5">
            <span className="text-[10px] uppercase tracking-wider text-[#1560aa] font-semibold block">
              Now Serving
            </span>
            <div className="flex items-baseline gap-2 mt-0.5">
              <span className="text-lg font-extrabold font-mono text-slate-900">
                {summary && summary.currentServingToken > 0
                  ? `Token #${summary.currentServingToken}`
                  : "Not Started"}
              </span>
            </div>
            <span className="text-[11px] text-slate-500 truncate block">
              {summary?.currentPatientName || "Waiting to start OPD"}
            </span>
          </div>

          <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5">
            <span className="text-[10px] uppercase tracking-wider text-sky-700 font-semibold block">
              Next In Queue
            </span>
            <span className="text-lg font-extrabold font-mono text-slate-900 block mt-0.5">
              {summary?.nextTokenNumber ? `Token #${summary.nextTokenNumber}` : "—"}
            </span>
            <span className="text-[11px] text-slate-500 truncate block">
              {summary?.nextPatientName || "No patient waiting"}
            </span>
          </div>

          <div className="rounded-xl bg-amber-50/50 border border-amber-200 px-3.5 py-2.5">
            <span className="text-[10px] uppercase tracking-wider text-amber-700 font-semibold flex items-center gap-1">
              <Users className="h-3 w-3" />
              Waiting / Done
            </span>
            <span className="text-lg font-extrabold text-slate-900 block mt-0.5">
              {summary?.waitingCount ?? 0}{" "}
              <span className="text-xs font-medium text-slate-600">
                waiting • {summary?.completedCount ?? 0} done
              </span>
            </span>
            <span className="text-[11px] text-slate-500 flex items-center gap-2">
              <span className="inline-flex items-center gap-0.5 text-rose-600 font-medium">
                <XCircle className="h-3 w-3 text-rose-500" /> {summary?.cancelledCount ?? 0} cancelled
              </span>
            </span>
          </div>

          <div className="rounded-xl bg-emerald-50/40 border border-emerald-200 px-3.5 py-2.5">
            <span className="text-[10px] uppercase tracking-wider text-emerald-700 font-semibold flex items-center gap-1">
              <CheckCircle2 className="h-3 w-3" />
              Slot Capacity
            </span>
            <span className="text-lg font-extrabold font-mono text-slate-900 block mt-0.5">
              {activeSlotObj
                ? activeSlotObj.maxPatients !== null
                  ? `${activeSlotObj.bookedCount}/${activeSlotObj.maxPatients}`
                  : `${activeSlotObj.bookedCount} / ∞`
                : "—"}
            </span>
            <span
              className={`text-[11px] block font-medium ${
                activeSlotObj?.isFull
                  ? "text-rose-600"
                  : activeSlotObj?.remainingSeats !== null
                  ? "text-emerald-700"
                  : "text-slate-500"
              }`}
            >
              {activeSlotObj
                ? activeSlotObj.isFull
                  ? "Slot Capacity Full"
                  : activeSlotObj.remainingSeats !== null
                  ? `${activeSlotObj.remainingSeats} seats left`
                  : "Unlimited capacity"
                : "Select slot"}
            </span>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
