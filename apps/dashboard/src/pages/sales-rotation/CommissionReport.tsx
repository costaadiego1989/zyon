import React, { useEffect, useState } from "react";
import { Download, ReceiptText, Wallet, ShoppingBag, Package } from "lucide-react";
import { dashboardJson } from "../../api/http/client.js";
import { Button } from "../../components/Button.js";
import { DataPanel } from "../../components/DataPanel.js";
import { PageLoader } from "../../components/PageLoader.js";
import { StatCard, StatCardGroup } from "../overview/components/StatCard.js";
import "./sales.css";

type Row = {
  label: string;
  sellerId: string;
  count: number;
  assisted: number;
  rotation: number;
  baseCents: number;
  creditCents: number;
  adjustments: number;
  balance: number;
  average: number;
  conversion: number | null;
};
type Movement = {
  orderId: string;
  sellerId: string;
  occurredAt: string;
  movement: string;
  amountCents: number;
  origin: string;
  rateBps: number;
  baseCents: number;
  disputed: boolean;
};
const time = (s: string) =>
  new Date(s).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });
type Report = { rows: Row[]; details: Movement[]; page: number; hasMore: boolean; position?: number | null };
const money = (v: number) => (v / 100).toLocaleString("pt-BR", { currency: "BRL", style: "currency" });
const date = (s: string) => new Date(s).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
const reason = (m: Movement) =>
  m.movement === "credit"
    ? m.origin === "rotation"
      ? "Rodízio"
      : "Venda assistida"
    : m.movement.startsWith("loss")
    ? "Contestação perdida"
    : "Estorno";
