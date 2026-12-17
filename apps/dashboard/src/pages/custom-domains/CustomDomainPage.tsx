import { validDomain } from "../address-validation.js";
import React, { useState } from "react";
import { Copy, Check, Globe, ExternalLink } from "lucide-react";
import { Button } from "../../components/Button.js";
import { PageHeader } from "../../components/PageHeader.js";
import { SectionHeader } from "../../components/SectionHeader.js";
import { SetupGuide } from "../../components/SetupGuide.js";
import { ConfirmDialog } from "../../components/ConfirmDialog.js";
import { PageLoader } from "../../components/PageLoader.js";
import { useDomainsPage } from "./useDomainsPage.js";
import { showToast } from "../../components/Toast.js";

function domainStatus(domain: import("../../api/endpoints/merchants.js").DomainEntry) {
  if (domain.verified) return "DNS verificado";
  if (!domain.cname_target || domain.cname_target === "stores.zyon.com" || !domain.txt_name || !domain.txt_value) return "Configuração indisponível";
  if (domain.cname_verified && !domain.txt_verified) return "Falta confirmar o TXT";
  if (domain.txt_verified && !domain.cname_verified) return "Falta confirmar o CNAME";
  return "Aguardando verificação";
}

export function CustomDomainPage({ slug }: { slug?: string | null }) {
  const vm = useDomainsPage();
  const { state, setNewDomain, addDomain, verifyDomain, removeDomain } = vm;
  const valid = validDomain(state.newDomain);
  const invalid = Boolean(state.newDomain.trim()) && !valid;
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [pendingRemoval, setPendingRemoval] = useState<{ id: string; domain: string } | null>(null);
  const copy = async (text: string, id: string) => {
    try { await navigator.clipboard.writeText(text); setCopiedId(id); showToast("success", "Registro copiado"); }
    catch { showToast("error", "Não foi possível copiar. Selecione e copie o valor manualmente."); }
  };
  return <div className="page-container domain-page">
    <PageHeader title="Domínio" description="Conecte o endereço da sua loja e confira o acesso seguro antes de divulgá-lo." />
    {state.loading ? <PageLoader /> : <>
      {state.error && <div className="ui-notice ui-notice--error" role="alert"><p>{state.error}</p><Button variant="outline" size="sm" onClick={vm.reload}>Tentar novamente</Button></div>}
      <SetupGuide title="Passo a passo para conectar o domínio" defaultOpen={state.domains.length === 0} steps={[
        { title: "Adicione o endereço", description: "Informe o domínio que você possui e deseja usar na loja." },
        { title: "Configure o CNAME e o TXT", description: "Crie os dois registros no painel DNS do seu provedor usando os nomes e valores exibidos acima." },
        { title: "Verifique e confira a loja", description: "Volte para verificar o apontamento. Depois, abra o endereço por HTTPS e confira a loja antes de divulgá-lo." },
      ]} />
      <div className="configuration-layout">
        <div className="configuration-sections">
          <section className="configuration-section">
            <SectionHeader title="Adicionar endereço" subtitle="Tenha acesso ao painel da empresa onde seu domínio está registrado." />
            <form onSubmit={event => { event.preventDefault(); if (!state.adding && valid) void addDomain(); }}>
              <label className="ui-field-label" htmlFor="store-domain">Domínio da loja</label>
              <div className="domain-page__input-row">
                <input id="store-domain" type="text" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="loja.suaempresa.com.br" aria-invalid={invalid} aria-describedby={invalid ? "store-domain-error" : "store-domain-help"} value={state.newDomain} onChange={event => setNewDomain(event.target.value)} disabled={state.adding} />
                <Button type="submit" loading={state.adding} disabled={!valid}>Adicionar domínio</Button>
              </div>
              {invalid && <p className="form-field-error" id="store-domain-error" role="alert">Informe apenas o domínio, como loja.suaempresa.com.br, sem https:// ou caminho.</p>}
              <p id="store-domain-help" className="ui-field-help">Informe apenas o endereço, sem https:// ou caminhos de páginas.</p>
            </form>
          </section>
          {state.domains.length > 0 && <section>
            <SectionHeader title="Seus domínios" />
            <div className="domain-page__list">{state.domains.map(domain => <article key={domain.id} className="domain-entry">
              <header className="domain-entry__header">
                <div><h3><Globe size={17} aria-hidden="true" />{domain.domain}</h3><span className={"ui-status " + (domain.verified ? "ui-status--success" : "ui-status--warning")}>{domainStatus(domain)}</span></div>
                <Button variant="ghost" size="sm" disabled={removing === domain.id} onClick={() => setPendingRemoval({ id: domain.id, domain: domain.domain })}>Remover</Button>
              </header>
              {domain.verified ? <div className="domain-entry__verified">
                <p>{domain.verified_at ? "DNS verificado em " + new Date(domain.verified_at).toLocaleDateString("pt-BR") + ". " : "Apontamento confirmado. "}Abra o endereço e confira se a loja correta carrega com conexão segura.</p>
                <a className="zyn-btn zyn-btn--outline zyn-btn--sm" href={"https://" + domain.domain + (slug ? "/store/" + encodeURIComponent(slug) : "/")} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} aria-hidden="true" /> Conferir loja</a>
              </div> : <div className="domain-entry__setup">
                {!domain.cname_target || domain.cname_target === "stores.zyon.com" || !domain.txt_name || !domain.txt_value ? (
                  <p role="alert">A Zyon ainda não disponibilizou todos os dados deste domínio. Aguarde antes de alterar o DNS ou fale com o suporte.</p>
                ) : <>
                  <p>No painel de DNS do seu provedor, crie os dois registros abaixo. O CNAME aponta para a loja e o TXT confirma que o endereço é seu.</p>
                  <p>Se o provedor completa o domínio automaticamente, remova essa parte dos dois nomes. Para loja.exemplo.com.br, use <code>loja</code> e <code>_zyon-verification.loja</code>. Copie os valores por inteiro.</p>
                  {[
                    { type: "CNAME", host: domain.domain, value: domain.cname_target, ok: domain.cname_verified },
                    { type: "TXT", host: domain.txt_name, value: domain.txt_value, ok: domain.txt_verified },
                  ].map(row => <dl key={row.type} className="domain-records">
                    <div><dt>Tipo</dt><dd><strong>{row.type}</strong>
                      {row.ok !== undefined && <span className={"ui-status ui-status--" + (row.ok ? "success" : "warning")}>{row.ok ? "Confirmado" : "Pendente"}</span>}
                    </dd></div>
                    {[["Nome / host", row.host], ["Valor / destino", row.value]].map(([label, value]) => {
                      const key = domain.id + row.type + label;
                      return <div key={key}><dt>{label}</dt><dd><code>{value}</code>
                        <button type="button" className="ui-icon-button" aria-label={`Copiar ${label.toLowerCase()} do ${row.type}`} onClick={() => void copy(value, key)}>
                          {copiedId === key ? <Check size={16} /> : <Copy size={16} />}
                        </button>
                      </dd></div>;
                    })}
                  </dl>)}
                  <div className="configuration-actions"><Button variant="outline" loading={state.verifying === domain.id} onClick={() => void verifyDomain(domain.id)}>Verificar domínio</Button><span className="ui-field-help">Salve os dois registros antes de verificar. A atualização pode levar algum tempo.</span></div>
                </>}
              </div>}
            </article>)}</div>
          </section>}
        </div>
        <aside className="configuration-aside" aria-label="Orientações sobre domínio">
          <h2>Seu endereço, sua identidade</h2>
          <p>Prefira um subdomínio como loja.suaempresa.com.br. Use o domínio principal somente se o provedor permitir um CNAME visível no DNS público.</p>
          <h2>Antes de compartilhar</h2>
          <p>A verificação confirma o DNS. Confira também se a loja abre por HTTPS, com o conteúdo correto e sem aviso de certificado.</p>
        </aside>
      </div>
    </>}
    <ConfirmDialog open={Boolean(pendingRemoval)} title="Remover domínio da loja?" description={pendingRemoval ? "O endereço " + pendingRemoval.domain + " deixará de estar associado à loja. Os registros no seu provedor DNS não serão removidos por esta ação." : ""} confirmLabel="Remover domínio" onCancel={() => setPendingRemoval(null)} onConfirm={() => { if (!pendingRemoval) return; const id = pendingRemoval.id; setPendingRemoval(null); setRemoving(id); void removeDomain(id).finally(() => setRemoving(null)); }} />
  </div>;
}
