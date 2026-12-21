// @vitest-environment jsdom
import type { ActiveJourneys } from "@zyon/shared-types";
import { afterEach, expect, test, vi } from "vitest";
import { ui } from "../../meta-ads-agent/test-helpers.js";
import { ActiveSessionsList } from "./ActiveSessionsList.js";

let screen: ReturnType<typeof ui>;
afterEach(() => screen.close());
const activity: ActiveJourneys = {
  page:1, pageSize:1, total:2, filters:{channel:"whatsapp"},
  window:{minutes:30,from:"2026-12-01T14:00:00Z",to:"2026-12-01T14:30:00Z"},
  sessions:[{journeyId:"private-id",entryChannel:"whatsapp",stage:"payment_selected",lastActivityAt:"2026-12-01T14:15:00Z",abandonmentScore:null}],
};
const props = {activity, error:null, onPage:vi.fn(), retry:vi.fn()};
test("effective window, pagination and channel without private identifiers", async () => {
  screen=ui();
  await screen.render(<ActiveSessionsList {...props}/>);
  expect(screen.container.textContent).toMatch(/30 min.*11:00.*11:30/);
  expect(screen.container.textContent).toMatch(/WhatsApp.*Pagamento selecionado.*11:15.*—/);
  expect(screen.container.innerHTML).not.toContain("private-id");
  await screen.click("Próxima página");
  expect(props.onPage).toHaveBeenCalledWith(2);
});
test("empty, loading and error states never reuse prior rows", async () => {
  screen=ui();
  await screen.render(<ActiveSessionsList {...props}/>);
  await screen.render(<ActiveSessionsList {...props} activity={null}/>);
  expect(screen.container.textContent).toMatch(/Carregando/);
  expect(screen.container.textContent).not.toContain("WhatsApp");
  await screen.render(<ActiveSessionsList {...props} activity={{...activity,sessions:[],total:0}}/>);
  expect(screen.container.textContent).toMatch(/11:00.*11:30.*Nenhuma sessão/);
  expect(screen.container.textContent).not.toContain("WhatsApp");
  await screen.render(<ActiveSessionsList {...props} activity={null} error="Falha na leitura"/>);
  expect(screen.container.textContent).toContain("Falha na leitura");
  expect(screen.container.textContent).not.toMatch(/Nenhuma sessão|WhatsApp/);
  await screen.click("Atualizar sessões");
  expect(props.retry).toHaveBeenCalledOnce();
});
