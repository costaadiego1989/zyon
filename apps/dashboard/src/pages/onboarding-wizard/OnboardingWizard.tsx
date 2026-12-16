import React from "react";
import type { MerchantProfile } from "../../api-client.js";
import { useOnboardingWizard } from "./useOnboardingWizard.js";
import { StepRail } from "./components/StepRail.js";
import { StepFooter } from "./components/StepFooter.js";
import { LivePreview } from "./components/LivePreview.js";
import { CompletedView } from "./steps/CompletedView.js";
import { PlanSelection } from "./steps/PlanSelection.js";
import { StepIdentity } from "./steps/StepIdentity.js";
import { StepAddress } from "./steps/StepAddress.js";
import { StepShipping } from "./steps/StepShipping.js";
import { StepPayment } from "./steps/StepPayment.js";
import { StepWhatsApp, type WhatsAppStepStatus } from "./steps/StepWhatsApp.js";
import { StepAiEngine } from "./steps/StepAiEngine.js";
import "./onboarding-wizard.css";
import "./onboarding-refinements.css";
import { Button } from "../../components/Button.js";
import { PageHeader } from "../../components/PageHeader.js";

export interface OnboardingWizardProps {
  apiBaseUrl: string;
  me: MerchantProfile;
  onNavigate: (tab: "settings" | "rules" | "theme" | "embed") => void;
  onFinished: () => void;
}

