export type RangePreset = "today" | "7d" | "15d" | "30d" | "custom";
export const PERIOD_TABS = [
  { key: "today", label: "Hoje" },
  { key: "7d", label: "Últimos 7 dias" },
  { key: "15d", label: "Últimos 15 dias" },
  { key: "30d", label: "Últimos 30 dias" },
  { key: "custom", label: "Personalizado" },
];

export function rangeFor(preset: Exclude<RangePreset, "custom">): { from: string; to: string } {
  const to = toSaoPauloDate(new Date());
  if (preset === "today") return { from: to, to };
  const days = preset === "7d" ? 6 : preset === "15d" ? 14 : 29;
  return { from: addDays(to, -days), to };
}
function toSaoPauloDate(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? "";
  return `${value("year")}-${value("month")}-${value("day")}`;
}
function addDays(value: string, days: number): string {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}
