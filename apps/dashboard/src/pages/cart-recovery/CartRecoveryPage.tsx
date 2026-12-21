import { Activity, AlertTriangle, CheckCircle, Clock, DollarSign, Edit, LayoutDashboard, MessagesSquare, RefreshCw, ShoppingCart, SlidersHorizontal, Ticket, XCircle } from "lucide-react";
import { SetupGuide } from "../../components/SetupGuide.js";
import { PageHeader } from "../../components/PageHeader.js";
import React, { useState } from "react";

import type { MerchantProfile } from "../../api-client.js";
import { StatCard, StatCardGroup } from "../overview/components/StatCard.js";
import { EmptyState } from "../../components/EmptyState.js";
import { Button } from "../../components/Button.js";
import { FormSelect } from "../../components/FormField.js";
import { PageLoader } from "../../components/PageLoader.js";
import { SectionHeader } from "../../components/SectionHeader.js";
import { SidePanel } from "../../components/SidePanel.js";
import { TabBar } from "../../components/TabBar.js";
import { RecoveryAttemptsPanel } from "./RecoveryAttemptsPanel.js";
import { useCartRecoveryPage } from "./useCartRecoveryPage.js";
import type { CartRecoveryStrategyKey } from "../../api/endpoints/cart-recovery.js";
import { RecoveryTemplatesPanel } from "./RecoveryTemplatesPanel.js";
import { RecoveryIncentiveDialog } from "./RecoveryIncentiveDialog.js";
import "./cart-recovery.css";

export interface CartRecoveryPageProps {
  apiBaseUrl: string;
  me: MerchantProfile | null;
}

interface StrategyOption {
  key: CartRecoveryStrategyKey;
  label: string;
  description: string;
  needsConfig: boolean;
  configLabel?: string;
}

const STRATEGY_OPTIONS: StrategyOption[] = [
  { key: "offer_free_shipping", label: "Frete grátis", description: "Oferecer frete grátis como incentivo para fechar a compra", needsConfig: false },
  { key: "personalized_cross_sell", label: "Produtos complementares", description: "Sugerir produtos complementares baseados no histórico do comprador", needsConfig: false },
  { key: "offer_coupon", label: "Cupom de desconto", description: "Usar um cupom configurado e válido na recuperação", needsConfig: true, configLabel: "Selecionar cupom" },
  { key: "advanced_rule", label: "Regra avançada", description: "Aplicar uma regra de negociação já configurada para a loja", needsConfig: true, configLabel: "Selecionar regra" },
];


export function CartRecoveryPage(props: CartRecoveryPageProps) {
  const vm = useCartRecoveryPage();
  const {metrics, loading, error, retry} = vm;
  const [tab, setTab] = useState("overview");
  const attempts = React.useRef<HTMLDivElement>(null);
  function showAttempts() {
    setTab("overview");
    requestAnimationFrame(() => {
      attempts.current?.focus({ preventScroll: true });
      attempts.current?.scrollIntoView({ block: "start" });
    });
  }

  if (!props.me) {
    return (
      <PageHeader title="Recuperação de carrinho" description="Login necessário" />
    );
  }

  if (loading) {
    return <PageLoader />;
  }

  if (error) {
    return <EmptyState icon={AlertTriangle} title="Recuperação indisponível" description={error}
      action={<Button onClick={retry}>Tentar novamente</Button>} />;
  }

  return (
    <div className="page-container">
      <PageHeader title="Recuperação de carrinho" description="Recuperação automática de carrinhos abandonados por WhatsApp ou e-mail" />
      <SetupGuide title="Como preparar a recuperação de carrinhos" steps={[{"title":"Revise a elegibilidade","description":"Confira quais carrinhos podem receber uma tentativa e o tempo de espera antes da abordagem."},{"title":"Defina incentivo e canal","description":"Use descontos dentro dos limites da loja. E-mail e WhatsApp dependem da configuração do canal e das autorizações necessárias."},{"title":"Revise a mensagem e salve","description":"Confira o texto, o link de recuperação e o estado de aprovação. Salve as alterações pendentes antes de trocar de estratégia."}]} />

      <div className="recovery-page-tabs">
        <TabBar
          label="Recuperação de carrinho"
          tabs={[{ key: "overview", label: "Visão geral", panelId: "recovery-overview", icon: <LayoutDashboard size={16} /> }, { key: "messages", label: "Mensagens", panelId: "recovery-messages", icon: <MessagesSquare size={16} /> }]}
          activeTab={tab}
          onTabChange={setTab}
        />
        {tab === "messages" && <Button variant="ghost" size="sm" onClick={showAttempts}>Ver tentativas</Button>}
      </div>

      <div hidden={tab !== "messages"} role="tabpanel" id="recovery-messages" aria-labelledby="recovery-messages-tab">
        <RecoveryTemplatesPanel key={props.me.id} apiBaseUrl={props.apiBaseUrl} />
      </div>

      <div hidden={tab !== "overview"} role="tabpanel" id="recovery-overview" aria-labelledby="recovery-overview-tab" className="recovery-overview">

      {/* KPI cards */}
      {metrics && (
        <StatCardGroup columns={4}>
          <StatCard
            icon={<ShoppingCart size={16} />}
            label="Carrinhos abandonados"
            value={metrics.total_abandoned?.toLocaleString("pt-BR") ?? "Indisponível"}
          />
          <StatCard
            icon={<Activity size={16} />}
            label="Tentativas de recuperação"
            value={metrics.total_attempts?.toLocaleString("pt-BR") ?? "Indisponível"}
          />
          <StatCard
            icon={<CheckCircle size={16} />}
            label="Recuperados"
            value={metrics.total_recovered?.toLocaleString("pt-BR") ?? "Indisponível"}
            accent="var(--color-success)"
          />
          <StatCard
            icon={<DollarSign size={16} />}
            label="Receita recuperada"
            value={metrics.revenue_recovered_brl === null ? "Indisponível" : `R$ ${metrics.revenue_recovered_brl.toLocaleString("pt-BR")}`}
            accent="var(--color-brand)"
          />
        </StatCardGroup>
      )}

      <RecoveryStrategyEditor vm={vm} />
      <div ref={attempts} tabIndex={-1} role="region" aria-label="Histórico de recuperação">
        <RecoveryAttemptsPanel />
      </div>
      </div>

    </div>
  );
}

