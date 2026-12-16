import React, { useEffect } from "react";
import type { MerchantProfile } from "../../../api-client.js";
import {
  isWhatsAppPending,
  useWhatsAppSellerPage,
} from "../../whatsapp-seller/useWhatsAppSellerPage.js";
import { WhatsAppConnection } from "../../whatsapp-seller/WhatsAppConnection.js";

export type WhatsAppStepStatus =
  | "idle"
  | "authorizing"
  | "saving"
  | "pending"
  | "connected";
type Props = {
  me: MerchantProfile;
  onStatus?: (value: WhatsAppStepStatus) => void;
};

export function StepWhatsApp(props: Props) {
  return <StoreConnection key={props.me.id} {...props} />;
}

function StoreConnection({ me, onStatus }: Props) {
  const vm = useWhatsAppSellerPage({ me });
  const status = stepStatus(vm);
  useEffect(() => {
    onStatus?.(status);
  }, [onStatus, status]);
  return <WhatsAppConnection vm={vm} shop={me.name} />;
}

function stepStatus(
  vm: ReturnType<typeof useWhatsAppSellerPage>
): WhatsAppStepStatus {
  if (vm.awaitingAuthorization) return "authorizing";
  if (vm.submitting) return "saving";
  if (vm.config?.status === "active") return "connected";
  if (vm.confirmationUnknown || isWhatsAppPending(vm.config?.status))
    return "pending";
  return "idle";
}
