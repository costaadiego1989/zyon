// @vitest-environment jsdom
import {expect,it,vi} from "vitest";
import {ui} from "./meta-ads-agent/test-helpers.js";
import {TeamPage} from "./team-page.js";
const api={listTeam:vi.fn()};
vi.mock("../hooks/useApi.js",()=>({useApi:()=>api}));
it("EQP-01 combines role and email and clears the previous tenant",async()=>{
 const v=ui();
 api.listTeam.mockResolvedValueOnce({members:["OWNER","ADMIN","STAFF"].map((role,id)=>({role,id,email:role+"@example.test"}))}).mockResolvedValue({members:[]});
 try {
  await v.render(<TeamPage me={{id:"a"} as never} apiBaseUrl=""/>);
  await v.click("Administradores");
  expect(v.container.querySelectorAll("tbody tr")).toHaveLength(1);
  await v.change("Buscar por e-mail","staff");
  expect(v.container.textContent).toContain("Nenhum membro com estes filtros");
  await v.click("Limpar filtros");
  expect(v.container.querySelectorAll("tbody tr")).toHaveLength(3);
  await v.render(<TeamPage me={{id:"b"} as never} apiBaseUrl=""/>);
  expect(v.container.textContent).not.toContain("@example.test");
 }finally{await v.close();}
});
