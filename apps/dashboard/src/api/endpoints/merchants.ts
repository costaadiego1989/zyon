export type IntentTotals = Array<{label:string;count:number}>;
export interface IntentSummary {
  days:number; from:string; to:string;
  behavior:IntentTotals; interests:IntentTotals; urgency:IntentTotals; intent:IntentTotals;
}
import { dashboardJson } from "../http/client.js";
import type { WhatsAppUsage, WhatsAppUsagePeriod } from "./whatsapp-usage.js";
import type { ManagedMerchantStore, MerchantProfile, MerchantRules, MerchantTheme } from "../types.js";
import { normalizeRole } from "../../lib/auth/roles.js";
import type { SeoSettings, GtmSettings, GenerateSeoSuggestionsRequest, GenerateSeoSuggestionsResponse, CrossSellConfig } from "@zyon/shared-types";

export interface SeoGtmConfig {
  seo: SeoSettings;
  gtm: GtmSettings;
  lastUpdatedAt: string | null;
}

type DashboardTeamMember = { id: string; userId: string; email: string; role: "OWNER" | "ADMIN" | "STAFF" | "SELLER"; joinedAt: string | null };
type TeamMemberWire = DashboardTeamMember | { member_id: string; user_id: string; email: string; role: DashboardTeamMember["role"]; joined_at?: string | null };
type TeamInvite = { id: string; email: string; role: DashboardTeamMember["role"]; status: "PENDING" | "ACCEPTED" | "EXPIRED"; createdAt: string; expiresAt: string };

export interface UpdateSeoInput {
  seo?: Partial<SeoSettings>;
  gtm?: Partial<GtmSettings>;
}

export interface UpdateSeoOutput {
  seo: SeoSettings;
  gtm: GtmSettings;
  updatedAt: string;
}

export interface DomainEntry {
  id: string;
  domain: string;
  verified: boolean;
  verified_at?: string;
  cname_target: string | null;
  txt_name: string;
  txt_value: string;
  cname_verified?: boolean;
  txt_verified?: boolean;
}

export interface RegisterDomainOutput {
  domain_id: string;
  domain: string;
  cname_target: string;
  txt_name: string;
  txt_value: string;
  instructions: string;
}

export interface VerifyDomainOutput {
  cname_verified: boolean;
  txt_verified: boolean;
  domain: string;
  verified: boolean;
  verified_at?: string;
}

export type PlatformFeedbackCategory = "bug" | "improvement" | "suggestion" | "other";

export interface SubmitPlatformFeedbackInput {
  category: PlatformFeedbackCategory;
  message: string;
}

export interface SubmitPlatformFeedbackOutput {
  id: string;
  category: PlatformFeedbackCategory;
  createdAt: string;
}

