import type {
  ConversionFeature,
  ConversionStrategy,
  ConversionChannel,
} from "@zyon/shared-types";

export const ANALYTICS_REPOSITORY_PORT = "AnalyticsRepositoryPort";

export type ConversionQuery = {
  from: Date;
  to: Date;
  channel?: ConversionChannel;
  strategy?: ConversionStrategy;
  feature?: ConversionFeature;
};

export interface ConversionSession {
  sessionId: string;
  exposed: string[];
  accepted: string[];
  declined: string[];
  stage: "cart" | "identity" | "shipping" | "payment" | "completed";
  events: string[];
  orders: Array<{
    id: string;
    paidCents: number;
    shippingCents: number;
    attributedCents: number;
    costCents: number | null;
    grossCents: number;
  }>;
}

export interface ConversionReportPort {
  conversion(merchantId: string, query: ConversionQuery): Promise<ConversionSession[]>;
}
