import {test as base,expect} from "@playwright/test";
export {expect};
export const test=base.extend<{local:void}>({
 local:[async({page},use)=>{
  await page.route("**/*",route=>{
   const url=new URL(route.request().url());
   if(url.origin!=="http://127.0.0.1:15173")return route.abort();
   if(!url.pathname.startsWith("/v1/"))return route.continue();
   if(url.pathname.includes("finance"))return route.fulfill({status:503,json:{}});
   return route.fulfill({json:{chargebacks:[],items:[],total:0,members:[],invites:[]}});
  });
  await use();
 },{auto:true}]
});
