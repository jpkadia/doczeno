"use client";

import * as React from "react";
import Link from "next/link";
import {
  LayoutDashboard,
  Building2,
  Stethoscope,
  Globe,
  ExternalLink,
  Link2,
  QrCode,
  Cpu,
  Trash2,
  AlertTriangle,
  CheckCircle,
  Info,
  Download,
  Loader2,
  UserCheck,
  Power,
  ShieldCheck,
  Mail,
  KeyRound,
  Eye,
  EyeOff,
  Save,
  RotateCcw,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { AdminShell, NavItem } from "../admin-shell";
import { Card, CardHeader, CardTitle, CardContent, CardDescription, CardFooter } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { DataTable, ColumnDef } from "@/components/ui/data-table";
import { usePlatformDomain } from "@/hooks/use-platform-domain";
import { GeminiAnalyticsView } from "./gemini-analytics-view";
import { AdminLogView } from "../admin-log-view";
import { CustomDomainsView, CustomDomainTargetSelection } from "./custom-domains-view";
import { apiClient } from "@/lib/api-client";
import { toast } from "sonner";

export interface SuperadminStats {
  totalOrganizations: number;
  totalDoctors: number;
  totalWebsites: number;
  activeWebsitesCount?: number;
  deactiveWebsitesCount?: number;
  totalUsers: number;
  totalAppointments: number;
  pendingAppointments: number;
  deletedDoctorsCount?: number;
}

export interface SuperadminOrgItem {
  id: string;
  name: string;
  slug: string;
  type: "HOSPITAL" | "CLINIC";
  status: "ACTIVE" | "INACTIVE" | "SUSPENDED";
  address: {
    city: string;
    state: string;
  };
  phone?: string;
  email?: string;
  adminEmail?: string | null;
  isWebsiteChatbotEnabled?: boolean;
  isAdminChatbotEnabled?: boolean;
  isFormBookingEnabled?: boolean;
  isChatbotBookingEnabled?: boolean;
  isAppointmentTrackingBoxEnabled?: boolean;
  isChatbotTrackingEnabled?: boolean;
  isAiRegenerateEnabled?: boolean;
  isVisibleInDoctorOnboarding?: boolean;
  createdAt: string;
}

export interface SuperadminDoctorItem {
  id: string;
  doctorName: string;
  slug: string;
  email?: string;
  adminEmail?: string | null;
  specialization: string;
  yearsOfExperience: number;
  status: "ACTIVE" | "INACTIVE" | "SUSPENDED";
  deactivatedByRole?: "SUPERADMIN" | "HOSPITAL_ADMIN" | null;
  isWebsiteChatbotEnabled?: boolean;
  isAdminChatbotEnabled?: boolean;
  isFormBookingEnabled?: boolean;
  isChatbotBookingEnabled?: boolean;
  isAppointmentTrackingBoxEnabled?: boolean;
  isChatbotTrackingEnabled?: boolean;
  isAiRegenerateEnabled?: boolean;
  organizationId?: {
    id: string;
    name: string;
    slug: string;
  } | null;
  createdAt: string;
}

export interface SuperadminWebsiteItem {
  id: string;
  slug: string;
  websiteType: "INDEPENDENT_DOCTOR" | "HOSPITAL" | "HOSPITAL_DOCTOR";
  publishStatus: "PUBLISHED" | "DRAFT";
  selectedTheme: string;
  organizationId?: { name: string; slug: string } | null;
  doctorId?: { doctorName: string; slug: string } | null;
}

export interface SuperadminUserItem {
  id: string;
  name: string;
  email: string;
  role: "SUPERADMIN" | "HOSPITAL_ADMIN" | "INDEPENDENT_DOCTOR" | "HOSPITAL_DOCTOR";
  isActive: boolean;
  createdAt: string;
}

export interface SuperadminAppointmentItem {
  id: string;
  patientName: string;
  patientPhone: string;
  appointmentDate: string;
  timeSlot: string;
  status: "PENDING" | "CONFIRMED" | "CANCELLED" | "COMPLETED";
  doctorId?: { doctorName: string; specialization: string } | null;
  organizationId?: { name: string } | null;
}

export interface AuditLogItem {
  id: string;
  action: string;
  userEmail: string;
  userRole: string;
  entityType: string;
  timestamp: string;
  details?: Record<string, unknown>;
}

interface SuperadminAdminProps {
  initialStats: SuperadminStats;
  initialOrganizations?: SuperadminOrgItem[];
  initialDoctors?: SuperadminDoctorItem[];
  initialWebsites?: SuperadminWebsiteItem[];
  initialUsers?: SuperadminUserItem[];
  initialAppointments?: SuperadminAppointmentItem[];
  initialAuditLogs?: AuditLogItem[];
  onToggleOrgStatus?: (orgId: string, newStatus: string) => Promise<void>;
  onSafeDeleteOrg?: (orgId: string) => Promise<{ success: boolean; message?: string }>;
  onToggleDoctorStatus?: (doctorId: string, newStatus: string) => Promise<void>;
  onToggleWebsitePublish?: (websiteId: string, newStatus: string) => Promise<void>;
  onToggleUserStatus?: (userId: string, newStatus: string) => Promise<void>;
  onUpdateAppointmentStatus?: (appointmentId: string, newStatus: string) => Promise<void>;
  onLogout?: () => void;
}

export function SuperadminAdmin({
  initialStats,
  initialOrganizations = [],
  initialDoctors = [],
  initialWebsites: _initialWebsites = [],
  initialUsers: _initialUsers = [],
  initialAppointments: _initialAppointments = [],
  initialAuditLogs: _initialAuditLogs = [],
  onToggleOrgStatus,
  onSafeDeleteOrg: _onSafeDeleteOrg,
  onToggleDoctorStatus,
  onToggleWebsitePublish: _onToggleWebsitePublish,
  onToggleUserStatus: _onToggleUserStatus,
  onUpdateAppointmentStatus: _onUpdateAppointmentStatus,
  onLogout,
}: SuperadminAdminProps) {
  const [activeTab, setActiveTab] = React.useState("dashboard");

  // State collections
  const [stats, setStats] = React.useState<SuperadminStats>(initialStats);
  const [organizations, setOrganizations] = React.useState<SuperadminOrgItem[]>(initialOrganizations);
  const [doctors, setDoctors] = React.useState<SuperadminDoctorItem[]>(initialDoctors);

  React.useEffect(() => { setStats(initialStats); }, [initialStats]);
  React.useEffect(() => { setOrganizations(initialOrganizations); }, [initialOrganizations]);
  React.useEffect(() => { setDoctors(initialDoctors); }, [initialDoctors]);

  // Filters
  const [orgTypeFilter, setOrgTypeFilter] = React.useState("ALL");
  const [doctorAffiliationFilter, setDoctorAffiliationFilter] = React.useState("ALL");

  // Notification / Alert
  const [feedbackMessage, setFeedbackMessage] = React.useState<{ text: string; type: "success" | "error" } | null>(null);

  const showNotification = (text: string, type: "success" | "error" = "success") => {
    setFeedbackMessage({ text, type });
    setTimeout(() => setFeedbackMessage(null), 3500);
  };

  // Platform Domain State (Fixed to doczeno.vercel.app)
  const { formatUrl } = usePlatformDomain();

  // Starting Page Onboarding Categories Toggle State
  const [onboardingCategories, setOnboardingCategories] = React.useState<{
    portalEnabled: boolean;
    onlyDoctor: boolean;
    hospital: boolean;
    hospitalDoctor: boolean;
  }>({
    portalEnabled: true,
    onlyDoctor: true,
    hospital: true,
    hospitalDoctor: true,
  });
  const [savedOnboardingCategories, setSavedOnboardingCategories] = React.useState<{
    portalEnabled: boolean;
    onlyDoctor: boolean;
    hospital: boolean;
    hospitalDoctor: boolean;
  }>({
    portalEnabled: true,
    onlyDoctor: true,
    hospital: true,
    hospitalDoctor: true,
  });
  const [loadingCategories, setLoadingCategories] = React.useState(false);
  const [isSavingCategories, setIsSavingCategories] = React.useState(false);

  const [pendingOrgEdits, setPendingOrgEdits] = React.useState<
    Record<
      string,
      Partial<
        Pick<
          SuperadminOrgItem,
          | "isWebsiteChatbotEnabled"
          | "isAdminChatbotEnabled"
          | "isFormBookingEnabled"
          | "isChatbotBookingEnabled"
          | "isAppointmentTrackingBoxEnabled"
          | "isChatbotTrackingEnabled"
          | "isAiRegenerateEnabled"
          | "isVisibleInDoctorOnboarding"
        >
      >
    >
  >({});
  const [isSavingOrgEdits, setIsSavingOrgEdits] = React.useState(false);

  const [pendingDoctorEdits, setPendingDoctorEdits] = React.useState<
    Record<
      string,
      Partial<
        Pick<
          SuperadminDoctorItem,
          | "isWebsiteChatbotEnabled"
          | "isAdminChatbotEnabled"
          | "isFormBookingEnabled"
          | "isChatbotBookingEnabled"
          | "isAppointmentTrackingBoxEnabled"
          | "isChatbotTrackingEnabled"
          | "isAiRegenerateEnabled"
        >
      >
    >
  >({});
  const [isSavingDoctorEdits, setIsSavingDoctorEdits] = React.useState(false);

  // Separate Global Website Controls (defaults for new websites + apply to all existing)
  type GlobalWebsiteControlsState = {
    isWebsiteChatbotEnabled: boolean;
    isAdminChatbotEnabled: boolean;
    isFormBookingEnabled: boolean;
    isChatbotBookingEnabled: boolean;
    isAppointmentTrackingBoxEnabled: boolean;
    isChatbotTrackingEnabled: boolean;
    isAiRegenerateEnabled: boolean;
  };
  const DEFAULT_GLOBAL_CONTROLS: GlobalWebsiteControlsState = {
    isWebsiteChatbotEnabled: true,
    isAdminChatbotEnabled: true,
    isFormBookingEnabled: true,
    isChatbotBookingEnabled: true,
    isAppointmentTrackingBoxEnabled: true,
    isChatbotTrackingEnabled: true,
    isAiRegenerateEnabled: false,
  };
  const [globalControls, setGlobalControls] = React.useState<GlobalWebsiteControlsState>(DEFAULT_GLOBAL_CONTROLS);
  const [savedGlobalControls, setSavedGlobalControls] = React.useState<GlobalWebsiteControlsState>(DEFAULT_GLOBAL_CONTROLS);
  const [loadingGlobalControls, setLoadingGlobalControls] = React.useState(false);
  const [isSavingGlobalControls, setIsSavingGlobalControls] = React.useState(false);

  React.useEffect(() => {
    async function loadGlobalControls() {
      setLoadingGlobalControls(true);
      try {
        const res = await apiClient.get<{
          success: boolean;
          data?: { defaultWebsiteControls?: Partial<GlobalWebsiteControlsState> };
        }>("/superadmin/settings/website-controls");
        if (res?.success && res.data?.defaultWebsiteControls) {
          const raw = res.data.defaultWebsiteControls;
          const next: GlobalWebsiteControlsState = {
            isWebsiteChatbotEnabled: raw.isWebsiteChatbotEnabled !== false,
            isAdminChatbotEnabled: raw.isAdminChatbotEnabled !== false,
            isFormBookingEnabled: raw.isFormBookingEnabled !== false,
            isChatbotBookingEnabled: raw.isChatbotBookingEnabled !== false,
            isAppointmentTrackingBoxEnabled: raw.isAppointmentTrackingBoxEnabled !== false,
            isChatbotTrackingEnabled: raw.isChatbotTrackingEnabled !== false,
            isAiRegenerateEnabled: raw.isAiRegenerateEnabled === true,
          };
          setGlobalControls(next);
          setSavedGlobalControls(next);
        }
      } catch {
        // Fallback to defaults
      } finally {
        setLoadingGlobalControls(false);
      }
    }
    loadGlobalControls();
  }, []);

  const isGlobalControlsDirty =
    JSON.stringify(globalControls) !== JSON.stringify(savedGlobalControls);

  const handleSaveGlobalControls = async (applyToExisting: boolean) => {
    setIsSavingGlobalControls(true);
    try {
      const res = await apiClient.patch<{
        success: boolean;
        message?: string;
        data?: { defaultWebsiteControls?: GlobalWebsiteControlsState };
      }>("/superadmin/settings/website-controls", {
        ...globalControls,
        applyToExisting,
      });

      const synced = res?.data?.defaultWebsiteControls || globalControls;
      setGlobalControls(synced);
      setSavedGlobalControls(synced);

      if (applyToExisting) {
        setOrganizations((prev) => prev.map((o) => ({ ...o, ...synced })));
        setDoctors((prev) => prev.map((d) => ({ ...d, ...synced })));
        setPendingOrgEdits({});
        setPendingDoctorEdits({});
      }

      toast.success(
        res?.message ||
          (applyToExisting
            ? "Defaults saved and applied to all existing websites, hospitals & doctors."
            : "Global defaults saved for all newly created websites.")
      );
    } catch (err: any) {
      toast.error(err?.response?.data?.error || err?.message || "Failed to update global controls");
    } finally {
      setIsSavingGlobalControls(false);
    }
  };

  React.useEffect(() => {
    async function loadCategories() {
      setLoadingCategories(true);
      try {
        const res = await apiClient.get<{
          success: boolean;
          data?: {
            onboardingCategories?: {
              portalEnabled?: boolean;
              onlyDoctor?: boolean;
              hospital?: boolean;
              hospitalDoctor?: boolean;
            };
          };
        }>("/superadmin/settings/onboarding-categories");
        if (res.success && res.data?.onboardingCategories) {
          const cats = res.data.onboardingCategories;
          const normalized = {
            portalEnabled: cats.portalEnabled !== false,
            onlyDoctor: cats.onlyDoctor !== false,
            hospital: cats.hospital !== false,
            hospitalDoctor: cats.hospitalDoctor !== false,
          };
          setOnboardingCategories(normalized);
          setSavedOnboardingCategories(normalized);
        }
      } catch {
        // Fallback defaults
      } finally {
        setLoadingCategories(false);
      }
    }
    loadCategories();
  }, []);

  const isCategoriesDirty = React.useMemo(
    () =>
      onboardingCategories.portalEnabled !== savedOnboardingCategories.portalEnabled ||
      onboardingCategories.onlyDoctor !== savedOnboardingCategories.onlyDoctor ||
      onboardingCategories.hospital !== savedOnboardingCategories.hospital ||
      onboardingCategories.hospitalDoctor !== savedOnboardingCategories.hospitalDoctor,
    [onboardingCategories, savedOnboardingCategories]
  );

  const handleStageOnboardingCategory = (
    key: "portalEnabled" | "onlyDoctor" | "hospital" | "hospitalDoctor",
    checked: boolean
  ) => {
    setOnboardingCategories((prev) => ({ ...prev, [key]: checked }));
  };

  const handleSaveOnboardingCategories = async () => {
    setIsSavingCategories(true);
    try {
      await apiClient.patch("/superadmin/settings/onboarding-categories", onboardingCategories);
      setSavedOnboardingCategories(onboardingCategories);
      toast.success("Onboarding category visibility settings saved.");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to save onboarding category settings";
      toast.error(msg);
    } finally {
      setIsSavingCategories(false);
    }
  };

  const [usedCustomDomainsCount, setUsedCustomDomainsCount] = React.useState<number>(0);
  const [customDomainTarget, setCustomDomainTarget] =
    React.useState<CustomDomainTargetSelection | null>(null);

  React.useEffect(() => {
    apiClient
      .get<{ success: boolean; data?: { usedCount?: number } }>("/superadmin/custom-domains")
      .then((res) => {
        if (res.success && typeof res.data?.usedCount === "number") {
          setUsedCustomDomainsCount(res.data.usedCount);
        }
      })
      .catch(() => {});
  }, []);

  const navItems: NavItem[] = [
    { id: "dashboard", label: "Overview & Stats", icon: LayoutDashboard },
    { id: "organizations", label: "Hospitals & Clinics", icon: Building2, badge: String(organizations.length) },
    { id: "doctors", label: "All Doctors", icon: Stethoscope, badge: String(doctors.length) },
    { id: "custom-domains", label: "Custom Domains", icon: Globe, badge: `${usedCustomDomainsCount}/50` },
    { id: "website-controls", label: "Global Feature Controls", icon: Power },
    { id: "settings", label: "Platform Information", icon: Info },
    { id: "admin-logs", label: "Admin Log", icon: ShieldCheck },
    { id: "gemini-api", label: "Gemini AI Analytics", icon: Cpu },
  ];

  // Handlers
  const handleToggleOrg = async (orgId: string, currentStatus: string) => {
    const nextStatus = currentStatus === "ACTIVE" ? "INACTIVE" : "ACTIVE";
    const nextDeactivatedBy = nextStatus === "ACTIVE" ? null : "SUPERADMIN";

    setOrganizations((prev) =>
      prev.map((o) => (o.id === orgId ? { ...o, status: nextStatus as "ACTIVE" | "INACTIVE" } : o))
    );
    setDoctors((prev) =>
      prev.map((d) =>
        d.organizationId?.id === orgId
          ? { ...d, status: nextStatus as "ACTIVE" | "INACTIVE", deactivatedByRole: nextDeactivatedBy }
          : d
      )
    );
    if (onToggleOrgStatus) {
      try {
        await onToggleOrgStatus(orgId, nextStatus);
        const statsRes = await apiClient
          .get<{ success: boolean; data?: SuperadminStats }>("/superadmin/stats")
          .catch(() => null);
        if (statsRes?.success && statsRes.data) {
          setStats(statsRes.data);
        }
        showNotification(
          `Hospital and connected doctors marked as ${nextStatus}`
        );
      } catch (e: unknown) {
        showNotification(e instanceof Error ? e.message : "Failed to update organization status", "error");
      }
    }
  };

  const handleToggleDoctor = async (docId: string, currentStatus: string) => {
    const nextStatus = currentStatus === "ACTIVE" ? "INACTIVE" : "ACTIVE";
    const nextDeactivatedBy = nextStatus === "ACTIVE" ? null : "SUPERADMIN";

    setDoctors((prev) =>
      prev.map((d) =>
        d.id === docId
          ? { ...d, status: nextStatus as "ACTIVE" | "INACTIVE", deactivatedByRole: nextDeactivatedBy }
          : d
      )
    );
    setStats((prev) => {
      const delta = nextStatus === "ACTIVE" ? 1 : -1;
      return {
        ...prev,
        activeWebsitesCount: Math.max(0, (prev.activeWebsitesCount ?? 0) + delta),
        deactiveWebsitesCount: Math.max(0, (prev.deactiveWebsitesCount ?? 0) - delta),
      };
    });
    if (onToggleDoctorStatus) {
      try {
        await onToggleDoctorStatus(docId, nextStatus);
        showNotification(`Doctor status updated to ${nextStatus}`);
      } catch (e: unknown) {
        showNotification(e instanceof Error ? e.message : "Failed to toggle doctor status", "error");
      }
    }
  };

  const stageOrgSettingChange = React.useCallback(
    (
      org: SuperadminOrgItem,
      field:
        | "isWebsiteChatbotEnabled"
        | "isAdminChatbotEnabled"
        | "isFormBookingEnabled"
        | "isChatbotBookingEnabled"
        | "isAppointmentTrackingBoxEnabled"
        | "isChatbotTrackingEnabled"
        | "isAiRegenerateEnabled"
        | "isVisibleInDoctorOnboarding",
      nextVal: boolean
    ) => {
      const baseline =
        field === "isAiRegenerateEnabled"
          ? Boolean(org.isAiRegenerateEnabled)
          : org[field] !== false;
      setPendingOrgEdits((prev) => {
        const nextMap = { ...prev };
        const existingRow = { ...(nextMap[org.id] || {}) };
        if (nextVal === baseline) {
          delete existingRow[field];
        } else {
          existingRow[field] = nextVal;
        }
        if (Object.keys(existingRow).length === 0) {
          delete nextMap[org.id];
        } else {
          nextMap[org.id] = existingRow;
        }
        return nextMap;
      });
    },
    []
  );

  const handleSavePendingOrgEdits = async () => {
    const entries = Object.entries(pendingOrgEdits);
    if (entries.length === 0) return;
    setIsSavingOrgEdits(true);
    try {
      for (const [orgId, patch] of entries) {
        const chatbotPatch: Record<string, boolean> = {};
        if (patch.isWebsiteChatbotEnabled !== undefined) {
          chatbotPatch.isWebsiteChatbotEnabled = patch.isWebsiteChatbotEnabled;
        }
        if (patch.isAdminChatbotEnabled !== undefined) {
          chatbotPatch.isAdminChatbotEnabled = patch.isAdminChatbotEnabled;
        }
        if (patch.isFormBookingEnabled !== undefined) {
          chatbotPatch.isFormBookingEnabled = patch.isFormBookingEnabled;
        }
        if (patch.isChatbotBookingEnabled !== undefined) {
          chatbotPatch.isChatbotBookingEnabled = patch.isChatbotBookingEnabled;
        }
        if (patch.isAppointmentTrackingBoxEnabled !== undefined) {
          chatbotPatch.isAppointmentTrackingBoxEnabled = patch.isAppointmentTrackingBoxEnabled;
        }
        if (patch.isChatbotTrackingEnabled !== undefined) {
          chatbotPatch.isChatbotTrackingEnabled = patch.isChatbotTrackingEnabled;
        }
        if (Object.keys(chatbotPatch).length > 0) {
          await apiClient.patch(`/superadmin/organizations/${orgId}/chatbot-settings`, chatbotPatch);
        }
        if (patch.isVisibleInDoctorOnboarding !== undefined) {
          await apiClient.patch(`/superadmin/organizations/${orgId}/doctor-onboarding-visibility`, {
            isVisibleInDoctorOnboarding: patch.isVisibleInDoctorOnboarding,
          });
        }
        if (patch.isAiRegenerateEnabled !== undefined) {
          await apiClient.patch(`/superadmin/organizations/${orgId}/ai-regenerate-settings`, {
            isAiRegenerateEnabled: patch.isAiRegenerateEnabled,
          });
        }
      }

      setOrganizations((prev) =>
        prev.map((o) => (pendingOrgEdits[o.id] ? { ...o, ...pendingOrgEdits[o.id] } : o))
      );
      setDoctors((prev) =>
        prev.map((d) => {
          const orgPatch = d.organizationId?.id ? pendingOrgEdits[d.organizationId.id] : undefined;
          if (!orgPatch) return d;
          const nextDoc = { ...d };
          if (orgPatch.isAiRegenerateEnabled !== undefined) {
            nextDoc.isAiRegenerateEnabled = orgPatch.isAiRegenerateEnabled;
          }
          if (orgPatch.isFormBookingEnabled === false) nextDoc.isFormBookingEnabled = false;
          if (orgPatch.isChatbotBookingEnabled === false) nextDoc.isChatbotBookingEnabled = false;
          if (orgPatch.isAppointmentTrackingBoxEnabled === false) nextDoc.isAppointmentTrackingBoxEnabled = false;
          if (orgPatch.isChatbotTrackingEnabled === false) nextDoc.isChatbotTrackingEnabled = false;
          if (orgPatch.isWebsiteChatbotEnabled === false) nextDoc.isWebsiteChatbotEnabled = false;
          if (orgPatch.isAdminChatbotEnabled === false) nextDoc.isAdminChatbotEnabled = false;
          return nextDoc;
        })
      );
      setPendingOrgEdits({});
      toast.success(`Saved feature & chatbot settings for ${entries.length} hospital(s).`);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || err?.message || "Failed to save hospital changes");
    } finally {
      setIsSavingOrgEdits(false);
    }
  };

  const stageDoctorSettingChange = React.useCallback(
    (
      doc: SuperadminDoctorItem,
      field:
        | "isWebsiteChatbotEnabled"
        | "isAdminChatbotEnabled"
        | "isFormBookingEnabled"
        | "isChatbotBookingEnabled"
        | "isAppointmentTrackingBoxEnabled"
        | "isChatbotTrackingEnabled"
        | "isAiRegenerateEnabled",
      nextVal: boolean
    ) => {
      const baseline =
        field === "isAiRegenerateEnabled"
          ? Boolean(doc.isAiRegenerateEnabled)
          : doc[field] !== false;
      setPendingDoctorEdits((prev) => {
        const nextMap = { ...prev };
        const existingRow = { ...(nextMap[doc.id] || {}) };
        if (nextVal === baseline) {
          delete existingRow[field];
        } else {
          existingRow[field] = nextVal;
        }
        if (Object.keys(existingRow).length === 0) {
          delete nextMap[doc.id];
        } else {
          nextMap[doc.id] = existingRow;
        }
        return nextMap;
      });
    },
    []
  );

  const handleSavePendingDoctorEdits = async () => {
    const entries = Object.entries(pendingDoctorEdits);
    if (entries.length === 0) return;
    setIsSavingDoctorEdits(true);
    try {
      for (const [doctorId, patch] of entries) {
        const chatbotPatch: Record<string, boolean> = {};
        if (patch.isWebsiteChatbotEnabled !== undefined) {
          chatbotPatch.isWebsiteChatbotEnabled = patch.isWebsiteChatbotEnabled;
        }
        if (patch.isAdminChatbotEnabled !== undefined) {
          chatbotPatch.isAdminChatbotEnabled = patch.isAdminChatbotEnabled;
        }
        if (patch.isFormBookingEnabled !== undefined) {
          chatbotPatch.isFormBookingEnabled = patch.isFormBookingEnabled;
        }
        if (patch.isChatbotBookingEnabled !== undefined) {
          chatbotPatch.isChatbotBookingEnabled = patch.isChatbotBookingEnabled;
        }
        if (patch.isAppointmentTrackingBoxEnabled !== undefined) {
          chatbotPatch.isAppointmentTrackingBoxEnabled = patch.isAppointmentTrackingBoxEnabled;
        }
        if (patch.isChatbotTrackingEnabled !== undefined) {
          chatbotPatch.isChatbotTrackingEnabled = patch.isChatbotTrackingEnabled;
        }
        if (Object.keys(chatbotPatch).length > 0) {
          await apiClient.patch(`/superadmin/doctors/${doctorId}/chatbot-settings`, chatbotPatch);
        }
        if (patch.isAiRegenerateEnabled !== undefined) {
          await apiClient.patch(`/superadmin/doctors/${doctorId}/ai-regenerate-settings`, {
            isAiRegenerateEnabled: patch.isAiRegenerateEnabled,
          });
        }
      }

      setDoctors((prev) =>
        prev.map((d) => (pendingDoctorEdits[d.id] ? { ...d, ...pendingDoctorEdits[d.id] } : d))
      );
      setPendingDoctorEdits({});
      toast.success(`Saved feature & chatbot settings for ${entries.length} doctor(s).`);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || err?.message || "Failed to save doctor changes");
    } finally {
      setIsSavingDoctorEdits(false);
    }
  };

  // Superadmin Admin Credentials Modal State & Handlers (Admin Login Email + Admin Password)
  const [adminAccessTarget, setAdminAccessTarget] = React.useState<{
    type: "org" | "doctor";
    id: string;
    name: string;
    slug: string;
    currentAdminEmail: string | null;
    mode: "email" | "password";
  } | null>(null);
  const [editAdminEmail, setEditAdminEmail] = React.useState("");
  const [newAdminPassword, setNewAdminPassword] = React.useState("");
  const [confirmAdminPassword, setConfirmAdminPassword] = React.useState("");
  const [showNewPassword, setShowNewPassword] = React.useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = React.useState(false);
  const [isSavingAdminAccess, setIsSavingAdminAccess] = React.useState(false);
  const [adminAccessError, setAdminAccessError] = React.useState<string | null>(null);

  const openAdminAccessModal = React.useCallback(
    (
      params: {
        type: "org" | "doctor";
        id: string;
        name: string;
        slug: string;
        adminEmail?: string | null;
      },
      mode: "email" | "password"
    ) => {
      const initialAdmin = (params.adminEmail || "").trim().toLowerCase();
      setAdminAccessTarget({
        type: params.type,
        id: params.id,
        name: params.name,
        slug: params.slug,
        currentAdminEmail: initialAdmin || null,
        mode,
      });
      setEditAdminEmail(initialAdmin);
      setEmailOtpSentTo(null);
      setEmailOtpCode("");
      setIsSendingEmailOtp(false);
      setNewAdminPassword("");
      setConfirmAdminPassword("");
      setShowNewPassword(false);
      setShowConfirmPassword(false);
      setAdminAccessError(null);
    },
    []
  );

  const [emailOtpSentTo, setEmailOtpSentTo] = React.useState<string | null>(null);
  const [emailOtpCode, setEmailOtpCode] = React.useState("");
  const [isSendingEmailOtp, setIsSendingEmailOtp] = React.useState(false);

  const handleSendAdminEmailOtp = async () => {
    if (!adminAccessTarget) return;
    if (!adminAccessTarget.currentAdminEmail) {
      setAdminAccessError("No admin login user is linked to this profile.");
      return;
    }
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const cleanAdmin = editAdminEmail.trim().toLowerCase();
    if (!cleanAdmin || !emailRegex.test(cleanAdmin)) {
      setAdminAccessError("Please enter a valid new admin login email address.");
      return;
    }
    if (cleanAdmin === adminAccessTarget.currentAdminEmail) {
      setAdminAccessError("Please enter a new email address different from the current login email.");
      return;
    }

    const baseEndpoint =
      adminAccessTarget.type === "org"
        ? `/superadmin/organizations/${adminAccessTarget.id}`
        : `/superadmin/doctors/${adminAccessTarget.id}`;

    setIsSendingEmailOtp(true);
    setAdminAccessError(null);
    try {
      const res = await apiClient.post<{ success: boolean; message?: string }>(
        `${baseEndpoint}/email/send-otp`,
        { adminEmail: cleanAdmin }
      );
      setEmailOtpSentTo(cleanAdmin);
      setEmailOtpCode("");
      toast.success(res.message || `Verification OTP sent to ${cleanAdmin}.`);
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : "Failed to send verification OTP.";
      setAdminAccessError(msg);
      toast.error(msg);
    } finally {
      setIsSendingEmailOtp(false);
    }
  };

  const handleSaveAdminAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminAccessTarget) return;

    if (!adminAccessTarget.currentAdminEmail) {
      setAdminAccessError("No admin login user is linked to this profile.");
      return;
    }

    const baseEndpoint =
      adminAccessTarget.type === "org"
        ? `/superadmin/organizations/${adminAccessTarget.id}`
        : `/superadmin/doctors/${adminAccessTarget.id}`;

    if (adminAccessTarget.mode === "email") {
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      const cleanAdmin = editAdminEmail.trim().toLowerCase();
      if (!cleanAdmin || !emailRegex.test(cleanAdmin)) {
        setAdminAccessError("Please enter a valid admin login email address.");
        return;
      }
      if (emailOtpSentTo !== cleanAdmin) {
        await handleSendAdminEmailOtp();
        return;
      }
      const cleanOtp = emailOtpCode.trim();
      if (!/^\d{6}$/.test(cleanOtp)) {
        setAdminAccessError("Please enter the 6-digit OTP sent to the new admin email.");
        return;
      }

      setIsSavingAdminAccess(true);
      setAdminAccessError(null);

      try {
        const res = await apiClient.patch<{
          success: boolean;
          message?: string;
          data?: { adminEmail?: string };
        }>(`${baseEndpoint}/email`, { adminEmail: cleanAdmin, otp: cleanOtp });

        const updatedAdmin = res.data?.adminEmail || cleanAdmin;

        if (adminAccessTarget.type === "org") {
          setOrganizations((prev) =>
            prev.map((o) =>
              o.id === adminAccessTarget.id ? { ...o, adminEmail: updatedAdmin } : o
            )
          );
        } else {
          setDoctors((prev) =>
            prev.map((d) =>
              d.id === adminAccessTarget.id ? { ...d, adminEmail: updatedAdmin } : d
            )
          );
        }

        toast.success(res.message || `Admin login email updated for ${adminAccessTarget.name}.`);
        setAdminAccessTarget(null);
      } catch (err: unknown) {
        const msg =
          err instanceof Error ? err.message : "Failed to update admin login email.";
        setAdminAccessError(msg);
        toast.error(msg);
      } finally {
        setIsSavingAdminAccess(false);
      }
      return;
    }

    // Password reset mode
    if (
      newAdminPassword.length < 6 ||
      !/[A-Z]/.test(newAdminPassword) ||
      !/[0-9]/.test(newAdminPassword) ||
      !/[^A-Za-z0-9]/.test(newAdminPassword)
    ) {
      setAdminAccessError(
        "Password must be at least 6 characters and include 1 uppercase letter, 1 number, and 1 special symbol."
      );
      return;
    }
    if (newAdminPassword !== confirmAdminPassword) {
      setAdminAccessError("Password and Confirm Password must match.");
      return;
    }

    setIsSavingAdminAccess(true);
    setAdminAccessError(null);

    try {
      const res = await apiClient.patch<{
        success: boolean;
        message?: string;
      }>(`${baseEndpoint}/password`, {
        newPassword: newAdminPassword,
        confirmPassword: confirmAdminPassword,
      });

      toast.success(res.message || `Admin password updated for ${adminAccessTarget.name}.`);
      setAdminAccessTarget(null);
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : "Failed to update admin password.";
      setAdminAccessError(msg);
      toast.error(msg);
    } finally {
      setIsSavingAdminAccess(false);
    }
  };

  // Superadmin Authority: Permanent Delete Modal State & Handler
  const [deleteTarget, setDeleteTarget] = React.useState<{
    type: "org" | "doctor";
    id: string;
    name: string;
  } | null>(null);
  const [isDeleting, setIsDeleting] = React.useState(false);

  const confirmPermanentDelete = async () => {
    if (!deleteTarget) return;
    setIsDeleting(true);
    try {
      if (deleteTarget.type === "org") {
        await apiClient.delete(`/superadmin/organizations/${deleteTarget.id}`);
        setOrganizations((prev) => prev.filter((o) => o.id !== deleteTarget.id));
        setDoctors((prev) => prev.filter((d) => d.organizationId?.id !== deleteTarget.id));
        toast.success(`Organization "${deleteTarget.name}" and all media files permanently deleted.`);
      } else {
        await apiClient.delete(`/superadmin/doctors/${deleteTarget.id}`);
        setDoctors((prev) => prev.filter((d) => d.id !== deleteTarget.id));
        toast.success(`Dr. "${deleteTarget.name}" and associated media permanently deleted.`);
      }
      setDeleteTarget(null);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : "Failed to delete");
    } finally {
      setIsDeleting(false);
    }
  };

  // Superadmin Static Website Source Code Export State & Handler
  const [downloadingTarget, setDownloadingTarget] = React.useState<string | null>(null);

  const handleDownloadStaticSite = async (slug: string, doctorSlug?: string, targetName?: string) => {
    const targetKey = doctorSlug ? `${slug}/${doctorSlug}` : slug;
    setDownloadingTarget(targetKey);
    const toastId = toast.loading(`Packing static website source code for ${targetName || targetKey}...`);
    try {
      const url = `/superadmin/export-website/${slug}${doctorSlug ? `?doctorSlug=${doctorSlug}` : ""}`;
      const blob = await apiClient.getBlob(url);

      const downloadUrl = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      const safeName = (doctorSlug ? `${slug}-${doctorSlug}` : slug).replace(/[^a-z0-9_-]/gi, "_");
      link.href = downloadUrl;
      link.setAttribute("download", `${safeName}-static-site.zip`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(downloadUrl);

      toast.success(`Static source code package for "${targetName || targetKey}" downloaded!`, { id: toastId });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to download static site bundle";
      toast.error(msg, { id: toastId });
    } finally {
      setDownloadingTarget(null);
    }
  };

  // Data Table Columns: Hospitals & Clinics
  const organizationColumns = React.useMemo<ColumnDef<SuperadminOrgItem>[]>(
    () => [
      {
        key: "name",
        header: "Hospital / Clinic",
        cell: (org) => (
          <div>
            <span className="font-semibold text-slate-900 block text-xs">{org.name}</span>
            <span className="text-[11px] text-slate-500 font-mono">/{org.slug}</span>
          </div>
        ),
      },
      {
        key: "slug",
        header: "Public URL",
        cell: (org) => (
          <Link
            href={`/${org.slug}`}
            target="_blank"
            className="hover:underline text-[#1a76d1] flex items-center gap-1 font-mono text-xs font-semibold"
          >
            {formatUrl(org.slug)}
            <ExternalLink className="h-3 w-3 shrink-0" />
          </Link>
        ),
      },
      {
        key: "type",
        header: "Type",
        cell: (org) => (
          <Badge variant="secondary" className="text-[10px]">
            {org.type}
          </Badge>
        ),
      },
      {
        key: "adminEmail",
        header: "Admin Email",
        accessorFn: (org) => org.adminEmail || "",
        cell: (org) => {
          const loginEmail = org.adminEmail || "Not linked";
          return (
            <div className="max-w-[200px]">
              <div
                className={cn(
                  "flex items-center gap-1 text-xs truncate",
                  org.adminEmail ? "text-slate-700" : "text-slate-400 italic"
                )}
                title={`Admin Login Email: ${loginEmail}`}
              >
                <Mail className="h-3 w-3 text-slate-400 shrink-0" />
                <span className="truncate font-medium">{loginEmail}</span>
              </div>
            </div>
          );
        },
      },
      {
        key: "location",
        header: "Location",
        accessorFn: (org) => `${org.address?.city || ""}, ${org.address?.state || ""}`,
        cell: (org) => (
          <span className="text-xs text-slate-600">
            {org.address?.city ? `${org.address.city}, ${org.address.state || ""}` : "—"}
          </span>
        ),
      },
      {
        key: "status",
        header: "Status",
        cell: (org) => (
          <Badge
            variant="outline"
            className={`text-[10px] font-semibold ${
              org.status === "ACTIVE"
                ? "bg-blue-100 text-[#1560aa] border-blue-300"
                : "bg-slate-100 text-slate-800 border-slate-300"
            }`}
          >
            {org.status}
          </Badge>
        ),
      },
      {
        key: "isWebsiteChatbotEnabled",
        header: "Web Chatbot",
        sortable: false,
        cell: (org) => {
          const pending = pendingOrgEdits[org.id]?.isWebsiteChatbotEnabled;
          const isEnabled = pending !== undefined ? pending : org.isWebsiteChatbotEnabled !== false;
          const isModified = pending !== undefined;
          return (
            <div className="flex items-center gap-1.5">
              <Switch
                checked={isEnabled}
                onCheckedChange={(checked) =>
                  stageOrgSettingChange(org, "isWebsiteChatbotEnabled", checked)
                }
                title={`Click to ${isEnabled ? "turn OFF" : "turn ON"} Website AI Chatbot (click Save Changes to apply)`}
              />
              <span
                className={cn(
                  "text-[10px] font-bold uppercase",
                  isModified ? "text-amber-600" : isEnabled ? "text-emerald-600" : "text-slate-400"
                )}
              >
                {isEnabled ? "ON" : "OFF"}
              </span>
            </div>
          );
        },
      },
      {
        key: "isAdminChatbotEnabled",
        header: "Admin Copilot",
        sortable: false,
        cell: (org) => {
          const pending = pendingOrgEdits[org.id]?.isAdminChatbotEnabled;
          const isEnabled = pending !== undefined ? pending : org.isAdminChatbotEnabled !== false;
          const isModified = pending !== undefined;
          return (
            <div className="flex items-center gap-1.5">
              <Switch
                checked={isEnabled}
                onCheckedChange={(checked) =>
                  stageOrgSettingChange(org, "isAdminChatbotEnabled", checked)
                }
                title={`Click to ${isEnabled ? "turn OFF" : "turn ON"} Admin AI Copilot (click Save Changes to apply)`}
              />
              <span
                className={cn(
                  "text-[10px] font-bold uppercase",
                  isModified ? "text-amber-600" : isEnabled ? "text-emerald-600" : "text-slate-400"
                )}
              >
                {isEnabled ? "ON" : "OFF"}
              </span>
            </div>
          );
        },
      },
      {
        key: "isFormBookingEnabled",
        header: "Form Book",
        sortable: false,
        cell: (org) => {
          const pending = pendingOrgEdits[org.id]?.isFormBookingEnabled;
          const isEnabled = pending !== undefined ? pending : org.isFormBookingEnabled !== false;
          const isModified = pending !== undefined;
          return (
            <div className="flex items-center gap-1.5">
              <Switch
                checked={isEnabled}
                onCheckedChange={(checked) =>
                  stageOrgSettingChange(org, "isFormBookingEnabled", checked)
                }
                title={`Click to ${isEnabled ? "turn OFF" : "turn ON"} Website Booking Form (when OFF, Call & WhatsApp popup opens)`}
              />
              <span
                className={cn(
                  "text-[10px] font-bold uppercase",
                  isModified ? "text-amber-600" : isEnabled ? "text-emerald-600" : "text-rose-500"
                )}
              >
                {isEnabled ? "ON" : "OFF"}
              </span>
            </div>
          );
        },
      },
      {
        key: "isChatbotBookingEnabled",
        header: "Chat Booking",
        sortable: false,
        cell: (org) => {
          const pending = pendingOrgEdits[org.id]?.isChatbotBookingEnabled;
          const isEnabled = pending !== undefined ? pending : org.isChatbotBookingEnabled !== false;
          const isModified = pending !== undefined;
          return (
            <div className="flex items-center gap-1.5">
              <Switch
                checked={isEnabled}
                onCheckedChange={(checked) =>
                  stageOrgSettingChange(org, "isChatbotBookingEnabled", checked)
                }
                title={`Click to ${isEnabled ? "turn OFF" : "turn ON"} Book Appointment on Chatbot (click Save Changes to apply)`}
              />
              <span
                className={cn(
                  "text-[10px] font-bold uppercase",
                  isModified ? "text-amber-600" : isEnabled ? "text-emerald-600" : "text-rose-500"
                )}
              >
                {isEnabled ? "ON" : "OFF"}
              </span>
            </div>
          );
        },
      },
      {
        key: "isAppointmentTrackingBoxEnabled",
        header: "Track Box",
        sortable: false,
        cell: (org) => {
          const pending = pendingOrgEdits[org.id]?.isAppointmentTrackingBoxEnabled;
          const isEnabled =
            pending !== undefined ? pending : org.isAppointmentTrackingBoxEnabled !== false;
          const isModified = pending !== undefined;
          return (
            <div className="flex items-center gap-1.5">
              <Switch
                checked={isEnabled}
                onCheckedChange={(checked) =>
                  stageOrgSettingChange(org, "isAppointmentTrackingBoxEnabled", checked)
                }
                title={`Click to ${isEnabled ? "hide" : "show"} Appointment Status box on website`}
              />
              <span
                className={cn(
                  "text-[10px] font-bold uppercase",
                  isModified ? "text-amber-600" : isEnabled ? "text-emerald-600" : "text-rose-500"
                )}
              >
                {isEnabled ? "ON" : "OFF"}
              </span>
            </div>
          );
        },
      },
      {
        key: "isChatbotTrackingEnabled",
        header: "Chat Track",
        sortable: false,
        cell: (org) => {
          const pending = pendingOrgEdits[org.id]?.isChatbotTrackingEnabled;
          const isEnabled = pending !== undefined ? pending : org.isChatbotTrackingEnabled !== false;
          const isModified = pending !== undefined;
          return (
            <div className="flex items-center gap-1.5">
              <Switch
                checked={isEnabled}
                onCheckedChange={(checked) =>
                  stageOrgSettingChange(org, "isChatbotTrackingEnabled", checked)
                }
                title={`Click to ${isEnabled ? "turn OFF" : "turn ON"} Appointment Tracking on Public Chatbot`}
              />
              <span
                className={cn(
                  "text-[10px] font-bold uppercase",
                  isModified ? "text-amber-600" : isEnabled ? "text-emerald-600" : "text-rose-500"
                )}
              >
                {isEnabled ? "ON" : "OFF"}
              </span>
            </div>
          );
        },
      },
      {
        key: "isAiRegenerateEnabled",
        header: "AI Regen",
        sortable: false,
        cell: (org) => {
          const pending = pendingOrgEdits[org.id]?.isAiRegenerateEnabled;
          const isEnabled = pending !== undefined ? pending : Boolean(org.isAiRegenerateEnabled);
          const isModified = pending !== undefined;
          return (
            <div
              className="flex items-center gap-1.5"
              title={`Click to ${isEnabled ? "turn OFF" : "turn ON"} AI Content Regeneration (click Save Changes to apply)`}
            >
              <Switch
                checked={isEnabled}
                onCheckedChange={(checked) =>
                  stageOrgSettingChange(org, "isAiRegenerateEnabled", checked)
                }
              />
              <span
                className={cn(
                  "text-[10px] font-bold uppercase",
                  isModified ? "text-amber-600" : isEnabled ? "text-emerald-600" : "text-slate-400"
                )}
              >
                {isEnabled ? "ON" : "OFF"}
              </span>
            </div>
          );
        },
      },
      {
        key: "isVisibleInDoctorOnboarding",
        header: "Doc Form",
        sortable: false,
        cell: (org) => {
          const pending = pendingOrgEdits[org.id]?.isVisibleInDoctorOnboarding;
          const isVisible =
            pending !== undefined ? pending : org.isVisibleInDoctorOnboarding !== false;
          const isModified = pending !== undefined;
          return (
            <div
              className="flex items-center gap-1.5"
              title={`Click to ${isVisible ? "HIDE from" : "SHOW in"} Hospital Doctor onboarding form (click Save Changes to apply)`}
            >
              <Switch
                checked={isVisible}
                onCheckedChange={(checked) =>
                  stageOrgSettingChange(org, "isVisibleInDoctorOnboarding", checked)
                }
              />
              <span
                className={cn(
                  "text-[10px] font-bold uppercase",
                  isModified
                    ? "text-amber-600"
                    : isVisible
                    ? "text-emerald-600"
                    : "text-amber-600"
                )}
              >
                {isVisible ? "Visible" : "Hidden"}
              </span>
            </div>
          );
        },
      },
      {
        key: "actions",
        header: "Actions",
        sortable: false,
        headerClassName: "text-right",
        cell: (org) => (
          <div className="flex items-center justify-end gap-1.5 whitespace-nowrap">
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                openAdminAccessModal(
                  {
                    type: "org",
                    id: org.id,
                    name: org.name,
                    slug: org.slug,
                    adminEmail: org.adminEmail,
                  },
                  "email"
                )
              }
              className="text-[10px] h-7 px-2 font-medium rounded-lg text-slate-700 border-slate-200 hover:bg-slate-50 flex items-center gap-1 shadow-2xs"
              title="Change Hospital Admin Login Email"
            >
              <Mail className="h-3 w-3 text-slate-600" />
              <span>Email</span>
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                openAdminAccessModal(
                  {
                    type: "org",
                    id: org.id,
                    name: org.name,
                    slug: org.slug,
                    adminEmail: org.adminEmail,
                  },
                  "password"
                )
              }
              className="text-[10px] h-7 px-2 font-medium rounded-lg text-slate-700 border-slate-200 hover:bg-slate-50 flex items-center gap-1 shadow-2xs"
              title="Change Hospital Admin Password"
            >
              <KeyRound className="h-3 w-3 text-slate-600" />
              <span>Password</span>
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setCustomDomainTarget({
                  targetType: "ORGANIZATION",
                  targetId: org.id,
                  entityName: org.name,
                  doczenoPath: `/${org.slug}`,
                });
                setActiveTab("custom-domains");
              }}
              className="text-[10px] h-7 px-2 font-medium rounded-lg text-[#1560aa] border-blue-200 hover:bg-blue-50 flex items-center gap-1 shadow-2xs"
              title="Connect or Manage Custom Domain"
            >
              <Globe className="h-3 w-3" />
              <span>Domain</span>
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => handleDownloadStaticSite(org.slug, undefined, org.name)}
              disabled={downloadingTarget === org.slug}
              className="text-[10px] h-7 px-2 font-medium rounded-lg text-emerald-700 border-emerald-300 hover:bg-emerald-50 flex items-center gap-1 shadow-2xs"
              title="Download Complete Static Source Code (HTML, CSS, JS & Media ZIP)"
            >
              {downloadingTarget === org.slug ? (
                <Loader2 className="h-3 w-3 animate-spin text-emerald-600" />
              ) : (
                <Download className="h-3 w-3 text-emerald-600" />
              )}
              <span>Static Site</span>
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => handleToggleOrg(org.id, org.status)}
              className={cn(
                "text-[10px] h-7 px-2 font-medium rounded-lg",
                org.status === "ACTIVE"
                  ? "text-amber-700 border-amber-300 hover:bg-amber-50"
                  : "text-[#1560aa] border-blue-300 hover:bg-blue-50"
              )}
            >
              {org.status === "ACTIVE" ? "Deactivate" : "Activate"}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setDeleteTarget({ type: "org", id: org.id, name: org.name })}
              className="text-[10px] h-7 px-2 text-rose-600 hover:bg-rose-100 font-semibold"
            >
              <Trash2 className="h-3 w-3 mr-1" />
              Delete
            </Button>
          </div>
        ),
      },
    ],
    [formatUrl, pendingOrgEdits, stageOrgSettingChange, downloadingTarget, openAdminAccessModal]
  );

  // Data Table Columns: Doctors
  const doctorColumns = React.useMemo<ColumnDef<SuperadminDoctorItem>[]>(
    () => [
      {
        key: "doctorName",
        header: "Doctor Name",
        cell: (doc) => {
          const urlPath = doc.organizationId
            ? `${doc.organizationId.slug}/${doc.slug}`
            : doc.slug;
          return (
            <div>
              <span className="font-semibold text-slate-900 block text-xs">Dr. {doc.doctorName}</span>
              <Link
                href={`/${urlPath}`}
                target="_blank"
                className="font-mono text-[10px] text-[#1a76d1] font-semibold hover:underline flex items-center gap-1 truncate max-w-xs"
              >
                {formatUrl(urlPath)}
                <ExternalLink className="h-2.5 w-2.5 shrink-0" />
              </Link>
            </div>
          );
        },
      },
      {
        key: "specialization",
        header: "Specialization",
        cell: (doc) => (
          <span className="text-xs text-slate-700">
            {doc.specialization} {doc.yearsOfExperience ? `(${doc.yearsOfExperience} yrs)` : ""}
          </span>
        ),
      },
      {
        key: "affiliation",
        header: "Affiliation",
        accessorFn: (doc) => doc.organizationId?.name || "Only Doctor",
        cell: (doc) =>
          doc.organizationId ? (
            <span className="flex items-center gap-1 text-slate-800 text-xs">
              <Building2 className="h-3 w-3 text-slate-400 shrink-0" />
              {doc.organizationId.name}
            </span>
          ) : (
            <Badge variant="outline" className="text-[10px] bg-slate-50 text-slate-700 border-slate-300">
              Only Doctor
            </Badge>
          ),
      },
      {
        key: "adminEmail",
        header: "Admin Email",
        accessorFn: (doc) => doc.adminEmail || "",
        cell: (doc) => {
          const loginEmail = doc.adminEmail || "Not linked";
          return (
            <div className="max-w-[200px]">
              <div
                className={cn(
                  "flex items-center gap-1 text-xs truncate",
                  doc.adminEmail ? "text-slate-700" : "text-slate-400 italic"
                )}
                title={`Admin Login Email: ${loginEmail}`}
              >
                <Mail className="h-3 w-3 text-slate-400 shrink-0" />
                <span className="truncate font-medium">{loginEmail}</span>
              </div>
            </div>
          );
        },
      },
      {
        key: "status",
        header: "Status",
        cell: (doc) => (
          <Badge
            variant="outline"
            className={`text-[10px] font-semibold ${
              doc.status === "ACTIVE"
                ? "bg-blue-100 text-[#1560aa] border-blue-300"
                : doc.deactivatedByRole === "HOSPITAL_ADMIN"
                ? "bg-amber-100 text-amber-800 border-amber-300"
                : "bg-rose-100 text-rose-800 border-rose-300"
            }`}
          >
            {doc.status === "ACTIVE"
              ? "ACTIVE"
              : doc.deactivatedByRole === "HOSPITAL_ADMIN"
              ? "DEACTIVE (Hospital Admin)"
              : "DEACTIVE (Superadmin)"}
          </Badge>
        ),
      },
      {
        key: "isWebsiteChatbotEnabled",
        header: "Web Chatbot",
        sortable: false,
        cell: (doc) => {
          const parentOrg = doc.organizationId?.id
            ? organizations.find((o) => o.id === doc.organizationId?.id)
            : undefined;
          const isParentDisabled = Boolean(parentOrg && parentOrg.isWebsiteChatbotEnabled === false);
          const pending = pendingDoctorEdits[doc.id]?.isWebsiteChatbotEnabled;
          const isOwnEnabled = pending !== undefined ? pending : doc.isWebsiteChatbotEnabled !== false;
          const effectiveEnabled = !isParentDisabled && isOwnEnabled;
          const isModified = pending !== undefined;
          return (
            <div
              className="flex items-center gap-1.5"
              title={
                isParentDisabled
                  ? `Disabled by parent hospital (${parentOrg?.name || "Hospital"})`
                  : `Click to ${isOwnEnabled ? "turn OFF" : "turn ON"} Website AI Chatbot (click Save Changes to apply)`
              }
            >
              <Switch
                checked={effectiveEnabled}
                disabled={isParentDisabled}
                onCheckedChange={(checked) =>
                  stageDoctorSettingChange(doc, "isWebsiteChatbotEnabled", checked)
                }
              />
              <span
                className={cn(
                  "text-[10px] font-bold uppercase",
                  isModified
                    ? "text-amber-600"
                    : effectiveEnabled
                    ? "text-emerald-600"
                    : isParentDisabled
                    ? "text-amber-600"
                    : "text-slate-400"
                )}
              >
                {effectiveEnabled ? "ON" : isParentDisabled ? "OFF (Hospital)" : "OFF"}
              </span>
            </div>
          );
        },
      },
      {
        key: "isFormBookingEnabled",
        header: "Form Book",
        sortable: false,
        cell: (doc) => {
          const parentOrg = doc.organizationId?.id
            ? organizations.find((o) => o.id === doc.organizationId?.id)
            : undefined;
          const isParentDisabled = Boolean(parentOrg && parentOrg.isFormBookingEnabled === false);
          const pending = pendingDoctorEdits[doc.id]?.isFormBookingEnabled;
          const isOwnEnabled = pending !== undefined ? pending : doc.isFormBookingEnabled !== false;
          const effectiveEnabled = !isParentDisabled && isOwnEnabled;
          const isModified = pending !== undefined;
          return (
            <div
              className="flex items-center gap-1.5"
              title={
                isParentDisabled
                  ? `Disabled by parent hospital (${parentOrg?.name || "Hospital"})`
                  : `Click to ${isOwnEnabled ? "turn OFF" : "turn ON"} Website Booking Form (when OFF, Call & WhatsApp popup opens)`
              }
            >
              <Switch
                checked={effectiveEnabled}
                disabled={isParentDisabled}
                onCheckedChange={(checked) =>
                  stageDoctorSettingChange(doc, "isFormBookingEnabled", checked)
                }
              />
              <span
                className={cn(
                  "text-[10px] font-bold uppercase",
                  isModified
                    ? "text-amber-600"
                    : effectiveEnabled
                    ? "text-emerald-600"
                    : isParentDisabled
                    ? "text-amber-600"
                    : "text-rose-500"
                )}
              >
                {effectiveEnabled ? "ON" : isParentDisabled ? "OFF (Hospital)" : "OFF"}
              </span>
            </div>
          );
        },
      },
      {
        key: "isChatbotBookingEnabled",
        header: "Chat Booking",
        sortable: false,
        cell: (doc) => {
          const parentOrg = doc.organizationId?.id
            ? organizations.find((o) => o.id === doc.organizationId?.id)
            : undefined;
          const isParentDisabled = Boolean(
            parentOrg && parentOrg.isChatbotBookingEnabled === false
          );
          const pending = pendingDoctorEdits[doc.id]?.isChatbotBookingEnabled;
          const isOwnEnabled = pending !== undefined ? pending : doc.isChatbotBookingEnabled !== false;
          const effectiveEnabled = !isParentDisabled && isOwnEnabled;
          const isModified = pending !== undefined;
          return (
            <div
              className="flex items-center gap-1.5"
              title={
                isParentDisabled
                  ? `Disabled by parent hospital (${parentOrg?.name || "Hospital"})`
                  : `Click to ${isOwnEnabled ? "turn OFF" : "turn ON"} Book Appointment on Chatbot (click Save Changes to apply)`
              }
            >
              <Switch
                checked={effectiveEnabled}
                disabled={isParentDisabled}
                onCheckedChange={(checked) =>
                  stageDoctorSettingChange(doc, "isChatbotBookingEnabled", checked)
                }
              />
              <span
                className={cn(
                  "text-[10px] font-bold uppercase",
                  isModified
                    ? "text-amber-600"
                    : effectiveEnabled
                    ? "text-emerald-600"
                    : isParentDisabled
                    ? "text-amber-600"
                    : "text-rose-500"
                )}
              >
                {effectiveEnabled ? "ON" : isParentDisabled ? "OFF (Hospital)" : "OFF"}
              </span>
            </div>
          );
        },
      },
      {
        key: "isAppointmentTrackingBoxEnabled",
        header: "Track Box",
        sortable: false,
        cell: (doc) => {
          const parentOrg = doc.organizationId?.id
            ? organizations.find((o) => o.id === doc.organizationId?.id)
            : undefined;
          const isParentDisabled = Boolean(
            parentOrg && parentOrg.isAppointmentTrackingBoxEnabled === false
          );
          const pending = pendingDoctorEdits[doc.id]?.isAppointmentTrackingBoxEnabled;
          const isOwnEnabled =
            pending !== undefined ? pending : doc.isAppointmentTrackingBoxEnabled !== false;
          const effectiveEnabled = !isParentDisabled && isOwnEnabled;
          const isModified = pending !== undefined;
          return (
            <div
              className="flex items-center gap-1.5"
              title={
                isParentDisabled
                  ? `Disabled by parent hospital (${parentOrg?.name || "Hospital"})`
                  : `Click to ${isOwnEnabled ? "hide" : "show"} Appointment Status box on website`
              }
            >
              <Switch
                checked={effectiveEnabled}
                disabled={isParentDisabled}
                onCheckedChange={(checked) =>
                  stageDoctorSettingChange(doc, "isAppointmentTrackingBoxEnabled", checked)
                }
              />
              <span
                className={cn(
                  "text-[10px] font-bold uppercase",
                  isModified
                    ? "text-amber-600"
                    : effectiveEnabled
                    ? "text-emerald-600"
                    : isParentDisabled
                    ? "text-amber-600"
                    : "text-rose-500"
                )}
              >
                {effectiveEnabled ? "ON" : isParentDisabled ? "OFF (Hospital)" : "OFF"}
              </span>
            </div>
          );
        },
      },
      {
        key: "isChatbotTrackingEnabled",
        header: "Chat Track",
        sortable: false,
        cell: (doc) => {
          const parentOrg = doc.organizationId?.id
            ? organizations.find((o) => o.id === doc.organizationId?.id)
            : undefined;
          const isParentDisabled = Boolean(
            parentOrg && parentOrg.isChatbotTrackingEnabled === false
          );
          const pending = pendingDoctorEdits[doc.id]?.isChatbotTrackingEnabled;
          const isOwnEnabled =
            pending !== undefined ? pending : doc.isChatbotTrackingEnabled !== false;
          const effectiveEnabled = !isParentDisabled && isOwnEnabled;
          const isModified = pending !== undefined;
          return (
            <div
              className="flex items-center gap-1.5"
              title={
                isParentDisabled
                  ? `Disabled by parent hospital (${parentOrg?.name || "Hospital"})`
                  : `Click to ${isOwnEnabled ? "turn OFF" : "turn ON"} Appointment Tracking on Public Chatbot`
              }
            >
              <Switch
                checked={effectiveEnabled}
                disabled={isParentDisabled}
                onCheckedChange={(checked) =>
                  stageDoctorSettingChange(doc, "isChatbotTrackingEnabled", checked)
                }
              />
              <span
                className={cn(
                  "text-[10px] font-bold uppercase",
                  isModified
                    ? "text-amber-600"
                    : effectiveEnabled
                    ? "text-emerald-600"
                    : isParentDisabled
                    ? "text-amber-600"
                    : "text-rose-500"
                )}
              >
                {effectiveEnabled ? "ON" : isParentDisabled ? "OFF (Hospital)" : "OFF"}
              </span>
            </div>
          );
        },
      },
      {
        key: "isAdminChatbotEnabled",
        header: "Admin Copilot",
        sortable: false,
        cell: (doc) => {
          const parentOrg = doc.organizationId?.id
            ? organizations.find((o) => o.id === doc.organizationId?.id)
            : undefined;
          const isParentDisabled = Boolean(parentOrg && parentOrg.isAdminChatbotEnabled === false);
          const pending = pendingDoctorEdits[doc.id]?.isAdminChatbotEnabled;
          const isOwnEnabled = pending !== undefined ? pending : doc.isAdminChatbotEnabled !== false;
          const effectiveEnabled = !isParentDisabled && isOwnEnabled;
          const isModified = pending !== undefined;
          return (
            <div
              className="flex items-center gap-1.5"
              title={
                isParentDisabled
                  ? `Disabled by parent hospital (${parentOrg?.name || "Hospital"})`
                  : `Click to ${isOwnEnabled ? "turn OFF" : "turn ON"} Admin AI Copilot (click Save Changes to apply)`
              }
            >
              <Switch
                checked={effectiveEnabled}
                disabled={isParentDisabled}
                onCheckedChange={(checked) =>
                  stageDoctorSettingChange(doc, "isAdminChatbotEnabled", checked)
                }
              />
              <span
                className={cn(
                  "text-[10px] font-bold uppercase",
                  isModified
                    ? "text-amber-600"
                    : effectiveEnabled
                    ? "text-emerald-600"
                    : isParentDisabled
                    ? "text-amber-600"
                    : "text-slate-400"
                )}
              >
                {effectiveEnabled ? "ON" : isParentDisabled ? "OFF (Hospital)" : "OFF"}
              </span>
            </div>
          );
        },
      },
      {
        key: "isAiRegenerateEnabled",
        header: "AI Regen",
        sortable: false,
        cell: (doc) => {
          const parentOrg = doc.organizationId?.id
            ? organizations.find((o) => o.id === doc.organizationId?.id)
            : undefined;
          const isParentDisabled = Boolean(parentOrg && parentOrg.isAiRegenerateEnabled !== true);
          const pending = pendingDoctorEdits[doc.id]?.isAiRegenerateEnabled;
          const isOwnEnabled =
            pending !== undefined ? pending : Boolean(doc.isAiRegenerateEnabled);
          const effectiveEnabled = !isParentDisabled && isOwnEnabled;
          const isModified = pending !== undefined;
          return (
            <div
              className="flex items-center gap-1.5"
              title={
                isParentDisabled
                  ? `Disabled by parent hospital (${parentOrg?.name || "Hospital"})`
                  : `Click to ${isOwnEnabled ? "turn OFF" : "turn ON"} AI Content Regeneration (click Save Changes to apply)`
              }
            >
              <Switch
                checked={effectiveEnabled}
                disabled={isParentDisabled}
                onCheckedChange={(checked) =>
                  stageDoctorSettingChange(doc, "isAiRegenerateEnabled", checked)
                }
              />
              <span
                className={cn(
                  "text-[10px] font-bold uppercase",
                  isModified
                    ? "text-amber-600"
                    : effectiveEnabled
                    ? "text-emerald-600"
                    : isParentDisabled
                    ? "text-amber-600"
                    : "text-slate-400"
                )}
              >
                {effectiveEnabled ? "ON" : isParentDisabled ? "OFF (Hospital)" : "OFF"}
              </span>
            </div>
          );
        },
      },
      {
        key: "actions",
        header: "Actions",
        sortable: false,
        headerClassName: "text-right",
        cell: (doc) => {
          const isHospitalDoc = Boolean(doc.organizationId);
          const orgSlug = doc.organizationId?.slug || "";
          const docSlug = doc.slug;
          const downloadKey = isHospitalDoc ? `${orgSlug}/${docSlug}` : docSlug;

          return (
            <div className="flex items-center justify-end gap-1.5 whitespace-nowrap">
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  openAdminAccessModal(
                    {
                      type: "doctor",
                      id: doc.id,
                      name: `Dr. ${doc.doctorName}`,
                      slug: isHospitalDoc ? `${orgSlug}/${docSlug}` : docSlug,
                      adminEmail: doc.adminEmail,
                    },
                    "email"
                  )
                }
                className="text-[10px] h-7 px-2 font-medium rounded-lg text-slate-700 border-slate-200 hover:bg-slate-50 flex items-center gap-1 shadow-2xs"
                title="Change Doctor Admin Login Email"
              >
                <Mail className="h-3 w-3 text-slate-600" />
                <span>Email</span>
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  openAdminAccessModal(
                    {
                      type: "doctor",
                      id: doc.id,
                      name: `Dr. ${doc.doctorName}`,
                      slug: isHospitalDoc ? `${orgSlug}/${docSlug}` : docSlug,
                      adminEmail: doc.adminEmail,
                    },
                    "password"
                  )
                }
                className="text-[10px] h-7 px-2 font-medium rounded-lg text-slate-700 border-slate-200 hover:bg-slate-50 flex items-center gap-1 shadow-2xs"
                title="Change Doctor Admin Password"
              >
                <KeyRound className="h-3 w-3 text-slate-600" />
                <span>Password</span>
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  handleDownloadStaticSite(
                    isHospitalDoc ? orgSlug : docSlug,
                    isHospitalDoc ? docSlug : undefined,
                    `Dr. ${doc.doctorName}`
                  )
                }
                disabled={downloadingTarget === downloadKey}
                className="text-[10px] h-7 px-2 font-medium rounded-lg text-emerald-700 border-emerald-300 hover:bg-emerald-50 flex items-center gap-1 shadow-2xs"
                title="Download Complete Static Source Code (HTML, CSS, JS & Media ZIP)"
              >
                {downloadingTarget === downloadKey ? (
                  <Loader2 className="h-3 w-3 animate-spin text-emerald-600" />
                ) : (
                  <Download className="h-3 w-3 text-emerald-600" />
                )}
                <span>Static Site</span>
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const fullPath = isHospitalDoc ? `/${orgSlug}/${docSlug}` : `/${docSlug}`;
                  setCustomDomainTarget({
                    targetType: "DOCTOR",
                    targetId: doc.id,
                    entityName: `Dr. ${doc.doctorName}`,
                    doczenoPath: fullPath,
                  });
                  setActiveTab("custom-domains");
                }}
                className="text-[10px] h-7 px-2 font-medium rounded-lg text-[#1560aa] border-blue-200 hover:bg-blue-50 flex items-center gap-1 shadow-2xs"
                title="Connect or Manage Custom Domain"
              >
                <Globe className="h-3 w-3" />
                <span>Domain</span>
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => handleToggleDoctor(doc.id, doc.status)}
                className={cn(
                  "text-[10px] h-7 px-2 font-medium rounded-lg",
                  doc.status === "ACTIVE"
                    ? "text-amber-700 border-amber-300 hover:bg-amber-50"
                    : "text-[#1560aa] border-blue-300 hover:bg-blue-50"
                )}
              >
                {doc.status === "ACTIVE" ? "Deactivate" : "Activate"}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setDeleteTarget({ type: "doctor", id: doc.id, name: doc.doctorName })}
                className="text-[10px] h-7 px-2 text-rose-600 hover:bg-rose-100 font-semibold"
              >
                <Trash2 className="h-3 w-3 mr-1" />
                Delete Doctor
              </Button>
            </div>
          );
        },
      },
    ],
    [formatUrl, pendingDoctorEdits, stageDoctorSettingChange, downloadingTarget, organizations, openAdminAccessModal]
  );

  // Filtered datasets for Data Tables
  const filteredOrgsData = React.useMemo(() => {
    return orgTypeFilter === "ALL"
      ? organizations
      : organizations.filter((o) => o.type === orgTypeFilter);
  }, [organizations, orgTypeFilter]);

  const filteredDoctorsData = React.useMemo(() => {
    return doctorAffiliationFilter === "ALL"
      ? doctors
      : doctorAffiliationFilter === "ONLY_DOCTOR"
      ? doctors.filter((d) => !d.organizationId)
      : doctors.filter((d) => Boolean(d.organizationId));
  }, [doctors, doctorAffiliationFilter]);

  // Doctor Breakdown Statistics for Overview
  const soloDoctorsCount = React.useMemo(() => {
    return doctors.filter((d) => !d.organizationId).length;
  }, [doctors]);

  const hospitalDoctorsCount = React.useMemo(() => {
    return doctors.filter((d) => Boolean(d.organizationId)).length;
  }, [doctors]);

  const totalDoctorsCount = React.useMemo(() => {
    return Math.max(doctors.length, stats.totalDoctors || 0);
  }, [doctors, stats.totalDoctors]);

  const activeWebsitesCount = React.useMemo(() => {
    if (typeof stats.activeWebsitesCount === "number") {
      return stats.activeWebsitesCount;
    }
    return _initialWebsites.filter((w) => w.publishStatus === "PUBLISHED").length;
  }, [stats.activeWebsitesCount, _initialWebsites]);

  const deactiveWebsitesCount = React.useMemo(() => {
    if (typeof stats.deactiveWebsitesCount === "number") {
      return stats.deactiveWebsitesCount;
    }
    return _initialWebsites.filter((w) => w.publishStatus !== "PUBLISHED").length;
  }, [stats.deactiveWebsitesCount, _initialWebsites]);

  return (
    <AdminShell
      title="Platform Superadmin Console"
      subtitle="Doczeno Multi-Tenant Control Authority"
      roleBadge="SUPERADMIN"
      hideHeader={true}
      navItems={navItems}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      userEmail="superadmin@doczeno.com"
      onLogout={onLogout}
    >
      {/* Toast / Notification */}
      {feedbackMessage && (
        <div
          className={`border text-xs px-4 py-2.5 rounded-xl flex items-center justify-between animate-in fade-in shadow-2xs ${
            feedbackMessage.type === "success"
              ? "bg-blue-50 border-blue-200 text-[#1560aa]"
              : "bg-rose-50 border-rose-200 text-rose-800"
          }`}
        >
          <div className="flex items-center gap-2">
            {feedbackMessage.type === "success" ? (
              <CheckCircle className="h-4 w-4 text-[#1a76d1]" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-rose-600" />
            )}
            <span>{feedbackMessage.text}</span>
          </div>
        </div>
      )}

      {/* TAB 1: DASHBOARD / OVERVIEW */}
      {activeTab === "dashboard" && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
            {/* Total Doctors */}
            <Card className="bg-white border-blue-100 rounded-2xl shadow-xs">
              <CardHeader className="p-4 pb-2">
                <CardDescription className="text-xs font-medium text-slate-500">Total Registered Doctors</CardDescription>
                <CardTitle className="text-2xl font-bold text-slate-900">{totalDoctorsCount}</CardTitle>
              </CardHeader>
              <CardContent className="p-4 pt-0 text-xs text-slate-500">
                All platform physicians
              </CardContent>
            </Card>

            {/* Solo / Only Doctors */}
            <Card className="bg-white border-blue-100 rounded-2xl shadow-xs">
              <CardHeader className="p-4 pb-2">
                <CardDescription className="text-xs font-medium text-[#1560aa]">Only Doctors</CardDescription>
                <CardTitle className="text-2xl font-bold text-[#1a76d1]">{soloDoctorsCount}</CardTitle>
              </CardHeader>
              <CardContent className="p-4 pt-0 text-xs text-slate-500">
                Independent private clinics
              </CardContent>
            </Card>

            {/* Hospital-Affiliated Doctors */}
            <Card className="bg-white border-slate-200 shadow-2xs">
              <CardHeader className="p-4 pb-2">
                <CardDescription className="text-xs font-medium text-sky-700">Hospital / Clinic Doctors</CardDescription>
                <CardTitle className="text-2xl font-bold text-sky-700">{hospitalDoctorsCount}</CardTitle>
              </CardHeader>
              <CardContent className="p-4 pt-0 text-xs text-slate-500">
                Affiliated with hospital entities
              </CardContent>
            </Card>

            {/* Hospitals & Clinics */}
            <Card className="bg-white border-slate-200 shadow-2xs">
              <CardHeader className="p-4 pb-2">
                <CardDescription className="text-xs font-medium text-slate-500">Hospitals & Clinics</CardDescription>
                <CardTitle className="text-2xl font-bold text-slate-900">{stats.totalOrganizations}</CardTitle>
              </CardHeader>
              <CardContent className="p-4 pt-0 text-xs text-slate-500">
                Managed healthcare facilities
              </CardContent>
            </Card>

            {/* Permanently Deleted Accounts */}
            <Card className="bg-white border-slate-200 shadow-2xs">
              <CardHeader className="p-4 pb-2">
                <CardDescription className="text-xs font-medium text-rose-700">Permanently Deleted</CardDescription>
                <CardTitle className="text-2xl font-bold text-rose-600">
                  {stats.deletedDoctorsCount || 0}
                </CardTitle>
              </CardHeader>
              <CardContent className="p-4 pt-0 text-xs text-slate-500">
                Purged DB & media files
              </CardContent>
            </Card>

            {/* Active Websites */}
            <Card className="bg-white border-emerald-200 rounded-2xl shadow-xs">
              <CardHeader className="p-4 pb-2">
                <CardDescription className="text-xs font-medium text-emerald-700">Active Websites</CardDescription>
                <CardTitle className="text-2xl font-bold text-emerald-700">
                  {activeWebsitesCount}
                </CardTitle>
              </CardHeader>
              <CardContent className="p-4 pt-0 text-xs text-slate-500">
                Live & published portals
              </CardContent>
            </Card>

            {/* Deactive Websites */}
            <Card className="bg-white border-rose-200 rounded-2xl shadow-xs">
              <CardHeader className="p-4 pb-2">
                <CardDescription className="text-xs font-medium text-rose-700">Deactive Websites</CardDescription>
                <CardTitle className="text-2xl font-bold text-rose-600">
                  {deactiveWebsitesCount}
                </CardTitle>
              </CardHeader>
              <CardContent className="p-4 pt-0 text-xs text-slate-500">
                Suspended or draft portals
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {/* TAB 2: HOSPITALS & CLINICS (DATA TABLE) */}
      {activeTab === "organizations" && (
        <Card className="bg-white border-slate-200">
          <CardHeader className="border-b border-slate-100 pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <CardTitle className="text-lg font-bold text-slate-900">Hospitals & Clinics Directory</CardTitle>
              <CardDescription className="text-xs text-slate-500 mt-1">
                Manage all hospital and clinic facilities on Doczeno
              </CardDescription>
            </div>
            {Object.keys(pendingOrgEdits).length > 0 && (
              <div className="flex items-center gap-2 flex-wrap">
                <Badge variant="outline" className="text-xs bg-amber-50 text-amber-700 border-amber-300">
                  {Object.keys(pendingOrgEdits).length} Unsaved Hospital(s)
                </Badge>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isSavingOrgEdits}
                  onClick={() => setPendingOrgEdits({})}
                  className="h-8 text-xs gap-1"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Discard
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={isSavingOrgEdits}
                  onClick={handleSavePendingOrgEdits}
                  className="h-8 text-xs bg-[#1a76d1] hover:bg-[#1560aa] text-white font-semibold gap-1.5"
                >
                  {isSavingOrgEdits ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5" />
                  )}
                  Save Changes ({Object.keys(pendingOrgEdits).length})
                </Button>
              </div>
            )}
          </CardHeader>
          <CardContent className="p-6">
            <DataTable
              columns={organizationColumns}
              data={filteredOrgsData}
              searchPlaceholder="Search name, slug, city, email..."
              pageSize={10}
              exportFileName="superadmin_hospitals"
              toolbarExtra={
                <select
                  aria-label="Filter by type"
                  value={orgTypeFilter}
                  onChange={(e) => setOrgTypeFilter(e.target.value)}
                  className="text-xs h-9 border border-slate-200 rounded-lg px-2.5 bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#1a76d1]/25 focus:border-[#1a76d1]"
                >
                  <option value="ALL">All Types</option>
                  <option value="HOSPITAL">Hospitals</option>
                  <option value="CLINIC">Clinics</option>
                </select>
              }
            />
          </CardContent>
        </Card>
      )}

      {/* TAB 3: ALL DOCTORS (DATA TABLE) */}
      {activeTab === "doctors" && (
        <Card className="bg-white border-slate-200">
          <CardHeader className="border-b border-slate-100 pb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <CardTitle className="text-lg font-bold text-slate-900">All Doctors Directory</CardTitle>
              <CardDescription className="text-xs text-slate-500 mt-1">
                Verified physicians across Only Doctor and Hospital practices
              </CardDescription>
            </div>
            {Object.keys(pendingDoctorEdits).length > 0 && (
              <div className="flex items-center gap-2 flex-wrap">
                <Badge variant="outline" className="text-xs bg-amber-50 text-amber-700 border-amber-300">
                  {Object.keys(pendingDoctorEdits).length} Unsaved Doctor(s)
                </Badge>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isSavingDoctorEdits}
                  onClick={() => setPendingDoctorEdits({})}
                  className="h-8 text-xs gap-1"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Discard
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={isSavingDoctorEdits}
                  onClick={handleSavePendingDoctorEdits}
                  className="h-8 text-xs bg-[#1a76d1] hover:bg-[#1560aa] text-white font-semibold gap-1.5"
                >
                  {isSavingDoctorEdits ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5" />
                  )}
                  Save Changes ({Object.keys(pendingDoctorEdits).length})
                </Button>
              </div>
            )}
          </CardHeader>
          <CardContent className="p-6">
            <DataTable
              columns={doctorColumns}
              data={filteredDoctorsData}
              searchPlaceholder="Search doctor, specialization, slug, email..."
              pageSize={10}
              exportFileName="superadmin_doctors"
              toolbarExtra={
                <select
                  aria-label="Filter by affiliation"
                  value={doctorAffiliationFilter}
                  onChange={(e) => setDoctorAffiliationFilter(e.target.value)}
                  className="text-xs h-9 border border-slate-200 rounded-lg px-2.5 bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#1a76d1]/25 focus:border-[#1a76d1]"
                >
                  <option value="ALL">All Affiliations</option>
                  <option value="ONLY_DOCTOR">Only Doctor</option>
                  <option value="HOSPITAL">Hospital Doctor</option>
                </select>
              }
            />
          </CardContent>
        </Card>
      )}

      {/* TAB: CUSTOM DOMAINS */}
      {activeTab === "custom-domains" && (
        <CustomDomainsView
          organizations={organizations}
          doctors={doctors}
          onCountChange={setUsedCustomDomainsCount}
          externalTarget={customDomainTarget}
          onClearExternalTarget={() => setCustomDomainTarget(null)}
        />
      )}

      {/* TAB: GLOBAL FEATURE CONTROLS (SEPARATE FROM INDIVIDUAL ENTITY TABLES) */}
      {activeTab === "website-controls" && (
        <div className="space-y-6">
          <Card className="bg-white border-slate-200 shadow-xs">
            <CardHeader className="border-b bg-slate-50/60 pb-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-lg font-bold text-slate-900 flex items-center gap-2">
                    <Power className="h-5 w-5 text-[#1a76d1]" />
                    Global Website &amp; AI Feature Controls
                  </CardTitle>
                  <CardDescription className="text-xs text-slate-600 mt-1">
                    Set platform-wide defaults for all newly created Hospitals, Clinics, Only Doctors &amp; Hospital Doctors — and optionally apply them to every existing website at once.
                  </CardDescription>
                </div>
                {loadingGlobalControls && (
                  <Badge variant="outline" className="text-[11px] gap-1.5">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    Syncing...
                  </Badge>
                )}
              </div>
            </CardHeader>

            <CardContent className="p-6 space-y-6">
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3">
                  Public Website Booking &amp; Tracking Controls
                </h4>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {[
                    {
                      key: "isFormBookingEnabled" as const,
                      title: "Website Booking Form (Book Appointment Button)",
                      desc: "When ON, clicking Book Appointment opens the slot booking form. When OFF, it opens a Call & WhatsApp contact popup.",
                    },
                    {
                      key: "isChatbotBookingEnabled" as const,
                      title: "Chatbot Appointment Booking",
                      desc: "Allow patients to book appointments directly inside the public website AI chatbot.",
                    },
                    {
                      key: "isAppointmentTrackingBoxEnabled" as const,
                      title: "Website Appointment Status Box",
                      desc: "Show or hide the Track Appointment status lookup card on public websites.",
                    },
                    {
                      key: "isChatbotTrackingEnabled" as const,
                      title: "Chatbot Appointment Status Tracking",
                      desc: "Allow patients to check appointment status by ID inside the public website AI chatbot (Admin AI Copilot stays unaffected).",
                    },
                  ].map((item) => {
                    const enabled = globalControls[item.key];
                    return (
                      <div
                        key={item.key}
                        className={cn(
                          "p-4 rounded-xl border transition-all flex items-start justify-between gap-4",
                          enabled
                            ? "border-emerald-200/90 bg-emerald-50/30"
                            : "border-rose-200/90 bg-rose-50/30"
                        )}
                      >
                        <div className="space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-bold text-slate-900">{item.title}</span>
                            <Badge
                              variant={enabled ? "success" : "secondary"}
                              className={cn(
                                "text-[10px]",
                                !enabled && "bg-rose-100 text-rose-700 border border-rose-200"
                              )}
                            >
                              {enabled ? "ON" : "OFF"}
                            </Badge>
                          </div>
                          <p className="text-xs text-slate-600 leading-relaxed">{item.desc}</p>
                        </div>
                        <Switch
                          checked={enabled}
                          disabled={loadingGlobalControls || isSavingGlobalControls}
                          onCheckedChange={(checked) =>
                            setGlobalControls((prev) => ({ ...prev, [item.key]: checked }))
                          }
                          aria-label={item.title}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-3">
                  AI Assistant &amp; Content Regeneration Defaults
                </h4>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {[
                    {
                      key: "isWebsiteChatbotEnabled" as const,
                      title: "Website AI Chatbot",
                      desc: "Show the floating AI chat assistant on newly created public websites.",
                    },
                    {
                      key: "isAdminChatbotEnabled" as const,
                      title: "Admin AI Copilot",
                      desc: "Enable the read-only AI assistant inside Hospital & Doctor admin panels.",
                    },
                    {
                      key: "isAiRegenerateEnabled" as const,
                      title: "AI Content Regeneration",
                      desc: "Allow Regenerate with AI buttons inside Website Content Studio.",
                    },
                  ].map((item) => {
                    const enabled = globalControls[item.key];
                    return (
                      <div
                        key={item.key}
                        className={cn(
                          "p-4 rounded-xl border transition-all flex items-start justify-between gap-3",
                          enabled
                            ? "border-emerald-200/90 bg-emerald-50/30"
                            : "border-slate-200 bg-slate-50/50"
                        )}
                      >
                        <div className="space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-bold text-slate-900">{item.title}</span>
                            <Badge
                              variant={enabled ? "success" : "secondary"}
                              className={cn(
                                "text-[10px]",
                                !enabled && "bg-slate-200 text-slate-700"
                              )}
                            >
                              {enabled ? "ON" : "OFF"}
                            </Badge>
                          </div>
                          <p className="text-xs text-slate-600 leading-relaxed">{item.desc}</p>
                        </div>
                        <Switch
                          checked={enabled}
                          disabled={loadingGlobalControls || isSavingGlobalControls}
                          onCheckedChange={(checked) =>
                            setGlobalControls((prev) => ({ ...prev, [item.key]: checked }))
                          }
                          aria-label={item.title}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            </CardContent>

            <CardFooter className="border-t bg-slate-50/50 px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-slate-500">
                {isGlobalControlsDirty ? (
                  <span className="text-amber-600 font-medium">
                    Unsaved global control changes. Save defaults for new sites or apply to all existing sites.
                  </span>
                ) : (
                  <span>
                    New Hospitals, Only Doctors &amp; Hospital Doctors automatically inherit these saved defaults upon creation.
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {isGlobalControlsDirty && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={isSavingGlobalControls}
                    onClick={() => setGlobalControls(savedGlobalControls)}
                    className="h-8 text-xs gap-1"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Discard
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={loadingGlobalControls || isSavingGlobalControls || !isGlobalControlsDirty}
                  onClick={() => handleSaveGlobalControls(false)}
                  className="h-8 text-xs font-semibold border-[#1a76d1]/40 text-[#1560aa] hover:bg-blue-50 gap-1.5"
                >
                  <Save className="h-3.5 w-3.5" />
                  Save Defaults for New Websites
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={loadingGlobalControls || isSavingGlobalControls}
                  onClick={() => handleSaveGlobalControls(true)}
                  className="h-8 text-xs bg-[#1a76d1] hover:bg-[#1560aa] text-white font-semibold gap-1.5"
                >
                  {isSavingGlobalControls ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Power className="h-3.5 w-3.5" />
                  )}
                  Apply to All Existing Websites &amp; Doctors
                </Button>
              </div>
            </CardFooter>
          </Card>
        </div>
      )}

      {/* TAB 4: PLATFORM INFORMATION (FORMERLY PLATFORM SETTINGS) */}
      {activeTab === "settings" && (
        <div className="space-y-6">
          {/* Starting Page Onboarding Categories Control */}
          <Card className="bg-white border-slate-200 shadow-xs">
            <CardHeader className="border-b bg-slate-50/50 pb-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-lg font-bold text-slate-900 flex items-center gap-2">
                    <Power className="h-5 w-5 text-primary" />
                    Starting Page Onboarding Categories
                  </CardTitle>
                  <CardDescription className="text-xs text-slate-600 mt-1">
                    Enable or disable any of the 3 setup categories on the Doczeno home page. Disabled buttons remain visible but inactive with a tooltip notice.
                  </CardDescription>
                </div>
                {loadingCategories && (
                  <Badge variant="outline" className="text-[11px] gap-1.5">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    Syncing...
                  </Badge>
                )}
              </div>
            </CardHeader>
            <CardContent className="p-6 space-y-5">
              {/* Master Switch: Starting Page & All Onboarding Forms */}
              <div
                className={cn(
                  "p-4 rounded-xl border-2 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-4",
                  onboardingCategories.portalEnabled
                    ? "border-emerald-300 bg-emerald-50/40"
                    : "border-rose-300 bg-rose-50/50"
                )}
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Power
                      className={cn(
                        "h-4 w-4",
                        onboardingCategories.portalEnabled ? "text-emerald-700" : "text-rose-600"
                      )}
                    />
                    <span className="text-sm font-bold text-slate-900">
                      Starting Main Page &amp; All Onboarding Forms (Master Switch)
                    </span>
                    <Badge
                      variant={onboardingCategories.portalEnabled ? "success" : "secondary"}
                      className={cn(
                        "text-[10px]",
                        !onboardingCategories.portalEnabled &&
                          "bg-rose-100 text-rose-700 border border-rose-200"
                      )}
                    >
                      {onboardingCategories.portalEnabled ? "Live" : "Off by Admin"}
                    </Badge>
                  </div>
                  <p className="text-xs text-slate-600">
                    When turned OFF, the starting main page (<code>/</code>) and all onboarding form links (<code>/onboarding/*</code>) will show only <strong>&ldquo;This Services is off by admin...&rdquo;</strong> with no background or UI. Live doctor/hospital websites &amp; admin panels remain unaffected.
                  </p>
                </div>
                <Switch
                  checked={onboardingCategories.portalEnabled}
                  disabled={loadingCategories || isSavingCategories}
                  onCheckedChange={(checked) =>
                    handleStageOnboardingCategory("portalEnabled", checked)
                  }
                  aria-label="Toggle Starting Main Page and All Onboarding Forms"
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {[
                  {
                    key: "onlyDoctor" as const,
                    title: "Only Doctor",
                    subtitle: "Solo Doctor (/onboarding/doctor)",
                    icon: Stethoscope,
                    enabled: onboardingCategories.onlyDoctor,
                  },
                  {
                    key: "hospital" as const,
                    title: "Hospital or Clinic",
                    subtitle: "Healthcare Facility (/onboarding/hospital)",
                    icon: Building2,
                    enabled: onboardingCategories.hospital,
                  },
                  {
                    key: "hospitalDoctor" as const,
                    title: "Hospital-Affiliated Doctor",
                    subtitle: "Affiliated Doctor (/onboarding/hospital-doctor)",
                    icon: UserCheck,
                    enabled: onboardingCategories.hospitalDoctor,
                  },
                ].map((cat) => {
                  const Icon = cat.icon;
                  return (
                    <div
                      key={cat.key}
                      className={cn(
                        "p-4 rounded-xl border transition-all flex items-start justify-between gap-3",
                        cat.enabled
                          ? "border-emerald-200/80 bg-emerald-50/30"
                          : "border-rose-200/80 bg-rose-50/30"
                      )}
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <Icon className={cn("h-4 w-4", cat.enabled ? "text-emerald-700" : "text-rose-600")} />
                          <span className="text-sm font-bold text-slate-900">{cat.title}</span>
                        </div>
                        <p className="text-[11px] text-slate-500">{cat.subtitle}</p>
                        <div className="pt-1">
                          <Badge
                            variant={cat.enabled ? "success" : "secondary"}
                            className={cn(
                              "text-[10px]",
                              !cat.enabled && "bg-rose-100 text-rose-700 border border-rose-200"
                            )}
                          >
                            {cat.enabled ? "Enabled (Live)" : "Disabled"}
                          </Badge>
                        </div>
                      </div>
                      <Switch
                        checked={cat.enabled}
                        disabled={loadingCategories || isSavingCategories}
                        onCheckedChange={(checked) =>
                          handleStageOnboardingCategory(cat.key, checked)
                        }
                        aria-label={`Toggle ${cat.title}`}
                      />
                    </div>
                  );
                })}
              </div>
            </CardContent>
            <CardFooter className="border-t bg-slate-50/40 px-6 py-3.5 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-slate-500">
                {isCategoriesDirty ? (
                  <span className="text-amber-600 font-medium">
                    You have unsaved onboarding category changes. Click Save to publish.
                  </span>
                ) : (
                  "Onboarding visibility settings are synced with the live starting page."
                )}
              </span>
              <div className="flex items-center gap-2">
                {isCategoriesDirty && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={isSavingCategories}
                    onClick={() => setOnboardingCategories(savedOnboardingCategories)}
                    className="h-8 text-xs gap-1"
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Discard
                  </Button>
                )}
                <Button
                  type="button"
                  size="sm"
                  disabled={loadingCategories || isSavingCategories || !isCategoriesDirty}
                  onClick={handleSaveOnboardingCategories}
                  className="h-8 text-xs bg-[#1a76d1] hover:bg-[#1560aa] text-white font-semibold gap-1.5"
                >
                  {isSavingCategories ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5" />
                  )}
                  Save Onboarding Settings
                </Button>
              </div>
            </CardFooter>
          </Card>

          <Card className="bg-white border-slate-200 shadow-xs">
            <CardHeader className="border-b bg-slate-50/50 pb-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <CardTitle className="text-lg font-bold text-slate-900 flex items-center gap-2">
                    <Globe className="h-5 w-5 text-primary" />
                    Platform Information
                  </CardTitle>
                  <CardDescription className="text-xs text-slate-600 mt-1">
                    Website domain & public healthcare URL address structure
                  </CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-6 space-y-6">
              {/* Dynamic Live Link Preview Grid */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                    <Link2 className="h-4 w-4 text-primary" />
                    Live Link Previews with Configured Domain
                  </h4>
                  <span className="text-[11px] text-slate-500">Live preview of how links appear to patients</span>
                </div>

                {(() => {
                  const previewDomain = "doczeno.vercel.app";
                  return (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {/* Doctor Website Link */}
                      <div className="p-4 rounded-lg border border-slate-200 bg-slate-50/60 space-y-1.5">
                        <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                          <Stethoscope className="h-4 w-4 text-[#1a76d1]" />
                          Autonomous Doctor Website
                        </div>
                        <p className="text-[11px] text-slate-500">
                          Format: <code>/{'{doctor-slug}'}</code>
                        </p>
                        <div className="p-2 bg-white rounded border border-slate-200 font-mono text-xs text-[#1a76d1] font-semibold select-all break-all">
                          https://{previewDomain}/dr-name
                        </div>
                      </div>

                      {/* Hospital Website Link */}
                      <div className="p-4 rounded-lg border border-slate-200 bg-slate-50/60 space-y-1.5">
                        <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                          <Building2 className="h-4 w-4 text-sky-600" />
                          Hospital & Clinic Website
                        </div>
                        <p className="text-[11px] text-slate-500">
                          Format: <code>/{'{hospital-slug}'}</code>
                        </p>
                        <div className="p-2 bg-white rounded border border-slate-200 font-mono text-xs text-sky-700 font-medium select-all break-all">
                          https://{previewDomain}/hospital-name
                        </div>
                      </div>

                      {/* Hospital-Affiliated Doctor */}
                      <div className="p-4 rounded-lg border border-slate-200 bg-slate-50/60 space-y-1.5">
                        <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                          <Link2 className="h-4 w-4 text-indigo-600" />
                          Hospital-Affiliated Doctor Link
                        </div>
                        <p className="text-[11px] text-slate-500">
                          Format: <code>/{'{hospital-slug}'}/{'{doctor-slug}'}</code>
                        </p>
                        <div className="p-2 bg-white rounded border border-slate-200 font-mono text-xs text-indigo-700 font-medium select-all break-all">
                          https://{previewDomain}/hospital-name/dr-name
                        </div>
                      </div>

                      {/* Patient Reception QR Code */}
                      <div className="p-4 rounded-lg border border-slate-200 bg-slate-50/60 space-y-1.5">
                        <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                          <QrCode className="h-4 w-4 text-amber-600" />
                          Patient Reception QR Code Link
                        </div>
                        <p className="text-[11px] text-slate-500">
                          Target URL embedded into desk standees & flyers
                        </p>
                        <div className="p-2 bg-white rounded border border-slate-200 font-mono text-xs text-amber-700 font-medium select-all break-all">
                          https://{previewDomain}/dr-name
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* TAB 5: ADMIN LOGS */}
      {activeTab === "admin-logs" && (
        <AdminLogView
          title="Superadmin Login & Session Logs"
          description="Monitor your Superadmin login history in IST, device, browser, IP address, active sessions, and logout reason."
        />
      )}

      {/* TAB 6: GEMINI AI OBSERVABILITY & USAGE (LAST TAB) */}
      {activeTab === "gemini-api" && <GeminiAnalyticsView />}

      {/* Website Modal Popup for Changing Hospital / Doctor Admin Email or Password */}
      <Dialog
        open={!!adminAccessTarget}
        onOpenChange={(open) => {
          if (!open && !isSavingAdminAccess) {
            setAdminAccessTarget(null);
            setAdminAccessError(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-md bg-white border border-slate-200 shadow-2xl rounded-2xl p-6">
          <DialogHeader className="space-y-2">
            <div className="mx-auto sm:mx-0 flex h-11 w-11 items-center justify-center rounded-full bg-blue-50 text-[#1a76d1] ring-4 ring-blue-50/70">
              {adminAccessTarget?.mode === "password" ? (
                <KeyRound className="h-5 w-5" />
              ) : (
                <Mail className="h-5 w-5" />
              )}
            </div>
            <div>
              <DialogTitle className="text-lg font-bold text-slate-900 tracking-tight">
                {adminAccessTarget?.mode === "password" ? "Change Admin Password" : "Change Admin Email"}:{" "}
                {adminAccessTarget?.name}
              </DialogTitle>
              <DialogDescription className="text-xs text-slate-500 mt-1">
                Manage admin portal login credentials for{" "}
                <span className="font-mono text-slate-700">/{adminAccessTarget?.slug}</span>.
              </DialogDescription>
            </div>
          </DialogHeader>

          <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1 mt-1">
            <button
              type="button"
              disabled={isSavingAdminAccess}
              onClick={() => {
                setAdminAccessError(null);
                setAdminAccessTarget((prev) => (prev ? { ...prev, mode: "email" } : prev));
              }}
              className={cn(
                "flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition-all",
                adminAccessTarget?.mode === "email"
                  ? "bg-white text-[#1560aa] shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              )}
            >
              <Mail className="h-3.5 w-3.5" />
              Admin Email
            </button>
            <button
              type="button"
              disabled={isSavingAdminAccess}
              onClick={() => {
                setAdminAccessError(null);
                setAdminAccessTarget((prev) => (prev ? { ...prev, mode: "password" } : prev));
              }}
              className={cn(
                "flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition-all",
                adminAccessTarget?.mode === "password"
                  ? "bg-white text-[#1560aa] shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              )}
            >
              <KeyRound className="h-3.5 w-3.5" />
              Admin Password
            </button>
          </div>

          <form onSubmit={handleSaveAdminAccess} className="space-y-4 mt-2">
            {adminAccessError && (
              <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-700 font-medium">
                {adminAccessError}
              </div>
            )}

            {!adminAccessTarget?.currentAdminEmail ? (
              <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2.5 text-xs text-amber-800">
                No administrator login account is linked to this draft/profile yet. Publish onboarding first to create an admin login account.
              </div>
            ) : adminAccessTarget.mode === "email" ? (
              <div className="space-y-3">
                <div className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                  Current Admin Login Email:{" "}
                  <span className="font-semibold text-slate-800">{adminAccessTarget.currentAdminEmail}</span>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="superadmin-edit-login-email" className="text-xs font-semibold text-slate-700">
                    New Admin Login Email
                  </Label>
                  <div className="flex gap-2">
                    <Input
                      id="superadmin-edit-login-email"
                      type="email"
                      value={editAdminEmail}
                      onChange={(e) => {
                        setEditAdminEmail(e.target.value);
                        if (emailOtpSentTo && e.target.value.trim().toLowerCase() !== emailOtpSentTo) {
                          setEmailOtpSentTo(null);
                          setEmailOtpCode("");
                        }
                      }}
                      placeholder="newadmin@clinic.com"
                      required
                      disabled={isSavingAdminAccess || isSendingEmailOtp}
                      className="h-9 text-sm flex-1"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      disabled={isSavingAdminAccess || isSendingEmailOtp}
                      onClick={handleSendAdminEmailOtp}
                      className="h-9 px-3 text-xs font-semibold border-[#1a76d1]/40 text-[#1560aa] hover:bg-blue-50 shrink-0"
                    >
                      {isSendingEmailOtp ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : emailOtpSentTo === editAdminEmail.trim().toLowerCase() ? (
                        "Resend OTP"
                      ) : (
                        "Send OTP"
                      )}
                    </Button>
                  </div>
                </div>

                {emailOtpSentTo === editAdminEmail.trim().toLowerCase() && (
                  <div className="space-y-1.5 p-3 rounded-xl bg-blue-50/70 border border-blue-200">
                    <Label htmlFor="superadmin-email-otp" className="text-xs font-semibold text-[#1560aa]">
                      Enter 6-Digit Verification OTP (sent to {emailOtpSentTo})
                    </Label>
                    <Input
                      id="superadmin-email-otp"
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={emailOtpCode}
                      onChange={(e) => setEmailOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                      placeholder="123456"
                      disabled={isSavingAdminAccess}
                      className="h-9 text-sm font-mono tracking-widest bg-white"
                      required
                    />
                  </div>
                )}

                <p className="text-[11px] text-slate-500">
                  Only changes the Admin Portal login &amp; forgot-password OTP email after verifying the OTP sent to the new email. Public website contact/inquiry email stays unchanged.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                  Target Admin Account:{" "}
                  <span className="font-semibold text-slate-800">{adminAccessTarget.currentAdminEmail}</span>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="superadmin-new-admin-password" className="text-xs font-semibold text-slate-700">
                    New Admin Password
                  </Label>
                  <div className="relative">
                    <Input
                      id="superadmin-new-admin-password"
                      type={showNewPassword ? "text" : "password"}
                      value={newAdminPassword}
                      onChange={(e) => setNewAdminPassword(e.target.value)}
                      placeholder="Enter new strong password"
                      required
                      disabled={isSavingAdminAccess}
                      className="h-9 text-sm pr-9"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPassword((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                      tabIndex={-1}
                    >
                      {showNewPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="superadmin-confirm-admin-password" className="text-xs font-semibold text-slate-700">
                    Confirm New Password
                  </Label>
                  <div className="relative">
                    <Input
                      id="superadmin-confirm-admin-password"
                      type={showConfirmPassword ? "text" : "password"}
                      value={confirmAdminPassword}
                      onChange={(e) => setConfirmAdminPassword(e.target.value)}
                      placeholder="Re-enter new password"
                      required
                      disabled={isSavingAdminAccess}
                      className="h-9 text-sm pr-9"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                      tabIndex={-1}
                    >
                      {showConfirmPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5 text-[11px] space-y-1 text-slate-600">
                  <p className={newAdminPassword.length >= 6 ? "text-emerald-600 font-medium" : ""}>
                    • At least 6 characters
                  </p>
                  <p className={/[A-Z]/.test(newAdminPassword) ? "text-emerald-600 font-medium" : ""}>
                    • At least 1 uppercase letter (A-Z)
                  </p>
                  <p className={/[0-9]/.test(newAdminPassword) ? "text-emerald-600 font-medium" : ""}>
                    • At least 1 number (0-9)
                  </p>
                  <p className={/[^A-Za-z0-9]/.test(newAdminPassword) ? "text-emerald-600 font-medium" : ""}>
                    • At least 1 special symbol (e.g. @, #, !)
                  </p>
                </div>
              </div>
            )}

            <DialogFooter className="flex flex-row justify-end gap-2.5 pt-2">
              <Button
                type="button"
                variant="outline"
                disabled={isSavingAdminAccess}
                onClick={() => {
                  setAdminAccessTarget(null);
                  setAdminAccessError(null);
                }}
                className="text-slate-700 hover:bg-slate-100 text-xs h-9 px-4 rounded-lg font-medium"
              >
                Cancel
              </Button>
              {adminAccessTarget?.currentAdminEmail && (
                <Button
                  type="submit"
                  disabled={isSavingAdminAccess || isSendingEmailOtp}
                  className="bg-[#1a76d1] hover:bg-[#1560aa] text-white font-semibold text-xs h-9 px-4 rounded-lg shadow-sm transition-all"
                >
                  {isSavingAdminAccess || isSendingEmailOtp ? (
                    <span className="flex items-center gap-1.5">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      {isSendingEmailOtp ? "Sending OTP..." : "Verifying..."}
                    </span>
                  ) : adminAccessTarget.mode === "password" ? (
                    "Update Password"
                  ) : emailOtpSentTo === editAdminEmail.trim().toLowerCase() ? (
                    "Verify OTP & Update Email"
                  ) : (
                    "Send Verification OTP"
                  )}
                </Button>
              )}
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Website Modal Popup for Permanent Delete */}
      <Dialog
        open={!!deleteTarget}
        onOpenChange={(open) => {
          if (!open && !isDeleting) {
            setDeleteTarget(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-md bg-white border border-slate-200 shadow-2xl rounded-2xl p-6">
          <DialogHeader className="space-y-3">
            <div className="mx-auto sm:mx-0 flex h-12 w-12 items-center justify-center rounded-full bg-rose-100 text-rose-600 ring-8 ring-rose-50">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <div>
              <DialogTitle className="text-lg font-bold text-slate-900 tracking-tight">
                Permanent Delete: {deleteTarget?.type === "doctor" ? `Dr. ${deleteTarget?.name}` : deleteTarget?.name}
              </DialogTitle>
              <DialogDescription className="text-sm text-slate-600 mt-1">
                Are you sure you want to permanently delete{" "}
                <span className="font-semibold text-slate-900">
                  {deleteTarget?.type === "doctor" ? `Dr. ${deleteTarget?.name}` : deleteTarget?.name}
                </span>
                ?
              </DialogDescription>
            </div>
          </DialogHeader>

          <div className="rounded-xl bg-rose-50/80 border border-rose-200/80 p-4 text-xs text-rose-900 space-y-2 my-2">
            <p className="font-semibold flex items-center gap-1.5 text-rose-700">
              <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
              This action CANNOT be undone.
            </p>
            <p className="leading-relaxed text-slate-700">
              {deleteTarget?.type === "org"
                ? "This will permanently purge the hospital/clinic, all affiliated doctors, websites, appointments, reviews, user accounts, and media files from the database and Cloudinary."
                : "This will permanently purge the doctor profile, website, appointments, reviews, user account, and media files from the database and Cloudinary."}
            </p>
          </div>

          <DialogFooter className="flex flex-row justify-end gap-2.5 mt-4">
            <Button
              type="button"
              variant="outline"
              disabled={isDeleting}
              onClick={() => setDeleteTarget(null)}
              className="text-slate-700 hover:bg-slate-100 text-xs h-9 px-4 rounded-lg font-medium"
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={isDeleting}
              onClick={confirmPermanentDelete}
              className="bg-rose-600 hover:bg-rose-700 text-white font-semibold text-xs h-9 px-4 rounded-lg shadow-sm transition-all"
            >
              {isDeleting ? (
                "Deleting..."
              ) : (
                <span className="flex items-center gap-1.5">
                  <Trash2 className="h-3.5 w-3.5" />
                  Permanently Delete
                </span>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AdminShell>
  );
}
