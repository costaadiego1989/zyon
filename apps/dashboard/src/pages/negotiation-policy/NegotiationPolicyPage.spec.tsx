// @vitest-environment jsdom
import {expect,it,vi} from "vitest";
import {ui} from "../meta-ads-agent/test-helpers.js";
import {NegotiationPolicyPage} from "./NegotiationPolicyPage.js";
const policy={min_discount_percent:1,max_discount_percent:5,negotiation_enabled:true};
const handleSavePolicy=vi.fn();
vi.mock("./useNegotiationPolicyPage.js",()=>({useNegotiationPolicyPage:()=>({policy,tempPolicy:policy,handleSavePolicy})}));
it("NEG-01 NEG-02 edits the cap without the example or history",async()=>{
 const v=ui();
 try {
  await v.render(<NegotiationPolicyPage apiBaseUrl="" me={{id:"test"} as never}/>);
  expect(v.container.textContent).not.toMatch(/Negociações registradas|R\$ 100/);
  await v.change("Desconto máximo (%)","7");
  await v.click("Salvar limites");
  expect(handleSavePolicy).toHaveBeenCalledWith(expect.objectContaining({max_discount_percent:7}));
 } finally {await v.close();}
});
