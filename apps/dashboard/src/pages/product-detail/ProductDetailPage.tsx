import React, { useEffect, useLayoutEffect, useState } from "react";
import { ArrowLeft, Save } from "lucide-react";
import type { MerchantProfile } from "../../api-client.js";
import type { ConversationNavigation } from "../whatsapp-seller/useConversationNavigation.js";
import { ConfirmDialog } from "../../components/ConfirmDialog.js";
import { showToast } from "../../components/Toast.js";
import { Button } from "../../components/Button.js";
import { PageHeader } from "../../components/PageHeader.js";
import "./product-detail.css";
import { useProductDetailPage } from "./hooks/useProductDetailPage.js";
import { ProductForm } from "./components/ProductForm.js";
import { VariantManager } from "./components/VariantManager.js";
import { MediaUploader } from "./components/MediaUploader.js";
import { SeoSection } from "./components/SeoSection.js";
import { reaisToCents } from "../../utils/currency.js";
import { PromotionSection } from "./components/PromotionSection.js";
import { ServiceProfessionalLinks } from "./components/ServiceProfessionalLinks.js";
import { AdvancedLayoutTab } from "./components/AdvancedLayoutTab.js";
import { usePlanFeatures } from "../../hooks/api/usePlanFeatures.js";
import { SectionErrorBoundary } from "../../components/PageErrorBoundary.js";
import type { ServiceScheduleDraft } from "./utils/service-schedule-validation.js";
import { catalogBusinessMode } from "./utils/catalog-business-mode.js";

export type ProductType = "physical" | "digital" | "service" | "food";

export interface ProductMetadata {
  downloadUrl?: string;
  fileSize?: string;
  fileFormat?: string;
  serviceType?: "presencial" | "remoto";
  serviceSchedule?: ServiceScheduleDraft;
  startDate?: string;
  startTime?: string;
  endDate?: string;
  endTime?: string;
  remoteLink?: string;
  notes?: string;
}

export interface ProductDetailPageProps {
  apiBaseUrl: string;
  me: MerchantProfile | null;
  productId: string | null;
  registerNavigationGuard?: ConversationNavigation["register"];
  onBack?: () => void;
  onSaved?: () => void;
}

export { centsToReais, reaisToCents } from "../../utils/currency.js";
export { formatCurrencyInput } from "../../utils/currency.js";

export function ProductDetailPage(props: ProductDetailPageProps) {
  const mode = catalogBusinessMode(props.me);
  return <ProductDetailEditor key={`${props.me?.id ?? "anonymous"}:${mode ?? "unresolved"}:${props.productId ?? "new"}`} {...props} />;
}

