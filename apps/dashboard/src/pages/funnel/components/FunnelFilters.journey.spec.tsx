// @vitest-environment jsdom
import { useState } from "react";
import type { JourneyOriginFilters } from "@zyon/shared-types";
import { afterEach, expect, test } from "vitest";
import { ui } from "../../meta-ads-agent/test-helpers.js";
import { FunnelFilters } from "./FunnelFilters.js";

let screen: ReturnType<typeof ui>;
afterEach(() => screen.close());
const origins = [
  { campaignId:"verao", campaignName:"Verão", adId:"500", adName:"Igual" },
  { campaignId:"verao", campaignName:"Verão", adId:"501", adName:"Igual" },
  { campaignId:"natal", campaignName:"Natal", adId:null, adName:null },
  { campaignId:"sem-nome", campaignName:null, adId:"222", adName:null },
];
function View({ media }: { media: boolean }) {
  const [value, setValue] = useState<JourneyOriginFilters>({channel:"all"});
  return <>
    <FunnelFilters value={value} onChange={setValue} origins={media ? origins : undefined} />
    <output>{JSON.stringify(value)}</output>
  </>;
}
test("native keyboard filters preserve channel and clear incompatible creative when switching campaign", async () => {
  screen = ui();
  await screen.render(<View media/>);
  const channel = screen.container.querySelector("select")!;
  channel.focus();
  expect(document.activeElement).toBe(channel);
  expect(Array.from(channel.options, o => o.text)).toEqual(["Todos","Storefront","WhatsApp"]);
  await screen.change("Canal de entrada", "whatsapp");
  await screen.change("Campanha de entrada", "verao");
  const ad = screen.container.querySelector<HTMLSelectElement>('[aria-label="Anúncio de entrada"]')!;
  ad.focus();
  expect(document.activeElement).toBe(ad);
  expect(ad.textContent).toMatch(/Igual.*500.*Igual.*501/);
  expect(ad.textContent).not.toContain("222");
  await screen.change("Anúncio de entrada","501");
  const value = () => JSON.parse(screen.container.querySelector("output")!.textContent!);
  expect(value()).toEqual({channel:"whatsapp",campaignId:"verao",adId:"501"});
  await screen.change("Campanha de entrada","natal");
  expect(value()).toEqual({channel:"whatsapp",campaignId:"natal"});
  expect(screen.container.textContent).toContain("Anúncio não identificado");
  await screen.change("Campanha de entrada","sem-nome");
  expect(screen.container.textContent).toContain("222");
  await screen.change("Campanha de entrada","");
  expect(value()).toEqual({channel:"whatsapp"});
});
test("staff sees only the channel even after owner access is withdrawn", async () => {
  screen = ui();
  await screen.render(<View media/>);
  await screen.change("Campanha de entrada","verao");
  await screen.render(<View media={false}/>);
  expect(screen.container.querySelectorAll("select")).toHaveLength(1);
  expect(screen.container.textContent).not.toMatch(/Verão|Natal|Igual|500|501/);
});
