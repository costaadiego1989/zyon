export interface JourneyOriginFilters {
  channel?: "all" | "storefront" | "whatsapp";
  campaignId?: string;
  adId?: string;
}

export interface JourneyFunnelFilters extends JourneyOriginFilters {
  period?: "today" | "7d" | "30d" | "90d";
  breakdown?: "none" | "device" | "buyer_type" | "payment_method";
  compare?: boolean;
  from?: string;
  to?: string;
}

export interface ActiveJourneyFilters extends JourneyOriginFilters {
  page?: number;
  pageSize?: number;
}

export type SalesJourneyStage = "entry" | "product_viewed" | "cart_added" | "checkout_started"
  | "payment_selected" | "payment_confirmed";
export type JourneyStepName = SalesJourneyStage | "shipping_calculated" | "coupon_applied" | "payment_failed";

export interface JourneyTransition {
  from: JourneyStepName;
  to: JourneyStepName;
  advanced: number;
  rate: number | null;
  dropOff: number | null;
  avgTimeSeconds: number | null;
}

export interface JourneyMetrics {
  totalJourneys: number;
  convertedJourneys: number;
  paidOrders: number;
  conversionPercent: number | null;
  windowHours: number;
  partial: boolean;
  steps: Array<{ name: JourneyStepName; label: string; count: number; percentage: number | null }>;
  transitions: JourneyTransition[];
  bottleneck: JourneyTransition | null;
}

export interface JourneySegment extends JourneyMetrics {
  period: { from: string; to: string };
  channels: { storefront: number; whatsapp: number; unknown: number };
  unknownChannelLabel: string;
  registrations: number;
  registrationPercent: number | null;
  checkout: JourneyMetrics;
  abandonment: { inferredExits: number; recoverableCarts: number };
}

export interface JourneyPeriodReport extends JourneySegment {
  adVerification?: "unavailable";
  breakdowns: Record<string, JourneySegment>;
}

export interface SalesJourneyFunnel extends JourneyPeriodReport {
  previous?: JourneyPeriodReport;
  filters: JourneyFunnelFilters;
  origins?: Array<{ campaignId: string; adId: string | null; campaignName: string | null; adName: string | null }>;
  timeZone: string;
  processedAt: string | null;
  coverage: {
    firstEntryAt: string | null;
    hasEarlierHistory: boolean;
    legacyPaths: { checkout: string; storefront: string };
  };
}

export interface ActiveJourney {
  journeyId: string;
  lastActivityAt: string;
  entryChannel: "storefront" | "whatsapp" | "unknown";
  stage: SalesJourneyStage;
  abandonmentScore: number | null;
  campaignId?: string | null;
  adId?: string | null;
}

export interface ActiveJourneys {
  sessions: ActiveJourney[];
  total: number;
  page: number;
  pageSize: number;
  filters: JourneyOriginFilters;
  window: { minutes: number; from: string; to: string };
}
