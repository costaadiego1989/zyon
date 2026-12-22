import { z } from "zod";
import type { PrismaClient } from "@prisma/client";
import { conversionStrategies } from "@zyon/shared-types";
import { ConversionEventsService } from "../../../checkout/application/services/conversion-events.service.js";

const blockSchema = z.object({
  type: z.literal("checkout_summary"),
  data: z.object({
    conversion: z.object({
      text: z.string().min(1),
      choices: z.array(z.unknown()).min(1),
      exposure: z.object({
        sessionId: z.string().min(1),
        strategy: z.enum(conversionStrategies),
        offerId: z.string(),
        feature: z.enum(["coupon", "complement"]),
      }),
    }),
  }),
});
const turnSchema = z.object({
  state: z.object({ view: z.object({ blocks: z.array(z.unknown()) }) }),
  presentation: z.object({
    messages: z.array(
      z.object({
        text: z.object({ body: z.string() }).optional(),
        interactive: z.object({ body: z.object({ text: z.string() }) }).optional(),
      })
    ),
  }),
});

export async function recordConversionReceipt(
  db: PrismaClient,
  merchantId: string,
  saved: unknown,
  index: number
) {
  const turn = turnSchema.safeParse(saved);
  if (!turn.success) return;
  const message = turn.data.presentation.messages[index];
  const body = message?.text?.body ?? message?.interactive?.body.text;
  if (!body) return;
  for (const block of turn.data.state.view.blocks) {
    const result = blockSchema.safeParse(block);
    if (!result.success) continue;
    const { text, exposure } = result.data.data.conversion;
    if (!body.includes(text)) continue;
    const { sessionId, strategy, feature, offerId } = exposure;
    await new ConversionEventsService(db).record({ merchantId, sessionId }, "conversion_exposed", {
      channel: "whatsapp",
      stage: "cart",
      strategy,
      feature,
      offerId,
    });
  }
}
