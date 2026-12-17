import { ScrollableListing } from "./ScrollableListing.js";
import { ArrowDown, ArrowUp, Download, Repeat, ShoppingBag, UserPlus, UsersRound } from "lucide-react";
import { PageHeader } from "../components/PageHeader.js";
import React from "react";

import { DataPanel } from "../components/DataPanel.js";
import { StatCard } from "./overview/components/StatCard.js";
import { type MerchantProfile } from "../api-client.js";
import { type TenantCustomer } from "../api/types.js";
import { PeriodFilter } from "../components/PeriodFilter.js";
import { SearchInput } from "../components/SearchInput.js";
import { useCustomersPage } from "./useCustomersPage.js";
import { SectionErrorBoundary } from "../components/PageErrorBoundary.js";

import { calculatePurchaseMetrics, normalizeCustomerPurchases, formatCustomerPurchaseMoney } from "./customer-purchase-money.js";
export { calculatePurchaseMetrics } from "./customer-purchase-money.js";
export type { CustomerPurchase } from "./customer-purchase-money.js";

export type CustomerRow = {
  globalUserId: string;
  name: string;
  email: string;
  phone: string;
  firstSeen: string;
  lastSeen: string;
  initials: string;
};

export function getInitials(name: string): string {
  if (!name || name === "-") return "?";
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0][0].toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function text(value: unknown): string {
  return typeof value === "string" && value ? value : "-";
}

export function toCustomerRows(customers: TenantCustomer[]): CustomerRow[] {
  return customers.map((customer) => {
    const rawName = typeof customer.profile.full_name === "string" && customer.profile.full_name ? customer.profile.full_name : "";
    const rawEmail = typeof customer.profile.email === "string" && customer.profile.email ? customer.profile.email : "";
    const rawPhone = typeof customer.profile.phone === "string" && customer.profile.phone ? customer.profile.phone : "";
    const name = rawName || "Cliente sem nome";
    return {
      globalUserId: customer.id,
      name,
      email: rawEmail || "Não informado",
      phone: rawPhone || "Não informado",
      firstSeen: customer.first_seen_at,
      lastSeen: customer.last_seen_at,
      initials: getInitials(rawName || name),
    };
  });
}

export function formatCustomerRepeatRate(value: number | null | undefined): string {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1
    ? String(Math.round(value * 100)) : "—";
}

export function formatDate(value: string): string {
  if (!value) return "-";
  const date = new Date(value);
  if (isNaN(date.getTime())) return "-";
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(date);
}

export function filterRows(rows: CustomerRow[], term: string): CustomerRow[] {
  if (!term.trim()) return rows;
  const normalized = term.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
  return rows.filter((row) => {
    const name = row.name.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
    const email = row.email.toLowerCase();
    const phone = row.phone.replace(/\D/g, "");
    const phoneTerm = term.replace(/\D/g, "");
    return name.includes(normalized) || email.includes(normalized) || (phoneTerm.length > 0 && phone.includes(phoneTerm));
  });
}

import { Button } from "../components/Button.js";
import { Modal } from "../components/Modal.js";
import { EmptyState } from "../components/EmptyState.js";
import { PageLoader } from "../components/PageLoader.js";
import "./customers-page.css";

export function CustomersPage(props: { apiBaseUrl: string; me: MerchantProfile | null }) {
  return <StoreCustomers key={props.me?.id} {...props} />;
}

function CustomerPhone({ phone }: { phone: string }) {
  if (!/^[1-9][0-9]{7,14}$/.test(phone)) return <>Não informado</>;
  const label = phone.replace(/^55([0-9]{2})([0-9]{4,5})([0-9]{4})$/, "($1) $2-$3");
  return <span className="customer-phone">{label} <a href={"https://wa.me/" + phone}
    target="_blank" rel="noopener noreferrer" onClick={event => event.stopPropagation()}
    aria-label={"Abrir WhatsApp de " + label}>WhatsApp</a></span>;
}