function ProductDetailEditor(props: ProductDetailPageProps) {
  const page = useProductDetailPage({
    me: props.me,
    productId: props.productId,
    onSaved: () => {
      // The shell may navigate synchronously before React commits the clean form.
      props.registerNavigationGuard?.(null);
      props.onSaved?.();
    },
  });

  const variantSkus = React.useMemo(() => page.variantManager.variants.map(v => v.sku.trim()).filter(Boolean),
    [page.variantManager.variants]);
  const [pendingExit, setPendingExit] = useState<(() => void) | null>(null);
  const register = props.registerNavigationGuard;
  useLayoutEffect(() => {
    if (!page.dirty && !page.saving) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", beforeUnload);
    register?.(proceed => {
      if (!page.saving) setPendingExit(() => proceed);
      return true;
    });
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      register?.(null);
    };
  }, [page.dirty, page.saving, register]);

  const { hasFeature } = usePlanFeatures();
  const showAdvancedLayout = hasFeature("advancedProductLayout");
  const isService = page.form.productType === "service";

  // Save result → toast
  useEffect(() => {
    if (page.saveResult === "success") {
      if (page.postSaveNotice) {
        showToast(page.postSaveNotice.kind === "partial" ? "error" : "success", page.postSaveNotice.message);
        page.setPostSaveNotice(null);
      } else {
        showToast("success", isService ? (page.isEditing ? "Serviço atualizado" : "Serviço criado") : (page.isEditing ? "Produto atualizado" : "Produto criado"));
      }
      page.setSaveResult(null);
    } else if (page.saveResult === "error") {
      showToast("error", page.saveErrorMsg ?? "Erro ao salvar produto");
      page.setSaveResult(null);
    }
  }, [page.saveResult]); // eslint-disable-line react-hooks/exhaustive-deps

  // Load error → toast
  useEffect(() => {
    if (page.loadError) {
      showToast("error", page.loadError);
    }
  }, [page.loadError]);

  if (!props.me) {
    return (
      <header className="page-head">
        <div>
          <h1>Produto</h1>
          <p className="page-lead">Login necessário</p>
        </div>
      </header>
    );
  }

  return (
    <div className="page-container product-detail">
      {page.saveErrorMsg && <p role="alert" style={{ color: "var(--color-error)" }}>{page.saveErrorMsg}</p>}
      <ConfirmDialog open={!!pendingExit} title="Descartar alterações?"
        description="Se sair agora, as alterações não salvas serão perdidas."
        cancelLabel="Continuar editando" confirmLabel="Descartar e sair"
        onCancel={() => setPendingExit(null)}
        onConfirm={() => {
          register?.(null);
          setPendingExit(null);
          pendingExit?.();
        }} />
      <div className="product-detail__header">
        <Button variant="ghost" size="sm" disabled={page.saving} onClick={() => {
          if (page.dirty && !register) setPendingExit(() => props.onBack ?? null);
          else props.onBack?.();
        }}><ArrowLeft size={14} /> {page.businessMode === "services" ? "Voltar para Serviços" : "Voltar para Produtos"}</Button>
        <PageHeader title={page.isEditing ? (page.form.name || (isService ? "Editar serviço" : "Editar produto")) : (page.businessMode === "services" ? "Novo serviço" : "Novo produto")} description={isService ? "Preencha as informações, defina o preço e configure o atendimento." : "Preencha as informações, defina preço e estoque e adicione as imagens."} actions={<>
          {!page.isEditing && page.businessMode === "products" && <Button variant="outline" disabled={!page.canSave} onClick={() => void page.handleSave(false)}>Salvar como rascunho</Button>}
          <Button variant="primary" loading={page.saving} disabled={!page.canSave} onClick={() => void page.handleSave()}><Save size={14} /> {page.isEditing ? "Salvar alterações" : (page.businessMode === "services" ? "Criar serviço" : "Salvar e publicar")}</Button></>} />
      </div>
      {page.loaded && !page.loading && !page.loadError && <p role="status" className="product-detail__save-status">
        {page.saving ? "Salvando…" : page.dirty
          ? (page.canSave ? "Alterações não salvas" : page.form.generatingDesc || page.media.uploadingVariant
            ? "Aguarde o processamento para salvar." : "Alterações não salvas. Confira os campos obrigatórios.")
          : page.savedAt ? "Salvo às " + page.savedAt.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })
            : page.isEditing ? "Nenhuma alteração pendente." : "Preencha os campos obrigatórios para salvar."}
      </p>}
      {page.businessMode !== null && page.businessModeError && <p role="alert">{page.businessModeError}</p>}
      {page.loading ? (
        <div style={{ padding: "40px 22px", textAlign: "center", color: "var(--color-text-faint)", font: "13px var(--font-sans)" }}>Carregando produto...</div>
      ) : page.loadError ? (
        <div className="product-detail__feedback" role="alert"><p>{page.loadError}</p><Button variant="outline" onClick={page.retryLoad}>Tentar novamente</Button></div>
      ) : (
        <fieldset className="product-detail__fields" disabled={page.saving || Boolean(page.businessModeError)} aria-label={isService ? "Dados do serviço" : "Dados do produto"}>


          <SectionErrorBoundary sectionName="Formulário do Produto">
          <ProductForm
            businessMode={page.businessMode}
            name={page.form.name}
            onNameChange={page.form.setName}
            description={page.form.description}
            onDescriptionChange={page.form.setDescription}
            productType={page.form.productType}
            onProductTypeChange={page.form.setProductType}
            metadata={page.form.metadata}
            onMetadataChange={page.form.setMetadata}
            categoryId={page.form.categoryId}
            onCategoryIdChange={page.form.setCategoryId}
            isActive={page.form.isActive}
            onIsActiveChange={page.form.setIsActive}
            isEditing={page.isEditing}
            categories={page.categories}
            onCreateCategory={page.createCategory}
            generatingDesc={page.form.generatingDesc}
            onGenerateDescription={page.generateDescription}
            formErrors={page.formErrors} onFieldBlur={page.onFieldBlur}
            optionGroups={page.form.optionGroups}
            onOptionGroupsChange={page.form.setOptionGroups}
          />
          </SectionErrorBoundary>

          {page.businessMode === "services" && isService && (
            <SectionErrorBoundary sectionName="Profissionais do serviço">
              <ServiceProfessionalLinks
                me={props.me}
                productId={page.createdProductId || props.productId}
                businessMode={page.businessMode}
                productType={page.form.productType}
                blocked={!page.loaded || page.loading || page.saving || Boolean(page.loadError || page.businessModeError)}
              />
            </SectionErrorBoundary>
          )}

          <SectionErrorBoundary sectionName="Variantes">
          <VariantManager
            variants={page.variantManager.variants}
            hasVariants={page.variantManager.hasVariants}
            variantRequired={page.variantManager.variantRequired}
            productType={page.form.productType}
            formErrors={page.formErrors} onFieldBlur={page.onFieldBlur}
            onUpdateVariant={page.variantManager.updateVariant}
            onAddVariant={page.variantManager.addVariant}
            onRemoveVariant={page.variantManager.removeVariant}
            onAddAttribute={page.variantManager.addAttribute}
            onUpdateAttribute={page.variantManager.updateAttribute}
            onRemoveAttribute={page.variantManager.removeAttribute}
            onToggleVariantsMode={page.variantManager.toggleVariantsMode}
            onToggleVariantRequired={page.variantManager.toggleVariantRequired}
          />
          </SectionErrorBoundary>

          {page.merchantId && (
            <SectionErrorBoundary sectionName="Promoção">
              <PromotionSection
                merchantId={page.merchantId}
                productId={page.createdProductId || props.productId}
                variantSkus={variantSkus}
                lowestPrice={Math.min(...page.variantManager.variants.map(v => reaisToCents(v.basePriceInput)))}
                onPendingPromoChange={page.setPendingPromoConfig}
                onPromoError={page.setPromoError}
                onPendingRulesChange={page.setPendingRulesConfig}
              />
            </SectionErrorBoundary>
          )}

          <SectionErrorBoundary sectionName="Mídia">
          <MediaUploader
            merchantId={page.merchantId!}
            variants={page.variantManager.variants}
            hasVariants={page.variantManager.hasVariants}
            variantMedia={page.media.variantMedia}
            uploadingVariant={page.media.uploadingVariant}
            onUploadingChange={page.media.setUploadingVariant}
            onAddMedia={page.media.addMedia}
            onRemoveMedia={page.media.removeMedia}
            onUpdateVariant={page.variantManager.updateVariant}
          />
          </SectionErrorBoundary>

          {page.isEditing && page.merchantId && (
            <SectionErrorBoundary sectionName="SEO">
            <details className="product-detail__advanced"><summary><strong>Busca e compartilhamento</strong><span>Título, descrição e endereço usados para apresentar o produto.</span></summary>

            <SeoSection
              merchantId={page.merchantId}
              productId={page.createdProductId || props.productId!}
              seoTitle={page.seo.seoTitle}
              seoMetaDesc={page.seo.seoMetaDesc}
              seoSlug={page.seo.seoSlug}
              seoOgTitle={page.seo.seoOgTitle}
              seoOgDesc={page.seo.seoOgDesc}
              seoKeywords={page.seo.seoKeywords}
              onUpdate={(seo) => {
                page.seo.setSeoTitle(seo.seoTitle);
                page.seo.setSeoMetaDesc(seo.metaDescription);
                page.seo.setSeoSlug(seo.slug);
                page.seo.setSeoOgTitle(seo.ogTitle);
                page.seo.setSeoOgDesc(seo.ogDescription);
                page.seo.setSeoKeywords(seo.keywords);
              }}
            />
            </details>
            </SectionErrorBoundary>
          )}

          {showAdvancedLayout && page.merchantId && (page.createdProductId || props.productId) && (
            <SectionErrorBoundary sectionName="Conteúdo Avançado">
            <details className="product-detail__advanced"><summary><strong>Conteúdo avançado</strong><span>Personalize a apresentação e salve no editor de conteúdo.</span></summary>

              <AdvancedLayoutTab
                merchantId={page.merchantId}
                productId={page.createdProductId || props.productId!}
              />
            </details>
            </SectionErrorBoundary>
          )}
        </fieldset>
      )}
    </div>
  );
}
