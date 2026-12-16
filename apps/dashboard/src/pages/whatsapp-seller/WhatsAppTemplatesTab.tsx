import React, { useState } from "react";
import { Pencil } from "lucide-react";
import type { MerchantProfile } from "../../api-client.js";
import { Button } from "../../components/Button.js";
import { EmptyState } from "../../components/EmptyState.js";
import { DataPanel } from "../../components/DataPanel.js";
import { FilterToolbar, FilterSelect } from "../../components/FilterToolbar.js";
import { SectionHeader } from "../../components/SectionHeader.js";
import { WhatsAppBrandIcon } from "../../components/WhatsAppBrandIcon.js";
import { usePostSaleTemplates } from "../post-sale/usePostSaleTemplates.js";
import { TemplateEditor } from "../post-sale/TemplateEditor.js";
import { MESSAGE_STATUS_LABELS, messageStatusLabel } from "../post-sale/template-status.js";
import "../post-sale/post-sale.css";

const PAGE_SIZE = 6;
const normalizeSearch = (value: string) => value.trim().toLocaleLowerCase("pt-BR").normalize("NFD").replace(/[\u0300-\u036f]/g, "");

export const WHATSAPP_TEMPLATE_CATALOG = [
  { type: "order_confirmation", label: "Confirmação do pedido", category: "Utilidade", body: "Olá, {{buyerName}}!\n\nRecebemos o pedido {{orderId}} e já iniciamos a preparação. Você receberá uma nova atualização assim que houver mudança no status.\n\nAtenciosamente,\n{{storeName}}" },
  { type: "order_shipped", label: "Pedido enviado", category: "Utilidade", body: "Olá, {{buyerName}}!\n\nSeu pedido {{orderId}} foi enviado e já está a caminho. Código de rastreio: {{trackingCode}}.\n\nSe precisar de apoio durante a entrega, responda a esta mensagem.\n\nAtenciosamente,\n{{storeName}}" },
  { type: "order_delivered", label: "Pedido entregue", category: "Utilidade", body: "Olá, {{buyerName}}!\n\nConfirmamos a entrega do pedido {{orderId}}. Esperamos que {{productName}} atenda às suas expectativas. Se precisar de suporte, estamos à disposição.\n\nAtenciosamente,\n{{storeName}}" },
  { type: "follow_up", label: "Acompanhamento da entrega", category: "Utilidade", body: "Olá, {{buyerName}}!\n\nQueremos confirmar se o seu {{productName}} chegou bem e se está tudo certo com o pedido. Se precisar de qualquer apoio, responda a esta mensagem.\n\nAtenciosamente,\n{{storeName}}" },
  { type: "review_request", label: "Pedido de avaliação", category: "Utilidade", body: "Olá, {{buyerName}}!\n\nSua experiência com {{productName}} é muito importante para nós. De 1 a 5 estrelas, qual nota você daria para sua compra? Se quiser, conte também o que podemos melhorar.\n\nAtenciosamente,\n{{storeName}}" },
  { type: "nps", label: "Pesquisa de satisfação", category: "Utilidade", body: "Olá, {{buyerName}}!\n\nEm uma escala de 1 a 5 estrelas, o quanto você recomendaria a sua experiência com {{storeName}} após a compra de {{productName}}? Sua resposta nos ajuda a evoluir.\n\nAtenciosamente,\n{{storeName}}" },
  { type: "cart_recovery", label: "Recuperação de carrinho", category: "Marketing", body: "Olá, {{buyerName}}!\n\nVimos que há itens aguardando no seu carrinho da {{storeName}}. Se ainda quiser concluir a compra, você pode retomar pelo checkout.\n\n{{couponBlock}}\n\nAtenciosamente,\n{{storeName}}" },
  { type: "cross_sell", label: "Produtos complementares", category: "Marketing", body: "Olá, {{buyerName}}!\n\nSelecionamos opções que combinam com {{productName}} e podem complementar sua compra.\n\n{{couponBlock}}\n\nConfira as condições e escolha quando fizer sentido para você.\n\nAtenciosamente,\n{{storeName}}" },
  { type: "win_back", label: "Retorno de clientes", category: "Marketing", body: "Olá, {{buyerName}}!\n\nSentimos sua falta. A {{storeName}} separou uma condição especial para uma próxima compra, conforme as regras da oferta.\n\n{{couponBlock}}\n\nAtenciosamente,\n{{storeName}}" },
  { type: "loyalty", label: "Fidelidade", category: "Marketing", body: "Olá, {{buyerName}}!\n\nAgradecemos por escolher a {{storeName}} novamente. Como reconhecimento pela sua fidelidade, liberamos a condição abaixo.\n\n{{couponBlock}}\n\nAtenciosamente,\n{{storeName}}" },
  { type: "reorder", label: "Recompra", category: "Marketing", body: "Olá, {{buyerName}}!\n\nPode estar chegando o momento de repor {{productName}}. Se for útil para você, veja a condição disponível e as opções da loja.\n\n{{couponBlock}}\n\nAtenciosamente,\n{{storeName}}" },
] as const;

