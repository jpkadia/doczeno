"use client";
import {watchVisits} from "@/lib/appointment-live";

import * as React from "react";
import { useState } from "react";
import { Search, Calendar, Clock, User, Stethoscope, Building2, CheckCircle2, Clock3, AlertCircle, XCircle, AlertTriangle, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useWebsiteThemeMode } from "./website-mode-context";
import { resolveThemePalette } from "@/lib/theme-palettes";
import { apiClient } from "@/lib/api-client";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

interface AppointmentStatusSectionProps {
  slug: string;
  doctorSlug?: string;
  selectedTheme?: string;
  themeVariant?: "clinical" | "minimal" | "compact";
  title?: string;
  description?: string;
  embedded?: boolean;
}

interface AppointmentStatusData {
  liveTicket?:string;liveDoctor?:string;checkedInAt?:string;
  appointmentId: string;
  tokenNumber?: number | null;
  slotKey?: string;
  status: "PENDING" | "CONFIRMED" | "COMPLETED" | "CANCELLED" | "NO_SHOW" | "PATIENT_NOT_COME";
  patientName: string;
  patientAge?: number;
  appointmentDate: string;
  timeSlot: string;
  notes?: string;
  doctorName?: string;
  doctorSpecialization?: string;
  hospitalName?: string;
  createdAt?: string;
  queueInfo?: {
    tokenNumber: number | null;
    slotKey: string;
    slotLabel: string;
    currentServingToken: number;
    patientsAhead: number;
    isYourTurn: boolean;
    isNext: boolean;
    queueMessage: string;
  };
}

