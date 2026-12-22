import type { RecoveryTemplateSelection, RecoveryTemplateVersion } from "@prisma/client";
import type { RecoveryTemplateEdit } from "../recovery-template-content.js";
import type { WhatsAppTemplateRecord } from "./whatsapp-template-repository.port.js";

export const RECOVERY_TEMPLATE_LIFECYCLE_REPOSITORY = Symbol("RecoveryTemplateLifecycleRepository");
export const RECOVERY_TEMPLATE_INITIALIZER = Symbol("RecoveryTemplateInitializer");
export interface RecoveryTemplateInitializer { ensure(merchantId: string): Promise<void> }
export interface RecoveryLifecycleRecord extends WhatsAppTemplateRecord {
  stepVersion?: RecoveryTemplateVersion;
  metaRevision: number;
  metaNextCheckAt: Date | null;
  metaLastCheckedAt: Date | null;
  metaClaimToken?: string | null;
}
export interface RecoveryStepEdit {
  step: number;
  channel: "email" | "whatsapp";
  expectedRevision: number;
  tone: import("@zyon/shared-types").IdleTone;
  customTone?: string;
  subject?: string;
  body: string;
}

export type RecoveryStepRestore = Pick<RecoveryStepEdit, "step" | "channel" | "expectedRevision"> & { versionId: string };

export type TemplateTarget = { merchantId: string; sourceId: string };

export interface RecoveryStepRepository {
  stepHistory(merchantId: string): Promise<{
    selections: RecoveryTemplateSelection[];
    versions: RecoveryTemplateVersion[];
  }>;
  selectApproved(selection: RecoveryTemplateSelection, version: RecoveryTemplateVersion | null): Promise<boolean>;
  stepRevisions(merchantId: string, step: number): Promise<{ email: number; whatsapp: number }>;
  restoreStep(merchantId: string, authorId: string, source: RecoveryTemplateVersion, expectedRevision: number, checkedAt: Date): Promise<RecoveryTemplateVersion>;
  saveStep(merchantId: string, authorId: string, edit: RecoveryStepEdit, wabaId: string | null): Promise<RecoveryTemplateVersion>;
  stepVersion(merchantId: string, id: string): Promise<RecoveryTemplateVersion | null>;
  dueSteps(now: Date, target?: TemplateTarget): Promise<RecoveryTemplateVersion[]>;
}

export interface RecoveryLifecycleRepository {
  readonly steps?: RecoveryStepRepository;
  ensure(merchantId: string, type?: string): Promise<void>;
  read(merchantId: string, type?: string): Promise<{ email: RecoveryLifecycleRecord; whatsapp: RecoveryLifecycleRecord }>;
  save(merchantId: string, input: RecoveryTemplateEdit, type?: string): Promise<void>;
  restore?(record: RecoveryLifecycleRecord, version: import("./whatsapp-template-repository.port.js").ApprovedTemplateVersion, checkedAt: Date): Promise<void>;
  due(now: Date, target?: TemplateTarget): Promise<RecoveryLifecycleRecord[]>;
  claim(record: RecoveryLifecycleRecord, now: Date, submitting: boolean): Promise<boolean>;
  complete(record: RecoveryLifecycleRecord, patch: {
    status: string; wabaId?: string; contentSid?: string | null; reason?: string | null; checkedAt?: Date; nextCheckAt: Date | null;
  }, submitting: boolean): Promise<void>;
  seedMerchantPage(afterId?: string, target?: TemplateTarget): Promise<string | undefined>;
}
