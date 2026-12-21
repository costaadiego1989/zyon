import type { JourneyOriginFilters, SalesJourneyFunnel } from "@zyon/shared-types";
import { FilterSelect } from "../../../components/FilterToolbar.js";

const channels = [
  { value: "all", label: "Todos" },
  { value: "storefront", label: "Storefront" },
  { value: "whatsapp", label: "WhatsApp" },
] as const;

export function FunnelFilters({ value, onChange, origins }: {
  value: JourneyOriginFilters;
  onChange: (filters: JourneyOriginFilters) => void;
  origins?: SalesJourneyFunnel["origins"];
}) {
  const campaigns = new Map(origins?.map(o => [o.campaignId, o.campaignName]));
  const ads = origins?.filter(o => o.campaignId === value.campaignId) ?? [];
  const known = ads.flatMap(o => o.adId ? [{
    value: o.adId, label: o.adName ? o.adName + " · " + o.adId : "ID " + o.adId,
  }] : []);
  const selected = { channel: value.channel, campaignId: value.campaignId };

  return (
    <div className="funnel-acquisition" role="group" aria-label="Origem da jornada">
      <label>Canal de entrada
        <FilterSelect width="100%" ariaLabel="Canal de entrada" value={value.channel ?? "all"}
          options={[...channels]} onChange={next => {
            const channel = channels.find(c => c.value === next)?.value;
            if (channel) onChange(origins ? { ...value, channel } : { channel });
          }} />
      </label>
      {origins && <label>Campanha de entrada
        <FilterSelect width="100%" ariaLabel="Campanha de entrada" value={value.campaignId ?? ""}
          placeholder="Todas as campanhas"
          options={Array.from(campaigns, ([id, name]) => ({ value: id, label: name ? name + " · " + id : "ID " + id }))}
          onChange={campaignId => onChange(campaigns.has(campaignId)
            ? { channel: value.channel, campaignId } : { channel: value.channel })} />
      </label>}
      {known.length > 0 && <label>Anúncio de entrada
        <FilterSelect width="100%" ariaLabel="Anúncio de entrada" value={value.adId ?? ""}
          placeholder="Todos os anúncios" options={known}
          onChange={adId => onChange(known.some(o => o.value === adId) ? { ...selected, adId } : selected)} />
      </label>}
      {ads.some(o => !o.adId) && !value.adId &&
        <span>{known.length ? "Inclui entradas com “Anúncio não identificado”." : "Anúncio não identificado"}</span>}
    </div>
  );
}
