import React, { useId } from "react";
import { Package, Download, Utensils, Plus, Trash2 } from "lucide-react";
import { PrefixInput } from "../../../components/PrefixInput.js";
import { ToggleSwitch } from "../../../components/ToggleSwitch.js";
import { CategoryCombobox } from "./CategoryCombobox.js";
import type { ProductMetadata } from "../ProductDetailPage.js";
import type { FoodOptionGroupDraft } from "../hooks/useProductForm.js";
import { MAX_OPTION_GROUPS, MAX_ITEMS_PER_GROUP, emptyFoodOptionGroup, emptyFoodOptionItem } from "../hooks/useProductForm.js";
import { maximumFoodOptionPrice } from "../utils/food-options-validation.js";
import { ServiceScheduleEditor } from "./ServiceScheduleEditor.js";
import { ServiceDurationFields } from "./ServiceDurationFields.js";
import { PRODUCT_TYPE_NAMES, productTypeMatchesBusinessMode, type CatalogBusinessMode } from "../utils/catalog-business-mode.js";

export interface ProductFormProps {
  businessMode: CatalogBusinessMode | null;
  name: string;
  onNameChange: (v: string) => void;
  description: string;
  onDescriptionChange: (v: string) => void;
  productType: "physical" | "digital" | "service" | "food";
  onProductTypeChange: (v: "physical" | "digital" | "service" | "food") => void;
  metadata: ProductMetadata;
  onMetadataChange: (v: ProductMetadata) => void;
  categoryId: string;
  onCategoryIdChange: (v: string) => void;
  isActive: boolean;
  onIsActiveChange: (v: boolean) => void;
  isEditing: boolean;
  categories: Array<{ id: string; name: string }>;
  onCreateCategory: (name: string) => Promise<{ id: string; name: string }>;
  generatingDesc: boolean;
  onGenerateDescription: () => void;
  onFieldBlur?: (field: string) => void;
  formErrors: Record<string, string>;
  optionGroups: FoodOptionGroupDraft[];
  onOptionGroupsChange: (v: FoodOptionGroupDraft[]) => void;
}

