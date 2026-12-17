import { AlertCircle, AlertTriangle, ArrowLeftRight, Bell, Boxes, DollarSign, ExternalLink, LayoutDashboard, ListFilter, Package, PackageCheck, PackageMinus, PackageX, Plug, RefreshCw, Unplug } from "lucide-react";
import { Modal } from "../../components/Modal.js";
import { FormField } from "../../components/FormField.js";
import { SetupGuide } from "../../components/SetupGuide.js";
import { PageHeader } from "../../components/PageHeader.js";
import React, { useState } from "react";

import type { MerchantProfile } from "../../api-client.js";
import type { ErpConnectionDTO } from "../../api/endpoints/inventory.js";
import { TabBar } from "../../components/TabBar.js";
import { StatCard } from "../overview/components/StatCard.js";
import { DataPanel } from "../../components/DataPanel.js";
import { EmptyState } from "../../components/EmptyState.js";
import { Button } from "../../components/Button.js";
import { SectionHeader } from "../../components/SectionHeader.js";
import { SidePanel } from "../../components/SidePanel.js";
import { FilterToolbar } from "../../components/FilterToolbar.js";
import { useInventoryPage } from "./useInventoryPage.js";
import { formatMovementQuantity, inventoryAdjustment } from "./inventory-display.js";
import { centsToReais, reaisToCents } from "../../utils/currency.js";
import { erpConnectionFeedback, erpErrorMessage } from "./erp-connection-feedback.js";

export interface InventoryPageProps {
  apiBaseUrl: string;
  me: MerchantProfile | null;
  notificationTarget?: { id: string; itemId?: string; alertId?: string } | null;
  connectorsOnly?: boolean;
}

type InventoryTab = "overview" | "movements" | "alerts" | "erp";

const MOVEMENT_KIND_COLORS: Record<string, { bg: string; color: string; label: string }> = {
  ENTRY: { bg: "var(--color-success-bg)", color: "var(--color-success)", label: "Entrada" },
  EXIT: { bg: "var(--color-error-bg)", color: "var(--color-error)", label: "Saída" },
  ADJUSTMENT: { bg: "var(--surface-2)", color: "var(--color-text-muted)", label: "Ajuste" },
  RESERVATION: { bg: "var(--color-brand-subtle)", color: "var(--color-brand)", label: "Reserva" },
  RELEASE: { bg: "var(--surface-2)", color: "var(--color-text-faint)", label: "Liberação" },
  TRANSFER_IN: { bg: "var(--color-brand-subtle)", color: "var(--color-brand)", label: "Transfer. entrada" },
  TRANSFER_OUT: { bg: "var(--color-warning-bg)", color: "var(--color-warning)", label: "Transfer. saída" },
};

const MOVEMENT_SOURCE_LABELS: Record<string, string> = {
  commerce: "Venda",
  catalog: "Catálogo",
  manual: "Manual",
  native: "Manual",
  dashboard: "Manual",
  erp: "ERP",
  marketplace: "Marketplace",
  reconciliation: "Reconciliação",
  system: "Sistema",
};

const MOVEMENT_REASON_LABELS: Record<string, string> = {
  sale_completed: "Venda concluída",
  reconciliation: "Reconciliação de estoque",
  manual_adjustment: "Ajuste manual",
  stock_received: "Entrada de mercadoria",
  damaged: "Baixa por avaria",
  returned: "Devolução",
};
const labelSource = (s?: string | null): string => (s ? (MOVEMENT_SOURCE_LABELS[s] ?? s) : "—");
const labelReason = (r?: string | null): string => (r ? (MOVEMENT_REASON_LABELS[r] ?? r) : "—");

const STOCK_STATUS_COLORS: Record<string, { bg: string; color: string; label: string }> = {
  in_stock: { bg: "var(--color-success-bg)", color: "var(--color-success)", label: "Em estoque" },
  low_stock: { bg: "var(--color-warning-bg)", color: "var(--color-warning)", label: "Baixo" },
  out_of_stock: { bg: "var(--color-error-bg)", color: "var(--color-error)", label: "Sem estoque" },
};

const ALERT_SEVERITY_COLORS: Record<string, { bg: string; color: string; label: string }> = {
  info: { bg: "var(--surface-2)", color: "var(--color-text-muted)", label: "Info" },
  low: { bg: "var(--color-warning-bg)", color: "var(--color-warning)", label: "Baixa" },
  critical: { bg: "var(--color-error-bg)", color: "var(--color-error)", label: "Crítica" },
  out: { bg: "var(--color-error-bg)", color: "var(--color-error)", label: "Sem estoque" },
};

function formatCurrency(cents: number | undefined): string {
  if (!cents) return "R$ 0";
  const brl = cents / 100;
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(brl);
}

const PAGE_SIZE = 10;

