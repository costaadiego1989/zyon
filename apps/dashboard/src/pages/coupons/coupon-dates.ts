const civilDay = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" });
export function couponDay(date: Date = new Date()) {
  return civilDay.format(date);
}

// Merchant date inputs include the entire final day. Preserve explicit API timestamps.
export function couponInstant(day: string, end = false) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return day;
  const midnight = Date.parse(day + "T00:00:00-03:00");
  return new Date(midnight + (end ? 86_400_000 : 0)).toISOString();
}

export const labels = { expired: "Expirado", paused: "Pausado", scheduled: "Agendado", active: "Ativo" };
export function couponState(c: { expiresAt?: string; startsAt?: string; isActive: boolean; status?: string }, now: number) {
  if (c.status === "expired" || (c.expiresAt && Date.parse(c.expiresAt) <= now)) return "expired";
  if (!c.isActive) return "paused";
  return c.startsAt && Date.parse(c.startsAt) > now ? "scheduled" : "active";
}