function StoreCustomers(props: { apiBaseUrl: string; me: MerchantProfile | null }) {
  const vm = useCustomersPage(props);
  const { query, metrics } = vm;
  const hasFilters = Boolean(query.term || query.period !== "all" || query.from || query.to);
  function clearFilters() { vm.update({term:"",period:"all",from:"",to:""}); }
  if (!props.me) return <PageHeader title="Clientes" description="Entre na sua conta para consultar os clientes." />;
  return <div className="page-container customers-page">
    <PageHeader title="Clientes" description="Encontre um cliente e consulte seu histórico de compras." actions={<Button variant="outline" loading={vm.exporting} disabled={!vm.total || vm.loading || vm.invalid} onClick={vm.exportCsv}><Download size={14} /> Exportar CSV</Button>} />
      {/* KPI cards */}
      <div className="grid-3" style={{ gap: 14 }}>
        <StatCard
          label="Total de Compradores"
          value={metrics?.totalCustomers ?? "—"}
          icon={<UsersRound size={16} />}
          trend={0}
          note="Pedidos concluídos desde o início"
        />
        <StatCard
          label="Novos Compradores (7 dias)"
          value={metrics?.newCustomersLast7Days ?? "—"}
          icon={<UserPlus size={16} />}
          accent="var(--color-success)"
          trend={0}
        />
        <StatCard
          label="Taxa de Recompra (7 dias)"
          value={formatCustomerRepeatRate(metrics?.repeatRateLast7Days)}
          suffix="%"
          icon={<Repeat size={16} />}
          accent="var(--color-brand)"
          trend={0}
          note="Somente compradores com pedido anterior"
        />
      </div>


    <SectionErrorBoundary sectionName="Clientes">
      <PeriodFilter presets={[{key:"all",label:"Todos"},{key:"7d",label:"Últimos 7 dias"},{key:"30d",label:"Últimos 30 dias"}]}
        active={query.from || query.to ? "" : query.period}
        onPreset={period=>vm.update({period:period as typeof query.period,from:"",to:""})}
        from={query.from} to={query.to} onDate={(field,value)=>vm.update({period:"all",[field]:value})}
        action={<SearchInput value={query.term} onChange={term=>vm.update({term})} placeholder="Buscar nome, e-mail ou telefone" />} />
      {vm.invalid && <p role="alert">A data inicial deve ser anterior ou igual à data final.</p>}
      {vm.exportError && <p role="alert">{vm.exportError}</p>}
      {vm.message && <div className="panel-error operations-feedback" role="alert"><span>{vm.message}</span><Button variant="outline" size="sm" onClick={vm.reload}>Tentar novamente</Button></div>}
      {!vm.message && !vm.invalid ? <DataPanel title="Lista de clientes" page={vm.page} pageSize={vm.pageSize} onPageSizeChange={vm.setPageSize} total={vm.loading ? 0 : vm.total} onPageChange={vm.setPage} isEmpty={!vm.loading && vm.total === 0} empty={{ icon: UsersRound, title: hasFilters ? "Nenhum cliente com estes filtros" : "Sua lista de clientes começa aqui", description: hasFilters ? "Altere a busca ou o período da última atividade para encontrar o cliente." : "Os clientes aparecem após interagirem com a loja ou pelo WhatsApp.", action: hasFilters ? <Button variant="outline" onClick={clearFilters}>Limpar filtros</Button> : undefined }}>
        {vm.loading ? <PageLoader /> : <ScrollableListing label="Clientes"><table className="data-table"><caption className="sr-only">Clientes e última atividade na loja</caption><thead><tr>
          <th aria-label="Avatar" />
          {([{ label: "Nome", key: "name" }, { label: "E-mail", key: "email" }] as const).map(col => <th key={col.key} aria-sort={vm.sortCol === col.key ? vm.sortDir === "asc" ? "ascending" : "descending" : "none"}><button className="customers-sort" onClick={() => vm.toggleSort(col.key)}>{col.label}{vm.sortCol === col.key && (vm.sortDir === "asc" ? <ArrowUp size={14} /> : <ArrowDown size={14} />)}</button></th>)}
          <th>Telefone</th><th>Primeira visita</th><th aria-sort={vm.sortCol === "lastSeen" ? vm.sortDir === "asc" ? "ascending" : "descending" : "none"}><button className="customers-sort" onClick={() => vm.toggleSort("lastSeen")}>Última atividade{vm.sortCol === "lastSeen" && (vm.sortDir === "asc" ? <ArrowUp size={14} /> : <ArrowDown size={14} />)}</button></th>
        </tr></thead><tbody>{vm.rows.map(row => <tr key={row.globalUserId} onClick={() => vm.openCustomerDetail(row.globalUserId)}>
          <td><span className="customer-avatar" aria-hidden="true">{row.initials}</span></td>
          <td><button className="customer-name" onClick={event => { event.stopPropagation(); vm.openCustomerDetail(row.globalUserId); }}>{row.name}</button></td>
          <td>{row.email}</td><td><CustomerPhone phone={row.phone} /></td><td>{formatDate(row.firstSeen)}</td><td>{formatDate(row.lastSeen)}</td>
        </tr>)}</tbody></table></ScrollableListing>}
      </DataPanel> : null}
    </SectionErrorBoundary>
    {vm.selectedCustomerId && <CustomerDetailModal customer={vm.customerDetail} row={vm.rows.find(row => row.globalUserId === vm.selectedCustomerId) ?? null} loading={vm.loadingDetail} error={vm.detailError} onRetry={vm.retryDetail} onClose={vm.closeCustomerDetail} />}
  </div>;
}

