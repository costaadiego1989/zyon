import { chromium,type Page } from "@playwright/test";
import {createServer} from "vite";
import {mkdir} from "node:fs/promises";

export async function browserTest(name:string,component:string,setup:(page:Page)=>Promise<void>,verify:(page:Page)=>Promise<void>){
  const server=await createServer({configFile:false,optimizeDeps:{entries:[],include:["react","react-dom/client","lucide-react","socket.io-client"]},server:{host:"127.0.0.1",port:0,hmr:false},logLevel:"error",cacheDir:"node_modules/.vite-sales-"+name,
    plugins:[{name:"sales-preview",configureServer(s){
      s.middlewares.use("/preview",(_req,res)=>{
        res.setHeader("Content-Type","text/html; charset=utf-8");
        res.end('<!doctype html><meta name="viewport" content="width=device-width"><div class="dashboard-ui page-container" style="overflow-y:auto;height:100vh;padding:12px" id="root"></div><script type="module" src="/sales-entry.tsx"></script>');
      });
    },resolveId(id){if(id==="/sales-entry.tsx")return process.cwd()+id},load(id){if(id.endsWith("/sales-entry.tsx"))return `
      import React from "react";import {createRoot} from "react-dom/client";
      import {ApiContext,useApiInstance} from "./src/hooks/useApi.ts";
      import "./src/styles.css";
      ${component}
      function App(){const api=useApiInstance(location.origin);return <ApiContext.Provider value={api}><Screen/></ApiContext.Provider>}
      createRoot(document.querySelector("#root")).render(<App/>)
    `}}]});
  await server.listen();
  const browser=await chromium.launch({headless:true});
  try{
    const page=await browser.newPage({viewport:{width:1280,height:880}});
    page.setDefaultTimeout(10000);
    const errors:string[]=[];
    page.on("pageerror",e=>errors.push(e.message));
    await page.route("**/*",route=>new URL(route.request().url()).hostname==="127.0.0.1"?route.continue():route.abort());
    await setup(page);
    await page.goto(server.resolvedUrls!.local[0]+"preview",{waitUntil:"domcontentloaded",timeout:30000});
    try{await verify(page)}catch(e){throw Error(String(e)+" "+errors.join(" ")+(await page.locator("body").innerText()).slice(0,300))}
    if(errors.length)throw Error(errors.join(" "));
    await mkdir("../../.cache/sales-ui",{recursive:true});
    for(const width of [1280,390]){
      await page.setViewportSize({width,height:900});
      await page.screenshot({path:"../../.cache/sales-ui/"+name+"-"+width+".png",fullPage:true});
      if(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1))throw Error("page overflow "+width+" "+await page.evaluate(()=>JSON.stringify(Array.from(document.querySelectorAll("*")).filter(x=>x.getBoundingClientRect().right>innerWidth+1).slice(0,8).map(x=>[x.tagName,x.className]))));
    }
  }finally{await browser.close();await server.close()}
}