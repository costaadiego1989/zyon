import React, { useState } from "react";
import { LogOut, MessageCircle, ReceiptText } from "lucide-react";
import { Button } from "../../components/Button.js";
import { PageHeader } from "../../components/PageHeader.js";
import { TabBar } from "../../components/TabBar.js";

import { WhatsAppConversationsTab } from "../whatsapp-seller/WhatsAppConversationsTab.js";
import type { ConversationContext } from "../whatsapp-seller/conversation-types.js";
import { CommissionView } from "./CommissionView.js";

export function SellerWorkspace({
  base,
  context,
  onLogout,
}: {
  base: string;
  context: ConversationContext;
  onLogout: () => void;
}) {
  const [tab, setTab] = useState("statement"),
    [ticket, open] = useState<string | null>(null);
  if (context.role !== "SELLER" || !context.user_id || !context.merchant_id)
    return <p role="alert">Acesso indisponível.</p>;
  return (
    <main className="dashboard-ui page-container whatsapp-seller whatsapp-staff-workspace sales-workspace">
      <PageHeader
        title="Minhas vendas"
        description="Confira suas comissões e atenda os clientes da loja."
        actions={
          <Button variant="outline" onClick={onLogout}>
            <LogOut size={16} />
            Sair
          </Button>
        }
      />
      <TabBar
        tabs={[
          { key: "statement", label: "Meu extrato", icon: <ReceiptText size={16} /> },
          { key: "conversations", label: "Conversas", icon: <MessageCircle size={16} /> },
        ]}
        activeTab={tab}
        onTabChange={setTab}
      />
      {tab === "conversations" ? (
        <WhatsAppConversationsTab
          apiBaseUrl={base}
          context={context}
          ticketId={ticket}
          onSelectTicket={open}
          onCloseTicket={() => open(null)}
        />
      ) : (
        <CommissionView key={context.user_id} personal base={base} merchantId={context.merchant_id} />
      )}
    </main>
  );
}
