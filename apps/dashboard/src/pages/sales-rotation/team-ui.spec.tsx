import { expect, it } from "vitest";
import { browserTest } from "./browser-fixture.js";
it("SALES-16 Tela de equipe", async () => {
  let saved: any, invite: any, changed: any;
  await browserTest(
    "team",
    `import {TeamPage} from "./src/pages/team-page.tsx";
    const Screen=()=> <TeamPage apiBaseUrl={location.origin} me={{id:"local",role:"OWNER"}}/>`,
    async (page) => {
      await page.route("**/merchants/local/team/invite", (r) => {
        invite = r.request().postDataJSON();
        return r.fulfill({ json: {} });
      });
      await page.route("**/merchants/local/team/ana/role", (r) => {
        changed = r.request().postDataJSON();
        return r.fulfill({ json: {} });
      });
      await page.route("**/merchants/local/team", (r) =>
        r.fulfill({
          json: {
            members: ["ana", "bia"].map((id) => ({
              id,
              userId: id,
              email: id + "@example.invalid",
              role: "SELLER",
            })),
          },
        })
      );
      await page.route("**/merchants/local/sales/policy", (r) => {
        if (r.request().method() === "PUT") saved = r.request().postDataJSON();
        return r.fulfill({
          json: saved
            ? { ...saved, version: 1 }
            : {
                enabled: false,
                mode: "traditional",
                rateBps: 400,
                version: 0,
                lastSellerId: "removed",
                members: ["ana", "removed", "bia"].map((id) => ({ id, paused: false })),
              },
        });
      });
    },
    async (page) => {
      const rotation = page.getByRole("tab", { name: "Rodízio de vendas" });
      const members = page.getByRole("tab", { name: "Membros", exact: true });
      await page.getByText("Membros ativos").waitFor();
      expect(await members.getAttribute("aria-selected")).toBe("true");
      expect(await page.getByRole("switch").count()).toBe(0);
      await page.getByRole("button", { name: "Convidar membro" }).first().click();
      await page.getByPlaceholder("Maria Silva").fill("Nome teste");
      await page.getByPlaceholder("pessoa@sualoja.com").fill("teste@example.invalid");
      await page.locator("#team-invite select").selectOption("SELLER");
      await page.getByRole("button", { name: "Enviar convite" }).click();
      await page.locator("#team-invite").waitFor({ state: "hidden" });
      expect(invite.role).toBe("SELLER");
      await page.setViewportSize({ width: 390, height: 900 });
      const filter = page.getByLabel("Filtrar por função");
      await filter.selectOption("ADMIN");
      await page.getByText("Nenhum membro com estes filtros").waitFor();
      await filter.selectOption("SELLER");
      const role = page.getByLabel("Função de ana@example.invalid");
      await role.waitFor();
      expect(await page.locator(".filter-toolbar").evaluate((el) => el.clientHeight)).toBeLessThan(140);
      await filter.selectOption("all");
      for (const [width, expectedHeight] of [[1280, 40], [390, 44]] as const) {
        await page.setViewportSize({ width, height: 900 });
        await expect.poll(() => page.locator(".filter-toolbar").evaluate(bar => {
          const search = bar.querySelector(".ui-search")!.getBoundingClientRect();
          const select = bar.querySelector("select")!.getBoundingClientRect();
          return [select.height, search.height, bar.getBoundingClientRect().right - search.right];
        })).toEqual([expectedHeight, expectedHeight, 0]);
      }
      await page.setViewportSize({ width: 1280, height: 900 });
      await role.selectOption("STAFF");
      await page.locator('.admin-role-select:has(option[value="STAFF"]:checked)').waitFor();
      await rotation.click();
      await page.getByRole("switch", { name: "Ativar rodízio" }).waitFor();
      expect(await page.getByLabel("Comissão de ana@example.invalid").count()).toBe(0);
      await members.click();
      expect(changed.role).toBe("STAFF");
      await role.selectOption("SELLER");
      await page.locator('.admin-role-select:has(option[value="SELLER"]:checked)').first().waitFor();
      await rotation.click();
      await page.getByLabel("Comissão de ana@example.invalid").waitFor();
      expect(await page.getByText("Membros ativos").isVisible()).toBe(false);
      expect(changed.role).toBe("SELLER");
      expect(await page.getByRole("checkbox").count()).toBe(0);
      await page.getByRole("switch", { name: "Ativar rodízio" }).click();
      await page.getByLabel("Modelo de distribuição").selectOption("hybrid");
      await page
        .locator(".rotation-name")
        .filter({ hasText: "bia@example.invalid" })
        .getByText("Próxima venda", { exact: true })
        .waitFor();
      await page.getByRole("button", { name: "Retirar bia@example.invalid" }).click();
      await page.getByLabel("Adicionar vendedor").selectOption("bia");
      await page.getByLabel("Comissão de bia@example.invalid").fill("5.25");
      await page.getByRole("button", { name: "Subir bia@example.invalid" }).click();
      await page.getByRole("switch", { name: /Ativo.*ana/ }).click();
      expect(await page.getByRole("switch", { name: /Ativo.*ana/ }).getAttribute("aria-checked")).toBe("false");
      await members.click();
      await page.getByText("Membros ativos").waitFor();
      await rotation.click();
      expect(await page.getByLabel("Comissão de bia@example.invalid").inputValue()).toBe("5.25");
      await page.getByRole("button", { name: "Salvar rodízio" }).click();
      await page.getByText("Rodízio salvo.").waitFor();
      await page
        .locator(".rotation-name")
        .filter({ hasText: "bia@example.invalid" })
        .getByText("Próxima venda", { exact: true })
        .waitFor();
      await page.getByText("Em pausa", { exact: true }).waitFor();
      for (const width of [360, 390, 768, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        expect(await page.locator(".rotation").evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      }
      expect(saved).toMatchObject({
        enabled: true,
        mode: "hybrid",
        members: [
          { id: "bia", rateBps: 525 },
          { id: "ana", paused: true },
        ],
      });
    }
  );
}, 60000);

it("SALES-16 Primeira configuração e navegação por teclado", async () => {
  let loads = 0;
  await browserTest(
    "team-empty",
    `import {TeamPage} from "./src/pages/team-page.tsx";
    const Screen=()=> <TeamPage apiBaseUrl={location.origin} me={{id:"local",role:"OWNER"}}/>`,
    async (page) => {
      await page.route("**/merchants/local/team", (r) => r.fulfill({ json: { members: [] } }));
      await page.route("**/merchants/local/sales/policy", (r) => {
        loads++;
        return r.fulfill({ json: { enabled: false, mode: "traditional", rateBps: 0, version: 0, members: [] } });
      });
    },
    async (page) => {
      const members = page.getByRole("tab", { name: "Membros", exact: true });
      await page.getByText("Sua equipe começa aqui").waitFor();
      expect(loads).toBe(0);
      await members.press("ArrowRight");
      const back = page.getByRole("button", { name: "Gerenciar membros" });
      await back.click();
      await page.getByText("Sua equipe começa aqui").waitFor();
      await members.press("ArrowRight");
      await back.waitFor();
      expect(loads).toBe(1);
      expect(await page.getByRole("switch").getAttribute("aria-checked")).toBe("false");
    }
  );
}, 60000);
