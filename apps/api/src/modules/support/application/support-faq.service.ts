import type { SupportFaqItem } from "@zyon/shared-types";

/** Literal identity lookup for an explicitly selected FAQ. Free text is not a
 * selection. The conversational answer path reviews relevance contextually. */
export function faqLookup(faqId: string, items: SupportFaqItem[]): string | null {
  return items.find(item => item.id === faqId)?.answer ?? null;
}
