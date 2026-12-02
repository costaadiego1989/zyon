import { semanticReviewInputSchema, buyerObjectionSchema, type SemanticReviewInput, type BuyerObjection } from "@zyon/contracts";

export type GeneratedTextReviewer = (input: SemanticReviewInput, signal: AbortSignal) => Promise<{ allowed: boolean; reviewId: string; buyerObjection?: BuyerObjection }>;
export interface GeneratedTextReviewBinding { input: SemanticReviewInput; receipt: object; }
const receipts = new WeakMap<object, string>();
const objections = new WeakMap<object, BuyerObjection>();
const snapshot = (value: unknown) => JSON.stringify(value);

/** The caller supplies a trusted server reviewer, never a model-owned JSON flag.
 * This pure package performs no I/O, grants no action and cannot approve prose itself. */
export async function prepareGeneratedTextReview(raw: unknown, review: GeneratedTextReviewer | undefined,
  signal: AbortSignal = AbortSignal.timeout(15_000)): Promise<GeneratedTextReviewBinding | undefined> {
  if (!review || signal.aborted) return undefined;
  try {
    const original = snapshot(raw);
    if (new TextEncoder().encode(original).length > 64_000) return undefined;
    const parsed = semanticReviewInputSchema.safeParse(JSON.parse(original));
    if (!parsed.success || !parsed.data.candidate.trim() || new Set(parsed.data.facts.map(f => f.id)).size !== parsed.data.facts.length
      || parsed.data.facts.some(f => f.merchantId !== parsed.data.merchantId || f.sessionId !== parsed.data.sessionId)) return undefined;
    const input = parsed.data, bound = snapshot(input);
    let onAbort!: () => void;
    const interrupted = new Promise<never>((_resolve, reject) => {
      onAbort = () => reject(new Error("review_deadline"));
      signal.addEventListener("abort", onAbort, { once: true });
    });
    let decision;
    try { signal.throwIfAborted(); decision = await Promise.race([review(input, signal), interrupted]); }
    finally { signal.removeEventListener("abort", onAbort); }
    if (signal.aborted || decision?.allowed !== true || typeof decision.reviewId !== "string" || !decision.reviewId.trim()
      || decision.reviewId.length > 191 || snapshot(raw) !== original || snapshot(input) !== bound) return undefined;
    const receipt = Object.freeze({}); receipts.set(receipt, bound);
    const assessment = buyerObjectionSchema.safeParse(decision.buyerObjection);
    if (input.scope === "checkout" && input.kind === "reply" && input.policy.assessBuyerObjection === true && assessment.success)
      objections.set(receipt, assessment.data);
    return { input, receipt };
  } catch { return undefined; }
}

/** Advisory metadata is owned by the exact review receipt, never caller JSON. */
export function getReviewedBuyerObjection(binding: GeneratedTextReviewBinding | undefined): BuyerObjection {
  try {
    return binding && isReviewedGeneratedText(binding.input, binding.receipt)
      ? objections.get(binding.receipt) ?? "unknown" : "unknown";
  } catch { return "unknown"; }
}

/** Exact candidate AND full current tenant/session/policy/evidence binding. */
export function isReviewedGeneratedText(input: unknown, receipt: unknown): boolean {
  try {
    const parsed = semanticReviewInputSchema.safeParse(input);
    return Boolean(parsed.success && receipt && typeof receipt === "object" && receipts.get(receipt) === snapshot(parsed.data));
  }
  catch { return false; }
}

export function matchesGeneratedTextReview(message: string, binding: GeneratedTextReviewBinding | undefined,
  scope: SemanticReviewInput["scope"], kind: SemanticReviewInput["kind"], policyKey: string, policyValue: unknown): boolean {
  return Boolean(typeof message === "string" && message.trim() && binding && binding.input.candidate === message
    && binding.input.scope === scope && binding.input.kind === kind
    && snapshot(binding.input.policy[policyKey]) === snapshot(policyValue)
    && isReviewedGeneratedText(binding.input, binding.receipt));
}