function formatCents(cents: number): string {
  return (cents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function ProductForm(props: ProductFormProps) {
  const descriptionId = useId();
  const nameErrorId = useId();
  const foodErrorId = useId();
  const activeId = useId();
  const {
    businessMode,
    name,
    onNameChange,
    description,
    onDescriptionChange,
    productType,
    onProductTypeChange,
    metadata,
    onMetadataChange,
    categoryId,
    onCategoryIdChange,
    isActive,
    onIsActiveChange,
    isEditing,
    categories,
    onCreateCategory,
    generatingDesc,
    onGenerateDescription,
    onFieldBlur,
    formErrors,
    optionGroups,
    onOptionGroupsChange,
  } = props;
  const historicalTypeConflict = isEditing && businessMode !== null && !productTypeMatchesBusinessMode(productType, businessMode);

  return (
    <>
      {businessMode === null && <p role="alert">Confirme a modalidade da empresa em Dados da empresa para cadastrar itens.</p>}
      {historicalTypeConflict && <p role="status">Tipo atual: {PRODUCT_TYPE_NAMES[productType] ?? productType}. Este item foi preservado e não pode ser convertido para a modalidade atual da empresa.</p>}
      {/* PRODUCT TYPE SELECTOR */}
      {businessMode === "products" && !historicalTypeConflict && <section style={{ background: "var(--surface-2)", border: "1px solid var(--color-border)", borderRadius: 14, padding: "20px 22px" }}>
        <h3 style={{ font: "600 12px var(--font-mono)", color: "var(--color-text-faint)", letterSpacing: "0.05em", marginBottom: 14 }}>Tipo de produto</h3>
        <div className="product-detail__types">
          {(["physical", "digital", "food"] as const).map((type) => (
            <button
              key={type}
              aria-pressed={productType === type}
              type="button"
              onClick={() => onProductTypeChange(type)}
              style={{
                padding: "14px 16px",
                borderRadius: 10,
                border: `2px solid ${productType === type ? "var(--color-brand-hover)" : "var(--color-border)"}`,
                background: productType === type ? "var(--color-brand-subtle)" : "var(--surface-1)",
                color: productType === type ? "var(--color-brand-hover)" : "var(--color-text)",
                cursor: "pointer",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 6,
                transition: "all 0.15s",
                textAlign: "center",
              }}
            >
              {type === "physical" && <Package size={18} />}
              {type === "digital" && <Download size={18} />}
              {type === "food" && <Utensils size={18} />}
              <span style={{ font: "600 11px var(--font-sans)" }}>
                {type === "physical" && "Físico"}
                {type === "digital" && "Digital"}
                {type === "food" && "Alimentação"}
              </span>
            </button>
          ))}
        </div>
      </section>}

      {/* Informações básicas */}
      <section style={{ background: "var(--surface-2)", border: "1px solid var(--color-border)", borderRadius: 14, padding: "20px 22px" }}>
        <h3 style={{ font: "600 12px var(--font-mono)", color: "var(--color-text-faint)", letterSpacing: "0.05em", marginBottom: 14 }}>Informações básicas</h3>
        <label style={{ display: "block", marginBottom: 12 }}>
          <span style={{ font: "600 12px var(--font-sans)", color: "var(--color-text)", display: "block", marginBottom: 4 }}>Nome *</span>
          <input
            value={name}
            onBlur={() => onFieldBlur?.("name")}
            aria-invalid={Boolean(formErrors.name)} aria-describedby={formErrors.name ? nameErrorId : undefined}
            onChange={(e) => onNameChange(e.target.value)}
            placeholder={productType === "service" ? "Ex: Consulta inicial" : "Ex: Camiseta preta M"}
            style={{ width: "100%", padding: "8px 12px", borderRadius: 8, border: `1px solid ${formErrors["name"] ? "var(--color-error)" : "var(--color-border)"}`, font: "13px var(--font-sans)", color: "var(--color-text)", outline: "none", background: "var(--surface-1)" }}
          />
          {formErrors["name"] ? (
            <span id={nameErrorId} role="alert" style={{ font: "11px var(--font-sans)", color: "var(--color-error)", marginTop: 4, display: "block" }}>{formErrors["name"]}</span>
          ) : null}
        </label>
        <div style={{ marginBottom: 12 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 4 }}>
            <label htmlFor={descriptionId} style={{ font: "600 12px var(--font-sans)", color: "var(--color-text)" }}>Descrição</label>
            <button
              type="button"
              disabled={generatingDesc || !name.trim()}
              onClick={onGenerateDescription}
              style={{ display: "inline-flex", alignItems: "center", gap: 5, padding: "5px 12px", borderRadius: 6, border: generatingDesc ? "1px solid var(--color-brand-hover)" : "1px solid var(--color-brand-ring)", background: generatingDesc ? "var(--color-brand-hover)" : "var(--color-brand-subtle)", color: generatingDesc ? "#fff" : "var(--color-brand-hover)", font: "600 11px var(--font-sans)", cursor: generatingDesc ? "not-allowed" : "pointer" }}
            >
              {generatingDesc ? (
                <>
                  <div style={{ width: 10, height: 10, border: "1.5px solid #fff", borderTopColor: "transparent", borderRadius: "50%", animation: "spin 0.7s linear infinite", flex: "none" }} />
                  Gerando...
                </>
              ) : (
                <>✦ Gerar com IA</>
              )}
            </button>
          </div>
          <textarea id={descriptionId}
            value={description}
            onChange={(e) => onDescriptionChange(e.target.value)}
            rows={4}
            placeholder={name.trim() ? "Descreva o produto ou clique em 'Gerar com IA'..." : "Preencha o nome do produto primeiro para gerar com IA"}
            style={{ width: "100%", padding: "8px 12px", borderRadius: 8, border: "1px solid var(--color-border)", font: "13px var(--font-sans)", color: "var(--color-text)", outline: "none", background: "var(--surface-1)", resize: "vertical" }}
          />
        </div>
        <div style={{ marginBottom: 12 }}>
          <span style={{ font: "600 12px var(--font-sans)", color: "var(--color-text)", display: "block", marginBottom: 4 }}>Categoria</span>
          <CategoryCombobox categoryId={categoryId} onCategoryIdChange={onCategoryIdChange} categories={categories} onCreateCategory={onCreateCategory} />
        </div>
        {isEditing && (
          <div className="product-detail__switch-row">
            <ToggleSwitch id={activeId} checked={isActive} onChange={onIsActiveChange} />
            <label htmlFor={activeId} style={{ font: "600 12px var(--font-sans)", color: "var(--color-text)" }}>Ativo</label>
            <span style={{ font: "12px var(--font-sans)", color: "var(--color-text-faint)" }}>{isActive ? "Sim" : "Não"}</span>
          </div>
        )}
      </section>

      {/* DIGITAL-ONLY FIELDS */}
      {productType === "digital" && (
        <section style={{ background: "var(--surface-2)", border: "1px solid var(--color-border)", borderRadius: 14, padding: "20px 22px" }}>
          <h3 style={{ font: "600 12px var(--font-mono)", color: "var(--color-text-faint)", letterSpacing: "0.05em", marginBottom: 14 }}>Informações do download</h3>
          <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 12 }}>
            <Field label="URL de Download" value={metadata.downloadUrl ?? ""} onChange={(val) => onMetadataChange({ ...metadata, downloadUrl: val })} placeholder="https://example.com/download/arquivo" />
            {formErrors.downloadUrl && <span role="alert" style={{ color: "var(--color-error)", fontSize: 12 }}>{formErrors.downloadUrl}</span>}
            <Field label="Tamanho do arquivo" value={metadata.fileSize ?? ""} onChange={(val) => onMetadataChange({ ...metadata, fileSize: val })} placeholder="Ex: 15.5 MB, 320 KB" />
            <Field label="Formato" value={metadata.fileFormat ?? ""} onChange={(val) => onMetadataChange({ ...metadata, fileFormat: val })} placeholder="Ex: PDF, ZIP, MP3" />
          </div>
        </section>
      )}

      {/* SERVICE-ONLY FIELDS */}
      {productType === "service" && (
        <section style={{ background: "var(--surface-2)", border: "1px solid var(--color-border)", borderRadius: 14, padding: "20px 22px" }}>
          <h3 style={{ font: "600 12px var(--font-mono)", color: "var(--color-text-faint)", letterSpacing: "0.05em", marginBottom: 14 }}>Agendamento do serviço</h3>
          <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 14 }}>
            <label style={{ display: "block" }}>
              <span style={{ font: "600 11px var(--font-sans)", color: "var(--color-text)", display: "block", marginBottom: 4 }}>Modalidade *</span>
              <select
                value={metadata.serviceType ?? ""}
                onChange={(e) => onMetadataChange({ ...metadata, serviceType: e.target.value as "presencial" | "remoto" })}
                style={{ width: "100%", padding: "7px 10px", borderRadius: 7, border: "1px solid var(--color-border)", font: "12.5px var(--font-sans)", color: "var(--color-text)", outline: "none", background: "var(--surface-2)", cursor: "pointer" }}
              >
                <option value="">Selecione</option>
                <option value="presencial">Presencial</option>
                <option value="remoto">Remoto</option>
              </select>
            </label>
            {businessMode === "services" ? <ServiceDurationFields metadata={metadata} error={formErrors.serviceSchedule} onChange={onMetadataChange} /> : (
            <ServiceScheduleEditor value={metadata.serviceSchedule} error={formErrors.serviceSchedule} onChange={(serviceSchedule) => {
              const next = { ...metadata };
              if (serviceSchedule === undefined) delete next.serviceSchedule;
              else next.serviceSchedule = serviceSchedule;
              onMetadataChange(next);
            }} />
            )}
            <p style={{ fontSize: 12, color: "var(--color-text-muted)", margin: 0 }}>{businessMode === "services" ? "Período da oferta (opcional). A disponibilidade é gerenciada por profissional no Atendimento." : "Período da oferta (opcional). Os horários escolhidos pelo comprador são configurados acima."}</p>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 12 }}>
              <DateTimeField label="Data Inicial" type="date" value={metadata.startDate ?? ""} onChange={(val) => onMetadataChange({ ...metadata, startDate: val })} />
              <DateTimeField label="Hora Inicial" type="time" value={metadata.startTime ?? ""} onChange={(val) => onMetadataChange({ ...metadata, startTime: val })} />
              <DateTimeField label="Data Final" type="date" value={metadata.endDate ?? ""} onChange={(val) => onMetadataChange({ ...metadata, endDate: val })} />
              <DateTimeField label="Hora Final" type="time" value={metadata.endTime ?? ""} onChange={(val) => onMetadataChange({ ...metadata, endTime: val })} />
            </div>
            {formErrors.serviceInterval && <span role="alert" style={{ color: "var(--color-error)", fontSize: 12 }}>{formErrors.serviceInterval}</span>}
            {metadata.serviceType === "remoto" && (
              <label style={{ display: "block" }}>
                <span style={{ font: "600 11px var(--font-sans)", color: "var(--color-text)", display: "block", marginBottom: 4 }}>Link da reunião</span>
                <input
                  value={metadata.remoteLink ?? ""}
                  onChange={(e) => onMetadataChange({ ...metadata, remoteLink: e.target.value })}
                  placeholder="https://zoom.us/j/... ou https://meet.google.com/..."
                  style={{ width: "100%", padding: "7px 10px", borderRadius: 7, border: "1px solid var(--color-border)", font: "12.5px var(--font-mono)", color: "var(--color-text)", outline: "none", background: "var(--surface-2)" }}
                />
                <span style={{ font: "10px var(--font-sans)", color: "var(--color-text-faint)", marginTop: 6, display: "flex", gap: 8, alignItems: "center" }}>
                  <a href="https://meet.google.com" target="_blank" rel="noopener noreferrer" style={{ color: "var(--color-brand-hover)", textDecoration: "none" }}>Google Meet</a>
                  <span style={{ color: "var(--color-border)" }}>|</span>
                  <a href="https://zoom.us" target="_blank" rel="noopener noreferrer" style={{ color: "var(--color-brand-hover)", textDecoration: "none" }}>Zoom</a>
                  <span style={{ color: "var(--color-border)" }}>|</span>
                  <span>Em breve: integração automática</span>
                </span>
              </label>
            )}
            <label style={{ display: "block" }}>
              <span style={{ font: "600 11px var(--font-sans)", color: "var(--color-text)", display: "block", marginBottom: 4 }}>Observações</span>
              <textarea
                value={metadata.notes ?? ""}
                onChange={(e) => onMetadataChange({ ...metadata, notes: e.target.value })}
                rows={3}
                placeholder="Ex: Trazer documento XYZ, Material disponível em PDF..."
                style={{ width: "100%", padding: "7px 10px", borderRadius: 7, border: "1px solid var(--color-border)", font: "12.5px var(--font-mono)", color: "var(--color-text)", outline: "none", background: "var(--surface-2)", resize: "vertical" }}
              />
            </label>
          </div>
        </section>
      )}

      {/* FOOD-ONLY FIELDS */}
      {productType === "food" && (
        <section style={{ background: "var(--surface-2)", border: "1px solid var(--color-border)", borderRadius: 14, padding: "20px 22px" }}>
          <h3 style={{ font: "600 12px var(--font-mono)", color: "var(--color-text-faint)", letterSpacing: "0.05em", marginBottom: 14 }}>Variações do produto</h3>
          <p style={{ font: "12px var(--font-sans)", color: "var(--color-text-muted)", marginBottom: 14 }}>
            Crie categorias de variações (ex: Bordas, Recheio). Cada categoria tem itens com acréscimo opcional. Limite: {MAX_OPTION_GROUPS} categorias, {MAX_ITEMS_PER_GROUP} itens por categoria.
          </p>
          {formErrors.optionGroups && <p id={foodErrorId} role="alert" style={{ color: "var(--color-error)", fontSize: 12 }}>{formErrors.optionGroups}</p>}

          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {optionGroups.map((group, gIdx) => (
              <div key={group.id} style={{ border: "1px solid var(--color-border)", borderRadius: 10, padding: 14, background: "var(--surface-1)" }}>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "end", marginBottom: 10 }}>
                  <label style={{ display: "block", flex: "2 1 180px", minWidth: 0 }}>
                    <span style={{ font: "600 11px var(--font-sans)", color: "var(--color-text)", display: "block", marginBottom: 4 }}>Nome da categoria *</span>
                    <input
                      value={group.name}
                      onChange={(e) => {
                        const next = [...optionGroups];
                        next[gIdx] = { ...group, name: e.target.value };
                        onOptionGroupsChange(next);
                      }}
                      placeholder="Ex: Bordas, Recheio, Massa"
                      style={{ width: "100%", padding: "7px 10px", borderRadius: 7, border: "1px solid var(--color-border)", font: "12.5px var(--font-mono)", color: "var(--color-text)", outline: "none", background: "var(--surface-2)" }}
                    />
                  </label>
                  <label style={{ display: "block", flex: "1 1 130px", minWidth: 0 }}>
                    <span style={{ font: "600 11px var(--font-sans)", color: "var(--color-text)", display: "block", marginBottom: 4 }}>Seleção</span>
                    <select
                      aria-label={`Seleção em ${group.name || `categoria ${gIdx + 1}`}`}
                      value={group.selectionType}
                      onChange={(e) => {
                        const next = [...optionGroups];
                        next[gIdx] = { ...group, selectionType: e.target.value as "single" | "multiple",
                          minSelections: undefined, maxSelections: undefined };
                        onOptionGroupsChange(next);
                      }}
                      style={{ width: "100%", padding: "7px 10px", borderRadius: 7, border: "1px solid var(--color-border)", font: "12.5px var(--font-sans)", color: "var(--color-text)", outline: "none", background: "var(--surface-2)", cursor: "pointer" }}
                    >
                      <option value="single">Única</option>
                      <option value="multiple">Múltipla</option>
                    </select>
                  </label>
                  <div className="product-detail__switch-row">
                    <ToggleSwitch
                      id={`${foodErrorId}-required-${gIdx}`}
                      checked={group.required || (group.minSelections ?? 0) > 0}
                      onChange={(checked) => {
                        const next = [...optionGroups];
                        next[gIdx] = { ...group, required: checked, minSelections: checked ? Math.max(1, group.minSelections ?? 1) : 0 };
                        onOptionGroupsChange(next);
                      }}
                    />
                    <label htmlFor={`${foodErrorId}-required-${gIdx}`} style={{ font: "12px var(--font-sans)", color: "var(--color-text)" }}>Obrigatório {group.name ? `em ${group.name}` : `na categoria ${gIdx + 1}`}</label>
                  </div>
                  <button
                    type="button"
                    aria-label={`Remover categoria ${group.name || gIdx + 1}`}
                    onClick={() => onOptionGroupsChange(optionGroups.filter((_, i) => i !== gIdx))}
                    style={{ padding: "6px 8px", borderRadius: 6, border: "1px solid var(--color-error)", background: "var(--color-error-bg)", color: "var(--color-error)", cursor: "pointer", display: "inline-flex", alignItems: "center" }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>

                {group.selectionType === "multiple" && <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginBottom: 12 }}>
                  <label style={{ flex: "1 1 140px", fontSize: 12 }}>Mínimo de escolhas
                    <input type="number" min={0} max={group.items.length} step={1} value={group.minSelections ?? (group.required ? 1 : 0)}
                      aria-label={`Mínimo de escolhas em ${group.name || `categoria ${gIdx + 1}`}`} aria-invalid={Boolean(formErrors.optionGroups)} aria-describedby={formErrors.optionGroups ? foodErrorId : undefined}
                      onChange={(e) => { const value = e.target.value === "" ? undefined : Number(e.target.value); const next = [...optionGroups];
                        next[gIdx] = { ...group, minSelections: value, required: value !== undefined && value > 0 }; onOptionGroupsChange(next); }}
                      style={{ display: "block", width: "100%", padding: "7px 10px", border: "1px solid var(--color-border)", borderRadius: 7, background: "var(--surface-2)", color: "var(--color-text)" }} />
                  </label>
                  <label style={{ flex: "1 1 140px", fontSize: 12 }}>Máximo de escolhas
                    <input type="number" min={1} max={group.items.length} step={1} value={group.maxSelections ?? ""} placeholder={String(group.items.length)}
                      aria-label={`Máximo de escolhas em ${group.name || `categoria ${gIdx + 1}`}`} aria-invalid={Boolean(formErrors.optionGroups)} aria-describedby={formErrors.optionGroups ? foodErrorId : undefined}
                      onChange={(e) => { const next = [...optionGroups]; next[gIdx] = { ...group, maxSelections: e.target.value === "" ? undefined : Number(e.target.value) }; onOptionGroupsChange(next); }}
                      style={{ display: "block", width: "100%", padding: "7px 10px", border: "1px solid var(--color-border)", borderRadius: 7, background: "var(--surface-2)", color: "var(--color-text)" }} />
                  </label>
                  <p style={{ flexBasis: "100%", margin: 0, fontSize: 12, color: "var(--color-text-muted)" }}>Sem máximo definido, o cliente pode escolher todos os itens da categoria.</p>
                </div>}

                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  {group.items.map((item, iIdx) => (
                    <div key={item.id} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 140px) auto", gap: 8, alignItems: "center" }}>
                      <input
                        value={item.name}
                        onChange={(e) => {
                          const next = [...optionGroups];
                          const items = [...group.items];
                          items[iIdx] = { ...item, name: e.target.value };
                          next[gIdx] = { ...group, items };
                          onOptionGroupsChange(next);
                        }}
                        placeholder="Ex: Calabresa, Mussarela"
                        style={{ width: "100%", padding: "6px 10px", borderRadius: 6, border: "1px solid var(--color-border)", font: "12.5px var(--font-mono)", color: "var(--color-text)", outline: "none", background: "var(--surface-2)" }}
                      />
                      <PrefixInput
                        prefix="R$"
                        inputMode="decimal"
                        value={!Number.isFinite(item.priceModifierInCents) || item.priceModifierInCents === 0 ? "" : formatCents(item.priceModifierInCents)}
                        onChange={(v) => {
                          const numeric = Number(v.replace(/[^\d,]/g, "").replace(",", ".")) || 0;
                          const cents = Math.round(numeric * 100);
                          const next = [...optionGroups];
                          const items = [...group.items];
                          items[iIdx] = { ...item, priceModifierInCents: Math.max(0, cents) };
                          next[gIdx] = { ...group, items };
                          onOptionGroupsChange(next);
                        }}
                        placeholder="0,00"
                      />
                      <button
                        type="button"
                        aria-label={`Remover item ${item.name || iIdx + 1}`}
                        disabled={group.items.length <= 1}
                        onClick={() => {
                          const next = [...optionGroups];
                          const items = group.items.filter((_, i) => i !== iIdx);
                          next[gIdx] = { ...group, items };
                          onOptionGroupsChange(next);
                        }}
                        style={{ padding: "6px 8px", borderRadius: 6, border: "1px solid var(--color-border)", background: "var(--surface-2)", color: group.items.length <= 1 ? "var(--color-text-faint)" : "var(--color-error)", cursor: group.items.length <= 1 ? "not-allowed" : "pointer", display: "inline-flex", alignItems: "center", opacity: group.items.length <= 1 ? 0.5 : 1 }}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                </div>

                <button
                  type="button"
                  disabled={group.items.length >= MAX_ITEMS_PER_GROUP}
                  onClick={() => {
                    const next = [...optionGroups];
                    next[gIdx] = { ...group, items: [...group.items, emptyFoodOptionItem()] };
                    onOptionGroupsChange(next);
                  }}
                  style={{ marginTop: 8, display: "inline-flex", alignItems: "center", gap: 4, padding: "5px 10px", borderRadius: 6, border: "1px solid var(--color-brand-ring)", background: "var(--color-brand-subtle)", color: "var(--color-brand-hover)", font: "600 11px var(--font-sans)", cursor: group.items.length >= MAX_ITEMS_PER_GROUP ? "not-allowed" : "pointer", opacity: group.items.length >= MAX_ITEMS_PER_GROUP ? 0.5 : 1 }}
                >
                  <Plus size={12} /> Adicionar item
                </button>
              </div>
            ))}

            <button
              type="button"
              disabled={optionGroups.length >= MAX_OPTION_GROUPS}
              onClick={() => onOptionGroupsChange([...optionGroups, emptyFoodOptionGroup()])}
              style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "8px 14px", borderRadius: 8, border: "1px solid var(--color-brand-ring)", background: "var(--color-brand-subtle)", color: "var(--color-brand-hover)", font: "600 12px var(--font-sans)", cursor: optionGroups.length >= MAX_OPTION_GROUPS ? "not-allowed" : "pointer", opacity: optionGroups.length >= MAX_OPTION_GROUPS ? 0.5 : 1, alignSelf: "flex-start" }}
            >
              <Plus size={14} /> Nova categoria ({optionGroups.length}/{MAX_OPTION_GROUPS})
            </button>

            {optionGroups.length > 0 && (
              <div style={{ padding: "12px 14px", borderRadius: 10, background: "var(--color-brand-subtle)", border: "1px solid var(--color-brand-ring)", marginTop: 4 }}>
                <div style={{ font: "600 11px var(--font-mono)", color: "var(--color-brand-hover)", letterSpacing: "0.05em", marginBottom: 6 }}>PRÉ-VISUALIZAÇÃO</div>
                <div style={{ font: "13px var(--font-sans)", color: "var(--color-text)" }}>
                  <strong>{name || "Produto"}</strong>
                  {optionGroups.map((g) => (
                    <div key={g.id} style={{ marginTop: 4, font: "12px var(--font-sans)", color: "var(--color-text-muted)" }}>
                      {g.name || "Categoria sem nome"}: {g.items.filter((it) => it.name.trim()).length === 0 ? <em style={{ color: "var(--color-text-faint)" }}>(vazio)</em> : g.items.filter((it) => it.name.trim()).map((it, idx, arr) => (
                        <span key={it.id}>
                          {it.name}{it.priceModifierInCents > 0 ? ` +R$ ${formatCents(it.priceModifierInCents)}` : ""}
                          {idx < arr.length - 1 ? ", " : ""}
                        </span>
                      ))}
                    </div>
                  ))}
                </div>
                <div style={{ marginTop: 8, font: "12px var(--font-mono)", color: "var(--color-brand-hover)" }}>
                  {maximumFoodOptionPrice(optionGroups) === null ? "Revise as opções para calcular o acréscimo máximo." : `Acréscimo máximo: +R$ ${formatCents(maximumFoodOptionPrice(optionGroups)!)}`}
                </div>
              </div>
            )}
          </div>
        </section>
      )}
    </>
  );
}