export function RecoveryStrategyEditor({vm}: {vm:ReturnType<typeof useCartRecoveryPage>}) {
  const {config, savingKey, saveError, selectStrategy, saveConfig, coupons, rules, refreshIncentive} = vm;
  const [panelOpen, setPanelOpen] = useState<"coupon" | "rule" | null>(null);
  const [couponCode, setCouponCode] = useState("");
  const [ruleId, setRuleId] = useState("");

  const activeKey = config.active_strategy;
  const openLinkPanel = (kind: "coupon" | "rule") => {
    if (kind === "coupon") setCouponCode(config.coupon_code ?? "");
    else setRuleId(config.rule_id ?? "");
    setPanelOpen(kind);
  };

  const selectStrategyAndConfigure = async (opt: StrategyOption, linked?: string) => {
    if (opt.needsConfig && !linked) {
      openLinkPanel(opt.key === "offer_coupon" ? "coupon" : "rule");
      return;
    }
    await selectStrategy(opt.key);
  };

  return <>
      {/* Strategy selection — radio (only 1 active) */}
      <div className="panel" style={{ padding: "20px 24px" }}>
        <SectionHeader title="Estratégia de recuperação" subtitle="Escolha a estratégia para recuperar carrinhos. Apenas uma opção pode estar ativa." />
        <fieldset className="recovery-strategies" disabled={savingKey !== null} aria-label="Estratégia de recuperação" aria-busy={savingKey !== null}>
          {STRATEGY_OPTIONS.map(opt => {
            const active = activeKey === opt.key;
            const linked = opt.key === "offer_coupon" ? config.coupon_code
              : opt.key === "advanced_rule" ? rules.find(rule => rule.id === config.rule_id)?.name : undefined;
            return (
              <div key={opt.key} className="recovery-strategy" data-active={active}>
                <label className="recovery-strategy__choice">
                  <input type="radio" name="recovery-strategy" value={opt.key} checked={active}
                    onChange={() => { void selectStrategyAndConfigure(opt, linked); }} />
                  <span className="recovery-strategy__copy">
                    <span className="recovery-strategy__title">{opt.label}</span>
                    <span className="recovery-strategy__description">{opt.description}</span>
                  </span>
                </label>
                {active && opt.needsConfig ? (
                  <div className="recovery-strategy__actions">
                    <span className="recovery-strategy__status" data-linked={Boolean(linked)}>{linked || "Vínculo necessário"}</span>
                    <Button variant="outline" size="sm" disabled={savingKey !== null}
                      onClick={() => openLinkPanel(opt.key === "offer_coupon" ? "coupon" : "rule")}>
                      <Edit size={14} /> {linked ? "Alterar vínculo" : "Vincular"}
                    </Button>
                  </div>
                ) : active ? <span className="recovery-strategy__link">Selecionada</span> : null}
              </div>
            );
          })}
        </fieldset>
        {/* Coupon-strategy conflict warning: coupon discount must not stack with
            advanced rules or progressive discount configured in checkout settings. */}
        {activeKey === "offer_coupon" && (
          <div
            role="note"
            style={{
              marginTop: 12,
              padding: "12px 14px",
              borderRadius: "var(--radius-sm)",
              background: "var(--color-warning-bg)",
              border: "1px solid var(--color-border)",
              font: "12px var(--font-sans)",
              color: "var(--color-text)",
              lineHeight: 1.5,
            }}
          >
            O cupom depende da validade e das condições do carrinho. Ele não acumula com
            descontos já concedidos por regras avançadas ou desconto progressivo.
          </div>
        )}
      </div>

      {saveError && !panelOpen && <p role="alert" className="recovery-config-error">{saveError}</p>}
      {/* Side Panel — Coupon Selection */}
      <SidePanel
        isOpen={panelOpen === "coupon"}
        title="Vincular cupom"
        onClose={() => { if (savingKey === null) setPanelOpen(null); }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {saveError && <p role="alert" className="recovery-config-error">{saveError}</p>}
          <div style={{ font: "13px var(--font-sans)", color: "var(--color-text-muted)", lineHeight: 1.6 }}>
            Selecione o cupom para a estratégia de recuperação. A aplicação depende das regras da loja.
          </div>

          <RecoveryIncentiveDialog kind="coupon" disabled={savingKey !== null}
            onCreated={async id => {
              if (await refreshIncentive("coupon",id)) setCouponCode(id);
            }} />
          {coupons.length === 0 ? (
            <EmptyState icon={Ticket} title="Nenhum cupom disponível" description="Crie um cupom ativo e dentro da validade na página Cupons." />
          ) : (
            <>
              <div className="recovery-link-select">
                <FormSelect
                  label="Cupom ativo"
                  value={couponCode}
                  onChange={setCouponCode}
                  disabled={savingKey !== null}
                  options={[
                    { value: "", label: "Selecione um cupom" },
                    ...coupons.map((coupon) => ({
                      value: coupon.code,
                      label: `${coupon.code} — ${coupon.discountType === "free_shipping" ? "Frete grátis" : coupon.discountType === "percent" ? `${coupon.discountValue}% de desconto` : `R$ ${coupon.discountValue.toLocaleString("pt-BR")} de desconto`}`,
                    })),
                  ]}
                />
              </div>
              <Button
                disabled={!couponCode || savingKey !== null}
                loading={savingKey === "offer_coupon"}
                onClick={async () => {
                  if (await saveConfig({ active_strategy: "offer_coupon", coupon_code: couponCode })) setPanelOpen(null);
                }}
              >
                Vincular cupom
              </Button>
            </>
          )}
        </div>
      </SidePanel>

      {/* Side Panel — Rule Selection */}
      <SidePanel
        isOpen={panelOpen === "rule"}
        title="Vincular regra avançada"
        onClose={() => { if (savingKey === null) setPanelOpen(null); }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {saveError && <p role="alert" className="recovery-config-error">{saveError}</p>}
          <div style={{ font: "13px var(--font-sans)", color: "var(--color-text-muted)", lineHeight: 1.6 }}>
            Selecione a regra que será usada na recuperação. A regra define as condições e o momento de oferecer um incentivo.
          </div>

          <RecoveryIncentiveDialog kind="rule" disabled={savingKey !== null}
            onCreated={async id => {
              if (await refreshIncentive("rule",id)) setRuleId(id);
            }} />
          {rules.length === 0 ? (
            <EmptyState icon={SlidersHorizontal} title="Nenhuma regra ativa" description="Crie e ative uma regra em Configurações do Checkout, na aba Regras." />
          ) : (
            <>
              <div className="recovery-link-select">
                <FormSelect
                  label="Regra ativa"
                  value={ruleId}
                  onChange={setRuleId}
                  disabled={savingKey !== null}
                  options={[
                    { value: "", label: "Selecione uma regra" },
                    ...rules.map((rule) => ({ value: rule.id, label: rule.name })),
                  ]}
                />
              </div>
              <Button
                disabled={!ruleId || savingKey !== null}
                loading={savingKey === "advanced_rule"}
                onClick={async () => {
                  if (await saveConfig({ active_strategy: "advanced_rule", rule_id: ruleId })) setPanelOpen(null);
                }}
              >
                Vincular regra
              </Button>
            </>
          )}
        </div>
      </SidePanel>
  </>;
}
