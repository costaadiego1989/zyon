import React, { useCallback, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "../../components/Button.js";
import { FilterSelect } from "../../components/FilterToolbar.js";
import { PeriodFilter } from "../../components/PeriodFilter.js";
import { PERIOD_TABS, rangeFor, type RangePreset } from "../finance/period.js";
import type { TeamMember } from "../useTeamPage.js";
import { CommissionReport } from "./CommissionReport.js";

const presets = [
  PERIOD_TABS[0],
  { key: "day", label: "Dia" },
  { key: "month", label: "Mês" },
  ...PERIOD_TABS.slice(1),
];
type Dates = { from: string; to: string; preset: RangePreset | "day" | "month" };
type Props = { base: string; merchantId: string; team?: TeamMember[]; personal?: boolean; initial?: Dates };

export function calendarMonth(month: string): Dates {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return { from: "", to: "", preset: "month" };
  const end = new Date(month + "-01T00:00:00Z");
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  return { from: month + "-01", to: end.toISOString().slice(0, 10), preset: "month" };
}

export function CommissionView({ base, merchantId, team, personal, initial }: Props) {
  const [period, setPeriod] = useState<Dates>(() => initial ?? calendarMonth(rangeFor("today").to.slice(0, 7)));
  const { from, to, preset } = period;
  const [refresh, reload] = useState(0);
  const [selected, select] = useState("");
  const [known, setKnown] = useState<Map<string, string>>(new Map());
  const remember = useCallback((rows: { sellerId: string; label: string }[]) => {
    setKnown((prev) => new Map([...prev, ...rows.map((r) => [r.sellerId, r.label] as const)]));
  }, []);
  const options = new Map(known);
  for (const member of team ?? []) if (member.role === "SELLER") options.set(member.userId, member.email);
  const valid = from && to && from <= to;
  const tooLong = valid && Date.parse(to) - Date.parse(from) >= 366 * 86400000;
  function choose(key: string) {
    const today = rangeFor("today").to;
    if (key === "day") setPeriod({ preset: key, from: today, to: today });
    else if (key === "month") setPeriod(calendarMonth(today.slice(0, 7)));
    else if (key === "custom") setPeriod({ ...period, preset: key });
    else if (key === "today" || key === "7d" || key === "15d" || key === "30d")
      setPeriod({ preset: key, ...rangeFor(key) });
  }
  const filter = !personal && (
    <div className="commission-seller ui-filter-fields">
      <FilterSelect
        ariaLabel="Filtrar por vendedor"
        width="100%"
        value={selected}
        onChange={select}
        options={[
          { value: "", label: "Todos os vendedores" },
          ...[...options]
            .sort((a, b) => a[1].localeCompare(b[1], "pt-BR"))
            .map(([value, label]) => ({ value, label })),
        ]}
      />
    </div>
  );
  return (
    <section
      className="commission-view"
      aria-label={personal ? "Meu extrato de comissões" : "Comissões por vendedor"}
    >
      <PeriodFilter
        presets={presets}
        active={preset}
        from={from}
        to={to}
        onPreset={choose}
        onDate={(field, value) => setPeriod({ ...period, preset: "custom", [field]: value })}
        rangeControl={
          preset === "month" ? (
            <input
              type="month"
              aria-label="Mês de referência"
              value={from.slice(0, 7)}
              onChange={(e) => setPeriod(calendarMonth(e.target.value))}
            />
          ) : preset === "day" ? (
            <input
              type="date"
              aria-label="Dia de referência"
              value={from}
              onChange={(e) => setPeriod({ preset: "day", from: e.target.value, to: e.target.value })}
            />
          ) : undefined
        }
        action={
          <Button size="sm" variant="outline" disabled={!valid || !!tooLong} onClick={() => reload((v) => v + 1)}>
            <RefreshCw size={14} />
            Atualizar
          </Button>
        }
      />
      {!valid || tooLong ? (
        <p role="alert" className="panel-error">
          {tooLong ? "Escolha um intervalo de até 366 dias." : "Confira as datas do período."}
        </p>
      ) : (
        <CommissionReport
          key={JSON.stringify([merchantId, from, to, selected, refresh])}
          {...{ base, merchantId, personal, from, to, selected, select, remember, filter }}
        />
      )}
    </section>
  );
}
