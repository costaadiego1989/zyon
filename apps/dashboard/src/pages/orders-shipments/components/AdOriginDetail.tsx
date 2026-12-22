import { useEffect, useState } from "react";
import type { MetaAdsOrderAdOrigin, MetaAdsOriginLine } from "@zyon/shared-types";
import type { MetaAdsAgentApi } from "../../../api/endpoints/meta-ads-agent.js";
import { Button } from "../../../components/Button.js";

const signals = {
  accepted: "Compra recebida pela Meta", pending: "Envio da compra à Meta pendente",
  failed: "Não foi possível enviar a compra à Meta", unknown: "Envio à Meta sem confirmação",
  not_authorized: "Envio da compra à Meta não autorizado",
};
const roleLabel = { entry: "Entrada", credit: "Crédito da venda" };
const date = (value: string | null) => value ? new Date(value).toLocaleString("pt-BR", {
  timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "medium",
}) : "Não informado";

export interface AdOriginDetailProps {
  merchantId: string;
  orderId: string;
  api: Pick<MetaAdsAgentApi,"orderAdOrigin">;
}

export function AdOriginDetail(props: AdOriginDetailProps) {
  return <Origin key={JSON.stringify([props.merchantId, props.orderId])} {...props} />;
}

function lines(data: MetaAdsOrderAdOrigin): MetaAdsOriginLine[] {
  if (data.origins) return data.origins;
  if (!data.campaignId || data.status !== "identified") return [];
  return [{
    precision:"campaign", campaignId:data.campaignId, campaignName:data.campaignName,
    adSetId:null, adSetName:null, adId:null, adName:null,
    roles:[{role:"credit",channel:data.source === "store" ? "storefront" : data.source, observedAt:data.observedAt}],
  }];
}

function OriginRow({ line, merchantId, paidAt }: { line: MetaAdsOriginLine; merchantId: string; paidAt: string | null }) {
  const ad = line.precision === "ad" ? line.adId : null;
  const roles = line.roles.map(item => roleLabel[item.role]).join(" e ");
  const params = new URLSearchParams({ tab:"meta-ads-agent", adStore:merchantId, adCampaign:line.campaignId, adId:ad ?? "unidentified" });
  if (paidAt) params.set("adPaymentDay", new Date(paidAt).toISOString().slice(0,10));
  return <article aria-label={roles}>
    <h4>{roles}</h4>
    <strong>{ad ? (line.adName || "Nome indisponível") + " · ID " + ad : "Anúncio não identificado"}</strong>
    <dl className="order-ad-origin__facts">
      <div><dt>Campanha</dt><dd>{line.campaignName || "Nome indisponível"} · ID {line.campaignId}</dd></div>
      <div><dt>Conjunto</dt><dd>{line.adSetName || "Não informado"}{line.adSetId && " · ID " + line.adSetId}</dd></div>
      {line.roles.map(({role, channel, observedAt}) => <div key={role}>
        <dt>Clique · {roleLabel[role]}</dt>
        <dd>{channel === "whatsapp" ? "WhatsApp" : channel === "storefront" ? "Storefront" : "Canal não informado"}
          {" · "}{date(observedAt)}</dd>
      </div>)}
    </dl>
    <a href={"?" + params + "#meta-ads-agent"}>Ver campanha</a>
  </article>;
}

function Origin({ merchantId, orderId, api }: AdOriginDetailProps) {
  const [data, setData] = useState<MetaAdsOrderAdOrigin | null>(null);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setFailed(false);
    setData(null);
    void api.orderAdOrigin(orderId, signal).then(value => {
      if (!signal.aborted) setData(value);
    }).catch(() => { if (!signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [api, orderId, revision]);

  const unavailable = failed || data?.status === "unavailable";
  const pending = data?.status === "processing" || data?.adVerification === "pending";
  const showFacts = data && data.status !== "unpaid" && !failed;
  return <section className="order-ad-origin" aria-label="Origem da venda">
    <h3>Origem da venda</h3>
    {!failed && !data && <p role="status">Consultando origem…</p>}
    {unavailable && <p role="alert">Não foi possível consultar a origem. Tente novamente.</p>}
    {data?.status === "unpaid" && <p>Aguardando pagamento. O crédito da venda será definido após a confirmação.</p>}
    {showFacts && <>
      {data.status === "unidentified" && <p>Origem não identificada. Nenhum clique elegível para o crédito da venda.</p>}
      {pending && <p role="status">Verificação de anúncios em andamento. O crédito ainda está em análise.</p>}
      {data.adVerification === "unavailable" && <p>Verificação de anúncios indisponível.</p>}
      {lines(data).map((line, i) => <OriginRow key={i} line={line} merchantId={merchantId} paidAt={data.paidAt} />)}
      {(data.paidAt || !unavailable) && <>
        <dl className="order-ad-origin__facts">
          <div><dt>Pagamento</dt><dd>{date(data.paidAt)} · horários de Brasília</dd></div>
          {!pending && !unavailable && <div><dt>Regra aplicada</dt><dd>{data.rule === "last_click_7d_v2"
            ? "Último anúncio clicado nos 7 dias antes do pagamento" : "Regra histórica, preservada para esta compra"}</dd></div>}
        </dl>
        <small>{signals[data.signalStatus]}</small>
      </>}
    </>}
    {(unavailable || pending || data?.adVerification === "unavailable") &&
      <Button size="sm" variant="outline" onClick={() => setRevision(n => n + 1)}>Consultar origem novamente</Button>}
  </section>;
}
