import { expect, it } from "vitest";
import { browserTest } from "../pages/sales-rotation/browser-fixture.js";

it("keeps filters aligned, readable and operable in panels and standalone rows", async () => {
  await browserTest("filter-toolbar", `
    import "./src/components/dashboard-ui.css";
    import { FilterToolbar, FilterSelect } from "./src/components/FilterToolbar.tsx";
    import { PeriodFilter } from "./src/components/PeriodFilter.tsx";
    import { SearchInput } from "./src/components/SearchInput.tsx";
    function Screen() {
      const [query, search] = React.useState("");
      const [status, change] = React.useState("all");
      const options = [{value:"all",label:"Todos"},{value:"open",label:"Em atendimento"}];
      const tabs = options.map(({value,label}) => ({key:value,label,icon:null}));
      const controls = <><FilterSelect ariaLabel="Status" value={status} onChange={change} options={options}/>
        <FilterSelect ariaLabel="Canal" value="all" onChange={()=>{}} options={options}/></>;
      return <>
        <FilterToolbar edgeToEdge tabs={tabs} activeTab={status} onTabChange={change} extra={controls}
          search={query} onSearchChange={search} searchPlaceholder="Buscar cliente" />
        <section className="panel data-panel">
          <FilterToolbar tabs={tabs} activeTab={status} onTabChange={change} extra={controls}
            search={query} onSearchChange={search} searchPlaceholder="Buscar pedido" />
        </section>
        <PeriodFilter presets={[{key:"all",label:"Todos"}]} active="all" onPreset={()=>{}}
          from="" to="" onDate={()=>{}} action={<SearchInput value={query} onChange={search} placeholder="Buscar contato"/>}/>
        <output>{status + "/" + query}</output>
      </>;
    }`, async () => {}, async page => {
    await page.getByPlaceholder("Buscar cliente").fill("Ana");
    await page.getByLabel("Status").first().selectOption("open");
    for (const width of [1280, 900, 768, 640, 390, 320]) {
      await page.setViewportSize({width, height: 900});
      await expect.poll(() => page.evaluate(() => {
        const failures: string[] = [];
        document.querySelectorAll<HTMLElement>(".filter-toolbar, .period-filter").forEach(row => {
          const bounds = row.getBoundingClientRect();
          const right = bounds.right - parseFloat(getComputedStyle(row).paddingRight);
          const left = bounds.left + parseFloat(getComputedStyle(row).paddingLeft);
          const fields = row.querySelectorAll<HTMLElement>("select, input, .tab-bar__tab");
          fields.forEach(field => {
            const rect = field.getBoundingClientRect();
            if (rect.left < left-1 || rect.right > right+1 || rect.height !== (innerWidth <= 640 ? 44 : 40)) {
              failures.push(field.tagName + " " + rect.width + "x" + rect.height);
            }
          });
          const search = row.querySelector(".ui-search")!.getBoundingClientRect();
          if (Math.abs(right-search.right)>1 || (innerWidth <= 640 && Math.abs(left-search.left)>1)) failures.push("search alignment");
          if (row.scrollWidth > row.clientWidth+1) failures.push("overflow");
        });
        return failures;
      }), { timeout: 3000 }).toEqual([]);
      expect(await page.locator("output").textContent()).toBe("open/Ana");
    }
    await page.getByRole("button", {name:"Limpar busca"}).first().click();
    expect(await page.getByPlaceholder("Buscar pedido").inputValue()).toBe("");
  });
}, 90000);
