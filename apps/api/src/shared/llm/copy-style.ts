// Drop contact details before generation and never forward a leaked candidate for review.
export const personalData = /(?:\p{N}[\s\p{P}\p{S}\p{Cf}]*){5}\p{N}|@|[/\\]|\.[a-z]{2,}\b/iu;

export function safeCopyStyle(value?: string): string | undefined {
  const style = value?.trim();
  if (!style || !personalData.test(style)) return style;
  const cleaned = style.split(/[;,\n·]/u).filter(part => !personalData.test(part)).join(" ").trim();
  return personalData.test(cleaned) ? undefined : cleaned;
}
