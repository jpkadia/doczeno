import {
  PlatformConfig,
  IOnboardingCategoriesConfig,
  IDefaultWebsiteControlsConfig,
} from "@/models/PlatformConfig";

export const FIXED_PLATFORM_DOMAIN = "doczeno.vercel.app";

const DEFAULT_ONBOARDING_CATEGORIES: IOnboardingCategoriesConfig = {
  portalEnabled: true,
  onlyDoctor: true,
  hospital: true,
  hospitalDoctor: true,
};

export const DEFAULT_WEBSITE_CONTROLS: IDefaultWebsiteControlsConfig = {
  isWebsiteChatbotEnabled: true,
  isAdminChatbotEnabled: true,
  isFormBookingEnabled: true,
  isChatbotBookingEnabled: true,
  isAppointmentTrackingBoxEnabled: true,
  isChatbotTrackingEnabled: true,
  isAiRegenerateEnabled: false,
};

let cachedConfig: {
  domain: string;
  name: string;
  onboardingCategories: IOnboardingCategoriesConfig;
  defaultWebsiteControls: IDefaultWebsiteControlsConfig;
  timestamp: number;
} | null = null;

function normalizeWebsiteControls(raw?: Partial<IDefaultWebsiteControlsConfig> | null): IDefaultWebsiteControlsConfig {
  return {
    isWebsiteChatbotEnabled: raw?.isWebsiteChatbotEnabled !== false,
    isAdminChatbotEnabled: raw?.isAdminChatbotEnabled !== false,
    isFormBookingEnabled: raw?.isFormBookingEnabled !== false,
    isChatbotBookingEnabled: raw?.isChatbotBookingEnabled !== false,
    isAppointmentTrackingBoxEnabled: raw?.isAppointmentTrackingBoxEnabled !== false,
    isChatbotTrackingEnabled: raw?.isChatbotTrackingEnabled !== false,
    isAiRegenerateEnabled: raw?.isAiRegenerateEnabled === true,
  };
}

const CACHE_TTL_MS = 60 * 1000; // 1 minute in-memory cache

export class PlatformConfigService {
  /**
   * Sanitizes and normalizes an input domain
   * Fixed immutable platform domain: "doczeno.vercel.app"
   */
  public static sanitizeDomain(_raw?: string): string {
    return FIXED_PLATFORM_DOMAIN;
  }

  /**
   * Retrieves active platform config with in-memory caching.
   * Hardcoded to "doczeno.vercel.app" without allowing .env or UI override.
   */
  public static async getConfig(): Promise<{
    platformDomain: string;
    platformName: string;
    supportEmail: string;
    onboardingCategories: IOnboardingCategoriesConfig;
    defaultWebsiteControls: IDefaultWebsiteControlsConfig;
  }> {
    const now = Date.now();
    if (cachedConfig && now - cachedConfig.timestamp < CACHE_TTL_MS) {
      return {
        platformDomain: FIXED_PLATFORM_DOMAIN,
        platformName: cachedConfig.name,
        supportEmail: "support@" + FIXED_PLATFORM_DOMAIN,
        onboardingCategories: cachedConfig.onboardingCategories,
        defaultWebsiteControls: cachedConfig.defaultWebsiteControls,
      };
    }

    try {
      let config = await PlatformConfig.findOne().sort({ createdAt: -1 });
      if (!config) {
        config = await PlatformConfig.create({
          platformDomain: FIXED_PLATFORM_DOMAIN,
          platformName: "Doczeno",
          supportEmail: "support@" + FIXED_PLATFORM_DOMAIN,
          onboardingCategories: { ...DEFAULT_ONBOARDING_CATEGORIES },
          defaultWebsiteControls: { ...DEFAULT_WEBSITE_CONTROLS },
        });
      } else if (config.platformDomain !== FIXED_PLATFORM_DOMAIN) {
        config.platformDomain = FIXED_PLATFORM_DOMAIN;
        await config.save();
      }

      const categories: IOnboardingCategoriesConfig = {
        portalEnabled: config.onboardingCategories?.portalEnabled !== false,
        onlyDoctor: config.onboardingCategories?.onlyDoctor !== false,
        hospital: config.onboardingCategories?.hospital !== false,
        hospitalDoctor: config.onboardingCategories?.hospitalDoctor !== false,
      };
      const defaultWebsiteControls = normalizeWebsiteControls(config.defaultWebsiteControls);

      cachedConfig = {
        domain: FIXED_PLATFORM_DOMAIN,
        name: config.platformName || "Doczeno",
        onboardingCategories: categories,
        defaultWebsiteControls,
        timestamp: now,
      };

      return {
        platformDomain: FIXED_PLATFORM_DOMAIN,
        platformName: config.platformName,
        supportEmail: config.supportEmail || "support@" + FIXED_PLATFORM_DOMAIN,
        onboardingCategories: categories,
        defaultWebsiteControls,
      };
    } catch {
      // Fallback if DB is unavailable during startup
      return {
        platformDomain: FIXED_PLATFORM_DOMAIN,
        platformName: "Doczeno",
        supportEmail: "support@" + FIXED_PLATFORM_DOMAIN,
        onboardingCategories: { ...DEFAULT_ONBOARDING_CATEGORIES },
        defaultWebsiteControls: { ...DEFAULT_WEBSITE_CONTROLS },
      };
    }
  }

