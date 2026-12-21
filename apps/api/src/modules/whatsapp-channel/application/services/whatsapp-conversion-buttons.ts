import { ForbiddenException } from "@nestjs/common";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { ConversionView } from "@zyon/shared-types";
import type { EmbedTokenService } from "../../../embed/domain/embed-token.service.js";
import type { ConversionResponseService } from "../../../checkout/application/services/conversion-response.service.js";
import { conversionMessage } from "./whatsapp-conversion-message.js";

type Scope = { merchantId: string; sessionId: string };
const schema = z.strictObject({
  offerId: z.string().regex(/^[a-f0-9]{64}$/),
  revision: z.string().regex(/^(0|[1-9]\d{0,9})$/),
  kind: z.enum(["coupon", "complement"]),
  decision: z.enum(["accept", "decline"]),
  signature: z.string().regex(/^[a-f0-9]{64}$/),
});

function sign(tokens: EmbedTokenService, scope: Scope, data: Omit<z.infer<typeof schema>, "signature">) {
  return tokens.signWhatsAppConversion(JSON.stringify([
    scope.merchantId, scope.sessionId, data.offerId, data.revision, data.kind, data.decision,
  ]));
}

export function conversionButtons(tokens: EmbedTokenService, scope: Scope, view: ConversionView) {
  const { text, choices } = conversionMessage(view);
  const action = view.action;
  if (!action) return { text, choices: [] };
  const { offerId, kind, revision } = action;
  return { text, exposure:{sessionId:scope.sessionId,strategy:view.strategy,offerId,feature:kind}, choices: choices.map(({ label, decision }) => {
    const data = { offerId, kind, revision, decision };
    return { label, args: { ...data, signature: sign(tokens, scope, data) } };
  }) };
}

export async function answerConversion(
  tokens: EmbedTokenService, responses: ConversionResponseService, scope: Scope, args: Record<string, unknown>
) {
  const { signature, ...data } = schema.parse(args);
  if (!timingSafeEqual(Buffer.from(signature), Buffer.from(sign(tokens, scope, data)))) {
    throw new ForbiddenException("whatsapp_conversion_invalid");
  }
  return responses.respond({ ...scope, ...data, channel: "whatsapp" });
}