export function InventoryPage(props: InventoryPageProps) {
  const [tab, setTab] = useState<InventoryTab>(props.connectorsOnly ? "erp" : props.notificationTarget ? "alerts" : "overview");
  React.useEffect(() => { if (props.notificationTarget) setTab("alerts"); }, [props.notificationTarget]);
  const [itemPage, setItemPage] = useState(1);
  const [movementPage, setMovementPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<"all" | "in_stock" | "low_stock" | "out_of_stock">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const vm = useInventoryPage({
    me: props.me, search: searchQuery.trim(), page: itemPage, pageSize: PAGE_SIZE,
    status: statusFilter === "all" ? undefined : statusFilter,
  });
  React.useEffect(() => {
    if (!vm.itemsLoading && !vm.itemsError && itemPage > 1 && vm.itemTotal <= (itemPage - 1) * PAGE_SIZE) {
      setItemPage(Math.max(1, Math.ceil(vm.itemTotal / PAGE_SIZE)));
    }
  }, [itemPage, vm.itemTotal, vm.itemsLoading, vm.itemsError]);
  const [selectedItem, setSelectedItem] = useState<any | null>(null);
  const [productDetail, setProductDetail] = useState<any | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  // Manual stock adjustment (records a movement instead of editing the product qty)
  const [adjustQty, setAdjustQty] = useState<string>("");
  const [adjustReason, setAdjustReason] = useState<string>("");
  const [adjustBusy, setAdjustBusy] = useState(false);
  const [adjustError, setAdjustError] = useState<string | null>(null);
  const [costInput, setCostInput] = useState("");
  const [costBusy, setCostBusy] = useState(false);
  const [costError, setCostError] = useState<string | null>(null);

  const saveCost = async () => {
    if (!productDetail?.product?.id || !productDetail?.variant?.id || !props.me) return;
    if (costInput.trim() && !/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$|^\d+(?:\.\d{1,2})?$/.test(costInput.trim())) { setCostError("Informe um custo válido, maior ou igual a zero."); return; }
    setCostBusy(true); setCostError(null);
    try {
      await vm.api.updateVariant(props.me.id, productDetail.product.id, productDetail.variant.id, { costInCents: costInput.trim() ? reaisToCents(costInput) : null });
      const detail = await vm.api.getProductDetailBySku(props.me.id, selectedItem.sku);
      setProductDetail(detail);
      await vm.loadData();
    } catch { setCostError("Não foi possível salvar o custo. Tente novamente."); }
    finally { setCostBusy(false); }
  };

  const submitAdjustment = async () => {
    if (!selectedItem) return;
    const delta = inventoryAdjustment(adjustQty);
    if (delta === null) { setAdjustError("Informe um número inteiro diferente de zero."); return; }
    setAdjustError(null);
    setAdjustBusy(true);
    try {
      // Positive delta = ENTRY, negative = ADJUSTMENT (write-off/correction).
      await vm.recordMovement?.({
        itemId: selectedItem.id,
        kind: delta > 0 ? "ENTRY" : "ADJUSTMENT",
        quantity: Math.abs(delta),
        reason: adjustReason.trim() || "manual_adjustment",
      });
      setAdjustQty("");
      setAdjustReason("");
      setSelectedItem(null); // close; list refetched by the vm action
    } catch {
      setAdjustError("Não foi possível confirmar o ajuste. Confira o saldo e as unidades reservadas e tente novamente.");
    } finally {
      setAdjustBusy(false);
    }
  };

  const openItemDetail = async (item: any) => {
    setSelectedItem(item);
    setProductDetail(null);
    setAdjustError(null); setCostError(null); setCostInput("");
    setLoadingDetail(true);
    try {
      const detail = await vm.api?.getProductDetailBySku?.(props.me?.id ?? "", item.sku);
      if (detail?.found) { setProductDetail(detail); setCostInput(detail.variant?.cost != null ? centsToReais(detail.variant.cost) : ""); }
    } catch { /* non-fatal */ }
    finally { setLoadingDetail(false); }
  };


  const summary = vm.summary ?? {};
  const totalSkus = summary.totalSkus ?? summary.total_skus ?? 0;
  const lowStockCount = summary.lowStockCount ?? summary.low_stock_count ?? 0;
  const outOfStockCount = summary.outOfStockCount ?? summary.out_of_stock_count ?? 0;
  const totalInventoryValue = summary.totalValueCents ?? summary.total_inventory_value_cents ?? 0;

  const paginatedItems = vm.items;
  const movementStartIdx = (movementPage - 1) * PAGE_SIZE;
  const paginatedMovements = vm.movements.slice(movementStartIdx, movementStartIdx + PAGE_SIZE);

  const getItemStatus = (available: number, reserved: number, lowStockThreshold: number): string => {
    if (available <= 0) return "out_of_stock";
    if (available <= lowStockThreshold) return "low_stock";
    return "in_stock";
  };

  const handleCloseDetail = () => {
    setSelectedItem(null);
    setProductDetail(null);
  };

  if (!props.me) {
    return (
      <PageHeader title={props.connectorsOnly ? "ERP e marketplaces" : "Estoque"} description="Login necessário" />
    );
  }

  return (
    <div className="page-container">
      {/* Header */}
      <PageHeader
        title={props.connectorsOnly ? "ERP e marketplaces" : "Estoque"}
        description={props.connectorsOnly ? "Conecte seus sistemas de gestão e marketplaces e acompanhe a sincronização." : "Acompanhe o saldo disponível, as reservas e os produtos que precisam de reposição."}
      />

      {/* KPI Stats */}
      {!props.connectorsOnly && <>
      <div className="grid-4" style={{ gap: 14 }}>
        <StatCard
          icon={<Package size={16} />}
          value={totalSkus}
          label="Total de SKUs"
          accent="var(--color-brand)"
        />
        <StatCard
          icon={<AlertTriangle size={16} />}
          value={lowStockCount}
          label="Estoque baixo"
          accent="var(--color-warning)"
        />
        <StatCard
          icon={<Boxes size={16} />}
          value={outOfStockCount}
          label="Sem estoque"
          accent="var(--color-error)"
        />
        <StatCard
          icon={<DollarSign size={16} />}
          value={formatCurrency(totalInventoryValue)}
          label="Valor total R$"
          accent="var(--color-success)"
        />
      </div>

      {/* Tabs */}
      <TabBar
        tabs={[
          { key: "overview", panelId: "inventory-overview", label: "Visão geral", icon: <LayoutDashboard size={16} /> },
          { key: "movements", panelId: "inventory-movements", label: "Movimentações", icon: <ArrowLeftRight size={16} /> },
          { key: "alerts", panelId: "inventory-alerts", label: "Alertas", icon: <Bell size={16} /> },
          { key: "erp", panelId: "inventory-erp", label: "Conectores ERP", icon: <Plug size={16} /> },
        ]}
        activeTab={tab}
        onTabChange={(k) => setTab(k as InventoryTab)}
      />
      </>}

      <div {...(!props.connectorsOnly && {
        role: "tabpanel", id: "inventory-" + tab, "aria-labelledby": "inventory-" + tab + "-tab", tabIndex: 0,
      })}>
      {/* Tab: Visão Geral */}
      {tab === "overview" && (
        <>
<FilterToolbar edgeToEdge
              tabs={[
                { key: "all", label: "Todos", icon: <ListFilter size={16} /> },
                { key: "in_stock", label: "Em estoque", icon: <PackageCheck size={16} /> },
                { key: "low_stock", label: "Estoque baixo", icon: <PackageMinus size={16} /> },
                { key: "out_of_stock", label: "Sem estoque", icon: <PackageX size={16} /> },
              ]}
              activeTab={statusFilter}
              onTabChange={(k) => { setStatusFilter(k as any); setItemPage(1); }}
              search={searchQuery}
              onSearchChange={(v) => { setSearchQuery(v); setItemPage(1); }}
              searchPlaceholder="Buscar por produto ou SKU..."
            />
          <DataPanel
            title="Produtos em estoque"
            page={itemPage}
            pageSize={PAGE_SIZE}
            total={vm.itemTotal}
            onPageChange={setItemPage}
            isEmpty={!vm.itemsLoading && !vm.itemsError && !paginatedItems.length}
            empty={{
              icon: Package,
              title: searchQuery || statusFilter !== "all" ? "Nenhum produto com estes filtros" : "Nenhum item de estoque ainda",
              description: searchQuery || statusFilter !== "all" ? "Tente outro nome ou remova os filtros para ver mais produtos." : "Cadastre seus produtos ou conecte seu ERP para acompanhar o estoque.",
              action: searchQuery || statusFilter !== "all" ? <Button variant="outline" onClick={() => { setSearchQuery(""); setStatusFilter("all"); setItemPage(1); }}>Limpar filtros</Button> : <Button variant="outline" onClick={() => setTab("erp")}>Conectar ERP</Button>,
            }}
          >

            {vm.itemsLoading && <p role="status">Consultando estoque…</p>}
            {vm.itemsError && <p role="alert">Não foi possível consultar o estoque. <Button variant="outline" onClick={vm.refreshItems}>Tentar novamente</Button></p>}
            {paginatedItems.length > 0 && (
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse" }}>
                  <thead>
                    <tr>
                      <th style={{ textAlign: "left", padding: "10px 20px", font: "600 10px var(--font-mono)", letterSpacing: "0.04em", color: "var(--color-text-faint)", textTransform: "uppercase", borderBottom: "1px solid var(--color-border)" }}>Produto</th>
                      <th style={{ textAlign: "left", padding: "10px 20px", font: "600 10px var(--font-mono)", letterSpacing: "0.04em", color: "var(--color-text-faint)", textTransform: "uppercase", borderBottom: "1px solid var(--color-border)" }}>Local</th>
                      <th style={{ textAlign: "right", padding: "10px 20px", font: "600 10px var(--font-mono)", letterSpacing: "0.04em", color: "var(--color-text-faint)", textTransform: "uppercase", borderBottom: "1px solid var(--color-border)" }}>Disponível</th>
                      <th style={{ textAlign: "right", padding: "10px 20px", font: "600 10px var(--font-mono)", letterSpacing: "0.04em", color: "var(--color-text-faint)", textTransform: "uppercase", borderBottom: "1px solid var(--color-border)" }}>Reservado</th>
                      <th style={{ textAlign: "center", padding: "10px 20px", font: "600 10px var(--font-mono)", letterSpacing: "0.04em", color: "var(--color-text-faint)", textTransform: "uppercase", borderBottom: "1px solid var(--color-border)" }}>Status</th>
                      <th style={{ textAlign: "right", padding: "10px 20px", font: "600 10px var(--font-mono)", letterSpacing: "0.04em", color: "var(--color-text-faint)", textTransform: "uppercase", borderBottom: "1px solid var(--color-border)" }}>Valor</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paginatedItems.map((item, i) => {
                      const available = (item.quantity ?? 0) - (item.reserved ?? 0);
                      const threshold = item.lowStockThreshold ?? item.low_stock_threshold ?? 0;
                      const status = getItemStatus(available, 0, threshold);
                      const statusInfo = STOCK_STATUS_COLORS[status] ?? STOCK_STATUS_COLORS.in_stock;
                      return (
                        <tr key={item.id} onClick={() => openItemDetail(item)} style={{ borderBottom: i < paginatedItems.length - 1 ? "1px solid color-mix(in srgb, var(--color-border) 50%, transparent)" : undefined, cursor: "pointer", transition: "background 0.1s" }} onMouseEnter={(e) => e.currentTarget.style.background = "var(--surface-2)"} onMouseLeave={(e) => e.currentTarget.style.background = ""}>
                          <td style={{ padding: "14px 20px", minWidth: 200 }}><button type="button" className="ui-product-link" onClick={event => { event.stopPropagation(); void openItemDetail(item); }}>{item.productName ?? item.product_name ?? item.sku ?? "Produto"}</button><span className="ui-cell-meta">{item.sku ?? "SKU não informado"}</span></td>
                          <td style={{ padding: "12px 20px", font: "13px var(--font-sans)", color: "var(--color-text-muted)" }}>{item.locationName ?? item.location_name ?? "—"}</td>
                          <td style={{ padding: "12px 20px", font: "600 13px var(--font-data)", color: "var(--color-text)", textAlign: "right" }}>{available}</td>
                          <td style={{ padding: "12px 20px", font: "13px var(--font-data)", color: "var(--color-text-muted)", textAlign: "right" }}>{item.reserved ?? 0}</td>
                          <td style={{ padding: "12px 20px", textAlign: "center" }}>
                            <span style={{ padding: "2px 8px", borderRadius: "var(--radius-full)", font: "600 10px var(--font-mono)", background: statusInfo.bg, color: statusInfo.color }}>
                              {statusInfo.label}
                            </span>
                          </td>
                          <td style={{ padding: "12px 20px", font: "12px var(--font-data)", color: "var(--color-text-muted)", textAlign: "right" }}>
                            {formatCurrency(item.salePriceCents ?? item.sale_price_cents ?? item.avgCostCents ?? item.avg_cost_cents ?? 0)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </DataPanel>
        </>
      )}

      {/* Tab: Movimentações */}
      {tab === "movements" && (
        <DataPanel
          title="Histórico de movimentações"
          page={movementPage}
          pageSize={PAGE_SIZE}
          total={vm.movements.length}
          onPageChange={setMovementPage}
          isEmpty={vm.movements.length === 0}
          empty={{
            icon: Boxes,
            title: "Nenhuma movimentação registrada",
            description: "As movimentações de estoque aparecerão aqui conforme ocorram.",
          }}
        >
          {vm.movements.length > 0 && (
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse" }}>
                <thead>
                  <tr>
                    <th style={{ textAlign: "left", padding: "10px 20px", font: "600 10px var(--font-mono)", letterSpacing: "0.04em", color: "var(--color-text-faint)", textTransform: "uppercase", borderBottom: "1px solid var(--color-border)" }}>Data</th>
                    <th style={{ textAlign: "left", padding: "10px 20px", font: "600 10px var(--font-mono)", letterSpacing: "0.04em", color: "var(--color-text-faint)", textTransform: "uppercase", borderBottom: "1px solid var(--color-border)" }}>SKU</th>
                    <th style={{ textAlign: "center", padding: "10px 20px", font: "600 10px var(--font-mono)", letterSpacing: "0.04em", color: "var(--color-text-faint)", textTransform: "uppercase", borderBottom: "1px solid var(--color-border)" }}>Tipo</th>
                    <th style={{ textAlign: "right", padding: "10px 20px", font: "600 10px var(--font-mono)", letterSpacing: "0.04em", color: "var(--color-text-faint)", textTransform: "uppercase", borderBottom: "1px solid var(--color-border)" }}>Qtd (+/-)</th>
                    <th style={{ textAlign: "left", padding: "10px 20px", font: "600 10px var(--font-mono)", letterSpacing: "0.04em", color: "var(--color-text-faint)", textTransform: "uppercase", borderBottom: "1px solid var(--color-border)" }}>Origem</th>
                    <th style={{ textAlign: "left", padding: "10px 20px", font: "600 10px var(--font-mono)", letterSpacing: "0.04em", color: "var(--color-text-faint)", textTransform: "uppercase", borderBottom: "1px solid var(--color-border)" }}>Motivo</th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedMovements.map((m, i) => {
                    const kindInfo = MOVEMENT_KIND_COLORS[m.kind ?? "ADJUSTMENT"] ?? MOVEMENT_KIND_COLORS.ADJUSTMENT;
                    return (
                      <tr key={m.id} style={{ borderBottom: i < paginatedMovements.length - 1 ? "1px solid color-mix(in srgb, var(--color-border) 50%, transparent)" : undefined }}>
                        <td style={{ padding: "12px 20px", font: "12px var(--font-mono)", color: "var(--color-text-faint)" }}>
                          {new Date(m.created_at ?? m.createdAt).toLocaleDateString("pt-BR")}
                        </td>
                        <td style={{ padding: "12px 20px", font: "600 12px var(--font-mono)", color: "var(--color-text)" }}>{m.sku ?? "—"}</td>
                        <td style={{ padding: "12px 20px", textAlign: "center" }}>
                          <span style={{ padding: "2px 8px", borderRadius: "var(--radius-full)", font: "600 10px var(--font-mono)", background: kindInfo.bg, color: kindInfo.color }}>
                            {kindInfo.label}
                          </span>
                        </td>
                        <td style={{ padding: "12px 20px", font: "600 13px var(--font-data)", color: kindInfo.color, textAlign: "right" }}>
                          {formatMovementQuantity(m.kind, m.quantity ?? 0)}
                        </td>
                        <td style={{ padding: "12px 20px", font: "13px var(--font-sans)", color: "var(--color-text-muted)" }}>{labelSource(m.source)}</td>
                        <td style={{ padding: "12px 20px", font: "12px var(--font-sans)", color: "var(--color-text-faint)" }}>{labelReason(m.reason)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </DataPanel>
      )}

      {/* Tab: Alertas */}
      {tab === "alerts" && (
        <DataPanel
          title="Alertas ativos"
          isEmpty={vm.alerts.length === 0}
          empty={{
            icon: AlertCircle,
            title: "Nenhum alerta ativo",
            description: "Os itens monitorados não têm alertas pendentes. Novos avisos aparecerão quando precisarem de atenção.",
          }}
        >
          {vm.alerts.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column" }}>
              {vm.alerts.map((alert, i) => {
                const severityInfo = ALERT_SEVERITY_COLORS[alert.severity ?? "info"] ?? ALERT_SEVERITY_COLORS.info;
                return (
                  <div
                    key={alert.id}
                    className="inventory-alert-row"
                    data-highlighted={props.notificationTarget?.alertId === alert.id || undefined}
                    style={{
                      padding: "16px 20px",
                      borderBottom: i < vm.alerts.length - 1 ? "1px solid color-mix(in srgb, var(--color-border) 50%, transparent)" : undefined,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 12,
                    }}
                  >
                    <div style={{ flex: 1 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6 }}>
                        <span style={{ padding: "2px 8px", borderRadius: "var(--radius-full)", font: "600 10px var(--font-mono)", background: severityInfo.bg, color: severityInfo.color }}>
                          {severityInfo.label}
                        </span>
                        <span style={{ font: "600 12px var(--font-mono)", color: "var(--color-text)" }}>{alert.sku ?? "—"}</span>
                        <span style={{ font: "12px var(--font-sans)", color: "var(--color-text-muted)" }}>
                          {alert.available != null ? "Disponível: " + alert.available : "Saldo não informado"}{alert.threshold != null ? " · Limite: " + alert.threshold : ""}
                        </span>
                      </div>
                      <p style={{ margin: 0, font: "13px var(--font-sans)", color: "var(--color-text)", lineHeight: 1.5 }}>
                        {alert.message ?? "Sem descrição"}
                      </p>
                    </div>
                    {alert.acknowledged_at == null && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => vm.acknowledgeAlert(alert.id)}
                        style={{ flexShrink: 0 }}
                      >
                        Marcar como visto
                      </Button>
                    )}
                    {alert.acknowledged_at != null && (
                      <span style={{ font: "11px var(--font-mono)", color: "var(--color-text-faint)", flexShrink: 0 }}>
                        Visto
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </DataPanel>
      )}

      {/* Tab: Conectores ERP */}
      {tab === "erp" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          
<SetupGuide title="Como conectar e conferir seu estoque" defaultOpen={vm.erpConnections.length === 0} steps={[
            { title: "Escolha seu sistema de gestão", description: "Use a conta da empresa que contém os produtos e os depósitos da loja." },
            { title: "Autorize a conexão", description: "Conclua o acesso no provedor ou informe as credenciais solicitadas. Aguarde o estado de conexão exibido abaixo." },
            { title: "Confira os itens sincronizados", description: "Após sincronizar, confira os produtos por SKU e local. Quantidade disponível é o saldo total menos as unidades reservadas." },
          ]} />
          {/* Section 2: Conectar ERP */}
          <div className="panel" style={{ padding: "20px 24px" }}>
            <SectionHeader icon={<Package size={16} />} title="Conectar ERP" subtitle="Integre seu sistema de gestão para sincronização automática de estoque" />
            <div className="grid-3" style={{ gap: 14 }}>
              <ErpProviderCard
                provider="bling"
                name="Bling"
                description="ERP brasileiro líder em PMEs. Produtos, estoque e NF-e."
                connection={vm.erpConnections.find((c) => c.provider === "bling")}
                onConnect={(creds) => vm.connectErp("bling", creds)}
                onDisconnect={(id) => vm.disconnectErp(id)}
                onSync={(id) => vm.syncErp(id)}
              />
              <ErpProviderCard
                provider="tiny"
                name="Tiny"
                description="ERP by Olist. Gestão de estoque multi-depósito."
                connection={vm.erpConnections.find((c) => c.provider === "tiny")}
                onConnect={(creds) => vm.connectErp("tiny", creds)}
                onDisconnect={(id) => vm.disconnectErp(id)}
                onSync={(id) => vm.syncErp(id)}
              />
              <ErpProviderCard
                provider="omie"
                name="Omie"
                description="ERP em nuvem. Financeiro + estoque integrado."
                connection={vm.erpConnections.find((c) => c.provider === "omie")}
                onConnect={(creds) => vm.connectErp("omie", creds)}
                onDisconnect={(id) => vm.disconnectErp(id)}
                onSync={(id) => vm.syncErp(id)}
              />
            </div>
          </div>

          {/* Section: Marketplaces */}
          <div className="panel" style={{ padding: "20px 24px" }}>
            <SectionHeader icon={<Boxes size={16} />} title="Marketplaces" subtitle="Sincronize produtos e estoque com seus marketplaces" />
            <div className="grid-3" style={{ gap: 14 }}>
              <ErpProviderCard
                provider="mercadolivre"
                name="Mercado Livre"
                description="Marketplace líder da América Latina. Sync de produtos e estoque."
                connection={vm.erpConnections.find((c) => c.provider === "mercadolivre")}
                onConnect={(creds) => vm.connectErp("mercadolivre", creds)}
                onDisconnect={(id) => vm.disconnectErp(id)}
                onSync={(id) => vm.syncErp(id)}
              />
              <ErpProviderCard
                provider="shopee"
                name="Shopee"
                description="Marketplace em crescimento. Sync automático de catálogo."
                connection={vm.erpConnections.find((c) => c.provider === "shopee")}
                onConnect={(creds) => vm.connectErp("shopee", creds)}
                onDisconnect={(id) => vm.disconnectErp(id)}
                onSync={(id) => vm.syncErp(id)}
              />
              <ErpProviderCard
                provider="tiktokshop"
                name="TikTok Shop"
                description="Social commerce. Venda direto do TikTok com sync de estoque."
                connection={vm.erpConnections.find((c) => c.provider === "tiktokshop")}
                onConnect={(creds) => vm.connectErp("tiktokshop", creds)}
                onDisconnect={(id) => vm.disconnectErp(id)}
                onSync={(id) => vm.syncErp(id)}
              />
            </div>
          </div>

          {/* Section 3: Webhooks */}
          <div style={{
            padding: "14px 20px",
            borderRadius: "var(--radius-md)",
            background: "var(--surface-2)",
            border: "1px solid var(--color-border)",
            font: "13px var(--font-sans)",
            color: "var(--color-text-muted)",
            lineHeight: 1.65,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
          }}>
            <span>
              Quando o estoque é decrementado, o evento <code style={{ font: "12px var(--font-mono)", background: "var(--surface-1)", padding: "1px 4px", borderRadius: 3 }}>inventory.item.decremented</code> é emitido para todos os webhook endpoints cadastrados em <strong>API &amp; Webhooks</strong>.
            </span>
            <a
              href="#"
              onClick={(e) => e.preventDefault()}
              style={{ font: "600 12px var(--font-sans)", color: "var(--color-brand)", textDecoration: "none", whiteSpace: "nowrap", display: "flex", alignItems: "center", gap: 4 }}
            >
              Configurar webhooks <ExternalLink size={12} />
            </a>
          </div>
        </div>
      )}

      </div>
      {/* Item Detail SidePanel */}
      <SidePanel
        isOpen={selectedItem != null}
        title="Detalhes do Produto"
        onClose={handleCloseDetail}
      >
        {selectedItem && (
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            {/* Basic info */}
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div>
                <label style={{ font: "600 10px var(--font-mono)", color: "var(--color-text-faint)", textTransform: "uppercase", letterSpacing: "0.04em" }}>SKU</label>
                <div style={{ font: "600 14px var(--font-mono)", color: "var(--color-text)", marginTop: 4 }}>{selectedItem.sku}</div>
              </div>
              <div>
                <label style={{ font: "600 10px var(--font-mono)", color: "var(--color-text-faint)", textTransform: "uppercase", letterSpacing: "0.04em" }}>Produto</label>
                <div style={{ font: "500 14px var(--font-sans)", color: "var(--color-text)", marginTop: 4 }}>{selectedItem.productName ?? selectedItem.product_name ?? "—"}</div>
              </div>
              {(selectedItem.variantName ?? selectedItem.variant_name) && (
                <div>
                  <label style={{ font: "600 10px var(--font-mono)", color: "var(--color-text-faint)", textTransform: "uppercase", letterSpacing: "0.04em" }}>Variante</label>
                  <div style={{ font: "13px var(--font-sans)", color: "var(--color-text-muted)", marginTop: 4 }}>{selectedItem.variantName ?? selectedItem.variant_name}</div>
                </div>
              )}
              <div>
                <label style={{ font: "600 10px var(--font-mono)", color: "var(--color-text-faint)", textTransform: "uppercase", letterSpacing: "0.04em" }}>Local</label>
                <div style={{ font: "13px var(--font-sans)", color: "var(--color-text-muted)", marginTop: 4 }}>{selectedItem.locationName ?? selectedItem.location_name ?? "—"}</div>
              </div>
            </div>

            {/* Stock KPIs */}
            <div style={{ borderTop: "1px solid var(--color-border)", paddingTop: 16 }}>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <div style={{ padding: "12px 14px", borderRadius: "var(--radius-sm)", background: "var(--surface-2)" }}>
                  <div style={{ font: "600 10px var(--font-mono)", color: "var(--color-text-faint)", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 4 }}>Disponível</div>
                  <div style={{ font: "700 20px var(--font-data)", color: "var(--color-brand)" }}>{(selectedItem.quantity ?? 0) - (selectedItem.reserved ?? 0)}</div>
                </div>
                <div style={{ padding: "12px 14px", borderRadius: "var(--radius-sm)", background: "var(--surface-2)" }}>
                  <div style={{ font: "600 10px var(--font-mono)", color: "var(--color-text-faint)", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 4 }}>Reservado</div>
                  <div style={{ font: "700 20px var(--font-data)", color: "var(--color-warning)" }}>{selectedItem.reserved ?? 0}</div>
                </div>
                <div style={{ padding: "12px 14px", borderRadius: "var(--radius-sm)", background: "var(--surface-2)" }}>
                  <div style={{ font: "600 10px var(--font-mono)", color: "var(--color-text-faint)", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 4 }}>Custo médio</div>
                  <div style={{ font: "700 20px var(--font-data)", color: "var(--color-text)" }}>{formatCurrency(selectedItem.avgCostCents ?? selectedItem.avg_cost_cents ?? 0)}</div>
                </div>
                <div style={{ padding: "12px 14px", borderRadius: "var(--radius-sm)", background: "var(--surface-2)" }}>
                  <div style={{ font: "600 10px var(--font-mono)", color: "var(--color-text-faint)", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 4 }}>Limiar alerta</div>
                  <div style={{ font: "700 20px var(--font-data)", color: "var(--color-text-muted)" }}>{selectedItem.lowStockThreshold ?? selectedItem.low_stock_threshold ?? "—"}</div>
                </div>
              </div>
            </div>

            {/* Product detail from catalog (weight, dimensions, variants) */}
            {loadingDetail && (
              <div style={{ font: "12px var(--font-sans)", color: "var(--color-text-faint)", textAlign: "center", padding: 12 }}>Carregando dados do catálogo...</div>
            )}
            {productDetail && (
              <div style={{ borderTop: "1px solid var(--color-border)", paddingTop: 16, display: "flex", flexDirection: "column", gap: 12 }}>
                {/* Physical dimensions */}
                {(productDetail.variant.weightGrams || productDetail.variant.lengthCm) && (
                  <div>
                    <label style={{ font: "600 10px var(--font-mono)", color: "var(--color-text-faint)", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 8, display: "block" }}>Dimensões físicas</label>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, font: "12px var(--font-sans)", color: "var(--color-text-muted)" }}>
                      {productDetail.variant.weightGrams && <span>Peso: <strong>{productDetail.variant.weightGrams}g</strong></span>}
                      {productDetail.variant.lengthCm && <span>Compr.: <strong>{productDetail.variant.lengthCm}cm</strong></span>}
                      {productDetail.variant.widthCm && <span>Larg.: <strong>{productDetail.variant.widthCm}cm</strong></span>}
                      {productDetail.variant.heightCm && <span>Alt.: <strong>{productDetail.variant.heightCm}cm</strong></span>}
                    </div>
                  </div>
                )}

                {/* Price info */}
                <div>
                  <label style={{ font: "600 10px var(--font-mono)", color: "var(--color-text-faint)", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 8, display: "block" }}>Preço</label>
                  <div style={{ font: "13px var(--font-sans)", color: "var(--color-text-muted)" }}>
                    Venda: <strong style={{ color: "var(--color-brand)" }}>{formatCurrency(productDetail.variant.price)}</strong>
                    {productDetail.variant.cost != null && <> · Custo: <strong>{formatCurrency(productDetail.variant.cost)}</strong></>}
                  </div>
                  <div style={{ marginTop: 12 }}>
                    <FormField label="Custo unitário comercial (R$)" value={costInput} onChange={setCostInput} placeholder="Não informado" />
                    <p style={{ fontSize: 12, color: "var(--color-text-muted)" }}>Usado para validar margem e descontos. Campo vazio remove o custo comercial; o custo médio do inventário é um dado separado.</p>
                    {costError && <p role="alert" style={{ color: "var(--color-error)" }}>{costError}</p>}
                    <Button size="sm" onClick={saveCost} disabled={costBusy}>{costBusy ? "Salvando…" : "Salvar custo"}</Button>
                  </div>
                </div>

                {/* Barcode */}
                {productDetail.variant.barcode && (
                  <div>
                    <label style={{ font: "600 10px var(--font-mono)", color: "var(--color-text-faint)", textTransform: "uppercase", letterSpacing: "0.04em" }}>Código de barras</label>
                    <div style={{ font: "13px var(--font-mono)", color: "var(--color-text-muted)", marginTop: 4 }}>{productDetail.variant.barcode}</div>
                  </div>
                )}

                {/* All variants */}
                {productDetail.allVariants.length > 1 && (
                  <div>
                    <label style={{ font: "600 10px var(--font-mono)", color: "var(--color-text-faint)", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 8, display: "block" }}>Todas as variantes ({productDetail.allVariants.length})</label>
                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                      {productDetail.allVariants.map((v: any) => (
                        <div key={v.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "8px 10px", borderRadius: "var(--radius-sm)", background: v.sku === selectedItem.sku ? "var(--accent-soft)" : "var(--surface-1)", border: "1px solid var(--color-border)" }}>
                          <span style={{ font: "12px var(--font-mono)", color: "var(--color-text)" }}>{v.sku}</span>
                          <span style={{ font: "600 12px var(--font-data)", color: v.stock > 0 ? "var(--color-success)" : "var(--color-error)" }}>{v.stock} un.</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Media */}
                {productDetail.variant.media?.length > 0 && (
                  <div>
                    <label style={{ font: "600 10px var(--font-mono)", color: "var(--color-text-faint)", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 8, display: "block" }}>Mídia</label>
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      {productDetail.variant.media.map((m: any, idx: number) => (
                        <img key={idx} src={m.url} alt={m.alt || ""} style={{ width: 56, height: 56, borderRadius: "var(--radius-sm)", objectFit: "cover", border: "1px solid var(--color-border)" }} />
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Ajustar estoque — records an auditable movement (never edits the
                product quantity field directly). Positive = entrada, negative = baixa. */}
            <div style={{ borderTop: "1px solid var(--color-border)", paddingTop: 16 }}>
              <label style={{ font: "600 10px var(--font-mono)", color: "var(--color-text-faint)", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 8, display: "block" }}>Ajustar estoque</label>
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <input
                  type="number"
                  value={adjustQty}
                  onChange={(e) => setAdjustQty(e.target.value)}
                  placeholder="+/− qtd"
                  aria-label="Quantidade do ajuste"
                  style={{ width: 90, padding: "8px 10px", borderRadius: "var(--radius-sm)", border: "1px solid var(--color-border)", background: "var(--surface-1)", color: "var(--color-text)", font: "13px var(--font-data)" }}
                />
                <input
                  type="text"
                  value={adjustReason}
                  onChange={(e) => setAdjustReason(e.target.value)}
                  placeholder="Motivo (ex: entrada de mercadoria, avaria)"
                  aria-label="Motivo do ajuste"
                  style={{ flex: 1, minWidth: 160, padding: "8px 10px", borderRadius: "var(--radius-sm)", border: "1px solid var(--color-border)", background: "var(--surface-1)", color: "var(--color-text)", font: "13px var(--font-sans)" }}
                />
                {adjustError && <p role="alert" style={{ color: "var(--color-error)" }}>{adjustError}</p>}
                <Button onClick={submitAdjustment} disabled={adjustBusy || !adjustQty.trim()}>
                  {adjustBusy ? "Aplicando..." : "Aplicar"}
                </Button>
              </div>
              <div style={{ font: "11px var(--font-sans)", color: "var(--color-text-faint)", marginTop: 6 }}>
                Positivo adiciona (entrada), negativo remove (baixa). Gera uma movimentação rastreável — não edite a quantidade pelo cadastro do produto.
              </div>
            </div>

            {/* Metadata */}
            <div style={{ borderTop: "1px solid var(--color-border)", paddingTop: 16, font: "11px var(--font-mono)", color: "var(--color-text-faint)", display: "flex", flexDirection: "column", gap: 4 }}>
              <div>ID: {selectedItem.id}</div>
              <div>Criado: {selectedItem.createdAt ? new Date(selectedItem.createdAt).toLocaleString("pt-BR") : "—"}</div>
              <div>Atualizado: {selectedItem.updatedAt ? new Date(selectedItem.updatedAt).toLocaleString("pt-BR") : "—"}</div>
            </div>
          </div>
        )}
      </SidePanel>
    </div>
  );
}

/* --- Sub-components for ERP tab --- */

interface ErpProviderCardProps {
  provider: string;
  name: string;
  description: string;
  connection?: ErpConnectionDTO;
  onConnect: (credentials?: Record<string, string>) => void | Promise<boolean | void>;
  onDisconnect: (id: string) => void;
  onSync: (id: string) => void;
}

export function ErpProviderCard({ provider, name, description, connection, onConnect, onDisconnect, onSync }: ErpProviderCardProps) {
  const status = connection?.status ?? "disconnected";
  const feedback = erpConnectionFeedback(connection);
  const statusConfig: Record<string, { bg: string; color: string; label: string }> = {
    success: { bg: "var(--color-success-bg)", color: "var(--color-success)", label: feedback.label },
    neutral: { bg: "var(--surface-2)", color: "var(--color-text-muted)", label: feedback.label },
    warning: { bg: "var(--color-warning-bg)", color: "var(--color-warning)", label: feedback.label },
    error: { bg: "var(--color-error-bg)", color: "var(--color-error)", label: feedback.label },
  };
  const statusInfo = statusConfig[feedback.variant];
  const [showCredentialModal, setShowCredentialModal] = React.useState(false);
  const [omieAppKey, setOmieAppKey] = React.useState("");
  const [omieAppSecret, setOmieAppSecret] = React.useState("");
  const [tinyApiToken, setTinyApiToken] = React.useState("");
  const [credentialError, setCredentialError] = React.useState<string | null>(null);
  const [omieLoading, setOmieLoading] = React.useState(false);

  const isCredentialProvider = provider === "omie" || provider === "tiny";
  const handleCredentialConnect = async () => {
    if ((provider === "omie" && (!omieAppKey || !omieAppSecret)) || (provider === "tiny" && !tinyApiToken)) {
      setCredentialError(provider === "omie" ? "Preencha a App Key e a App Secret do aplicativo Omie." : "Preencha o token da API Tiny/Olist.");
      return;
    }
    setCredentialError(null);
    setOmieLoading(true);
    try {
      const connected = await onConnect(provider === "omie" ? { appKey: omieAppKey, appSecret: omieAppSecret } : { apiToken: tinyApiToken });
      if (connected === false) { setCredentialError("Não foi possível conectar. Confira as credenciais e tente novamente."); return; }
      setShowCredentialModal(false);
      setOmieAppKey("");
      setOmieAppSecret("");
      setTinyApiToken("");
    } catch (error) {
      setCredentialError(erpErrorMessage(error));
    } finally {
      setOmieLoading(false);
    }
  };

  const handleOAuthConnect = () => {
    onConnect();
  };

  return (
    <div data-testid={`erp-card-${provider}`} style={{
      border: "1px solid var(--color-border)",
      borderRadius: "var(--radius-md)",
      padding: 20,
      background: "var(--surface-1)",
      display: "flex",
      flexDirection: "column",
      gap: 12,
    }}>
      {/* Header with icon + status */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div style={{ width: 32, height: 32, borderRadius: "var(--radius-sm)", background: "var(--surface-2)", display: "flex", alignItems: "center", justifyContent: "center" }}>
            <Package size={16} style={{ color: "var(--color-text-muted)" }} />
          </div>
          <span style={{ font: "600 14px var(--font-sans)", color: "var(--color-text)" }}>{name}</span>
        </div>
        <span style={{
          padding: "2px 8px",
          borderRadius: "var(--radius-full)",
          font: "600 10px var(--font-mono)",
          background: statusInfo.bg,
          color: statusInfo.color,
        }}>
          {statusInfo.label}
        </span>
      </div>

      {/* Description */}
      <p style={{ margin: 0, font: "13px var(--font-sans)", color: "var(--color-text-muted)", lineHeight: 1.5 }}>
        {description}
      </p>

      {/* Last sync */}
      {feedback.message && (
        <p role="status" style={{ fontSize: 12, color: feedback.variant === "warning" ? "var(--color-warning)" : "var(--color-error)", margin: 0 }}>
          {feedback.message}
          {connection?.lastErrorAt ? ` ${new Date(connection.lastErrorAt).toLocaleString("pt-BR")}` : ""}
          {feedback.paused && connection?.retryAfterAt ? ` Próxima tentativa a partir de ${new Date(connection.retryAfterAt).toLocaleString("pt-BR")}.` : ""}
        </p>
      )}
      {connection?.lastSyncAt && (
        <span style={{ font: "11px var(--font-mono)", color: "var(--color-text-faint)" }}>
          Última sincronização: {new Date(connection.lastSyncAt).toLocaleString("pt-BR")}
        </span>
      )}

      {/* Actions */}
      <div style={{ display: "flex", gap: 8, marginTop: "auto" }}>
        {status === "disconnected" || status === "error" || feedback.requiresReconnect ? (
          <>
            {isCredentialProvider ? (
              <Button data-testid={`erp-connect-${provider}`} variant="primary" size="sm" onClick={() => setShowCredentialModal(true)}>
                <Plug size={12} style={{ marginRight: 4 }} /> {connection ? "Atualizar chaves" : "Conectar"}
              </Button>
            ) : (
              <Button data-testid={`erp-connect-${provider}`} disabled={feedback.supportRequired} variant="primary" size="sm" onClick={handleOAuthConnect}>
                <Plug size={12} style={{ marginRight: 4 }} /> {connection ? "Reconectar" : "Conectar"}
              </Button>
            )}
          </>
        ) : (
          <>
            <Button data-testid={`erp-sync-${provider}`} disabled={!feedback.canSync} variant="outline" size="sm" onClick={() => onSync(connection!.id)}>
              <RefreshCw size={12} style={{ marginRight: 4 }} /> Sincronizar agora
            </Button>
          </>
        )}
        {connection && status !== "disconnected" && <Button variant="ghost" size="sm" onClick={() => onDisconnect(connection.id)}><Unplug size={12} style={{ marginRight: 4 }} /> Desconectar</Button>}
      </div>

      {isCredentialProvider && <Modal isOpen={showCredentialModal} title={`Conectar ${name}`} subtitle="Autorize a integração de produtos e estoque com as credenciais da sua conta." onClose={() => { if (!omieLoading) { setShowCredentialModal(false); setCredentialError(null); } }}
        footer={<><Button variant="outline" disabled={omieLoading} onClick={() => setShowCredentialModal(false)}>Cancelar</Button><Button data-testid={`erp-credential-submit-${provider}`} variant="primary" loading={omieLoading} onClick={handleCredentialConnect}>Conectar {name}</Button></>}>
        <div className="configuration-sections">
          <p className="ui-field-help">{provider === "omie" ? "Abra o aplicativo no portal Omie, copie a App Key e a App Secret e cole nos campos abaixo." : "Gere um token de API na sua conta Tiny/Olist e cole no campo abaixo."}</p>
          {provider === "omie" ? <>
            <a href="https://developer.omie.com.br/my-apps/" target="_blank" rel="noopener noreferrer">Abrir meus aplicativos no Omie →</a>
            <FormField label="App Key" value={omieAppKey} onChange={setOmieAppKey} inputProps={{ "data-testid": "erp-omie-app-key", autoComplete: "off" } as React.InputHTMLAttributes<HTMLInputElement>} />
            <FormField label="App Secret" type="password" value={omieAppSecret} onChange={setOmieAppSecret} inputProps={{ "data-testid": "erp-omie-app-secret", autoComplete: "off" } as React.InputHTMLAttributes<HTMLInputElement>} />
          </> : <FormField label="Token da API Tiny/Olist" type="password" value={tinyApiToken} onChange={setTinyApiToken} inputProps={{ "data-testid": "erp-tiny-api-token", autoComplete: "off" } as React.InputHTMLAttributes<HTMLInputElement>} />}
          {credentialError && <p className="form-field-error" role="alert">{credentialError}</p>}
        </div>
      </Modal>}
    </div>
  );
}
