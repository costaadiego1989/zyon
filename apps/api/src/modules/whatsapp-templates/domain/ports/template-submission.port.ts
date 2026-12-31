/**
 * Port for submitting WhatsApp templates to Meta for approval through the
 * official Cloud API and reading their status.
 */
export const TEMPLATE_SUBMISSION_PORT = Symbol("TemplateSubmissionPort");

export interface SubmitTemplateInput {
  merchantId: string;
  expectedWabaId?: string;
  friendlyName: string;
  language: string;
  /** positional body, e.g. "Oi {{1}}! Use {{2}}". */
  metaBody: string;
  /** position → sample value for the Meta review. */
  sampleVariables: Record<string, string>;
  authenticationExpirationMinutes?: 5 | 10;
  category: string; // UTILITY | MARKETING | AUTHENTICATION
}

export interface TemplateSubmissionStatus {
  visualName?: string;
  cartFlows?: import("../../domain/recovery-cart-flow.js").RecoveryFlowModel[];
  contentSid: string;
  /**
   * submission_unknown means creation/submission may have happened. Preserve a
   * known SID and poll it; without a SID, hold for reconciliation instead of
   * creating again. unknown is an inconclusive read and never means draft.
   */
  status: "draft" | "submitted" | "approved" | "rejected" | "paused" | "disabled" | "unknown" | "submission_unknown";
  rejectionReason?: string;
  retryAfterMs?: number;
}

export interface TemplateSubmissionPort {
  ensureRecoveryFlows?(merchantId: string, wabaId: string, name: string, body: string, samples: Record<string, string>): Promise<void>;
  ensureRecoveryVisual?(merchantId: string, wabaId: string, name: string, body: string, samples: Record<string, string>): Promise<void>;
  createAndSubmit(input: SubmitTemplateInput): Promise<TemplateSubmissionStatus>;
  syncStatus(merchantId: string, contentSid: string, expected?: { wabaId?: string; fresh?: boolean; recoveryLinkSlot?: string; language: string; body: string; category?: string; authenticationExpirationMinutes?: 5 | 10 }): Promise<TemplateSubmissionStatus>;
}
