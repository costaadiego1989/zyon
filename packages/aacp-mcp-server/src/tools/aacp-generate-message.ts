import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { rejectUnauthenticated, type ToolAuthorizer } from "../authorization.js";
import {
  generateDeterministicReply,
  isDeterministicReply
} from "@zyon/conversation-engine";
import type { Cart } from "@zyon/shared-types";
import { GenerateMessageInputSchema } from "../schemas.js";

/**
 * Registers `aacp_generate_message` on the given McpServer.
 *
 * Renders native templates with package-owned provenance and technical bounds.
 * Caller JSON cannot substantiate a backend commercial authorization.
 *
 * IMPORTANT: We intentionally do NOT call generateSalesReply (LLM-backed)
 * here. MCP servers must work offline. The LLM path requires API keys and
 * network and lives in the API server, not the MCP tool surface.
 */
export function registerGenerateMessage(server: McpServer, authorize:ToolAuthorizer=rejectUnauthenticated): void {
  server.tool(
    "aacp_generate_message",
    "Generate an offline native chat template. Commercial authorization requires the backend; caller JSON cannot grant an offer.",
    GenerateMessageInputSchema.shape,
    async (input) => {
      await authorize({tool:"aacp_generate_message",merchantId:input.merchantId});
      const { context } = input;

      // Build a minimal cart if we know the total, to feed the engine.
      const cart: Cart | undefined =
        context.cartTotal !== undefined
          ? {
              currency: context.currency,
              total: context.cartTotal,
              items: []
            }
          : undefined;

      // Map our intent → conversation-engine userMessage triggers the right
      // objection classification (or no objection for greeting/recovery).
      const intentToUserMessage: Record<string, string> = {
        greeting: "ola",
        objection_discount: "esta caro demais, tem desconto?",
        objection_shipping: "o frete esta muito caro",
        cart_recovery: "vou pensar melhor"
      };

      const userMessage =
        context.userMessage ?? intentToUserMessage[input.intent] ?? "ola";

      const result = generateDeterministicReply({
        userMessage,
        brandVoice: context.brandVoice,
        cart,
        stage: context.stage,
        missingFields: context.missingFields
      });

      const safe = isDeterministicReply(result) && typeof result.message === "string"
        && result.message.trim().length > 0 && result.message.length <= 2000;

      const output = safe
        ? { message: result.message, fallbackUsed: context.authorizedOffer !== undefined }
        : {
            message:
              "Posso te ajudar a finalizar com seguranca. Se nenhuma oferta for liberada, te mostro a alternativa mais segura para continuar.",
            fallbackUsed: true
          };

      return {
        content: [{ type: "text", text: JSON.stringify(output) }]
      };
    }
  );
}
