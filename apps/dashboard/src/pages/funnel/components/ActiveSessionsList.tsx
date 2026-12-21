import React, { useState } from "react";
import type { ActiveJourneys } from "@zyon/shared-types";
import { Button } from "../../../components/Button.js";
import { Activity } from "lucide-react";
import { DataPanel } from "../../../components/DataPanel.js";
import type { FunnelSession } from "../useFunnelPage.js";

interface ActiveSessionsListProps {
  sessions: FunnelSession[];
  loading: boolean;
}

const PAGE_SIZE = 10;

const STAGE_LABELS: Record<string, string> = {
  checkout_started: "Início",
  data_collection: "Cadastro",
  auth_completed: "Identificação",
  shipping: "Frete",
  payment: "Pagamento",
  completed: "Concluído",
};

type ActivityProps = {
  activity: ActiveJourneys | null;
  error: string | null;
  onPage: (page: number) => void;
  retry: () => void;
};

const stages = {
  entry: "Entrada", product_viewed: "Produto consultado", cart_added: "Adição ao carrinho",
  checkout_started: "Checkout iniciado", payment_selected: "Pagamento selecionado",
  payment_confirmed: "Pagamento confirmado",
};
const channels = { storefront: "Storefront", whatsapp: "WhatsApp", unknown: "Canal não identificado" };
const hour = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", {
  timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit",
});

export function ActiveSessionsList(props: ActivityProps | ActiveSessionsListProps) {
  if ("sessions" in props) return <LegacySessions {...props} />;
  const { activity, error, onPage, retry } = props;
  const range = activity?.window;
  return <section aria-label="Sessões ativas" className="journey-activity">
    <DataPanel title={range ? "Sessões ativas · " + range.minutes + " min" : "Sessões ativas"}
      page={activity?.page} pageSize={activity?.pageSize} total={activity?.total} onPageChange={onPage}>
      {error ? <div role="alert">{error} <Button variant="outline" onClick={retry}>Atualizar sessões</Button></div>
        : !activity || !range ? <p role="status">Carregando sessões…</p>
        : <>
          <p>{hour(range.from)} a {hour(range.to)} (Brasília) · A janela acompanha os filtros de origem, independentemente do período.</p>
          {activity.sessions.length === 0 ? <p>Nenhuma sessão ativa neste recorte.
            {activity.page > 1 && <Button variant="ghost" onClick={() => onPage(1)}>Voltar ao início</Button>}
          </p> :
            <div className="journey-table" role="region" tabIndex={0} aria-label="Atividade recente">
              <table>
                <thead><tr><th>Entrada</th><th>Etapa</th><th>Última atividade</th><th>Risco de abandono</th></tr></thead>
                <tbody>{activity.sessions.map(session => (
                  <tr key={session.journeyId}>
                    <td>{channels[session.entryChannel]}</td>
                    <td>{stages[session.stage]}</td>
                    <td>{hour(session.lastActivityAt)}</td>
                    <td>{session.abandonmentScore == null ? "—" : Math.round(session.abandonmentScore * 100) + "%"}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>}
        </>}
    </DataPanel>
  </section>;
}

function LegacySessions({ sessions, loading }: ActiveSessionsListProps): React.ReactElement {
  const [page, setPage] = useState(1);
  const currentPage = Math.min(page, Math.max(1, Math.ceil(sessions.length / PAGE_SIZE)));
  const pageItems = sessions.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  return (
    <DataPanel
      title="Sessões recentes (30 min)"
      trailing={<span style={{ font: "600 11px var(--font-mono)", color: "var(--color-brand)", background: "var(--color-brand-subtle)", padding: "2px 8px", borderRadius: "var(--radius-full)" }}>{sessions.length}</span>}
      page={currentPage}
      pageSize={PAGE_SIZE}
      total={sessions.length}
      onPageChange={setPage}
      isEmpty={!loading && sessions.length === 0}
      empty={{ icon: Activity, title: "Nenhuma sessão recente", description: "Sessões aparecerão aqui quando compradores interagirem nesta jornada." }}
    >
      {loading && sessions.length === 0 ? (
        <div style={{ padding: "40px 20px", textAlign: "center", color: "var(--color-text-faint)", font: "13px var(--font-sans)" }}>Carregando sessões...</div>
      ) : sessions.length > 0 ? (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead>
              <tr>
                <th style={{ textAlign: "left", padding: "10px 20px", font: "600 13px var(--font-sans)", letterSpacing: "normal", color: "var(--color-text-faint)", textTransform: "none", borderBottom: "1px solid var(--color-border)" }}>Comprador</th>
                <th style={{ textAlign: "left", padding: "10px 20px", font: "600 13px var(--font-sans)", letterSpacing: "normal", color: "var(--color-text-faint)", textTransform: "none", borderBottom: "1px solid var(--color-border)" }}>Etapa</th>
                <th style={{ textAlign: "left", padding: "10px 20px", font: "600 13px var(--font-sans)", letterSpacing: "normal", color: "var(--color-text-faint)", textTransform: "none", borderBottom: "1px solid var(--color-border)" }}>Última atividade</th>
                <th style={{ textAlign: "left", padding: "10px 20px", font: "600 13px var(--font-sans)", letterSpacing: "normal", color: "var(--color-text-faint)", textTransform: "none", borderBottom: "1px solid var(--color-border)" }}>Risco</th>
              </tr>
            </thead>
            <tbody>
              {pageItems.map((s, i) => {
                const lastActivityDate = s.lastActivityAt ? new Date(s.lastActivityAt) : null;
                const dateStr = lastActivityDate && !isNaN(lastActivityDate.getTime())
                  ? lastActivityDate.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })
                  : "—";

                const riskPct = typeof s.abandonmentScore === "number" && !isNaN(s.abandonmentScore)
                  ? `${Math.round(s.abandonmentScore * 100)}%`
                  : "—";

                const riskScore = typeof s.abandonmentScore === "number" ? s.abandonmentScore : 0;

                return (
                  <tr key={s.sessionId} style={{ borderBottom: i < pageItems.length - 1 ? "1px solid color-mix(in srgb, var(--color-border) 50%, transparent)" : undefined }}>
                    <td style={{ padding: "12px 20px", font: "12px var(--font-data)", color: "var(--color-text)" }}>
                      {s.buyerEmail || s.buyerPhone || s.buyerHint || s.sessionId.slice(0, 16)}
                    </td>
                    <td style={{ padding: "12px 20px" }}>
                      <span style={{ padding: "2px 8px", borderRadius: "var(--radius-full)", font: "600 13px var(--font-sans)", background: "var(--surface-2)", color: "var(--color-text-muted)" }}>
                        {STAGE_LABELS[s.stage] ?? s.stage}
                      </span>
                    </td>
                    <td style={{ padding: "12px 20px", font: "12px var(--font-data)", color: "var(--color-text-muted)" }}>
                      {dateStr}
                    </td>
                    <td style={{ padding: "12px 20px" }}>
                      <span style={{
                        display: "inline-flex", alignItems: "center", gap: 5,
                        font: "600 11px var(--font-data)",
                        color: riskScore >= 0.7 ? "var(--color-error)" : riskScore >= 0.3 ? "var(--color-warning)" : "var(--color-success)",
                      }}>
                        <span style={{ width: 6, height: 6, borderRadius: "50%", background: "currentColor" }} />
                        {riskPct}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </DataPanel>
  );
}