export function OnboardingWizard(props: OnboardingWizardProps) {
  const vm = useOnboardingWizard(props);
  const [planChosen, setPlanChosen] = React.useState(false);

  const [whatsApp, setWhatsApp] = React.useState<WhatsAppStepStatus>("idle");
  const isChannelStep = vm.currentStep === 5;
  const channelBusy = isChannelStep && (whatsApp === "authorizing" || whatsApp === "saving");
  const deferChannel = isChannelStep && whatsApp === "idle";
  function nextLabel() {
    if (vm.currentStep <= 2) return "Salvar e continuar";
    if (vm.currentStep === 3) return "Continuar para pagamento";
    if (!isChannelStep) return;
    if (channelBusy) return whatsApp === "saving" ? "Salvando conexão…" : "Aguardando a Meta…";
    if (deferChannel) return vm.totalSteps === 5 ? "Concluir sem WhatsApp" : "Configurar depois";
    return vm.totalSteps === 5 ? "Concluir configuração" : "Continuar para automação";
  }

  if (!vm.onboardingState) {
    if (vm.message) return <div className="page-container"><PageHeader title="Primeiros passos" description="Prepare a loja e acompanhe cada etapa da configuração." /><div role="alert" className="onb-message">Não foi possível carregar sua configuração.</div><Button variant="outline" onClick={vm.retryLoad}>Tentar novamente</Button></div>;
    return (
      <div className="onb-loading" role="status" aria-live="polite">
        <span className="onb-loading-dot" aria-hidden="true" />
        {vm.message ?? "Preparando sua configuração..."}
      </div>
    );
  }

  if (vm.onboardingState.completed) {
    if (!planChosen) {
      return (
        <PlanSelection
          merchantName={vm.me.name}
          merchantEmail={(vm.me as { email?: string }).email}
          onDone={() => setPlanChosen(true)}
        />
      );
    }
    return <CompletedView name={vm.me.name} onFinished={vm.onFinished} />;
  }

  const handleNext = () => {
    if (channelBusy || (vm.currentStep >= 3 && !vm.shipping.ready)) return;
    if (vm.currentStep === 1) void vm.saveStep1();       // Identidade
    else if (vm.currentStep === 2) void vm.saveStep2();  // Endereço → Frete
    else if (vm.currentStep === 3) vm.advanceFromShipping(); // Frete → Pagamento
    else if (vm.currentStep === 4) void vm.saveStep3();  // Pagamento → WhatsApp
    else if (vm.currentStep === 5) void vm.completeWhatsAppStep(); // WhatsApp → Motor IA
    else void vm.finish();                               // Motor de IA → concluir
  };

  return (
    <div className="onb" data-channel-step={isChannelStep}>
      <PageHeader title="Primeiros passos" description={isChannelStep ? "Etapa 5 de " + vm.totalSteps + " · WhatsApp opcional" : "Configure a identidade, o frete e os recebimentos. WhatsApp e automação podem ser configurados depois."} />
      <div className="onb-main" data-preview={vm.currentStep === 1}>
        <StepRail
          steps={vm.steps}
          currentStep={vm.currentStep}
          progress={Math.round(((vm.currentStep - 1) / Math.max(1, vm.totalSteps - 1)) * 100)}
          onStepClick={channelBusy ? undefined : step => { if (!vm.busy && step < vm.currentStep) vm.setCurrentStep(step); }}
        />

        <section className="onb-stage">
          <div className="onb-stage-content">
            {!isChannelStep && <header className="onb-stage-header">
              <h2 className="onb-stage-title">{vm.activeMeta?.label}</h2>
              {vm.activeMeta?.optional && <span className="onb-optional">Opcional, pode configurar depois</span>}
              <p className="onb-stage-caption">{vm.activeMeta?.caption}</p>
            </header>}
            {vm.message && (
              <div className="onb-message" role="alert">{vm.message}</div>
            )}

            <div className="onb-stage-body">
              {vm.currentStep === 1 && (
                <StepIdentity
                  themeDraft={vm.themeDraft}
                  setThemeDraft={vm.setThemeDraft}
                  fieldErrors={vm.fieldErrors}
                  FONT_OPTIONS={vm.FONT_OPTIONS}
                  STORE_CATEGORIES={vm.STORE_CATEGORIES}
                  me={vm.me}
                />
              )}

              {vm.currentStep === 2 && (
                <StepAddress
                  addressDraft={vm.addressDraft}
                  setAddressDraft={vm.setAddressDraft}
                  fieldErrors={vm.fieldErrors}
                />
              )}

              {vm.currentStep === 3 && (
                <StepShipping shipping={vm.shipping} />
              )}

              {vm.currentStep === 4 && (
                <StepPayment
                  paymentDraft={vm.paymentDraft}
                  setPaymentDraft={vm.setPaymentDraft}
                  fieldErrors={vm.fieldErrors}
                  setFieldErrors={vm.setFieldErrors}
                  busy={vm.busy}
                  initiateStripeOnboarding={vm.initiateStripeOnboarding}
                  initiateAsaasOnboarding={vm.initiateAsaasOnboarding}
                  message={vm.message}
                  initiateMercadoPagoOnboarding={vm.initiateMercadoPagoOnboarding}
                />
              )}

              {vm.currentStep === 5 && <StepWhatsApp me={vm.me} onStatus={setWhatsApp} />}

              {vm.currentStep === 6 && <StepAiEngine />}
            </div>
          </div>

          {deferChannel && <p className="onb-channel-note">Se preferir, conecte depois em WhatsApp no painel da loja.</p>}
          {isChannelStep && whatsApp === "pending" && <p className="onb-channel-note">Você pode continuar o cadastro e conferir a ativação em WhatsApp no painel da loja.</p>}
          <StepFooter
            currentStep={vm.currentStep}
            totalSteps={vm.totalSteps}
            busy={vm.busy}
            onBack={vm.goBack}
            onNext={handleNext}
            backDisabled={channelBusy}
            secondaryNext={deferChannel}
            nextDisabled={channelBusy || (vm.currentStep >= 3 && !vm.shipping.ready)}
            nextLabel={nextLabel()}
          />
          <span className="onb-stage-index" aria-hidden="true">{vm.activeMeta?.label}</span>
        </section>

        {vm.currentStep === 1 && <LivePreview apiBaseUrl={vm.apiBaseUrl} me={vm.me} themeDraft={vm.themeDraft} />}
      </div>
    </div>
  );
}