function CustomerDetailModal({ customer, row, loading, error, onRetry, onClose }: { customer: unknown; row: CustomerRow | null; loading: boolean; error: string | null; onRetry: () => void; onClose: () => void }) {
  const detail = customer as Record<string, unknown> | null;
  const profile = detail?.profile as Record<string, unknown> | null;
  const historyAvailable = Array.isArray(detail?.purchase_history);
  const history = normalizeCustomerPurchases(detail?.purchase_history);
  const { totalOrders, totalRevenue, avgTicket } = calculatePurchaseMetrics(history);
  const name = typeof profile?.full_name === "string" && profile.full_name ? profile.full_name : row?.name || "Cliente sem nome";
  const email = typeof profile?.email === "string" && profile.email ? profile.email : row?.email || "Não informado";
  const phone = typeof profile?.phone === "string" && profile.phone ? profile.phone : row?.phone || "Não informado";
  const money = (value: number | null) => value === null ? "Indisponível" : new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);
  return <Modal isOpen title={name} subtitle="Contato e histórico de compras na sua loja." presentation="center" size="lg" onClose={onClose} footer={<Button variant="outline" onClick={onClose}>Fechar</Button>}>
    <div className="customer-detail">
      {loading ? <PageLoader /> : error || !historyAvailable ? <EmptyState icon={UsersRound} title="Histórico indisponível" description={error ?? "Não foi possível obter o histórico de compras. Tente novamente."} action={<Button variant="outline" onClick={onRetry}>Tentar novamente</Button>} /> : <>
        <dl className="customer-detail__facts"><div><dt>E-mail</dt><dd>{email}</dd></div><div><dt>Telefone</dt><dd><CustomerPhone phone={phone} /></dd></div>{row && <><div><dt>Primeira visita</dt><dd>{formatDate(row.firstSeen)}</dd></div><div><dt>Última atividade</dt><dd>{formatDate(row.lastSeen)}</dd></div></>}</dl>
        <dl className="customer-detail__totals"><div><dt>Pedidos no histórico</dt><dd>{totalOrders}</dd></div><div><dt>Receita no histórico</dt><dd>{money(totalRevenue)}</dd></div><div><dt>Ticket médio</dt><dd>{money(avgTicket)}</dd></div></dl>
        {totalRevenue === null && <p>Receita e ticket indisponíveis: o histórico contém valor ausente ou moeda diferente de real.</p>}
        {history.length >= 100 && <p>Este resumo considera os últimos 100 registros retornados. O total de todo o período pode ser maior.</p>}
        <section><h3>Histórico de compras</h3>{history.length ? <ul className="customer-detail__orders">{history.map((order, index) => <li key={order.order_id + index}><span>{order.order_id ? `Pedido #${order.order_id.slice(-8)}` : "Pedido sem identificação"}</span><time>{formatDate(order.completed_at)}</time><strong>{formatCustomerPurchaseMoney(order)}</strong></li>)}</ul> : <EmptyState icon={ShoppingBag} title="Nenhum pedido registrado" description="As compras deste cliente aparecerão aqui quando forem registradas na loja." />}</section>
      </>}
    </div>
  </Modal>;
}
