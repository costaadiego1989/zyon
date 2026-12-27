export type AttributedOrder = {
  orderId: string;
  paidAt: string;
  grossCents: number;
  refundedCents: number;
  netCents: number;
};

export type CampaignRevenue = {
  currency: "BRL";
  windowHours: 168;
  firstPaidAt: string;
  lastPaidAt: string;
  totalCents: number;
  orders: AttributedOrder[];
};