const cell = (input: string) => '"' + (/^[\s]*[=+@-]/.test(input) ? "'" : "") + input.replaceAll('"', '""') + '"';
const decimal = (n: number) => (n / 100).toFixed(2).replace(".", ",");
function csv(rows: Row[], details: Movement[]) {
  const names = new Map(rows.map((r) => [r.sellerId, r.label]));
  const summary = rows.map((r) =>
    [
      cell(r.label),
      r.rotation,
      r.assisted,
      decimal(r.baseCents),
      decimal(r.creditCents),
      decimal(r.adjustments),
      decimal(r.balance),
    ].join(";")
  );
  const lines = details.map((m) =>
    [
      date(m.occurredAt),
      time(m.occurredAt),
      cell(names.get(m.sellerId) ?? m.sellerId),
      cell(m.orderId),
      reason(m),
      decimal(m.baseCents),
      decimal(m.rateBps),
      decimal(m.amountCents),
      m.disputed ? "Em disputa" : "",
    ].join(";")
  );
  return [
    "Vendedor;Rodízio;Assistidas;Base (R$);Créditos (R$);Ajustes (R$);Saldo (R$)",
    ...summary,
    "",
    "Data;Hora;Vendedor;Pedido;Movimento;Base original (R$);Taxa (%);Valor (R$);Situação",
    ...lines,
  ].join("\r\n");
}
type Props = {
  base: string;
  merchantId: string;
  from: string;
  to: string;
  personal?: boolean;
  selected: string;
  select: (id: string) => void;
  remember: (rows: Row[]) => void;
  filter?: React.ReactNode;
};
export function CommissionReport({
  base,
  merchantId,
  from,
  to,
  personal,
  selected,
  select,
  remember,
  filter,
}: Props) {
  const [page, setPage] = useState(1),
    [data, set] = useState<Report>(),
    [error, fail] = useState(false),
    [retry, again] = useState(0);
  const [busy, exporting] = useState(false),
    [exportError, showError] = useState(false);
  const path =
    "/merchants/" +
    encodeURIComponent(merchantId) +
    "/sales/" +
    (personal ? "statement" : "report") +
    "?" +
    new URLSearchParams({ from, to, ...(!personal && selected ? { sellerId: selected } : {}) });
  useEffect(() => {
    let live = true;
    set(undefined);
    fail(false);
    showError(false);
    dashboardJson<Report>(base, path + "&page=" + page)
      .then((result) => {
        if (live) {
          set(result);
          if (!personal) remember(result.rows);
        }
      })
      .catch(() => {
        if (live) fail(true);
      });
    return () => {
      live = false;
    };
  }, [base, path, page, personal, remember, retry]);
  if (error)
    return (
      <>
        {filter}
        <div role="alert" className="panel-error">
          Não foi possível carregar as comissões.{" "}
          <Button variant="outline" onClick={() => again(retry + 1)}>
            Tentar novamente
          </Button>
        </div>
      </>
    );
  if (!data)
    return (
      <>
        {filter}
        <PageLoader />
      </>
    );
  const { rows, details } = data;
  const individual = personal || Boolean(selected);
  const sum = (key: "baseCents" | "creditCents" | "adjustments" | "balance") =>
    money(rows.reduce((total, r) => total + r[key], 0));
  const count = rows.reduce((n, r) => n + r.count, 0);
  const assisted = rows.reduce((n, r) => n + r.assisted, 0);
  const average = count ? money(Math.round(rows.reduce((n, r) => n + r.baseCents, 0) / count)) : "—";
  async function download() {
    exporting(true);
    showError(false);
    try {
      let result = await dashboardJson<Report>(base, path + "&page=1");
      const entries = result.details.slice();
      while (result.hasMore) {
        const next = result.page + 1;
        result = await dashboardJson<Report>(base, path + "&page=" + next);
        if (result.page !== next) throw Error("invalid_page");
        entries.push(...result.details);
      }
      const link = document.createElement("a");
      link.href = URL.createObjectURL(
        new Blob(["\ufeff", csv(result.rows, entries)], { type: "text/csv;charset=utf-8" })
      );
      link.download = "comissoes-" + from + "-" + to + ".csv";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 3000);
    } catch {
      showError(true);
    } finally {
      exporting(false);
    }
  }
  return (
    <section className="sales-report">
      <div className="sales-line">
        {personal ? (
          <strong>
            {data.position ? "Sua posição no rodízio · " + data.position + "º" : "Fora do rodízio ativo"}
          </strong>
        ) : (
          filter
        )}
        <Button size="sm" variant="outline" loading={busy} disabled={!details.length} onClick={download}>
          <Download size={15} />
          Exportar comissões
        </Button>
      </div>
      {exportError && <p role="alert">Não foi possível exportar o período completo.</p>}
      <StatCardGroup columns={4}>
        <StatCard
          label="Pedidos"
          value={count}
          icon={<Package size={16} />}
          note={count - assisted + " por rodízio · " + assisted + (assisted === 1 ? " assistido" : " assistidos")}
        />
        <StatCard
          label="Base de vendas"
          value={sum("baseCents")}
          icon={<ShoppingBag size={16} />}
          note={"Ticket médio " + average}
        />
        <StatCard
          label="Comissões"
          value={sum("creditCents")}
          icon={<ReceiptText size={16} />}
          note={"Ajustes " + sum("adjustments")}
        />
        <StatCard
          label="Saldo do período"
          value={sum("balance")}
          icon={<Wallet size={16} />}
          note="Comissões após ajustes"
        />
      </StatCardGroup>
      {!individual && (
        <DataPanel
          title="Desempenho por vendedor"
          isEmpty={!rows.length}
          empty={{
            icon: ReceiptText,
            title: "Sem comissões neste período",
            description: personal
              ? "Escolha outro intervalo de datas."
              : "Escolha outro intervalo de datas ou confira o rodízio em Equipe.",
          }}
        >
          <div className="table-wrap">
            <table className="data-table commission-table">
              <thead>
                <tr>
                  {!personal && <th>Vendedor</th>}
                  <th>Pedidos</th>
                  <th>Rodízio</th>
                  <th>Assistidas</th>
                  <th>Conversão</th>
                  <th>Ticket médio</th>
                  <th>Base</th>
                  <th>Créditos</th>
                  <th>Ajustes</th>
                  <th>Saldo</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.sellerId}>
                    {!personal && (
                      <td data-label="Vendedor">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            select(r.sellerId);
                            setPage(1);
                          }}
                        >
                          {r.label}
                        </Button>
                      </td>
                    )}
                    <td data-label="Pedidos">{r.count}</td>
                    <td data-label="Rodízio">{r.rotation}</td>
                    <td data-label="Assistidas">{r.assisted}</td>
                    <td data-label="Conversão">{r.conversion == null ? "—" : r.conversion + "%"}</td>
                    <td data-label="Ticket médio">{money(r.average)}</td>
                    <td data-label="Base">{money(r.baseCents)}</td>
                    <td data-label="Créditos">{money(r.creditCents)}</td>
                    <td data-label="Ajustes">{money(r.adjustments)}</td>
                    <td data-label="Saldo">{money(r.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </DataPanel>
      )}
      {(details.length > 0 || individual) && (
        <DataPanel
          title="Histórico de pedidos"
          trailing={
            individual && rows.length > 0 ? (
              <span className="commission-conversion">
                Conversão assistida ·{" "}
                {rows[0].conversion == null ? "—" : rows[0].conversion.toLocaleString("pt-BR") + "%"}
              </span>
            ) : undefined
          }
          isEmpty={!details.length}
          empty={{
            icon: ReceiptText,
            title: "Sem comissões neste período",
            description: "Escolha outro intervalo para consultar os pedidos.",
          }}
        >
          <div className="table-wrap">
            <table className="data-table commission-table">
              <thead>
                <tr>
                  <th>Data e hora</th>
                  {!individual && <th>Vendedor</th>}
                  <th>Pedido</th>
                  <th>Movimento</th>
                  <th>Base original</th>
                  <th>Taxa</th>
                  <th>Comissão</th>
                </tr>
              </thead>
              <tbody>
                {details.map((m) => (
                  <tr key={JSON.stringify([m.orderId, m.movement])}>
                    <td data-label="Data e hora">
                      {date(m.occurredAt)} · {time(m.occurredAt)}
                    </td>
                    {!individual && (
                      <td data-label="Vendedor">{rows.find((r) => r.sellerId === m.sellerId)?.label}</td>
                    )}
                    <td data-label="Pedido">{m.orderId}</td>
                    <td data-label="Movimento">
                      {reason(m)}
                      {m.disputed ? " · Em disputa" : ""}
                    </td>
                    <td data-label="Base original">{money(m.baseCents)}</td>
                    <td data-label="Taxa">{(m.rateBps / 100).toLocaleString("pt-BR")}%</td>
                    <td data-label="Comissão">{money(m.amountCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </DataPanel>
      )}
      {(page > 1 || data.hasMore) && (
        <div className="sales-line">
          <Button disabled={page === 1} onClick={() => setPage(page - 1)}>
            Anterior
          </Button>{" "}
          Página {page}{" "}
          <Button disabled={!data.hasMore} onClick={() => setPage(page + 1)}>
            Próxima
          </Button>
        </div>
      )}
      <p className="admin-help">
        Valores apurados em horário de Brasília. Ajustes entram na data da confirmação. O saldo não indica
        pagamento ao vendedor.
      </p>
    </section>
  );
}
