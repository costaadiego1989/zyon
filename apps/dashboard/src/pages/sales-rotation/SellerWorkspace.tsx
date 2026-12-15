import React,{useState} from "react";
import {LogOut,MessageCircle,ReceiptText} from "lucide-react";
import {Button} from "../../components/Button.js";
import {PageHeader} from "../../components/PageHeader.js";
import {TabBar} from "../../components/TabBar.js";
import {PeriodFilter} from "../../components/PeriodFilter.js";
import {WhatsAppConversationsTab} from "../whatsapp-seller/WhatsAppConversationsTab.js";
import type {ConversationContext} from "../whatsapp-seller/conversation-types.js";
import {CommissionReport} from "./CommissionReport.js";
import {PERIOD_TABS,rangeFor} from "../finance/FinancePage.js";

export function SellerWorkspace({base,context,onLogout}:{base:string;context:ConversationContext;onLogout:()=>void}){
  const [tab,setTab]=useState("statement"),[ticket,open]=useState<string|null>(null);
  const [dates,setDates]=useState(()=>rangeFor("30d")),[preset,setPreset]=useState("30d");
  if(context.role!=="SELLER"||!context.user_id||!context.merchant_id)return <p role="alert">Acesso indisponível.</p>;
  return <main className="dashboard-ui page-container whatsapp-seller whatsapp-staff-workspace sales-workspace">
    <PageHeader title="Minhas vendas" description="Confira suas comissões e atenda os clientes da loja." actions={<Button variant="outline" onClick={onLogout}><LogOut size={16}/>Sair</Button>}/>
    <TabBar tabs={[{key:"statement",label:"Meu extrato",icon:<ReceiptText size={16}/>},{key:"conversations",label:"Conversas",icon:<MessageCircle size={16}/>}]} activeTab={tab} onTabChange={setTab}/>
    {tab==="conversations"?<WhatsAppConversationsTab apiBaseUrl={base} context={context} ticketId={ticket} onSelectTicket={open} onCloseTicket={()=>open(null)}/>:<>
      <PeriodFilter presets={PERIOD_TABS} active={preset} from={dates.from} to={dates.to}
        onDate={(field,value)=>{setPreset("custom");setDates({...dates,[field]:value})}}
        onPreset={key=>{setPreset(key);if(key!=="custom")setDates(rangeFor(key as Parameters<typeof rangeFor>[0]))}}/>
      {dates.from&&dates.to&&dates.from<=dates.to?<CommissionReport key={JSON.stringify([context.user_id,dates])} personal base={base} merchantId={context.merchant_id} {...dates}/>:<p role="alert">Confira as datas do período.</p>}
    </>}
  </main>;
}