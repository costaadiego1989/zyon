// @vitest-environment jsdom
import { act } from "react";
import { expect, it, vi } from "vitest";
import { ui } from "./meta-ads-agent/test-helpers.js";
import { TeamPage } from "./team-page.js";
const api = { listTeam: vi.fn(), updateTeamMemberRole: vi.fn() };
vi.mock("../hooks/useApi.js", () => ({ useApi: () => api }));

it("requires confirmation before changing team access", async () => {
  const v = ui();
  api.listTeam.mockResolvedValue({ members: [{ role:"STAFF", id:"member", userId:"user", email:"staff@example.test" }] });
  const click = async (name: string) => {
    const button = Array.from(document.querySelectorAll("button")).find(element => element.textContent === name);
    expect(button).toBeDefined();
    await act(async () => { button!.click(); });
  };
  try {
    await v.render(<TeamPage me={{id:"shop"} as never} apiBaseUrl=""/>);
    await v.change("Função de staff@example.test", "ADMIN");
    expect(api.updateTeamMemberRole).not.toHaveBeenCalled();
    await click("Cancelar");
    expect(api.updateTeamMemberRole).not.toHaveBeenCalled();
    await v.change("Função de staff@example.test", "ADMIN");
    await click("Alterar função");
    expect(api.updateTeamMemberRole).toHaveBeenCalledWith("shop", "user", "ADMIN");
  } finally { await v.close(); }
});
