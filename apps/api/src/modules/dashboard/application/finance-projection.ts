const dayMs = 86400000;
export function projectionWindow(reference: string) {
  const time = Date.parse(reference);
  const monthStart = reference.slice(0, 7) + "-01";
  const previous30 = new Date(time - 30 * dayMs).toISOString().slice(0, 10);
  return {
    from: previous30 < monthStart ? previous30 : monthStart,
    to: new Date(time - dayMs).toISOString().slice(0, 10),
    previous30,
    monthStart,
  };
}
export function projectSales(
  reference: string,
  coverageStart: string | null,
  days: { date: string; grossCents: number }[]
) {
  const window = projectionWindow(reference);
  const count = (Date.parse(reference) - Date.parse(window.monthStart)) / dayMs;
  const [year, month] = reference.split("-").map(Number);
  const length = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const summarize = (start: string, expected: number, remaining: number) => {
    const rows = days.filter((d) => d.date >= start && d.date < reference);
    if (
      !coverageStart ||
      coverageStart > start ||
      !expected ||
      rows.length !== expected ||
      new Set(rows.map((d) => d.date)).size !== expected
    )
      return null;
    const gross = rows.reduce((sum, d) => sum + d.grossCents, 0);
    return {
      from: start,
      to: window.to,
      days: expected,
      realized_brl: gross / 100,
      estimated_brl: Math.round((gross * remaining) / expected) / 100,
    };
  };
  const monthBase = summarize(window.monthStart, count, length - count);
  return {
    reference,
    method: "daily_mean_complete_days" as const,
    month: monthBase
      ? {
          ...monthBase,
          closing_brl:
            Math.round(
              (monthBase.realized_brl + monthBase.estimated_brl) * 100
            ) / 100,
        }
      : null,
    next30: summarize(window.previous30, 30, 30),
  };
}