export function merchantEndpoints(base: string, f: typeof fetch) {
  return {
    merchantProfile(): Promise<MerchantProfile> {
      type ProfileResponse = Omit<MerchantProfile, "user_id"> & {
        userId?: string;
        user_id?: string;
      };
      return dashboardJson<ProfileResponse | { data: ProfileResponse }>(
        base,
        "/merchants/me",
        { method: "GET" },
        f,
      ).then((res) => {
        const raw = "data" in res ? res.data : res;
        const normalizedRole = normalizeRole((raw as { role?: unknown }).role);
        // The server uses userId; existing UI consumers require user_id.
        // Conflicting aliases must not authorize sensitive management.
        const wireUserId = (raw as { userId?: unknown }).userId;
        const currentUserId = typeof wireUserId === "string" ? wireUserId : "";
        const legacyUserId = typeof raw.user_id === "string" ? raw.user_id : "";
        const userId = currentUserId && legacyUserId && currentUserId !== legacyUserId
          ? "" : currentUserId || legacyUserId;
        // Normalize role from lowercase (backend) to uppercase (frontend Role type).
        // If unrecognized, leave undefined so canAccessTab falls back to permissive mode
        // (this only happens for admin-bypassed principals / future roles).
        return {
          ...raw,
          user_id: userId,
          role: normalizedRole as MerchantProfile["role"],
        };
      });
    },

    listMerchantStores(): Promise<ManagedMerchantStore[]> {
      return dashboardJson<{ data: ManagedMerchantStore[] }>(base, "/merchants/me/stores", { method: "GET" }, f)
        .then((response) => response.data);
    },

    createMerchantStore(input: { name: string; slug: string }): Promise<ManagedMerchantStore> {
      return dashboardJson(base, "/merchants/me/stores", { method: "POST", jsonBody: input }, f);
    },

    activateMerchantStore(merchantId: string): Promise<{ merchant_id: string }> {
      return dashboardJson(base, `/merchants/me/stores/${encodeURIComponent(merchantId)}/activate`, { method: "POST", jsonBody: {} }, f);
    },

    getMerchantRules(): Promise<MerchantRules> {
      return dashboardJson(base, "/merchants/me/rules", { method: "GET" }, f);
    },

    putMerchantRules(patch: Partial<MerchantRules>): Promise<MerchantRules> {
      return dashboardJson(base, "/merchants/me/rules", { method: "PUT", jsonBody: patch }, f);
    },

    getMerchantTheme(): Promise<MerchantTheme> {
      return dashboardJson(base, "/merchants/me/theme", { method: "GET" }, f);
    },

    putMerchantTheme(theme: Partial<MerchantTheme>): Promise<MerchantTheme> {
      return dashboardJson(base, "/merchants/me/theme", { method: "PUT", jsonBody: theme }, f);
    },

    uploadLogo(logoBase64: string): Promise<{ logoUrl: string }> {
      return dashboardJson(base, "/merchants/me/logo", { method: "POST", jsonBody: { logo: logoBase64, persistTheme: false } }, f);
    },

    putStoreCategory(storeCategory: string): Promise<{ storeCategory: string }> {
      return dashboardJson(base, "/merchants/me/store-category", { method: "PUT", jsonBody: { storeCategory } }, f);
    },

    getStoreSettings(): Promise<Record<string, unknown>> {
      return dashboardJson(base, "/merchants/me/store-settings", { method: "GET" }, f);
    },

    putStoreSettings(settings: Record<string, unknown>): Promise<Record<string, unknown>> {
      return dashboardJson(base, "/merchants/me/store-settings", { method: "PUT", jsonBody: settings }, f);
    },

    putStoreName(name: string): Promise<{ name: string }> {
      return dashboardJson(base, "/merchants/me/name", { method: "PUT", jsonBody: { name } }, f);
    },

    generatePolicy(type: string, company?: Record<string, unknown>): Promise<{ policy: string }> {
      return dashboardJson(base, "/merchants/me/generate-policy", { method: "POST", jsonBody: { type, company } }, f);
    },

    submitPlatformFeedback(input: SubmitPlatformFeedbackInput): Promise<SubmitPlatformFeedbackOutput> {
      return dashboardJson(base, "/merchants/me/platform-feedback", { method: "POST", jsonBody: input }, f);
    },

    getSeoSettings(): Promise<SeoGtmConfig> {
      return dashboardJson(base, "/merchants/me/store-settings/seo", { method: "GET" }, f);
    },

    putSeoSettings(body: UpdateSeoInput): Promise<UpdateSeoOutput> {
      return dashboardJson(base, "/merchants/me/store-settings/seo", { method: "PUT", jsonBody: body }, f);
    },

    generateSeoSuggestions(body: GenerateSeoSuggestionsRequest): Promise<GenerateSeoSuggestionsResponse> {
      return dashboardJson(base, "/merchants/me/store-settings/seo/generate", { method: "POST", jsonBody: body }, f);
    },

    deleteStorageObject(url: string): Promise<{ deleted: boolean }> {
      return dashboardJson(base, `/storage/object?url=${encodeURIComponent(url)}`, { method: "DELETE" }, f);
    },

    getCrossSellConfig(): Promise<CrossSellConfig> {
      return dashboardJson(base, "/merchants/me/cross-sell-config", { method: "GET" }, f);
    },

    putCrossSellConfig(config: CrossSellConfig): Promise<CrossSellConfig> {
      return dashboardJson(base, "/merchants/me/cross-sell-config", { method: "PUT", jsonBody: config }, f);
    },

    listDomains(): Promise<DomainEntry[]> {
      return dashboardJson(base, "/merchants/me/domains", { method: "GET" }, f);
    },

    addDomain(domain: string): Promise<RegisterDomainOutput> {
      return dashboardJson(base, "/merchants/me/domains", { method: "POST", jsonBody: { domain } }, f);
    },

    verifyDomain(domainId: string): Promise<VerifyDomainOutput> {
      return dashboardJson(base, `/merchants/me/domains/${domainId}/verify`, { method: "POST", jsonBody: {} }, f);
    },

    removeDomain(domainId: string): Promise<{ success: boolean }> {
      return dashboardJson(base, `/merchants/me/domains/${domainId}`, { method: "DELETE" }, f);
    },

    getIntentSummary(days:number,signal:AbortSignal):Promise<IntentSummary> {
      return dashboardJson(base,"/intent-memory/summary?days="+days,{method:"GET",signal},f);
    },
    getIntentMemoryRecords(): Promise<Array<{ id: string; global_user_id: string; primary_intent: string; urgency: string; budget_tier: string; pain_points: string[]; created_at: string }>> {
      return dashboardJson(base, "/intent-memory/records", { method: "GET" }, f);
    },

    async listTeam(merchantId: string): Promise<{ members: DashboardTeamMember[]; invites: TeamInvite[] }> {
      const result = await dashboardJson<{ members: TeamMemberWire[]; invites?: TeamInvite[] }>(base, `/merchants/${merchantId}/team`, { method: "GET" }, f);
      return {
        members: (result.members ?? []).map(member => "member_id" in member ? {
          id: member.member_id, userId: member.user_id, email: member.email, role: member.role, joinedAt: member.joined_at ?? null,
        } : { ...member, joinedAt: member.joinedAt ?? null }),
        invites: result.invites ?? [],
      };
    },

    inviteTeamMember(merchantId: string, payload: { name: string; email: string; phone?: string; role: "OWNER" | "ADMIN" | "STAFF" | "SELLER" }): Promise<{ id: string }> {
      return dashboardJson(base, `/merchants/${merchantId}/team/invite`, { method: "POST", jsonBody: payload }, f);
    },

    updateTeamMemberRole(merchantId: string, userId: string, role: "OWNER" | "ADMIN" | "STAFF" | "SELLER"): Promise<{ ok: true }> {
      return dashboardJson(base, `/merchants/${merchantId}/team/${userId}/role`, { method: "PUT", jsonBody: { role } }, f);
    },

    removeTeamMember(merchantId: string, userId: string): Promise<{ ok: true }> {
      return dashboardJson(base, `/merchants/${merchantId}/team/${userId}`, { method: "DELETE" }, f);
    },

    // ─── WhatsApp Seller ───────────────────────────────────────────────────

    getWhatsAppConfig(merchantId: string): Promise<any> {
      return dashboardJson(base, `/merchants/${merchantId}/whatsapp/connection`, { method: "GET" }, f);
    },
    getWhatsAppUsage(merchantId: string, period: WhatsAppUsagePeriod = "month"): Promise<WhatsAppUsage> {
      return dashboardJson(base, `/merchants/${encodeURIComponent(merchantId)}/whatsapp/usage?period=${period}`, { method: "GET" }, f);
    },

    getWhatsAppOnboarding(merchantId: string): Promise<{ configured: boolean; appId: string; configId: string }> {
      return dashboardJson(base, `/merchants/${merchantId}/whatsapp/onboarding`, { method: "GET" }, f);
    },

    refreshWhatsApp(merchantId: string): Promise<any> {
      return dashboardJson(base, `/merchants/${merchantId}/whatsapp/refresh`, { method: "POST" }, f);
    },

    /** Meta Embedded Signup flow (production) */
    connectWhatsAppViaEmbeddedSignup(merchantId: string, payload: { code: string; wabaId: string; phoneNumberId: string }): Promise<any> {
      return dashboardJson(base, `/merchants/${merchantId}/whatsapp/meta/connect`, { method: "POST", jsonBody: payload }, f);
    },

    disconnectWhatsApp(merchantId: string): Promise<any> {
      return dashboardJson(base, `/merchants/${merchantId}/whatsapp/disconnect`, { method: "POST" }, f);
    },

    testWhatsApp(merchantId: string): Promise<any> {
      return dashboardJson(base, `/merchants/${merchantId}/whatsapp/test`, { method: "POST" }, f);
    },

    toggleWhatsApp(merchantId: string, enabled: boolean): Promise<any> {
      return dashboardJson(base, `/merchants/${merchantId}/whatsapp/toggle`, { method: "POST", jsonBody: { enabled } }, f);
    },
  };
}
