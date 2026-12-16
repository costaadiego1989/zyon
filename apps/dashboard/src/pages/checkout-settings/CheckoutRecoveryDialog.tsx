import React from "react";
import type { AdvancedRule } from "@zyon/shared-types";
import { Modal } from "../../components/Modal.js";
import { Button } from "../../components/Button.js";
import { PageLoader } from "../../components/PageLoader.js";
import { RecoveryStrategyEditor } from "../cart-recovery/CartRecoveryPage.js";
import { useCartRecoveryPage } from "../cart-recovery/useCartRecoveryPage.js";

export function CheckoutRecoveryDialog({
  onClose,
  onRuleCreated,
}: {
  onClose: () => void;
  onRuleCreated: (rule: AdvancedRule) => void;
}) {
  const vm = useCartRecoveryPage(true, onRuleCreated);
  return (
    <Modal
      isOpen
      size="lg"
      presentation="drawer"
      title="Recuperação de carrinho"
      subtitle="A estratégia é compartilhada com Recuperar carrinho. Alterar a estratégia mantém o estado do sinal e as demais edições do Checkout."
      onClose={() => {
        if (!vm.savingKey) onClose();
      }}
    >
      {vm.loading ? (
        <PageLoader />
      ) : vm.error ? (
        <div role="alert">
          {vm.error}
          <Button onClick={vm.retry}>Tentar novamente</Button>
        </div>
      ) : (
        <RecoveryStrategyEditor vm={vm} />
      )}
    </Modal>
  );
}
