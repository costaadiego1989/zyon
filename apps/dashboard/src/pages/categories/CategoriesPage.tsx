import { CheckCircle, CircleCheck, FolderTree, Layers, ListFilter, PauseCircle, Plus } from "lucide-react";
import { PageHeader } from "../../components/PageHeader.js";
import React, { useEffect, useMemo, useState } from "react";

import type { MerchantProfile } from "../../api-client.js";
import { getDescendantIds, useCategoriesPage } from "./useCategoriesPage.js";
import { CategoryTree } from "./components/CategoryTree.js";
import { CategoryForm } from "./components/CategoryForm.js";
import { StatCard } from "../overview/components/StatCard.js";
import { DataPanel } from "../../components/DataPanel.js";
import { FilterToolbar } from "../../components/FilterToolbar.js";
import { Modal } from "../../components/Modal.js";
import { FormSelect } from "../../components/FormField.js";
import { EmptyState } from "../../components/EmptyState.js";
import "./categories.css";
import type { CreateCategoryInput, UpdateCategoryInput } from "../../api/endpoints/catalog.js";
import { Button } from "../../components/Button.js";


export interface CategoriesPageProps {
  apiBaseUrl: string;
  me: MerchantProfile | null;
}

export function CategoriesPage(props: CategoriesPageProps) {
  const [search, setSearch] = useState("");
  const [activeOnly, setActiveOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  const vm = useCategoriesPage({ merchantId: props.me?.id ?? "" });
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [destination, setDestination] = useState("");
  const source = vm.categories.find(c => c.id === confirmDeleteId);
  const childCount = vm.categories.filter(c => c.parent_id === confirmDeleteId).length;
  const transfer = Boolean(source && (source.product_count || childCount));
  const destinations = useMemo(() => {
    if (!confirmDeleteId) return [];
    const descendants = getDescendantIds(vm.categories, confirmDeleteId);
    return vm.categories.filter(c => c.id !== confirmDeleteId && !descendants.has(c.id))
      .map(c => ({ label: c.name, value: c.id }));
  }, [vm.categories, confirmDeleteId]);
  function closeDelete() {
    if (!vm.mutating) { setConfirmDeleteId(null); setDestination(""); }
  }

  const filteredTree = useMemo(() => {
    if (!search && !activeOnly) return vm.tree;

    function matches(name: string) {
      return name.toLowerCase().includes(search.toLowerCase());
    }

    function filterNodes(nodes: typeof vm.tree): typeof vm.tree {
      const result: typeof vm.tree = [];
      for (const node of nodes) {
        const childMatches = filterNodes(node.children);
        const selfMatch = matches(node.name) && (!activeOnly || node.is_active);
        if (selfMatch || childMatches.length > 0) {
          result.push({ ...node, children: childMatches });
        }
      }
      return result;
    }

    return filterNodes(vm.tree);
  }, [vm.tree, search, activeOnly]);

  const totals = useMemo(() => {
    const total = vm.categories.length;
    const active = vm.categories.filter((c) => c.is_active).length;
    const paused = total - active;
    return { total, active, paused };
  }, [vm.categories]);

  // Paginate root nodes (children follow parent)
  const paginatedTree = useMemo(() => {
    const validPage = Math.min(page, Math.max(1, Math.ceil(filteredTree.length / pageSize)));
    const start = (validPage - 1) * pageSize;
    return filteredTree.slice(start, start + pageSize);
  }, [filteredTree, page, pageSize]);

  // Reset page on filter change
  useEffect(() => { setPage(1); }, [search, activeOnly]);

  useEffect(() => { setPage(current => Math.min(current, Math.max(1, Math.ceil(filteredTree.length / pageSize)))); }, [filteredTree.length, pageSize]);
  const filtered = Boolean(search || activeOnly);
  if (!props.me) return <PageHeader title="Categorias" description="Faça login para organizar seu catálogo." />;
  return (
    <div className="page-container categories-page">
      {source && <Modal isOpen title="Excluir categoria" presentation="center" size="sm" onClose={closeDelete}
        footer={<>
          <Button variant="outline" disabled={vm.mutating} onClick={closeDelete}>Cancelar</Button>
          <Button variant="danger" loading={vm.mutating}
            disabled={vm.mutating || (transfer && !destination)}
            onClick={async () => { await vm.deleteCategory(source, destination); closeDelete(); }}>
            {transfer ? "Transferir e excluir" : "Excluir"}
          </Button>
        </>}>
        <p>Excluir <strong>{source.name}</strong>?</p>
        <p>Produtos vinculados: {source.product_count}. Subcategorias diretas: {childCount}.</p>
        {transfer && (destinations.length ? <FormSelect label="Categoria de destino" value={destination}
          onChange={setDestination} disabled={vm.mutating}
          options={[{ label: "Selecione uma categoria", value: "" }, ...destinations]}
          hint="Os produtos e as subcategorias serão transferidos. A organização das subcategorias será mantida." />
          : <p role="status">Crie outra categoria fora deste grupo para receber os vínculos antes de excluir.</p>)}
      </Modal>}
      <PageHeader title="Categorias" description="Organize os produtos da sua loja em categorias" actions={<>
<Button variant="primary" size="sm" arrow disabled={vm.loading || !!vm.error || vm.mutating} onClick={() => vm.startCreate()}>
          <Plus size={14} /> Nova categoria
        </Button>
</>} />

      {!vm.loading && !vm.error && <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 12, marginBottom: 20 }}>
        <StatCard
          label="Categorias"
          value={totals.total}
          icon={<Layers size={16} />}
        />
        <StatCard
          label="Ativas"
          value={totals.active}
          icon={<CheckCircle size={16} />}
          accent="var(--color-success)"
        />
        <StatCard
          label="Pausadas"
          value={totals.paused}
          icon={<PauseCircle size={16} />}
          accent="var(--color-text-faint)"
        />
      </div>}

      {vm.actionError && !confirmDeleteId && <p role="alert" className="form-field-error">{vm.actionError}</p>}
      {vm.error ? <EmptyState title="Categorias indisponíveis" description={vm.error} action={<Button variant="outline" onClick={vm.fetchCategories}>Tentar novamente</Button>} /> : <div className="categories-list">
        {/* Filters bar */}
        <FilterToolbar
          tabs={[
            { key: "all", label: "Todas", icon: <ListFilter size={16} /> },
            { key: "active", label: "Ativas", icon: <CircleCheck size={16} /> },
          ]}
          activeTab={activeOnly ? "active" : "all"}
          onTabChange={(k) => setActiveOnly(k === "active")}
          search={search}
          onSearchChange={setSearch}
          searchPlaceholder="Buscar por nome..."
        />

        <DataPanel
          title="Categorias raiz e suas subcategorias"
          page={page}
          pageSize={pageSize}
          onPageSizeChange={size => { setPageSize(size); setPage(1); }}
          total={filteredTree.length}
          trailing={<span className="field-hint">Paginação por categorias raiz; subcategorias acompanham o grupo.</span>}
          onPageChange={setPage}
          isEmpty={filteredTree.length === 0 && !vm.loading}
          empty={{ icon: FolderTree, title: filtered ? "Nenhuma categoria com estes filtros" : "Organize seu catálogo em categorias", description: filtered ? "Tente outro nome ou remova os filtros." : "Crie grupos como Roupas ou Acessórios e, se precisar, organize subcategorias dentro deles.", action: filtered ? <Button variant="outline" onClick={() => { setSearch(""); setActiveOnly(false); }}>Limpar filtros</Button> : <Button onClick={() => vm.startCreate()}>Nova categoria</Button> }}
        >
          {vm.loading ? (
            <div style={{ padding: "40px 22px", textAlign: "center", color: "var(--color-text-faint)", font: "13px var(--font-sans)" }}>Carregando categorias...</div>
          ) : (
            <CategoryTree
              tree={paginatedTree}
              disabled={vm.mutating}
              onEdit={vm.startEdit}
              onDelete={(id) => { vm.clearActionError(); setConfirmDeleteId(id); }}
              onToggleActive={vm.toggleActive}
              onAddChild={(parentId) => vm.startCreate(parentId)}
              onReparent={vm.reparentCategory}
            />
          )}
        </DataPanel>
      </div>}

      {vm.showForm ? (
        <CategoryForm
          allowDraft
          mode={vm.formMode}
          category={vm.editingCategory}
          parentOptions={vm.parentOptions}
          defaultParentId={vm.parentIdForCreate}
          saving={vm.saving}
          saveError={vm.formError}
          onSave={(data) => {
            if (vm.formMode === "edit" && vm.editingCategory) {
              void vm.updateCategory(vm.editingCategory.id, data as UpdateCategoryInput);
            } else {
              void vm.createCategory(data as CreateCategoryInput);
            }
          }}
          onCancel={vm.cancelForm}
        />
      ) : null}
    </div>
  );
}
