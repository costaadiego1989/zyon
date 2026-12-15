import {test,expect} from "./dashboard-local";
test("UI-02 UI-06 UI-07 UI-08 keyboard, recovery and focus",async({page})=>{
 let attempts=0;
 let release!:()=>void;
 const pending=new Promise<void>(resolve=>{release=resolve;});
 await page.route("**/merchants/alpha/team",async route=>{
  if(++attempts===1){await pending;await route.fulfill({status:503,json:{}});}
  else await route.fulfill({json:{members:[],invites:[]}});
 });
 await page.goto("/e2e/dashboard.html?team");
 await expect(page.getByLabel("Carregando equipe")).toBeVisible();
 await expect(page.getByText("Sua equipe começa aqui")).toHaveCount(0);
 release();
 const retry=page.getByRole("button",{name:"Tentar novamente"});
 await expect(retry).toBeVisible();
 // The member and rotation tabs can precede the retry action.
 for(let i=0;i<3;i++){
  await page.keyboard.press("Tab");
  if(await retry.evaluate(node=>node===document.activeElement))break;
 }
 await expect(retry).toBeFocused();
 await page.keyboard.press("Enter");
 await expect(page.getByText("Sua equipe começa aqui")).toBeVisible();
 const invite=page.getByRole("button",{name:"Convidar membro"}).first();
 await invite.focus();
 await page.keyboard.press("Enter");
 await expect(page.getByRole("dialog")).toBeVisible();
 await page.keyboard.press("Tab");
 await expect(page.locator('[role="dialog"] :focus-visible')).toHaveCount(1);
 await page.keyboard.press("Escape");
 await expect(invite).toBeFocused();
 expect(attempts).toBe(2);
});
