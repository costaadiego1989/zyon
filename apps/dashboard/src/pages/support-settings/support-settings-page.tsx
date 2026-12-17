import { pageLabels } from "../../shell/page-labels.js";
import { BellRing, CircleHelp, Headset } from "lucide-react";
import "./support-settings.css";
import { PageHeader } from "../../components/PageHeader.js";
import React, { useMemo, useState } from "react";

import { Button } from "../../components/Button.js";

import { TabBar } from "../../components/TabBar.js";

import type { MerchantProfile as MerchantMeProfile } from "../../api-client.js";
import { createDashboardApi } from "../../api-client.js";
import { SupportFaqTab } from "./tabs/SupportFaqTab.js";
import { SupportTicketsTab } from "./tabs/SupportTicketsTab.js";
import { useSupportSocket } from "../../hooks/useSupportSocket.js";
import { SupportNotificationSettings } from "./support-notification-settings.js";

type Tab = "faq" | "tickets" | "alerts";

const TABS = [
  { key: "tickets" as const, label: "Chamados", icon: <Headset size={16} /> },
  { key: "faq" as const, label: "Perguntas frequentes", icon: <CircleHelp size={16} /> },
];

export function SupportSettingsPage(props: { apiBaseUrl: string; me: MerchantMeProfile | null }) {
  const api = useMemo(() => createDashboardApi({ baseUrl: props.apiBaseUrl }), [props.apiBaseUrl]);
  const [activeTab, setActiveTab] = useState<Tab>("tickets");
  const socket = useSupportSocket(props.apiBaseUrl, props.me?.id);

  if (!props.me) {
    return (
      <div className="dashboard-content">
        <PageHeader title={pageLabels["support"]} description="Login necessário para configurar o atendimento" />
      </div>
    );
  }

  const canManage = !!props.me.user_id && ["OWNER","ADMIN"].includes(props.me.role ?? "");
  const tabs = canManage ? [...TABS, {key:"alerts", label:"Alertas de atendimento",icon:<BellRing size={16} />}] : TABS;
  const current = !canManage && activeTab === "alerts" ? "tickets" : activeTab;
  return (
    <div className="page-container support-page">
      <PageHeader title={pageLabels["support"]} description="Acompanhe os chamados dos compradores e prepare as respostas da sua equipe." />

      <TabBar tabs={tabs} activeTab={current} onTabChange={(k) => setActiveTab(k as Tab)} />

      {canManage && <div hidden={current !== "alerts"}><SupportNotificationSettings api={api} me={props.me} /></div>}
      <div hidden={current !== "faq"}><SupportFaqTab api={api} /></div>
      <div hidden={current !== "tickets"}><SupportTicketsTab key={props.me.id} api={api} socket={socket} /></div>
    </div>
  );
}
