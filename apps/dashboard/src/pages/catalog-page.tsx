import { ScrollableListing } from "./ScrollableListing.js";
import { CircleCheck, CircleOff, ListFilter, Package, Pause, Pencil, Play, Plus, ShoppingBag, Sparkles, Trash2, Upload } from "lucide-react";
import { RowActionMenu } from "../components/RowActionMenu.js";
import { PageHeader } from "../components/PageHeader.js";
import React from "react";

import type { MerchantProfile, Product } from "../api-client.js";
import { DataPanel } from "../components/DataPanel.js";
import { Button } from "../components/Button.js";
import { ConfirmDialog } from "../components/ConfirmDialog.js";
import { FilterToolbar, FilterSelect } from "../components/FilterToolbar.js";
import { StatCard } from "./overview/components/StatCard.js";
import { CsvImportModal } from "../components/CsvImportModal.js";
import { AiSpreadsheetImportModal } from "../components/spreadsheet-import/AiSpreadsheetImportModal.js";
import { SectionErrorBoundary } from "../components/PageErrorBoundary.js";
import { useCatalogPage, totalStock } from "./catalog/useCatalogPage.js";
import { catalogBusinessMode } from "./product-detail/utils/catalog-business-mode.js";

export interface CatalogPageProps {
  apiBaseUrl: string;
  me: MerchantProfile | null;
  onCreate?: () => void;
  onEdit?: (productId: string) => void;
}

const PRODUCT_TYPE_LABELS: Record<string, string> = {
  simple: "Simples",
  physical: "Simples",
  variable: "Variável",
  digital: "Digital",
  service: "Serviço",
  food: "Alimentação",
};

export function formatPrice(cents: number, currency: string): string {
  const value = (cents ?? 0) / 100;
  try {
    return new Intl.NumberFormat("pt-BR", { style: "currency", currency }).format(value);
  } catch {
    return `${value.toFixed(2)} ${currency}`;
  }
}

export function variantPrice(product: Product): { price: number; currency: string } {
  const first = product.variants?.[0];
  if (!first) return { price: 0, currency: "BRL" };
  return { price: first.basePriceInCents, currency: first.currency };
}

export { totalStock } from "./catalog/useCatalogPage.js";

