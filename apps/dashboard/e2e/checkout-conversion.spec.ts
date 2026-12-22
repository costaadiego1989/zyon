import { test, expect, type Page } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";
import {
  DEFAULT_DRAFT,
  draftToPatch,
} from "../src/pages/checkout-settings/lib/draft.js";

const entry = `
import React from "react";
import {createRoot} from "react-dom/client";
import {ApiContext,useApiInstance} from "./src/hooks/useApi.ts";
import {CheckoutSettingsPage} from "./src/pages/checkout-settings/CheckoutSettingsPage.tsx";
import {FinancePage} from "./src/pages/finance/FinancePage.tsx";
import ConversionPanel from "../widget_v2/src/components/ConversionPanel.tsx";
import "./src/styles.css";
const me={id:"local",role:"OWNER"};
function Widget(){
 const [view,setView]=React.useState({review:{text:"Gostei do acabamento",productName:"Livro"},payment:["Pix à vista"],action:{kind:"coupon",code:"VERAO",benefit:"10% de desconto",offerId:"a"}});
 return <ConversionPanel view={view} respond={async (_,decision)=>setView({...view,action:undefined,savingsCents:decision==="accept"?200:0})}/>;
}
function App(){
 const api=useApiInstance(location.origin);
 const [hash,setHash]=React.useState(location.hash);
 React.useEffect(()=>{window.onhashchange=()=>setHash(location.hash)},[]);
 const Screen=hash.startsWith("#finance")?FinancePage:hash==="#widget"?Widget:CheckoutSettingsPage;
 return <ApiContext.Provider value={api}><Screen apiBaseUrl={location.origin} me={me}/></ApiContext.Provider>
}
createRoot(document.querySelector("#root")).render(<App/>);
`;
let server: ViteDevServer;
test.beforeAll(async () => {
  server = await createServer({
    configFile: false,
    esbuild: { jsx: "automatic" },
    optimizeDeps: {
      entries: [],
      include: [
        "react",
        "react-dom/client",
        "lucide-react",
        "socket.io-client",
      ],
    },
    server: { host: "127.0.0.1", port: 0, hmr: false },
    logLevel: "error",
    cacheDir: "node_modules/.vite-checkout-conversion",
    plugins: [
      {
        name: "conversion-journey",
        configureServer(s) {
          s.middlewares.use("/journey", (_req, res) => {
            res.setHeader("Content-Type", "text/html; charset=utf-8");
            res.end(
              '<!doctype html><meta name="viewport" content="width=device-width"><style>html,body,#root{height:auto!important;overflow:visible!important}</style><div class="dashboard-ui" style="padding:12px" id="root"></div><script type="module" src="/journey-entry.tsx"></script>'
            );
          });
        },
        resolveId(id) {
          if (id === "/journey-entry.tsx") return process.cwd() + id;
        },
        load(id) {
          if (id.endsWith("/journey-entry.tsx")) return entry;
        },
      },
    ],
  });
  await server.listen();
});
test.afterAll(async () => {
  await server?.close();
});
async function fixture(page: Page) {
  const forbidden: string[] = [];
  let current = {
    ...draftToPatch(DEFAULT_DRAFT),
    merchantId: "local",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };
  let writes = 0;
  await page.route("**/*", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.hostname !== "127.0.0.1") return route.abort();
    if (!url.pathname.startsWith("/v1/")) return route.continue();
    if (url.pathname === "/v1/checkout-settings") {
      if (request.method() === "PUT") {
        current = {
          ...current,
          ...request.postDataJSON(),
          updatedAt: new Date().toISOString(),
        };
        writes++;
      }
      return route.fulfill({
        json: current,
        headers: { etag: '"v' + writes + '"' },
      });
    }
    if (url.pathname.endsWith("/conversion-preview")) {
      const { quantity, acceptedOffer, policy } = request.postDataJSON();
      const product = {
        variantId: "book",
        name: "Livro",
        sku: "LIVRO",
        available: 4,
      };
      const items = [{ ...product, quantity, priceCents: 2000 }];
      if (acceptedOffer)
        items.push({
          ...product,
          variantId: "pen",
          name: "Caneta",
          quantity: 1,
          priceCents: 500,
        });
      return route.fulfill({
        json: {
          products: [product],
          items,
          totalCents: 2000 * quantity + (acceptedOffer ? 500 : 0),
          view: {
            strategy: policy.strategy,
            action:
              acceptedOffer || !policy.features.complement
                ? undefined
                : {
                    kind: "complement",
                    name: "Caneta",
                    offerId: "pen",
                    productId: "pen",
                    revision: "0",
                    priceCents: 500,
                  },
          },
        },
      });
    }
    if (url.pathname.endsWith("/analytics/checkout-conversion"))
      return route.fulfill({
        json: {
          sessions: url.searchParams.has("feature") ? 0 : 10,
          converted: 4,
          orders: 4,
          paidCents: 8000,
          averageCents: 2000,
          discountCents: 800,
          attributedCents: 500,
          exposed: 8,
          accepted: 2,
          declined: 3,
          acceptanceRate: 0.25,
          conversionRate: 0.4,
          abandonment: { shipping: 2 },
          margin: { beforeCents: 4800, afterCents: 4000, impactCents: -800 },
        },
      });
    if (url.pathname.endsWith("/finance/summary"))
      return route.fulfill({
        json: {
          payment_methods: [],
          period: {
            from: url.searchParams.get("from"),
            to: url.searchParams.get("to"),
            time_zone: "America/Sao_Paulo",
          },
        },
      });
    if (url.pathname.endsWith("/finance/payouts"))
      return route.fulfill({ json: {} });
    forbidden.push(url.pathname);
    return route.abort();
  });
  return {
    forbidden,
    get writes() {
      return writes;
    },
  };
}
async function layout(page: Page, width: number, name: string) {
  await page.screenshot({
    path: "../../.specs/checkout-walk/" + name + "-" + width + ".png",
    fullPage: true,
  });
  const overflow = await page.evaluate(() => {
    const issues: string[] = [];
    if (document.documentElement.scrollWidth > innerWidth) issues.push("page");
    for (const node of document.querySelectorAll<HTMLElement>(
      "button,select,input,a,strong,legend,label,small,p,span,h1,h2,h3,dt,dd"
    )) {
      const box = node.getBoundingClientRect();
      if (box.width < 2 || box.height < 2) continue;
      if (
        box.right > innerWidth + 1 ||
        box.left < -1 ||
        (node.clientWidth > 0 &&
          node.scrollWidth > node.clientWidth + 2 &&
          !node.matches("input,select"))
      )
        issues.push(
          node.tagName +
            " " +
            node.className +
            " " +
            node.textContent?.slice(0, 36)
        );
    }
    return issues;
  });
  expect(overflow, name).toEqual([]);
}
for (const width of [360, 390, 768, 1440]) {
  test(
    "T43-C78-checkout, both previews, finance and storefront at " + width,
    async ({ page }) => {
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.setViewportSize({ width, height: 900 });
      const local = await fixture(page);
      const button = (name: string) =>
        page.getByRole("button", { name, exact: true });
      const tab = () => page.getByRole("tab", { name: "Conversão" }).click();
      await page.goto(server.resolvedUrls!.local[0] + "journey");
      await tab();
      await button("Ativar recomendados").click();
      await page.getByLabel("Maior ticket médio").check();
      await button("Aplicar aos dois canais").click();
      await button("WhatsApp").click();
      await expect(page.getByRole("switch", { checked: true })).toHaveCount(0);
      await expect(page.getByLabel("Maior ticket médio")).toBeChecked();
      await button("Ativar recomendados").click();
      await button("Vitrine").click();
      await button("Abrir prévia").click();
      await button("+").click();
      await expect(page.getByLabel("Prévia da compra")).toContainText("40,00");
      await layout(page, width, "preview");
      await button("Simular WhatsApp").click();
      await button("Adicionar").click();
      await expect(page.getByLabel("Prévia da compra")).toContainText("45,00");
      await layout(page, width, "whatsapp");
      await button("Fechar prévia").click();
      expect(local.writes).toBe(0);
      await button("Salvar configurações").click();
      await expect(button("Salvar configurações")).toBeDisabled();
      await expect.poll(() => local.writes).toBe(1);
      await page.reload();
      await tab();
      await expect(page.getByRole("switch", { checked: true })).toHaveCount(9);
      await expect(page.getByLabel("Maior ticket médio")).toBeChecked();
      await page.getByRole("link", { name: "Ver em Relatórios" }).click();
      await expect(
        page.getByRole("tab", { name: "Relatórios" })
      ).toHaveAttribute("aria-selected", "true");
      await expect(
        page.getByText("Ticket médio", { exact: true })
      ).toBeVisible();
      const metrics = page.getByRole("region", { name: "Conversão do checkout" });
      const rows = await metrics.locator("dl > div").evaluateAll(nodes =>
        Array.from(new Set(nodes.map(node => node.getBoundingClientRect().top)))
          .map(top => nodes.filter(node => node.getBoundingClientRect().top === top).length)
      );
      expect(rows).toEqual(width >= 768 ? [4, 4, 4] : [2, 2, 2, 2, 2, 2]);
      const controls = await metrics.locator("select, button").evaluateAll(nodes =>
        nodes.map(node => node.getBoundingClientRect().height)
      );
      expect(controls).toHaveLength(4);
      expect(new Set(controls).size).toBe(1);
      await layout(page, width, "reports");
      await page.getByLabel("Canal da compra").selectOption("whatsapp");
      await page.getByLabel("Estratégia da oferta").selectOption("ticket");
      await page.getByLabel("Recurso de conversão").selectOption("coupon");
      await expect(
        page.getByText("Sem dados para os filtros selecionados")
      ).toBeVisible();
      await button("Limpar filtros").click();
      await expect(
        page.getByText("Ticket médio", { exact: true })
      ).toBeVisible();
      await page.goto(server.resolvedUrls!.local[0] + "journey#widget");
      await expect(button("Aplicar")).toBeVisible();
      await layout(page, width, "storefront");
      await button("Aplicar").click();
      await expect(page.getByLabel("Benefícios da compra")).toContainText(
        "2,00"
      );
      expect(local.forbidden).toEqual([]);
      expect(errors).toEqual([]);
    }
  );
}
