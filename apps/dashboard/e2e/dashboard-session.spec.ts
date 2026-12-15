import {test,expect} from "./dashboard-local";
test("OBS-05 OBS-06 suppresses late team results and clears data on denial",async({page})=>{
 let finish!:()=>void;
 const pending=new Promise<void>(resolve=>{finish=resolve;});
 const team=(id:string)=>({members:[{id,userId:id,email:id+"@example.test",role:"ADMIN",joinedAt:null}],invites:[]});
 await page.route("**/merchants/*/team",async route=>{
  const id=route.request().url().split("/").at(-2)!;
  if(id==="alpha")await pending;
  if(id==="denied")await route.fulfill({status:403,json:{}});
  else await route.fulfill({json:team(id)});
 });
 const request=page.waitForRequest("**/merchants/alpha/team");
 await page.goto("/e2e/dashboard.html?team");
 await request;
 await page.evaluate(()=>{location.hash="beta";});
 await expect(page.getByText("beta@example.test")).toBeVisible();
 const late=page.waitForResponse("**/merchants/alpha/team");
 finish();
 await (await late).finished();
 await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
 await expect(page.getByText("alpha@example.test")).toHaveCount(0);
 await expect(page.getByText("beta@example.test")).toBeVisible();
 await page.evaluate(()=>{location.hash="denied";});
 await expect(page.getByText("Equipe indisponível")).toBeVisible();
 await expect(page.getByText(/@example.test/)).toHaveCount(0);
});