export function CatalogPage(props: CatalogPageProps) {
  const vm = useCatalogPage({ me: props.me });
  const businessMode = catalogBusinessMode(props.me);
  const services = businessMode === "services";
  const createLabel = services ? "Cadastrar serviço" : "Novo produto";

  if (!props.me) {
    return (
      <>
        <PageHeader title="Produtos" description="Login necessário" />
      </>
    );
  }

  const hasFilters = !!vm.search.trim() || !!vm.categoryFilter || vm.statusFilter !== "all";
  const clearFilters = () => { vm.setSearch(""); vm.setCategoryFilter(""); vm.setStatusFilter("all"); vm.setPage(1); };

  return (
    <div>
      <PageHeader title={services ? "Serviços" : "Produtos"} description={services ? "Organize os serviços, preços e disponibilidade da sua empresa." : "Organize os produtos, preços e disponibilidade da sua loja."} actions={<>
<div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          {vm.aiImportEnabled ? (
            <Button variant="outline" size="sm" onClick={() => vm.setShowCsvModal(true)}>
              <Sparkles size={14} /> Importar planilha (IA)
            </Button>
          ) : (
            <Button variant="outline" size="sm" onClick={() => vm.setShowCsvModal(true)}>
              <Upload size={14} /> Importar CSV
            </Button>
          )}
          <Button variant="primary" size="sm" arrow disabled={!businessMode} onClick={() => props.onCreate?.()}>
            <Plus size={14} /> {createLabel}
          </Button>
        </div>
</>} />
      {!businessMode && <p role="alert">Confirme a modalidade da empresa em Dados da empresa para cadastrar itens.</p>}

      {vm.pageError || vm.error ? (
        <div role="alert" style={{ padding: "12px 16px", borderRadius: 8, background: "var(--color-error-bg)", border: "1px solid var(--color-error)", font: "13px var(--font-sans)", color: "var(--color-error)", marginBottom: 16 }}>
          {vm.pageError ?? vm.error}
          {vm.error && <Button size="sm" variant="outline" onClick={() => void vm.reload()}>Tentar novamente</Button>}
        </div>
      ) : null}

      {vm.importNotice ? <div role="status" style={{ padding: "12px 16px", borderRadius: 8, background: "var(--color-surface)", border: "1px solid var(--color-border)", font: "13px var(--font-sans)", color: "var(--color-text)", marginBottom: 16 }}>{vm.importNotice}</div> : null}

      <div className="catalog-summary">
        <StatCard label={services ? "Serviços" : "Produtos"} value={vm.totals.total} icon={<Package size={16} />} />
        <StatCard label="Em estoque" value={vm.totals.inStock} icon={<ShoppingBag size={16} />} accent="var(--color-success)" />
        <StatCard label="Inativos" value={vm.totals.inactive} icon={<Pause size={16} />} accent="var(--color-text-faint)" />
      </div>

      <SectionErrorBoundary sectionName="Tabela do Catálogo">
      <div className="ui-table-container">
        <FilterToolbar
          tabs={[
            { key: "all", label: "Todos", icon: <ListFilter size={16} /> },
            { key: "active", label: "Ativos", icon: <CircleCheck size={16} /> },
            { key: "inactive", label: "Inativos", icon: <CircleOff size={16} /> },
          ]}
          activeTab={vm.statusFilter}
          onTabChange={(k) => vm.setStatusFilter(k as "all" | "active" | "inactive")}
          search={vm.search}
          onSearchChange={vm.setSearch}
          searchPlaceholder="Buscar por nome..."
          extra={
            vm.categories.length > 0 ? (
              <FilterSelect
                value={vm.categoryFilter}
                onChange={vm.setCategoryFilter}
                options={vm.categories.map((c) => ({ value: c.id, label: c.name }))}
                placeholder="Todas categorias"
              />
            ) : undefined
          }
        />

        <DataPanel
          title={services ? "Lista de serviços" : "Lista de produtos"}
          page={vm.page}
          pageSize={vm.pageSize} onPageSizeChange={vm.setPageSize}
          total={vm.total}
          onPageChange={vm.setPage}
          isEmpty={vm.filteredItems.length === 0 && !vm.loading}
          empty={{ icon: ShoppingBag, title: hasFilters ? (services ? "Nenhum serviço encontrado" : "Nenhum produto encontrado") : (services ? "Cadastre seu primeiro serviço" : "Cadastre seu primeiro produto"), description: hasFilters ? "Nenhum item corresponde à busca e aos filtros selecionados." : "Adicione nome, preço e disponibilidade para começar a vender.", action: hasFilters ? <Button variant="outline" size="sm" onClick={clearFilters}>Limpar filtros</Button> : <Button variant="primary" size="sm" disabled={!businessMode} onClick={() => props.onCreate?.()}><Plus size={14} /> {createLabel}</Button> }}
        >
          {vm.loading ? (
            <div style={{ padding: "40px 22px", textAlign: "center", color: "var(--color-text-faint)", font: "13px var(--font-sans)" }}>Carregando produtos...</div>
          ) : (
            <ScrollableListing label={services ? "Serviços" : "Produtos"}>
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr>
                  {["Produto", "Tipo", "Preço", "Estoque", "Status", "Ações"].map((c) => (
                    <th key={c} style={{ textAlign: "left", padding: "10px 22px", font: "600 10.5px var(--font-mono)", letterSpacing: "0.05em", color: "var(--color-text-faint)", borderBottom: "1px solid var(--color-border)" }}>{c}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {vm.filteredItems.map((p) => {
                  const stock = totalStock(p);
                  const { price, currency } = variantPrice(p);
                  return (
                    <tr
                      key={p.id}
                      onClick={() => props.onEdit?.(p.id)}
                      onMouseEnter={() => vm.setHoveredRow(p.id)}
                      onMouseLeave={() => vm.setHoveredRow(null)}
                      style={{ cursor: "pointer", background: vm.hoveredRow === p.id ? "var(--surface-1)" : "transparent", transition: "background 0.15s" }}
                    >
                      <td style={{ padding: "12px 22px", font: "13px var(--font-sans)", color: "var(--color-text)", borderBottom: "1px solid var(--color-border)" }}>{p.name}</td>
                      <td style={{ padding: "12px 22px", font: "11px var(--font-mono)", color: "var(--color-text-muted)", borderBottom: "1px solid var(--color-border)" }}>{PRODUCT_TYPE_LABELS[p.type ?? "simple"] || p.type || "—"}</td>
                      <td style={{ padding: "12px 22px", font: "13px var(--font-mono)", color: "var(--color-text-muted)", borderBottom: "1px solid var(--color-border)" }}>{formatPrice(price, currency)}</td>
                      <td style={{ padding: "12px 22px", font: "13px var(--font-mono)", color: stock > 0 ? "var(--color-success)" : "var(--color-error)", borderBottom: "1px solid var(--color-border)" }}>{stock}</td>
                      <td style={{ padding: "12px 22px", font: "12px var(--font-mono)", color: p.isActive ? "var(--color-success)" : "var(--color-text-faint)", borderBottom: "1px solid var(--color-border)" }}>{p.isActive ? "Ativo" : "Inativo"}</td>
                      <td style={{ padding: "12px 22px", borderBottom: "1px solid var(--color-border)", textAlign: "right" }}>
                        <div style={{ display: "inline-flex", gap: 6 }} onClick={(e) => e.stopPropagation()}>
                          <Button variant="outline" size="sm" onClick={() => props.onEdit?.(p.id)} aria-label={`Editar ${p.name}`}><Pencil size={14} /> Editar</Button>
                          <RowActionMenu label={`Mais ações para ${p.name}`} actions={[
                            { label: p.isActive ? "Pausar produto" : "Ativar produto", icon: p.isActive ? <Pause size={16} /> : <Play size={16} />, disabled: vm.togglingId === p.id, onSelect: () => { void vm.toggleActive(p); } },
                            { label: "Remover produto", icon: <Trash2 size={16} />, danger: true, disabled: vm.deletingId === p.id, onSelect: () => { vm.confirmDelete(p); } },
                          ]} />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </ScrollableListing>
          )}
        </DataPanel>
      </div>
      </SectionErrorBoundary>

      {vm.aiImportEnabled ? (
        <AiSpreadsheetImportModal
          isOpen={vm.showCsvModal}
          onClose={() => vm.setShowCsvModal(false)}
          merchantId={props.me.id}
          onImportStarted={vm.onImportStarted}
        />
      ) : (
        <CsvImportModal
          isOpen={vm.showCsvModal}
          onClose={() => vm.setShowCsvModal(false)}
          onImport={vm.handleCsvImport}
        />
      )}

      <ConfirmDialog
        open={!!vm.deleteTarget}
        title={`Remover "${vm.deleteTarget?.name ?? ""}"?`}
        description="Esta ação não pode ser desfeita. O produto será removido permanentemente do catálogo."
        confirmLabel="Remover produto"
        cancelLabel="Cancelar"
        variant="danger"
        onConfirm={vm.executeDelete}
        onCancel={vm.cancelDelete}
      />
    </div>
  );
}
