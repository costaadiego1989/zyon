// Drop contact details before generation and never forward a leaked candidate for review.
export const personalData = /(?:\p{N}[\s().+\-]*){6}|@|[/\\]|\.[a-z]{2,}\b/iu;

export function safeCopyStyle(value?: string): string | undefined {
  const style = value?.trim();
  if (!style || !personalData.test(style)) return style;
  return style.split(/[;,\n·]/u).filter(part => !personalData.test(part)).join(" ").trim();
}
