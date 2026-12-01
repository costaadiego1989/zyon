import { z } from "zod";

const text = z.string().trim().min(1).max(500);
const schemas = {
  apply_discount: z.strictObject({ percent: z.number().min(0).max(100) }),
  apply_free_shipping: z.strictObject({}), apply_coupon: z.strictObject({ code: text.optional() }),
  add_cross_sell_item: z.strictObject({ sku: text, quantity: z.number().int().min(1).max(99).optional() }),
  search_marketplace: z.strictObject({ query: text }),
  confirm_address: z.strictObject({}), request_cep: z.strictObject({}), show_shipping_options: z.strictObject({}), show_payment_methods: z.strictObject({}),
};
const agentSchemas: Record<string, z.ZodType> = { search_catalog: z.strictObject({ query: text }),
  check_shipping: z.strictObject({ zip: text }), check_inventory: z.strictObject({ sku: text }), get_buyer_history: z.strictObject({}),
  apply_discount: z.strictObject({ discount_percent: z.number().min(0).max(100) }) };

export function validCheckoutAgentBatch(calls: Array<{ name: string; args: unknown }>): boolean {
  return calls.length <= 16 && calls.every(call => Object.hasOwn(agentSchemas, call.name) && agentSchemas[call.name].safeParse(call.args).success);
}

/** Validate the complete batch before the first effect, never repair arguments. */
export function parseCheckoutToolBatch(raw: unknown): Array<{ name: string; args: Record<string, unknown> }> | undefined {
  if (!Array.isArray(raw) || raw.length > 16) return;
  const parsed: Array<{ name: string; args: Record<string, unknown> }> = [];
  for (const call of raw) {
    const name = call?.function?.name;
    if (typeof name !== "string" || !Object.hasOwn(schemas, name)) return;
    let args = call.function.arguments;
    try { if (typeof args === "string") args = JSON.parse(args); } catch { return; }
    const result = schemas[name as keyof typeof schemas].safeParse(args);
    if (!result.success) return;
    parsed.push({ name, args: result.data });
  }
  return parsed;
}
