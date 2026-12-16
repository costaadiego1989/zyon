import React, { useState } from "react";
import { Button } from "../../components/Button.js";
import { useApi } from "../../hooks/useApi.js";
import { reportError } from "../../hooks/useErrorReporter.js";
import { CouponForm } from "../coupons/CouponForm.js";
import { useCouponsPage } from "../coupons/useCouponsPage.js";
import { RuleEditor } from "../checkout-settings/components/RuleEditor.js";
import type { AdvancedRule } from "../checkout-settings/lib/draft.js";
import type { CheckoutSettings } from "../../api/types.js";

type Props = {
  kind: "coupon" | "rule";
  disabled: boolean;
  onCreated: (id: string) => void;
};

function NewCoupon({
  onCreated,
  onCancel,
}: {
  onCreated: (code: string) => void;
  onCancel: () => void;
}) {
  const vm = useCouponsPage(onCreated);
  return (
    <CouponForm
      presentation="drawer"
      vm={{
        ...vm,
        closeForm: () => {
          if (!vm.creating) onCancel();
        },
      }}
    />
  );
}

export function RecoveryIncentiveDialog({ kind, disabled, onCreated }: Props) {
  const api = useApi();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const close = () => {
    setOpen(false);
    setError("");
  };
  function saved(id: string) {
    close();
    onCreated(id);
  }
  async function saveRule(rule: AdvancedRule) {
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      const settings = await api.appendCheckoutRule(
        rule as CheckoutSettings["advancedRules"][number]
      );
      const persisted = settings.advancedRules.find(
        (item) => item.id === rule.id && item.enabled
      );
      if (!persisted) throw Error("rule_missing");
      saved(persisted.id);
    } catch (cause) {
      reportError({
        source: "recovery.rule",
        error: cause,
        severity: "warning",
      });
      setError(
        "Não foi possível confirmar a regra. Revise as configurações e tente novamente."
      );
    } finally {
      setSaving(false);
    }
  }
  return (
    <>
      <Button
        variant="outline"
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        {kind === "coupon" ? "Criar cupom" : "Criar regra avançada"}
      </Button>
      {open &&
        (kind === "coupon" ? (
          <NewCoupon onCreated={saved} onCancel={close} />
        ) : (
          <RuleEditor
            presentation="drawer"
            rule={null}
            busy={saving}
            onCancel={close}
            onSave={saveRule}
            saveLabel="Salvar regra"
            saveHint="A regra ficará ativa no checkout. Confirme o vínculo na recuperação em seguida."
            error={error}
          />
        ))}
    </>
  );
}
