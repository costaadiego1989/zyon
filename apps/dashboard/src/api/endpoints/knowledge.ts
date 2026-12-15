import { dashboardJson } from "../http/client.js";

export interface MerchantPolicyResponse {
  returns?: string | null;
  shipping?: string | null;
  warranty?: string | null;
  payment?: string | null;
  general?: string | null;
}

export interface KnowledgeQuota { limit: number; remaining: number; renewsAt: string }
export interface KnowledgeAnswer {
  status: "answered" | "insufficient" | "duplicate" | "exhausted";
  quota: KnowledgeQuota;
  answer: string | null;
  sources: Array<{type: string; id: string}>;
}

export interface KnowledgeStatusResponse {
  quota?: KnowledgeQuota | null;
  pending?: number;
  failed?: number;
  lastIndexedAt?: string | null;
  total: number;
  products: number;
  policies: number;
  faq: number;
  config: number;
}

export interface ReindexResponse {
  reindexed: boolean;
  productsIndexed: number;
  faqIndexed: number;
  policyIndexed: number;
}

export function knowledgeEndpoints(base: string, f: typeof fetch) {
  return {
    getKnowledgePolicies(): Promise<MerchantPolicyResponse> {
      return dashboardJson(base, "/knowledge/policies", { method: "GET" }, f);
    },

    putKnowledgePolicies(data: MerchantPolicyResponse): Promise<MerchantPolicyResponse> {
      return dashboardJson(base, "/knowledge/policies", { method: "PUT", jsonBody: data }, f);
    },

    testKnowledge(question: string, requestId: string, signal: AbortSignal): Promise<KnowledgeAnswer> {
      return dashboardJson(base, "/knowledge/test", {method:"POST", jsonBody:{question,requestId},signal}, f);
    },

    getKnowledgeStatus(): Promise<KnowledgeStatusResponse> {
      return dashboardJson(base, "/knowledge/status", { method: "GET" }, f);
    },

    postKnowledgeReindex(): Promise<ReindexResponse> {
      return dashboardJson(base, "/knowledge/reindex", { method: "POST" }, f);
    },
  };
}
