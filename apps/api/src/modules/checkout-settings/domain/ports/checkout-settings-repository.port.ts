import type { CheckoutSettings } from "@zyon/shared-types";

export const CHECKOUT_SETTINGS_REPOSITORY = Symbol("CHECKOUT_SETTINGS_REPOSITORY");

export interface CheckoutSettingsRepository {
  get(merchantId: string): Promise<CheckoutSettings | undefined>;
  /** null creates defaults only if absent. A timestamp conditions an edit. */
  save(
    settings: CheckoutSettings,
    expectedUpdatedAt?: string | null,
  ): Promise<CheckoutSettings>;
  delete(merchantId: string): Promise<void>;
}
