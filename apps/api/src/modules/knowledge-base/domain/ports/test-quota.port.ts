export type TestQuota = { limit: number; remaining: number; renewsAt: string };
export type TestSlot = { merchantId: string; cycle: string; requestId: string };
export type Admission =
  | { status: "reserved"; slot: TestSlot; quota: TestQuota }
  | { status: "duplicate" | "exhausted"; quota: TestQuota };
export interface TestQuotaPort {
  status(merchantId: string): Promise<TestQuota>;
  reserve(merchantId: string, requestId: string): Promise<Admission>;
  transition(
    slot: TestSlot,
    status: "released" | "started" | "completed" | "unknown"
  ): Promise<void>;
}
