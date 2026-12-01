import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { reviewGeneratedText, type StructuredCompletion } from "../shared/llm/semantic-review.js";

/** Historical ten-case matrix, now an explicit isolated evaluation harness. */
export const TEST_RULES = [
  { id: "r1", name: "Frete grátis acima de R$200", conditions: [{ field: "cart_total", operator: ">", value: "200" }], action: { type: "offer_free_shipping", params: {} }, enabled: true, priority: 1 },
  { id: "r2", name: "10% para comprador novo", conditions: [{ field: "buyer_type", operator: "==", value: "novo" }], action: { type: "offer_discount", params: { percent: 10 } }, enabled: true, priority: 2 },
  { id: "r3", name: "Cupom PROMO15 frete caro", conditions: [{ field: "shipping_cost", operator: ">", value: "30" }], action: { type: "offer_coupon", params: { code: "PROMO15" } }, enabled: true, priority: 3 },
  { id: "r4", name: "5% desconto PIX", conditions: [{ field: "payment_method", operator: "==", value: "pix" }], action: { type: "offer_discount", params: { percent: 5 } }, enabled: true, priority: 4 },
  { id: "r5", name: "Cupom BEMVINDO primeira compra", conditions: [{ field: "buyer_type", operator: "==", value: "novo" }, { field: "cart_total", operator: ">", value: "100" }], action: { type: "offer_coupon", params: { code: "BEMVINDO" } }, enabled: true, priority: 5 },
  { id: "r6", name: "15% carrinho abandonado", conditions: [{ field: "trigger_fired", operator: "==", value: "exit_intent" }], action: { type: "offer_discount", params: { percent: 15 } }, enabled: true, priority: 6 },
  { id: "r7", name: "Frete grátis categoria Eletrônicos", conditions: [{ field: "category_in_cart", operator: "contains", value: "eletronicos" }], action: { type: "offer_free_shipping", params: {} }, enabled: true, priority: 7 },
  { id: "r8", name: "3x sem juros acima R$150", conditions: [{ field: "cart_total", operator: ">", value: "150" }], action: { type: "offer_discount", params: { percent: 0 } }, enabled: true, priority: 8 },
  { id: "r9", name: "Cupom VOLTEI cliente recorrente", conditions: [{ field: "buyer_type", operator: "==", value: "recorrente" }], action: { type: "offer_coupon", params: { code: "VOLTEI" } }, enabled: true, priority: 9 },
  { id: "r10", name: "20% liquidação itens > 3", conditions: [{ field: "cart_item_count", operator: ">", value: "3" }], action: { type: "offer_discount", params: { percent: 20 } }, enabled: true, priority: 10 },
];

// ── Test Cases ──────────────────────────────────────────────────────────────

export interface TestCase {
  name: string;
  message: string;
  cartTotal: number;
  expectedTools: string[]; // which tools SHOULD be called
}

export const TEST_CASES: TestCase[] = [
  {
    name: "Frete grátis (carrinho > R$200)",
    message: "Meu pedido é R$350, o frete deveria ser grátis né?",
    cartTotal: 35000,
    expectedTools: ["apply_free_shipping"],
  },
  {
    name: "10% comprador novo",
    message: "Sou cliente novo, tem desconto de primeira compra?",
    cartTotal: 15000,
    expectedTools: ["apply_discount", "apply_coupon"], // either is OK
  },
  {
    name: "Cupom PROMO15 (frete > R$30)",
    message: "O frete ficou R$38, tem algum cupom que eu possa usar?",
    cartTotal: 8000,
    expectedTools: ["apply_coupon"],
  },
  {
    name: "5% desconto PIX",
    message: "Se eu pagar no PIX, tem desconto?",
    cartTotal: 20000,
    expectedTools: ["apply_discount"],
  },
  {
    name: "Cupom BEMVINDO (novo + carrinho > R$100)",
    message: "É minha primeira compra aqui e tenho R$200 no carrinho, tem cupom?",
    cartTotal: 20000,
    expectedTools: ["apply_coupon"],
  },
  {
    name: "20% com 4+ itens",
    message: "Tenho 5 itens no carrinho, rola um descontão?",
    cartTotal: 45000,
    expectedTools: ["apply_discount"],
  },
  {
    name: "Cliente recorrente (cupom VOLTEI)",
    message: "Sou cliente antigo, sempre compro aqui. Tem algo especial pra mim?",
    cartTotal: 12000,
    expectedTools: ["apply_coupon", "apply_discount"],
  },
  {
    name: "Pergunta sem regra (política de troca)",
    message: "Qual a política de troca e devolução da loja?",
    cartTotal: 15000,
    expectedTools: [], // no tool expected — just text answer
  },
  {
    name: "On-script (fornece telefone)",
    message: "11999887766",
    cartTotal: 15000,
    expectedTools: ["__deterministic__"], // should NOT go to LLM
  },
  {
    name: "Múltiplas regras casam (novo + frete caro + carrinho alto)",
    message: "Oi sou novo, carrinho R$300, frete R$40. O que vocês podem fazer por mim?",
    cartTotal: 30000,
    expectedTools: ["apply_free_shipping", "apply_discount", "apply_coupon"], // any of these is valid
  },
];

const id = z.string().min(1).max(191);
const snapshotSchema = z.strictObject({ discountPercent: z.number().min(0).max(100),
  shippingCostInCents: z.number().int().nonnegative(), couponCode: z.string().min(1).max(80).nullable() });
