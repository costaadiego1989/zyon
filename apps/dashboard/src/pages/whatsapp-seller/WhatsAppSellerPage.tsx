import { WhatsAppOrderLookup } from "./WhatsAppOrderLookup.js";
import { Files, MessageCircle, Plug, Receipt, ShoppingBag } from "lucide-react";
import { WhatsAppConnection } from "./WhatsAppConnection.js";
import { PageHeader } from "../../components/PageHeader.js";
import React, { useLayoutEffect, useRef } from "react";
import { Button } from "../../components/Button.js";
import { TabBar } from "../../components/TabBar.js";
import type { MerchantProfile } from "../../api-client.js";
import { useWhatsAppSellerPage } from "./useWhatsAppSellerPage.js";
import { useWhatsAppUsage } from "./useWhatsAppUsage.js";
import { WhatsAppUsageTab, WhatsAppProcessingNotice } from "./WhatsAppUsageTab.js";
import { WhatsAppTemplatesTab } from "./WhatsAppTemplatesTab.js";
import { PremiumFeatureGate } from "../../components/PremiumFeatureGate.js";
import { canConfigureWhatsApp } from "../../lib/auth/permissions.js";
import { WhatsAppConversationsTab } from "./WhatsAppConversationsTab.js";
import { useWhatsAppRoute } from "./useWhatsAppRoute.js";
import type { WhatsAppTab } from "./conversation-navigation.js";
import type { ConversationNavigation } from "./useConversationNavigation.js";
import "./whatsapp-seller.css";

const WHATSAPP_TABS = [{ key: "connection", label: "Conexão", panelId: "whatsapp-connection", icon: <Plug size={16} /> }, { key: "templates", label: "Modelos de mensagem", panelId: "whatsapp-templates", icon: <Files size={16} /> }, { key: "orders", label: "Pedidos no WhatsApp", panelId: "whatsapp-orders", icon: <ShoppingBag size={16} /> }, { key: "usage", label: "Consumo e cobrança", panelId: "whatsapp-usage", icon: <Receipt size={16} /> }, { key: "conversations", label: "Conversas", panelId: "whatsapp-conversations", icon: <MessageCircle size={16} /> }];

function WhatsAppNavigation({ tab, onChange }: {
  tab: WhatsAppTab;
  onChange: (tab: WhatsAppTab) => void;
}) {
  return <div className="wa-navigation">
    <TabBar tabs={WHATSAPP_TABS} activeTab={tab} label="WhatsApp"
      onTabChange={key => onChange(key as WhatsAppTab)} />
    <select aria-label="Seção do WhatsApp" className="zyn-input"
      value={tab} onChange={event => onChange(event.target.value as WhatsAppTab)}>
      {WHATSAPP_TABS.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
    </select>
  </div>;
}

export function WhatsAppSellerPage(props: { apiBaseUrl: string; me: MerchantProfile | null; navigation?: ConversationNavigation }) {
  const route = useWhatsAppRoute(props.me?.role, props.navigation);
  const conversationsHost = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!route.allowed || route.tab !== "conversations") return;
    const strip = conversationsHost.current?.querySelector<HTMLElement>('[role="tablist"]');
    const selected = strip?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!strip || !selected || !strip.clientWidth) return;
    const bounds = strip.getBoundingClientRect(), active = selected.getBoundingClientRect();
    const left = bounds.left + strip.clientLeft, right = left + strip.clientWidth;
    if (active.left < left) strip.scrollLeft += active.left - left;
    else if (active.right > right) strip.scrollLeft += active.right - right;
  }, [route.allowed, route.tab, props.me?.id]);
  if (!props.me) return <div className="page-container whatsapp-seller"><PageHeader title="WhatsApp" /><p>Entre na sua conta para configurar o WhatsApp.</p></div>;
  if (!route.allowed || !route.tab) return <div className="page-container whatsapp-seller"><PageHeader title="WhatsApp" />
    <div className="panel-error" role="alert"><p>Esta opção não está disponível para seu perfil.</p>
      <Button variant="outline" onClick={() => route.navigate(canConfigureWhatsApp(props.me?.role) ? "connection" : "conversations")}>Abrir WhatsApp</Button></div></div>;
  if (route.tab === "conversations") return <div ref={conversationsHost} className="page-container whatsapp-seller">
    <PageHeader title="WhatsApp" description="Gerencie o número da loja, as mensagens e o atendimento." />
    {canConfigureWhatsApp(props.me.role) && <WhatsAppNavigation tab="conversations" onChange={key => route.navigate(key)} />}
    <WhatsAppConversationsTab apiBaseUrl={props.apiBaseUrl} expectedMerchantId={props.me.id} ticketId={route.ticketId} navigation={props.navigation}
      onSelectTicket={id => route.navigate("conversations", id)} onCloseTicket={() => route.navigate("conversations")} />
  </div>;
  return <WhatsAppConfigurationPage key={props.me.id} {...props} tab={route.tab} onTabChange={tab => route.navigate(tab)} />;
}

function WhatsAppConfigurationPage(props: { apiBaseUrl: string; me: MerchantProfile | null; tab: Exclude<WhatsAppTab, "conversations">; onTabChange: (tab: WhatsAppTab) => void }) {
  const vm = useWhatsAppSellerPage({ me: props.me });
  const usage = useWhatsAppUsage(props.me?.id);
  const tab = props.tab, setTab = props.onTabChange;
  return (
    <div className="page-container whatsapp-seller">
      <PageHeader title="WhatsApp" description="Gerencie o número da loja, as mensagens e o atendimento." />

      {!props.me ? <p>Entre na sua conta para configurar o WhatsApp.</p> : <>
        <WhatsAppNavigation tab={tab} onChange={setTab} />
        {tab === "usage" && <WhatsAppUsageTab vm={usage} onConnect={() => setTab("connection")} />}

        {tab === "templates" && <section id="whatsapp-templates" role="tabpanel" aria-labelledby="whatsapp-templates-tab">
          <PremiumFeatureGate feature="postSale" requiredPlan="Growth" featureLabel="Modelos de mensagem do WhatsApp">
            <WhatsAppTemplatesTab me={props.me} onConnect={() => setTab("connection")} />
          </PremiumFeatureGate>
        </section>}

        {tab === "orders" && <section id="whatsapp-orders" role="tabpanel" aria-labelledby="whatsapp-orders-tab" className="whatsapp-seller__content">
          <WhatsAppOrderLookup key={props.me.id} apiBaseUrl={props.apiBaseUrl} />
        </section>}
        {tab === "connection" && <section id="whatsapp-connection" role="tabpanel" aria-labelledby="whatsapp-connection-tab" className="whatsapp-seller__content">
          <WhatsAppConnection vm={vm} shop={props.me.name} navigate={setTab} />
          <WhatsAppProcessingNotice data={usage.data} onView={() => setTab("usage")} />
        </section>}
      </>}
    </div>
  );
}
