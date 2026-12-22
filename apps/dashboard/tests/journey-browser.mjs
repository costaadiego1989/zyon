import { readFile } from "node:fs/promises";
import { after, before } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { chromium, expect } from "@playwright/test";

export { expect };
const directory = fileURLToPath(new URL("./", import.meta.url));
const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve("vite"))("esbuild");
const base = "http://127.0.0.1:37771";
const files = new Map();
let browser;

before(async () => {
  const result = await build({
    entryPoints: [path.join(directory, "journey-shell.tsx")],
    bundle: true, write: false, minify: true, platform: "browser", target: "es2022", jsx: "automatic",
    outfile: path.join(directory, ".local/panel.js"),
    define: {
      "import.meta.env": JSON.stringify({ VITE_API_BASE_URL: base }),
      "process.env.NODE_ENV": '"production"',
      "process.env.NEXT_PUBLIC_API_BASE_URL": JSON.stringify(base),
    },
    loader: { ".woff2": "file", ".woff": "file", ".ttf": "file", ".svg": "file", ".png": "file" },
    plugins: [{ name: "dashboard-public-assets", setup(builder) {
      builder.onResolve({ filter: /^\/auth\// }, args => ({ path: path.resolve(directory, "../public", args.path.slice(1)) }));
    }}],
    logLevel: "silent",
  });
  for (const file of result.outputFiles) files.set("/" + path.basename(file.path), file.contents);
  files.set("/zyon-z.png", await readFile(path.resolve(directory,"../public/zyon-z.png")));
  browser = await chromium.launch({channel:"msedge",headless:true,args:["--disable-background-networking"]});
});
after(async () => browser?.close());

// No socket or HTTP request leaves the browser. Serve the real dashboard and
// client in memory, including reloads through the application's deep links.
export async function openPanel({ tab, width, respond, staff = false }, exercise) {
  const context = await browser.newContext({viewport:{width,height:900},serviceWorkers:"block",timezoneId:"America/Sao_Paulo"});
  try {
    const page = await context.newPage();
    const errors = [], requests = [];
    page.on("pageerror", error => errors.push(error.message));
    page.setDefaultTimeout(6000);
    await context.routeWebSocket("**/*", socket => socket.close());
    await context.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== base) return route.abort();
      if (url.pathname === "/") return route.fulfill({
        contentType:"text/html; charset=utf-8",body:'<!doctype html><html lang="pt-BR"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/panel.css"><body><div id="root"></div><script src="/panel.js"></script></body></html>',
      });
      if (files.has(url.pathname)) return route.fulfill({
        contentType: url.pathname.endsWith(".js") ? "text/javascript; charset=utf-8" : url.pathname.endsWith(".css") ? "text/css; charset=utf-8" : "application/octet-stream",
        body:Buffer.from(files.get(url.pathname)),
      });
      if (!url.pathname.startsWith("/v1/")) return route.abort();
      requests.push(url);
      const response = await respond(url.pathname.slice(3), Object.fromEntries(url.searchParams), route.request());
      const shell = {
        "/merchants/me/stores": {data:[]}, "/merchants/me/domains": [],
        "/merchants/loja/notifications": {data:[]}, "/dashboard/nav-counts":{orders:0,messages:0,cartRecovery:0},
        "/billing/subscription": null,
      };
      const key = url.pathname.slice(3);
      return route.fulfill(response ?? (key in shell ? {json:shell[key]} : {status:404,json:{}}));
    });
    await page.goto(base + "/" + (staff ? "?staff=1" : "") + "#" + tab);
    try {
      await exercise(page, requests);
    } catch (error) {
      console.error({ errors, paths: requests.map(r=>r.pathname), text: (await page.locator("body").innerText()).slice(-1100) });
      await capture(page, "journey-" + (tab === "funnel" ? "P6" : "P7") + "-failure");
      throw error;
    }
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

export async function checkWidth(page, width, controls) {
  const result = await page.evaluate(selector => {
    const offscreen = [...document.querySelectorAll(selector)].filter(element => {
      const box = element.getBoundingClientRect();
      return !box.width || box.left < -1 || box.right > innerWidth + 1;
    }).map(element => element.outerHTML.slice(0,140));
    const overflow = [...document.querySelectorAll("html,body,main,.dashboard-content,.modal-content")]
      .filter(el => el.clientWidth && el.scrollWidth > el.clientWidth + 1)
      .map(el => [el.className, el.clientWidth, el.scrollWidth]);
    return { width: innerWidth, controls: document.querySelectorAll(selector).length, offscreen, overflow };
  }, controls);
  assert.ok(result.controls > 0);
  assert.deepEqual(result, {width, controls: result.controls, offscreen: [], overflow: []});
}

export async function capture(page, name) {
  if (process.env.JOURNEY_CAPTURE_DIR) await page.screenshot({
    path: path.join(process.env.JOURNEY_CAPTURE_DIR, name + "-" + page.viewportSize().width + ".png"),
    animations: "disabled", fullPage: true,
  });
}