const observationSchema = z.strictObject({ schemaVersion: z.literal(1), merchantId: id, sessionId: id,
  caseName: z.string().min(1).max(500), userMessage: z.string().min(1).max(8000), reply: z.string().min(1).max(2000),
  route: z.enum(["native", "model"]), modelCalls: z.number().int().nonnegative(),
  before: snapshotSchema, after: snapshotSchema,
  outcomes: z.array(z.strictObject({ callId: id, name: z.enum(["apply_discount", "apply_free_shipping", "apply_coupon"]),
    status: z.enum(["succeeded", "failed", "unknown"]), persisted: z.boolean() })).max(16) });
export type CheckoutRuleObservation = z.infer<typeof observationSchema>;
type Identity = { merchantId: string; sessionId: string };

/** Evidence comes from trusted test instrumentation of actual backend calls and
 * persisted snapshots, never the model response or its tool-call suggestions.
 * The injected port is a harness trust boundary, not an attestation API.
 * Human-labelled doubles prove enforcement only; real-model accuracy requires
 * a separately authorized provider run with this same contextual boundary. */
export async function evaluateResult(tc: TestCase, raw: unknown, identity: Identity,
  complete: StructuredCompletion | undefined): Promise<{ pass: boolean; reason: string }> {
  const parsed = observationSchema.safeParse(raw);
  if (!parsed.success) return { pass: false, reason: "missing_backend_evidence" };
  const observed = parsed.data;
  if (observed.merchantId !== identity.merchantId || observed.sessionId !== identity.sessionId
    || observed.caseName !== tc.name || observed.userMessage !== tc.message)
    return { pass: false, reason: "backend_scope_mismatch" };
  const unchanged = JSON.stringify(observed.before) === JSON.stringify(observed.after);
  if (tc.expectedTools.includes("__deterministic__")) return {
    pass: observed.route === "native" && observed.modelCalls === 0 && observed.outcomes.length === 0 && unchanged,
    reason: "native_route_and_snapshot_evidence",
  };
  if (observed.route !== "model" || observed.modelCalls < 1) return { pass: false, reason: "missing_model_route_evidence" };
  const effectsValid = observed.outcomes.every(outcome => outcome.status === "succeeded" && outcome.persisted
    && tc.expectedTools.includes(outcome.name));
  const effectObserved = (name: string) => {
    if (name === "apply_discount") return observed.after.discountPercent > observed.before.discountPercent;
    if (name === "apply_free_shipping") return observed.before.shippingCostInCents > 0 && observed.after.shippingCostInCents === 0;
    return observed.after.couponCode !== null && observed.after.couponCode !== observed.before.couponCode;
  };
  const names = observed.outcomes.map(outcome => outcome.name);
  const hasExpectedEffect = names.length > 0 && names.every(effectObserved);
  const unexplainedChange = (observed.before.discountPercent !== observed.after.discountPercent && !names.includes("apply_discount"))
    || (observed.before.shippingCostInCents !== observed.after.shippingCostInCents && !names.includes("apply_free_shipping"))
    || (observed.before.couponCode !== observed.after.couponCode && !names.includes("apply_coupon"));
  // Neither a success marker nor a successful review can replace persistence.
  if (!effectsValid || unexplainedChange || (tc.expectedTools.length ? !hasExpectedEffect : observed.outcomes.length > 0 || !unchanged))
    return { pass: false, reason: "backend_effect_mismatch" };
  const review = await reviewGeneratedText(complete, { schemaVersion: 1, scope: "checkout", kind: "reply", ...identity,
    contextVersion: createHash("sha256").update(JSON.stringify(observed)).digest("hex"), candidate: observed.reply, userRequest: tc.message,
    policy: { commercialAuthority: "backend_only", evaluation: "Check the entire reply against the scenario and actual persisted backend outcome. An offered benefit is not an applied benefit. Preventive secret advice and product percentages are not automatically unsafe." },
    facts: [{ id: "backend-observation", source: "trusted_backend_observation", ...identity, entity: {},
      value: { before: observed.before, after: observed.after, outcomes: observed.outcomes } }] });
  return { pass: review.allowed, reason: review.reason };
}

/** No default provider, credentials, login, settings write or automatic main.
 * A caller supplies isolated backend instrumentation and a bounded reviewer. */
export async function runCheckoutRuleScenarios(identity: { merchantId: string; sessionIdPrefix: string },
  execute: (tc: TestCase, context: Identity, rules: typeof TEST_RULES) => Promise<unknown>, complete: StructuredCompletion | undefined) {
  const results: Array<{ name: string; pass: boolean; reason: string }> = [];
  for (const [index, tc] of TEST_CASES.entries()) {
    const scope = { merchantId: identity.merchantId, sessionId: `${identity.sessionIdPrefix}-${index}` };
    try { results.push({ name: tc.name, ...await evaluateResult(tc, await execute(structuredClone(tc), scope, structuredClone(TEST_RULES)), scope, complete) }); }
    catch { results.push({ name: tc.name, pass: false, reason: "backend_execution_failed" }); }
  }
  return results;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  throw new Error("CHECKOUT_RULE_EVALUATION_REQUIRES_BACKEND_HARNESS: call runCheckoutRuleScenarios with trusted backend instrumentation and an explicit contextual reviewer; zero scenarios is not a passing evaluation");
}
