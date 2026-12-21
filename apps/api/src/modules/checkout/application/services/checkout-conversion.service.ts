import {conversionFeatures} from "@zyon/shared-types";
import type {ConversionEventsService} from "./conversion-events.service.js";
import { Logger } from "@nestjs/common";
import type { CheckoutSettings, ConversionPolicy, ConversionView } from "@zyon/shared-types";
import { rankOffers } from "../../domain/services/conversion-ranking.js";
import { conversionReview } from "./conversion-review.js";
import type { ConversionInput, ConversionSnapshotService } from "./conversion-snapshot.service.js";

interface ConversionSettingsReader {
  get(merchantId: string): Promise<Pick<CheckoutSettings, "conversion"> | undefined>;
}

export class CheckoutConversionService {
  private readonly logger = new Logger(CheckoutConversionService.name);

  constructor(private readonly settings: ConversionSettingsReader, private readonly snapshots: ConversionSnapshotService, private readonly events?: ConversionEventsService) {}

  async evaluate(input: ConversionInput, draft?: ConversionPolicy): Promise<ConversionView | undefined> {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        this.project(input, draft),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(new Error("conversion_timeout")), 1500);
        }),
      ]);
    } catch (error) {
      if (input.preview) throw error;
      this.logger.warn({ event: "checkout_conversion_unavailable", channel: input.channel });
      return undefined;
    } finally {
      clearTimeout(timeout);
    }
  }

  private async project(input: ConversionInput, draft?: ConversionPolicy): Promise<ConversionView | undefined> {
    const policy = input.preview && draft ? draft : (await this.settings.get(input.merchantId))?.conversion?.[input.channel];
    if (!input.preview) {
      await this.events?.record(input,"conversion_started",{
        channel:input.channel,strategy:policy?.strategy??"savings",features:conversionFeatures.filter(feature=>policy?.features[feature]),
        stage:input.paymentMethod?"payment":input.shipping?"shipping":"cart",
      });
    }
    if (!policy || !Object.values(policy.features).some(Boolean)) return undefined;
    const { features, strategy } = policy;
    const data = await this.snapshots.read(input, features.complement);
    const view: ConversionView = { strategy };
    if (features.savings && data.savingsCents) view.savingsCents = data.savingsCents;
    if (features.cashback && data.cashback) view.cashback = data.cashback;
    if (features.shipping && data.shipping) view.shipping = data.shipping;
    if (features.payment && data.payment.length) view.payment = data.payment;
    if (!input.chargeActive) {
      const candidates = data.candidates.filter(({action}) =>
        features[action.kind] && action.revision === input.revision &&
        (action.expiresAt === undefined || Date.parse(action.expiresAt) > Date.now())
      );
      const choice = policy.intelligent ? rankOffers(candidates, strategy)
        : candidates.find(c => c.eligible && c.available && c.marginAllowed && !c.declined)?.action;
      if (choice) {
        view.action = choice;
        if (features.countdown && choice.expiresAt) view.countdown = true;
      }
    }
    if (features.reviews) {
      const ids = input.cart.items.flatMap(item => item.product_id ? [item.product_id] : []);
      if (view.action?.kind === "complement") ids.push(view.action.productId);
      const review = conversionReview(input.merchantId, ids, data.reviews);
      if (review) {
        const productName = input.cart.items.find(i => i.product_id === review.productId)?.name ??
          (view.action?.kind === "complement" && view.action.productId === review.productId ? view.action.name : undefined);
        view.review = productName ? { ...review, productName } : review;
      }
    }
    return view;
  }
}