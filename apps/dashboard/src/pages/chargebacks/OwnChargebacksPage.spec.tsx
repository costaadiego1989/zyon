// @vitest-environment jsdom
import {expect,it,vi} from "vitest";
import {ui} from "../meta-ads-agent/test-helpers.js";
import {OwnChargebacksPage} from "./OwnChargebacksPage.js";
vi.mock("./useChargebacksPage.js",()=>({useChargebacksPage:()=>({chargebacks:Array.from({length:12},(_,i)=>({orderId:String(i),paymentIntentId:String(i),amountCents:100,disputeStatus:"pending",provider:"stripe",disputeReason:"motivo"+i,disputeOpenedAt:i===11?"2026-05-03T01:00:00Z":"2026-05-03T04:00:00Z"}))})}));
it("DSP-01 DSP-02 uses local dates and resets the page when clearing filters",async()=>{
 const v=ui();
 try {
  await v.render(<OwnChargebacksPage me={{id:"m"} as never} apiBaseUrl=""/>);
  expect(v.container.textContent).not.toContain("Para enviar documentos");
  await v.change("Data final","2026-05-02");
  expect(v.container.querySelectorAll("tbody tr")).toHaveLength(1);
  expect(v.container.textContent).toContain("motivo11");
  await v.change("Data inicial","2026-05-05");
  expect(v.container.querySelector('[role="alert"]')).toBeTruthy();
  await v.click("Limpar filtros");
  expect(v.container.querySelectorAll("tbody tr")).toHaveLength(10);
 } finally {await v.close();}
});