type CatalogTemplate = (typeof WHATSAPP_TEMPLATE_CATALOG)[number];

// Keep previews readable without changing the actual template sent for approval.
const variableLabels: Record<string, string> = {
  buyerName: "nome do cliente", orderId: "pedido", productName: "produto",
  storeName: "nome da loja", trackingCode: "rastreio", couponBlock: "cupom", link: "link",
};

function preview(body: string) {
  return body.replace(/\{\{(\w+)\}\}/g, (token, name: string) =>
    Object.hasOwn(variableLabels, name) ? "[" + variableLabels[name] + "]" : token);
}

export function WhatsAppTemplatesTab(props: { me: MerchantProfile | null; onConnect?: () => void }) {
  const tpl = usePostSaleTemplates(props);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [editing, setEditing] = useState<CatalogTemplate | null>(null);
  const [category, setCategory] = useState("all");
  const catalog = WHATSAPP_TEMPLATE_CATALOG.map(item => {
    const stored = tpl.get(item.type, "whatsapp");
    return { item, stored, state: stored?.metaStatus ?? "missing", body: stored?.body || item.body };
  });
  const counts = new Map<string, number>();
  for (const {state} of catalog) counts.set(state, (counts.get(state) ?? 0) + 1);
  const query = normalizeSearch(search);
  const filtered = catalog.filter(({item, body, state}) =>
    (status === "all" || status === state) && (category === "all" || category === item.category)
    && normalizeSearch(item.label + " " + item.category + " " + body).includes(query));
  const rejected = counts.get("rejected") ?? 0;
  const awaitingConnection = counts.has("waiting_connection");
  function resetFilters(value = "all") {
    setSearch(""); setStatus(value); setCategory("all"); setPage(1);
  }
  const currentPage = Math.min(page, Math.max(1, Math.ceil(filtered.length / PAGE_SIZE)));
  const rows = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  return <div className="whatsapp-template-catalog">
    {tpl.loading ? <div className="panel whatsapp-template-loading" role="status"><span /><span />Carregando modelos…</div> : tpl.loadError ?
      <EmptyState title="Modelos indisponíveis" description={tpl.loadError} action={<Button variant="outline" onClick={tpl.reload}>Tentar novamente</Button>} /> : <>
      <SectionHeader title={rejected ? (rejected === 1 ? "Um modelo precisa de revisão" : rejected + " modelos precisam de revisão") : "Modelos de mensagem"}
        subtitle={rejected ? "Confira o motivo da recusa, revise o texto e envie para uma nova análise." : "Para usar um novo texto, salve a mensagem e envie para aprovação da Meta."}
        trailing={rejected > 0 && <Button variant="outline" onClick={() => resetFilters(status === "rejected" ? "all" : "rejected")}>
          {status === "rejected" ? "Ver todos" : "Ver recusados"}
        </Button>} />
      {awaitingConnection && props.onConnect && <div className="wa-templates-next">
        <span>Há modelos aguardando a conexão do número da loja.</span>
        <Button variant="outline" onClick={props.onConnect}>Ver conexão</Button>
      </div>}
      {tpl.actionError && <p role="alert">{tpl.actionError}</p>}
      <FilterToolbar tabs={[{key: "all", label: "Todos", icon: null}, {key: "Utilidade", label: "Utilidade", icon: null}, {key: "Marketing", label: "Marketing", icon: null}]}
        activeTab={category} onTabChange={value => { setCategory(value); setPage(1); }}
        searchWidth="100%" search={search} searchPlaceholder="Buscar por modelo ou conteúdo" onSearchChange={value => { setSearch(value); setPage(1); }}
        extra={<FilterSelect ariaLabel="Estado dos modelos" value={status} onChange={value => { setStatus(value); setPage(1); }} width="100%"
          options={[{ value: "all", label: "Todos os estados" }, ...Object.entries({...MESSAGE_STATUS_LABELS, missing: "Aguardando sincronização"})
            .filter(([value]) => counts.has(value) || value === status)
            .map(([value, label]) => ({ value, label: label + " (" + (counts.get(value) ?? 0) + ")" }))]} />} />
      <DataPanel title={`${filtered.length} ${filtered.length === 1 ? "modelo" : "modelos"} de mensagem`} page={currentPage} pageSize={PAGE_SIZE} total={filtered.length} onPageChange={setPage}
        isEmpty={!filtered.length} empty={{ icon: WhatsAppBrandIcon, title: "Nenhum modelo com estes filtros", description: "Altere a busca ou o estado para encontrar a mensagem.", action: <Button variant="outline" onClick={() => resetFilters()}>Limpar filtros</Button> }}>
        <ul className="whatsapp-template-list" aria-label="Modelos de mensagem do WhatsApp">
          {rows.map(({item: t, stored, body}) => {
            const editable = ["approved", "rejected", "draft", "disabled"].includes(stored?.metaStatus ?? "");
            const action = stored?.metaStatus === "rejected" ? "Revisar texto" : "Ver e editar";
            return <li key={t.type} className="whatsapp-template-row">
              <div className="whatsapp-template-row__copy">
                <div className="whatsapp-template-row__heading"><h3>{t.label}</h3><span className="whatsapp-template-row__category">{t.category}</span>
                  <span className="whatsapp-template-row__meta">{stored ? "Versão " + (stored.metaRevision ?? 1) : "Texto padrão"}</span></div>
                <details className="wa-templates-preview">
                  <summary><span className="whatsapp-template-row__preview">{preview(body)}</span><span className="wa-templates-preview__open">Ler mensagem</span><span className="wa-templates-preview__close">Ocultar mensagem</span></summary>
                  <p>{preview(body)}</p>
                </details>
              </div>
              <div className="whatsapp-template-row__action">
                <span className="whatsapp-template-row__status" data-status={stored?.metaStatus ?? "missing"}>{stored ? messageStatusLabel(stored.metaStatus) : "Aguardando sincronização"}</span>
                {editable
                  ? <Button variant="outline" size="sm" onClick={() => setEditing(t)} aria-label={action + " · " + t.label}><Pencil size={15} aria-hidden="true" /> {action}</Button>
                  : <Button variant="outline" size="sm" disabled={!!tpl.refreshingKey}
                    loading={tpl.refreshingKey === t.type + ":whatsapp"}
                    onClick={() => {
                      if (stored && ["submitted","paused","submission_unknown"].includes(stored.metaStatus ?? "")) void tpl.refreshMetaStatus(t.type, "whatsapp");
                      else void tpl.reload();
                    }} aria-label={"Atualizar estado · " + t.label}>Atualizar estado</Button>}
              </div>
            </li>;
          })}
        </ul>
      </DataPanel>
    </>}
    {editing && <TemplateEditor key={editing.type} me={props.me} initialType={editing.type} definition={editing} onClose={() => { setEditing(null); void tpl.reload(); }} />}
  </div>;
}
