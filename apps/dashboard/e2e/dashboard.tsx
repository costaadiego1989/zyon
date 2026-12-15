import {KnowledgeTest} from "../src/pages/knowledge/KnowledgeTest.js";
import {ImageQuantity} from "../src/pages/meta-ads-agent/ImageQuantity.js";
import {IntentBars} from "../src/pages/intent-memory/IntentCharts.js";
import {LiftChart} from "../src/pages/revenue-lift/LiftChart.js";
import {WhatsAppOrderLookup} from "../src/pages/whatsapp-seller/WhatsAppOrderLookup.js";
import {MarketingBillingNotice} from "../src/pages/marketing/MarketingBillingNotice.js";
import {RecoveryAttemptsPanel} from "../src/pages/cart-recovery/RecoveryAttemptsPanel.js";
import {OwnDeliveryCard} from "../src/pages/delivery/components/OwnDeliveryCard.js";
import {CashbackOverview} from "../src/pages/cashback/CashbackOverview.js";
import "../src/pages/delivery/delivery.css";
import "../src/pages/whatsapp-seller/whatsapp-seller.css";
import "../src/pages/cart-recovery/cart-recovery.css";
import React from "react";
import {createRoot} from "react-dom/client";
import {createDashboardApi, type MerchantProfile} from "../src/api-client.js";
import {ApiContext} from "../src/hooks/useApi.js";
import "../src/styles.css";
import "../src/components/dashboard-ui.css";
import {Button} from "../src/components/Button.js";
import {CustomersPage} from "../src/pages/customers-page.js";
import {ConversationsPage} from "../src/pages/marketing/ConversationsPage.js";
import {TeamPage} from "../src/pages/team-page.js";
import {FinancePage} from "../src/pages/finance/FinancePage.js";
import {SupportTicketsTab} from "../src/pages/support-settings/tabs/SupportTicketsTab.js";
import {OwnChargebacksPage} from "../src/pages/chargebacks/OwnChargebacksPage.js";
import {NegotiationPolicyPage} from "../src/pages/negotiation-policy/NegotiationPolicyPage.js";
import {CustomDomainPage} from "../src/pages/custom-domains/CustomDomainPage.js";
import {CrossSellPage} from "../src/pages/cross-sell/CrossSellPage.js";

const root=createRoot(document.getElementById("root")!);
const apiBaseUrl="/v1";
const api=Object.assign(createDashboardApi({baseUrl:apiBaseUrl}),{
 getCartRecoveryAttemptPage:async()=>({data:[],total:0}),getSupportTickets:async()=>[{id:"T1",status:"open",buyerMessage:"Teste",createdAt:new Date().toISOString()}],searchCustomers:async()=>({total:0,data:[]}),getCustomerMetrics:async()=>({}),
 listDomains:async()=>[],getCrossSellConfig:async()=>({enabled:true,strategies:["same_category"],discount:{mode:"coupon",enabled:true}}),
 listCoupons:async()=>[{code:"SAVE",isActive:true}],
 getNegotiationPolicy:async()=>({policy:{enabled:true,global:{minOfferDiscountPercent:0,maxDiscountPercent:10}}})
});
function render(){
 const me={id:location.hash.slice(1)||"alpha",role:"OWNER",name:"Loja local",user_id:"user",plan:"BOTH"} satisfies MerchantProfile;
 const props={me,apiBaseUrl};
 const date="2026-12-10T12:00:00Z";
 const group={revenueCents:25000,sessions:10};
 const noop=()=>{};
 const views:Record<string,React.ReactNode>={
  modules:<section data-testid="modules">
    <KnowledgeTest status={{quota:{remaining:20,limit:20,renewsAt:date}} as never}/>
    <ImageQuantity count={3} onChange={noop}/>
    <WhatsAppOrderLookup apiBaseUrl={apiBaseUrl}/>
    <MarketingBillingNotice/>
    <OwnDeliveryCard config={undefined} saving={false} onOpenConfig={noop} onToggle={async()=>{}}/>
    <IntentBars data={{days:30,from:date,to:date,intent:[],behavior:[],interests:[],urgency:[]}}/>
    <LiftChart summary={{holdout:group,treatment:group,periodDays:30} as never} trend={{trend:[]} as never}/>
    <RecoveryAttemptsPanel/>
    <CashbackOverview program={{published:null,draft:null} as never} data={{from:date,to:date,asOf:date,dailyMovements:[],budgetLimitCents:null,grantedCents:100,redeemedCents:0,buyersGranted:1,buyersRedeemed:0,ordersWithCashback:0,associatedRevenueCents:0,availableCents:0,budgetCommittedCents:0,budgetIssuedCents:0,expiredCents:0,lossCents:0,pendingCents:100,releasedCents:0,reservedCents:0,restoredCents:0,reversedCents:0}} onConfigure={noop} onStartAssistant={noop} onRetry={noop}/>
  </section>,
  team:<TeamPage {...props}/>,disputes:<OwnChargebacksPage {...props}/>,customers:<CustomersPage {...props}/>,
  conversations:<ConversationsPage {...props}/>,finance:<FinancePage {...props}/>,
  support:<SupportTicketsTab api={api} socket={{connected:false} as never}/>,
  domains:<CustomDomainPage/>,negotiation:<NegotiationPolicyPage {...props}/>,cross:<CrossSellPage context="store"/>
 };
 root.render(<ApiContext.Provider value={api}><main className="dashboard-ui" style={{padding:"16px"}}>
 {views[location.search.slice(1)]}<div data-testid="baseline"><Button variant="outline">Padrão</Button></div>
 </main></ApiContext.Provider>);
}
addEventListener("hashchange",render);
render();