  /**
   * Updates onboarding category availability toggles (Only Doctor, Hospital, Hospital-Affiliated Doctor)
   */
  public static async updateOnboardingCategories(
    updates: Partial<IOnboardingCategoriesConfig>,
    actor?: { userId?: string }
  ): Promise<IOnboardingCategoriesConfig> {
    let config = await PlatformConfig.findOne().sort({ createdAt: -1 });
    if (!config) {
      config = await PlatformConfig.create({
        platformDomain: FIXED_PLATFORM_DOMAIN,
        platformName: "Doczeno",
        supportEmail: "support@" + FIXED_PLATFORM_DOMAIN,
        onboardingCategories: { ...DEFAULT_ONBOARDING_CATEGORIES },
      });
    }

    const current: IOnboardingCategoriesConfig = {
      portalEnabled: config.onboardingCategories?.portalEnabled !== false,
      onlyDoctor: config.onboardingCategories?.onlyDoctor !== false,
      hospital: config.onboardingCategories?.hospital !== false,
      hospitalDoctor: config.onboardingCategories?.hospitalDoctor !== false,
    };

    const next: IOnboardingCategoriesConfig = {
      portalEnabled: typeof updates.portalEnabled === "boolean" ? updates.portalEnabled : current.portalEnabled,
      onlyDoctor: typeof updates.onlyDoctor === "boolean" ? updates.onlyDoctor : current.onlyDoctor,
      hospital: typeof updates.hospital === "boolean" ? updates.hospital : current.hospital,
      hospitalDoctor: typeof updates.hospitalDoctor === "boolean" ? updates.hospitalDoctor : current.hospitalDoctor,
    };

    config.onboardingCategories = next;
    if (actor?.userId) {
      config.updatedBy = actor.userId as any;
    }
    await config.save();

    cachedConfig = {
      domain: FIXED_PLATFORM_DOMAIN,
      name: config.platformName || "Doczeno",
      onboardingCategories: next,
      defaultWebsiteControls: normalizeWebsiteControls(config.defaultWebsiteControls),
      timestamp: Date.now(),
    };

    return next;
  }

  /**
   * Updates global default website controls applied to all newly onboarded/created websites
   */
  public static async updateDefaultWebsiteControls(
    updates: Partial<IDefaultWebsiteControlsConfig>,
    actor?: { userId?: string }
  ): Promise<IDefaultWebsiteControlsConfig> {
    let config = await PlatformConfig.findOne().sort({ createdAt: -1 });
    if (!config) {
      config = await PlatformConfig.create({
        platformDomain: FIXED_PLATFORM_DOMAIN,
        platformName: "Doczeno",
        supportEmail: "support@" + FIXED_PLATFORM_DOMAIN,
        onboardingCategories: { ...DEFAULT_ONBOARDING_CATEGORIES },
        defaultWebsiteControls: { ...DEFAULT_WEBSITE_CONTROLS },
      });
    }

    const current = normalizeWebsiteControls(config.defaultWebsiteControls);
    const next: IDefaultWebsiteControlsConfig = {
      isWebsiteChatbotEnabled:
        typeof updates.isWebsiteChatbotEnabled === "boolean"
          ? updates.isWebsiteChatbotEnabled
          : current.isWebsiteChatbotEnabled,
      isAdminChatbotEnabled:
        typeof updates.isAdminChatbotEnabled === "boolean"
          ? updates.isAdminChatbotEnabled
          : current.isAdminChatbotEnabled,
      isFormBookingEnabled:
        typeof updates.isFormBookingEnabled === "boolean"
          ? updates.isFormBookingEnabled
          : current.isFormBookingEnabled,
      isChatbotBookingEnabled:
        typeof updates.isChatbotBookingEnabled === "boolean"
          ? updates.isChatbotBookingEnabled
          : current.isChatbotBookingEnabled,
      isAppointmentTrackingBoxEnabled:
        typeof updates.isAppointmentTrackingBoxEnabled === "boolean"
          ? updates.isAppointmentTrackingBoxEnabled
          : current.isAppointmentTrackingBoxEnabled,
      isChatbotTrackingEnabled:
        typeof updates.isChatbotTrackingEnabled === "boolean"
          ? updates.isChatbotTrackingEnabled
          : current.isChatbotTrackingEnabled,
      isAiRegenerateEnabled:
        typeof updates.isAiRegenerateEnabled === "boolean"
          ? updates.isAiRegenerateEnabled
          : current.isAiRegenerateEnabled,
    };

    config.defaultWebsiteControls = next;
    if (actor?.userId) {
      config.updatedBy = actor.userId as any;
    }
    await config.save();

    cachedConfig = {
      domain: FIXED_PLATFORM_DOMAIN,
      name: config.platformName || "Doczeno",
      onboardingCategories: {
        portalEnabled: config.onboardingCategories?.portalEnabled !== false,
        onlyDoctor: config.onboardingCategories?.onlyDoctor !== false,
        hospital: config.onboardingCategories?.hospital !== false,
        hospitalDoctor: config.onboardingCategories?.hospitalDoctor !== false,
      },
      defaultWebsiteControls: next,
      timestamp: Date.now(),
    };

    return next;
  }

  /**
   * Domain cannot be changed from user, admin, superadmin, or .env.
   */
  public static async updateDomain(
    _rawDomain: string,
    _actor?: { userId?: string; email?: string; role?: string }
  ): Promise<{
    platformDomain: string;
    platformName: string;
  }> {
    throw new Error(
      "Platform domain is permanently locked to doczeno.vercel.app and cannot be changed from user, admin, superadmin, or environment."
    );
  }
}
