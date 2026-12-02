import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { rejectUnauthenticated, type ToolAuthorizer } from "../authorization.js";
import { GenerateMessageInputSchema } from "../schemas.js";

const fieldGuidance = new Map([
  ["telefone", "Qual é seu celular com DDD para este pedido?"],
  ["email", "Qual é seu e-mail de contato para este pedido?"],
  ["nome", "Qual é seu nome completo para este pedido?"],
  ["CPF", "Confira o documento solicitado no checkout para continuar."],
  ["código de verificação", "Informe o código de verificação, caso você tenha recebido um."],
  ["código SMS", "Confira no checkout se existe uma verificação de celular pendente."],
  ["CEP", "Informe o CEP para consultar as opções de entrega do pedido."],
  ["confirmar CEP", "Confira o CEP informado no checkout antes de continuar."],
  ["confirmar endereço", "Confira o endereço exibido no checkout antes de continuar."],
  ["número", "Qual é o número do imóvel para este pedido?"],
  ["complemento (ou responda que não tem)", "Existe complemento para este endereço? Se não houver, informe no checkout."],
  ["frete", "Consulte as opções de entrega disponíveis para o pedido no checkout."],
]);
const intentGuidance = {
  greeting: "Olá! Como posso ajudar com seu pedido?",
  objection_discount: "Vou verificar a melhor condição permitida para este pedido. Se nenhuma oferta for liberada, te mostro a alternativa mais segura para continuar.",
  objection_shipping: "Consulte o frete do pedido no checkout para conferir opções, valores e prazos.",
  cart_recovery: "Você pode consultar os itens do carrinho no checkout antes de continuar.",
} as const;

/**
 * Registers `aacp_generate_message` on the given McpServer.
 *
 * Renders neutral native guidance from declared intent/stage/field values.
 * Caller JSON cannot substantiate a backend commercial authorization.
 *
 * Free text is quoted context, never proof of intent, policy or delivery.
 * Contextual generation belongs to the metered API, not this offline surface.
 */
export function registerGenerateMessage(server: McpServer, authorize:ToolAuthorizer=rejectUnauthenticated): void {
  server.tool(
    "aacp_generate_message",
    "Generate an offline native chat template. Commercial authorization requires the backend; caller JSON cannot grant an offer.",
    GenerateMessageInputSchema.shape,
    async (input) => {
      await authorize({tool:"aacp_generate_message",merchantId:input.merchantId});
      const { context } = input;

      const field = context.stage === "data_collection" || context.stage === "shipping"
        ? fieldGuidance.get(context.missingFields?.[0] ?? "") : undefined;
      const message = context.stage === "completed" ? "Confira o status atual do pedido no checkout."
        : context.stage === "payment" ? "Confira as formas de pagamento disponíveis no checkout."
        : field ?? intentGuidance[input.intent];
      const output = { message, fallbackUsed: context.authorizedOffer !== undefined };

      return {
        content: [{ type: "text", text: JSON.stringify(output) }]
      };
    }
  );
}
