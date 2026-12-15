import type { PrismaClient } from "@prisma/client";
import { QuoteShippingUseCase } from "../quote-shipping.use-case.js";
import { InMemoryShippingQuoteRepository } from "../../../infrastructure/repositories/in-memory-shipping-quote.repository.js";
import { InMemoryOutboxRepository } from "../../../../../shared/messaging/infrastructure/in-memory-outbox.repository.js";
import {
  checkoutSession,
  testCart,
} from "../../../../checkout/__tests__/checkout-test-fixtures.js";
import { checkoutShippingInput } from "../../checkout-shipping-quote.js";
import type { MerchantRepository } from "../../../../merchant/domain/ports/merchant-repository.port.js";
import type { OwnDeliveryConfig } from "../../../domain/ports/own-delivery-config.port.js";

export function deliveryFixture(fail = false) {
  const session = checkoutSession({
    shipping: undefined,
    customer: { address: { zip: "09010000" }, address_verified: true },
    cart: testCart({
      items: [
        {
          sku: "kit",
          name: "Kit",
          price: 300,
          cost: 120,
          quantity: 1,
          weight_kg: 1,
          height_cm: 8,
          width_cm: 12,
          length_cm: 20,
        },
      ],
    }),
  });
  const prisma = {
    checkoutSession: { findUnique: async () => session },
    paymentIntent: { findFirst: async () => null },
    crossStoreLineItem: { findFirst: async () => null },
    merchant: {
      findUnique: async () => ({
        melhorEnvioEnabled: true,
        updatedAt: new Date(0),
      }),
    },
  } as unknown as PrismaClient;
  const quotes = new InMemoryShippingQuoteRepository(
    new InMemoryOutboxRepository()
  );
  const merchant = {
    getRules: async () => ({ originZip: "09010000" }),
  } as unknown as MerchantRepository;
  const config: OwnDeliveryConfig = {
    id: "own",
    merchantId: session.merchantId,
    enabled: true,
    mode: "flat",
    flatPriceCents: 850,
    freeAboveCents: null,
    neighborhoods: null,
    radiusZones: null,
    estimatedValue: 90,
    estimatedUnit: "minutes",
  };
  const own = { getByMerchantId: async () => config, save: async () => config };
  const carrier = {
    carrierKey: "melhor_envio",
    async fetchQuotes() {
      if (fail) throw Error("offline");
      return [
        {
          carrier_key: "pac",
          label: "PAC",
          price: 1250,
          is_free: false,
          eta_days: 4,
        },
      ];
    },
  };
  const quote = new QuoteShippingUseCase(
    quotes,
    [carrier],
    merchant,
    own,
    undefined,
    prisma
  );
  return {
    quote,
    quotes,
    session,
    config,
    prisma,
    input: checkoutShippingInput(session),
  };
}