function Field(props: { label: string; value: string; onChange: (v: string) => void; error?: string; placeholder?: string }) {
  return (
    <label style={{ display: "block" }}>
      <span style={{ font: "600 11px var(--font-sans)", color: "var(--color-text)", display: "block", marginBottom: 4 }}>{props.label}</span>
      <input
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        placeholder={props.placeholder}
        style={{ width: "100%", padding: "7px 10px", borderRadius: 7, border: `1px solid ${props.error ? "var(--color-error)" : "var(--color-border)"}`, font: "12.5px var(--font-mono)", color: "var(--color-text)", outline: "none", background: "var(--surface-2)" }}
      />
      {props.error ? (
        <span style={{ font: "11px var(--font-sans)", color: "var(--color-error)", marginTop: 4, display: "block" }}>{props.error}</span>
      ) : null}
    </label>
  );
}

function DateTimeField(props: { label: string; type: "date" | "time"; value: string; onChange: (v: string) => void }) {
  return (
    <label style={{ display: "block" }}>
      <span style={{ font: "600 11px var(--font-sans)", color: "var(--color-text)", display: "block", marginBottom: 4 }}>{props.label}</span>
      <input
        type={props.type}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        style={{ width: "100%", padding: "7px 10px", borderRadius: 7, border: "1px solid var(--color-border)", font: "12.5px var(--font-mono)", color: "var(--color-text)", outline: "none", background: "var(--surface-2)" }}
      />
    </label>
  );
}