export function AppointmentStatusSection({
  slug,
  doctorSlug,
  selectedTheme,
  themeVariant = "clinical",
  title = "Appointment Status",
  description = "Enter your Appointment ID or your full registered mobile number to track your booking.",
  embedded = false,
}: AppointmentStatusSectionProps) {
  const { isDark } = useWebsiteThemeMode();
  const theme = resolveThemePalette(selectedTheme);
  const [appointmentIdInput, setAppointmentIdInput] = useState("");
  const [phoneInput, setPhoneInput] = useState("");
  const [loading, setLoading] = useState(false);
  // One mobile number may have several visits, for example a family's.
  const [results, setResults] = useState<AppointmentStatusData[]>([]);
  const [foundByPhone, setFoundByPhone] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [confirmCancelId, setConfirmCancelId] = useState<string | null>(null);

  const liveKey=JSON.stringify(results.map(r=>[r.liveDoctor,r.liveTicket]));
  React.useEffect(()=>{
    const items=JSON.parse(liveKey) as [string,string][];
    let gone=false;
    const stops=items.filter(([,t])=>!!t).map(([doctor,ticket])=>watchVisits(doctor,undefined,async()=>{
      try{
        const fresh=await apiClient.post<Pick<AppointmentStatusData,"queueInfo"|"status"|"checkedInAt">>("/appointments/live-status",{ticket});
        if(!gone)setResults(prev=>prev.map(r=>r.liveTicket===ticket ? {...r,...fresh}:r));
      }catch(error:any){
        if(!gone && [403,404].includes(error.status)){
          setResults(prev=>prev.filter(r=>r.liveTicket!==ticket));
          setErrorMsg(error.status===404?"This appointment was removed.":"Live tracking ended. Check your appointment again.");
        }
      }
    }));
    return ()=>{gone=true;stops.forEach(stop=>stop());};
  },[liveKey]);

  const handleCheckStatus = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    let cleanId = appointmentIdInput.trim().toUpperCase();
    let phone = phoneInput.trim();
    // A mobile number typed into the ID box is still a mobile number.
    if (!phone && /^(?:\+?91)?[6-9]\d{9}$/.test(cleanId.replace(/[\s-]/g, ""))) {
      phone = cleanId;
      cleanId = "";
    }
    if (!cleanId && !phone) {
      setErrorMsg("Please enter your Appointment ID (e.g. DZ-7K4M-9QXT) or your full mobile number");
      return;
    }
    if (!cleanId && phone.replace(/\D/g, "").length < 10) {
      setErrorMsg("Please enter the full 10-digit mobile number used for this booking");
      return;
    }

    setLoading(true);
    setErrorMsg(null);
    setResults([]);
    setConfirmCancelId(null);

    try {
      const res: any = await apiClient.post("/appointments/check-status", {
        ...(cleanId ? { appointmentId: cleanId } : {}),
        ...(phone ? { phone } : {}),
        slug,
        doctorSlug,
      });

      if (res?.success && res.data) {
        setResults(res.appointments ?? [res.data]);
        setFoundByPhone(res.foundBy === "PHONE");
      } else {
        setErrorMsg("Appointment not found. Please check what you entered.");
      }
    } catch (err: any) {
      const msg =
        err?.data?.error ||
        err?.response?.data?.error ||
        err?.message ||
        "Could not find an appointment under this clinic/hospital.";
      setErrorMsg(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleCancelAppointment = async (targetAppointmentId: string) => {
    const result = results.find((r) => r.appointmentId === targetAppointmentId);
    if (!result || foundByPhone) return;
    if (phoneInput.replace(/\D/g, "").length < 10) {
      toast.error("To cancel, please enter the full mobile number used for this booking.");
      return;
    }
    setCancelling(true);
    try {
      const res: any = await apiClient.post("/appointments/cancel", {
        appointmentId: result.appointmentId,
        phone: phoneInput.trim(),
        slug,
        doctorSlug,
      });

      if (res?.success) {
        toast.success(res?.message || "Appointment successfully cancelled.");
        setResults((prev) =>
          prev.map((item) =>
            item.appointmentId === result.appointmentId ? { ...item, status: "CANCELLED" } : item
          )
        );
        setConfirmCancelId(null);
      } else {
        toast.error(res?.error || "Could not cancel appointment.");
      }
    } catch (err: any) {
      toast.error(err?.data?.error || err?.response?.data?.error || "Error cancelling appointment.");
    } finally {
      setCancelling(false);
    }
  };

  const getStatusBadge = (status: AppointmentStatusData["status"]) => {
    switch (status) {
      case "CONFIRMED":
        return (
          <Badge className="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold flex items-center gap-1.5 px-3 py-1">
            <CheckCircle2 className="h-3.5 w-3.5" />
            Confirmed
          </Badge>
        );
      case "PENDING":
        return (
          <Badge className="bg-amber-500 hover:bg-amber-600 text-white font-semibold flex items-center gap-1.5 px-3 py-1">
            <Clock3 className="h-3.5 w-3.5" />
            Pending Confirmation
          </Badge>
        );
      case "COMPLETED":
        return (
          <Badge
            className="hover:opacity-90 text-white font-semibold flex items-center gap-1.5 px-3 py-1"
            style={{ backgroundColor: theme.primary }}
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            Completed
          </Badge>
        );
      case "CANCELLED":
        return (
          <Badge className="bg-rose-600 hover:bg-rose-700 text-white font-semibold flex items-center gap-1.5 px-3 py-1">
            <XCircle className="h-3.5 w-3.5" />
            Cancelled
          </Badge>
        );
      case "NO_SHOW":
      case "PATIENT_NOT_COME":
        return (
          <Badge className="bg-slate-500 hover:bg-slate-600 text-white font-semibold flex items-center gap-1.5 px-3 py-1">
            <AlertCircle className="h-3.5 w-3.5" />
            Patient Did Not Attend
          </Badge>
        );
      default:
        return (
          <Badge variant="outline" className="font-semibold">
            {status}
          </Badge>
        );
    }
  };

  const formatDate = (dateString?: string) => {
    if (!dateString) return "N/A";
    const d = new Date(dateString);
    if (isNaN(d.getTime())) return dateString;
    return d.toLocaleDateString("en-IN", {
      weekday: "short",
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  };

  const innerContent = (
    <div className="space-y-5">
            {/* Search Input Form */}
            <form onSubmit={handleCheckStatus} className="flex flex-col gap-2.5 max-w-md mx-auto">
              <div className="relative">
                <Input
                  type="text"
                  aria-label="Appointment ID"
                  placeholder="ID (e.g. DZ-7K4M-9QXT)"
                  value={appointmentIdInput}
                  onChange={(e) => setAppointmentIdInput(e.target.value)}
                  className={cn(
                    "uppercase font-mono tracking-wider text-sm placeholder:tracking-normal placeholder:capitalize pl-3.5 pr-8 h-10 rounded-xl transition-all shadow-xs",
                    "border",
                    "focus:border-[var(--theme-primary)] focus-visible:border-[var(--theme-primary)]",
                    "focus:ring-2 focus:ring-[var(--theme-primary)]/30 focus-visible:ring-2 focus-visible:ring-[var(--theme-primary)]/30 focus-visible:ring-offset-0",
                    isDark
                      ? "text-white placeholder:text-slate-400"
                      : "text-slate-900 placeholder:text-slate-400"
                  )}
                  style={{
                    backgroundColor: isDark ? "var(--theme-inner-card-bg, #0a2e22)" : "#ffffff",
                    borderColor: "var(--theme-card-border, rgba(5, 150, 105, 0.25))",
                  }}
                  autoComplete="off"
                />
              </div>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <div className="relative flex-1">
                  <Input
                    type="tel"
                    inputMode="tel"
                    maxLength={20}
                    aria-label="Mobile number used for booking"
                    placeholder="or mobile number"
                    value={phoneInput}
                    onChange={(e) => setPhoneInput(e.target.value)}
                    className={cn(
                      "text-sm pl-3.5 pr-3 h-10 rounded-xl transition-all shadow-xs",
                      "border",
                      "focus:border-[var(--theme-primary)] focus-visible:border-[var(--theme-primary)]",
                      "focus:ring-2 focus:ring-[var(--theme-primary)]/30 focus-visible:ring-2 focus-visible:ring-[var(--theme-primary)]/30 focus-visible:ring-offset-0",
                      isDark
                        ? "text-white placeholder:text-slate-400"
                        : "text-slate-900 placeholder:text-slate-400"
                    )}
                    style={{
                      backgroundColor: isDark ? "var(--theme-inner-card-bg, #0a2e22)" : "#ffffff",
                      borderColor: "var(--theme-card-border, rgba(5, 150, 105, 0.25))",
                    }}
                    autoComplete="off"
                  />
                </div>
                <Button
                  type="submit"
                  disabled={loading}
                  className="h-10 rounded-xl font-bold text-xs sm:text-sm px-6 text-white shadow-md hover:shadow-lg transition-all shrink-0"
                  style={{
                    backgroundColor: theme.primary,
                  }}
                >
                  {loading ? "Checking..." : "Check Status"}
                </Button>
              </div>
            </form>

            {/* Error Message */}
            {errorMsg && (
              <div className="p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs sm:text-sm text-center flex items-center justify-center gap-2 max-w-md mx-auto">
                <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
                <span>{errorMsg}</span>
              </div>
            )}

            {/* Search Result Card */}
            {results.map((result, index) => (
              <div
                key={index}
                className={cn(
                  "rounded-2xl border p-5 sm:p-6 space-y-5 animate-in fade-in-50 shadow-md",
                  isDark ? "text-slate-100" : "text-slate-800"
                )}
                style={{
                  backgroundColor: isDark ? "var(--theme-inner-card-bg, rgba(255, 255, 255, 0.05))" : "var(--theme-section-alt-bg, #f1f5f9)",
                  borderColor: "var(--theme-card-border, rgba(5, 150, 105, 0.25))",
                }}
              >
                <div className={cn("flex flex-wrap items-center justify-between gap-3 pb-4 border-b", isDark ? "border-slate-700" : "border-slate-200")}>
                  <div>
                    <span className={cn("text-[11px] uppercase tracking-wider font-semibold block", isDark ? "text-slate-400" : "text-slate-500")}>
                      Appointment ID &amp; Token
                    </span>
                    <div className="flex flex-wrap items-center gap-2.5 mt-0.5">
                      <span className={cn("text-xl font-bold font-mono", isDark ? "text-white" : "text-slate-900")}>
                        {result.appointmentId}
                      </span>
                      {typeof (result.tokenNumber ?? result.queueInfo?.tokenNumber) === "number" && (
                        <Badge className="bg-emerald-600 hover:bg-emerald-600 text-white font-mono text-xs px-2.5 py-0.5">
                          Token #{result.tokenNumber ?? result.queueInfo?.tokenNumber}
                        </Badge>
                      )}
                    </div>
                  </div>
                  <div>{getStatusBadge(result.status)}{result.checkedInAt && (result.status === "PENDING" || result.status === "CONFIRMED") && " · Checked in"}</div>
                </div>

                {/* Live OPD Queue Tracker Banner */}
                {result.queueInfo && (result.status === "PENDING" || result.status === "CONFIRMED") && (
                  <div
                    className={cn(
                      "rounded-xl border px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2",
                      result.queueInfo.isYourTurn
                        ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-700 dark:text-emerald-300"
                        : isDark
                        ? "bg-white/5 border-white/15 text-slate-200"
                        : "bg-blue-50/80 border-blue-200 text-slate-800"
                    )}
                  >
                    <div className="space-y-0.5">
                      <span className="text-[10px] font-bold uppercase tracking-wider opacity-80 block">
                        Live OPD Queue Status
                      </span>
                      <p className="text-xs sm:text-sm font-semibold">
                        {result.queueInfo.queueMessage}
                      </p>
                    </div>
                    {result.queueInfo.currentServingToken > 0 && (
                      <div className="text-right shrink-0">
                        <span className="text-[10px] uppercase tracking-wider opacity-75 block">
                          Now Serving
                        </span>
                        <span className="text-base font-black font-mono">
                          Token #{result.queueInfo.currentServingToken}
                        </span>
                      </div>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs sm:text-sm">
                  {/* Patient Details */}
                  <div className="space-y-1">
                    <span className={cn("flex items-center gap-1.5 text-xs font-medium", isDark ? "text-slate-400" : "text-slate-500")}>
                      <User className="h-3.5 w-3.5 text-slate-400" /> Patient Name
                    </span>
                    <p className={cn("font-semibold", isDark ? "text-white" : "text-slate-900")}>
                      {result.patientName} {result.patientAge ? `(${result.patientAge} yrs)` : ""}
                    </p>
                  </div>

                  {/* Doctor Details */}
                  {result.doctorName && (
                    <div className="space-y-1">
                      <span className={cn("flex items-center gap-1.5 text-xs font-medium", isDark ? "text-slate-400" : "text-slate-500")}>
                        <Stethoscope className="h-3.5 w-3.5 text-[var(--theme-primary)]" /> Doctor
                      </span>
                      <p className={cn("font-semibold", isDark ? "text-white" : "text-slate-900")}>
                        Dr. {result.doctorName}
                        {result.doctorSpecialization && (
                          <span className={cn("text-xs font-normal block", isDark ? "text-slate-400" : "text-slate-500")}>
                            {result.doctorSpecialization}
                          </span>
                        )}
                      </p>
                    </div>
                  )}

                  {/* Date & Slot */}
                  <div className="space-y-1">
                    <span className={cn("flex items-center gap-1.5 text-xs font-medium", isDark ? "text-slate-400" : "text-slate-500")}>
                      <Calendar className="h-3.5 w-3.5 text-[var(--theme-primary)]" /> Appointment Date
                    </span>
                    <p className={cn("font-semibold", isDark ? "text-white" : "text-slate-900")}>
                      {formatDate(result.appointmentDate)}
                    </p>
                  </div>

                  <div className="space-y-1">
                    <span className={cn("flex items-center gap-1.5 text-xs font-medium", isDark ? "text-slate-400" : "text-slate-500")}>
                      <Clock className="h-3.5 w-3.5 text-[var(--theme-primary)]" /> Time Slot
                    </span>
                    <p className={cn("font-semibold", isDark ? "text-white" : "text-slate-900")}>{result.timeSlot}</p>
                  </div>

                  {/* Hospital Info if applicable */}
                  {result.hospitalName && (
                    <div className="space-y-1 sm:col-span-2">
                      <span className={cn("flex items-center gap-1.5 text-xs font-medium", isDark ? "text-slate-400" : "text-slate-500")}>
                        <Building2 className="h-3.5 w-3.5 text-[var(--theme-primary)]" /> Hospital / Facility
                      </span>
                      <p className={cn("font-semibold", isDark ? "text-white" : "text-slate-900")}>{result.hospitalName}</p>
                    </div>
                  )}

                  {/* Problem / Reason */}
                  {result.notes && (
                    <div className={cn("space-y-1 sm:col-span-2 pt-2 border-t", isDark ? "border-slate-700" : "border-slate-200/60")}>
                      <span className={cn("text-xs font-medium", isDark ? "text-slate-400" : "text-slate-500")}>
                        Medical Concern / Reason for Visit:
                      </span>
                      <p className={cn("italic text-xs leading-relaxed", isDark ? "text-slate-300" : "text-slate-700")}>
                        {result.notes}
                      </p>
                    </div>
                  )}
                </div>

                {/* Patient Self-Cancellation & Lock States */}
                {foundByPhone && (result.status === "PENDING" || result.status === "CONFIRMED") && (
                  <p className={cn("pt-4 border-t text-xs", isDark ? "border-slate-700 text-slate-400" : "border-slate-200 text-slate-600")}>
                    To cancel this visit, search with your Appointment ID and mobile number together.
                  </p>
                )}
                {!foundByPhone && (result.status === "PENDING" || result.status === "CONFIRMED") && (
                  <div className={cn("pt-4 border-t", isDark ? "border-slate-700" : "border-slate-200")}>
                    {confirmCancelId !== result.appointmentId ? (
                      <div
                        className={cn(
                          "flex flex-col sm:flex-row sm:items-center justify-between gap-3 border rounded-xl p-3.5 sm:p-4 transition-colors",
                          isDark ? "bg-slate-800/60 border-slate-700/80 text-slate-300" : "bg-slate-50/90 border-slate-200/90 text-slate-600 shadow-2xs"
                        )}
                      >
                        <div className="text-xs">
                          <span className={cn("font-semibold block", isDark ? "text-white" : "text-slate-800")}>Need to cancel your visit?</span>
                          <span className={isDark ? "text-slate-400" : "text-slate-600"}>You can cancel this appointment before your scheduled consultation.</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setConfirmCancelId(result.appointmentId)}
                          className={cn(
                            "inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all border shrink-0",
                            isDark
                              ? "border-rose-500/40 bg-rose-950/30 text-rose-300 hover:bg-rose-900/40 hover:border-rose-500/60"
                              : "border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100/90 hover:border-rose-300 shadow-2xs"
                          )}
                        >
                          <XCircle className="h-3.5 w-3.5 text-rose-500 shrink-0" />
                          <span className={cn("font-semibold", isDark ? "text-rose-300" : "text-rose-600")}>Cancel Appointment</span>
                        </button>
                      </div>
                    ) : (
                      <div
                        className={cn(
                          "rounded-xl border p-4 space-y-3.5 transition-colors animate-in fade-in-50",
                          isDark
                            ? "bg-rose-950/40 border-rose-800/60 text-rose-200"
                            : "bg-rose-50/90 border-rose-200 text-rose-900 shadow-xs"
                        )}
                      >
                        <div className="flex items-start gap-2.5">
                          <AlertTriangle className={cn("h-5 w-5 shrink-0 mt-0.5", isDark ? "text-rose-400" : "text-rose-600")} />
                          <div>
                            <p className={cn("text-xs sm:text-sm font-bold tracking-tight", isDark ? "text-rose-200" : "text-rose-900")}>
                              Confirm Appointment Cancellation
                            </p>
                            <p className={cn("text-xs mt-1 leading-relaxed", isDark ? "text-rose-300/90" : "text-rose-700")}>
                              Are you sure you want to cancel this appointment? Once cancelled, it will be permanently marked as CANCELLED in the system and cannot be reactivated by you or the clinic doctor.
                            </p>
                          </div>
                        </div>
                        <div className={cn("flex items-center justify-end gap-2.5 pt-2.5 border-t", isDark ? "border-rose-800/40" : "border-rose-200")}>
                          <button
                            type="button"
                            disabled={cancelling}
                            onClick={() => setConfirmCancelId(null)}
                            className={cn(
                              "px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors border",
                              isDark
                                ? "border-slate-700 bg-slate-800/90 text-slate-200 hover:bg-slate-700"
                                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100 shadow-2xs"
                            )}
                          >
                            Keep Appointment
                          </button>
                          <button
                            type="button"
                            disabled={cancelling}
                            onClick={() => handleCancelAppointment(result.appointmentId)}
                            className="px-3.5 py-1.5 rounded-lg text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 shadow-sm transition-colors inline-flex items-center gap-1.5 disabled:opacity-50"
                          >
                            {cancelling ? (
                              <>
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                <span>Cancelling...</span>
                              </>
                            ) : (
                              <span>Yes, Cancel Appointment</span>
                            )}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {result.status === "CANCELLED" && (
                  <div className={cn("pt-4 border-t", isDark ? "border-slate-700" : "border-slate-200")}>
                    <div className="p-3.5 rounded-lg bg-rose-950/30 border border-rose-500/30 text-rose-300 text-xs sm:text-sm flex items-start gap-2.5">
                      <XCircle className="h-4 w-4 shrink-0 text-rose-500 mt-0.5" />
                      <div>
                        <span className="font-semibold block">This appointment has been cancelled.</span>
                        <span className="text-rose-400 text-xs block mt-0.5">
                          Cancelled appointments are permanently locked. They cannot be reactivated or changed from either the website or the clinic admin portal.
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ))}
    </div>
  );

  if (embedded) {
    return innerContent;
  }

  return (
    <section id="appointment-status" className={cn("scroll-mt-20", themeVariant === "compact" ? "py-6" : "py-8 sm:py-12")}>
      <div className="container mx-auto max-w-3xl px-4 sm:px-6">
        <Card
          className={cn(
            "overflow-hidden transition-colors",
            isDark
              ? "border border-slate-700/80 shadow-lg bg-slate-900/90 text-slate-100"
              : "border border-slate-200/80 shadow-sm bg-white text-slate-900"
          )}
        >
          <CardHeader className="text-center pb-4 space-y-1.5">
            <div
              className={cn(
                "inline-flex items-center justify-center p-2 rounded-full mx-auto mb-1",
                isDark ? "bg-slate-800 text-slate-300" : "bg-slate-100 text-slate-700"
              )}
            >
              <Search className="h-5 w-5" />
            </div>
            <CardTitle className={cn("text-xl sm:text-2xl font-bold tracking-tight", isDark ? "text-white" : "text-slate-900")}>
              {title}
            </CardTitle>
            <CardDescription className={cn("text-xs sm:text-sm max-w-md mx-auto", isDark ? "text-slate-400" : "text-slate-500")}>
              {description}
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-6">
            {innerContent}
          </CardContent>
        </Card>
      </div>
    </section>
  );
}
