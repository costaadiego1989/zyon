import { useEffect, useState } from "react";
import { useApi } from "../../hooks/useApi.js";
import { DashboardHttpError } from "../../api/http/index.js";
import { showToast } from "../../components/Toast.js";
import type { DomainEntry } from "../../api/endpoints/merchants.js";

export interface DomainsPageState {
  domains: DomainEntry[];
  loading: boolean;
  adding: boolean;
  verifying: string | null;
  newDomain: string;
  error: string | null;
}

export function useDomainsPage() {
  const api = useApi();
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [state, setState] = useState<DomainsPageState>({
    domains: [],
    loading: true,
    adding: false,
    verifying: null,
    newDomain: "",
    error: null,
  });

  useEffect(() => {
    let cancelled = false;
    setState(p => ({ ...p, loading: true, error: null }));
    (async () => {
      try {
        const domains = await api.listDomains();
        if (cancelled) return;
        setState((p) => ({ ...p, domains, loading: false }));
      } catch {
        if (!cancelled) setState((p) => ({ ...p, loading: false, error: "Não foi possível carregar os domínios. Tente novamente." }));
      }
    })();
    return () => { cancelled = true; };
  }, [api, loadAttempt]);

  function domainError(raw: string, fallback: string) {
    if (raw.includes("domain_target_unavailable")) return "A Zyon ainda não disponibilizou o destino da loja. Aguarde antes de alterar o DNS ou fale com o suporte.";
    if (raw.includes("dns_verification_unavailable")) return "A consulta ao DNS está indisponível. Tente verificar novamente em alguns minutos.";
    return fallback;
  }

  async function addDomain() {
    const domain = state.newDomain.trim().toLowerCase();
    if (!domain) {
      showToast("error", "Digite um domínio válido");
      return;
    }

    setState((p) => ({ ...p, adding: true, error: null }));
    try {
      const result = await api.addDomain(domain);
      setState((p) => ({
        ...p,
        domains: [{
          id: result.domain_id,
          domain: result.domain,
          verified: false,
          cname_target: result.cname_target,
          txt_name: result.txt_name,
          txt_value: result.txt_value,
        }, ...p.domains],
        newDomain: "",
        adding: false,
      }));
      showToast("success", "Domínio adicionado. Configure os dois registros DNS abaixo.");
    } catch (e) {
      const raw = e instanceof DashboardHttpError ? e.responseBody : e instanceof Error ? e.message : "Erro desconhecido";
      const msg = raw.includes("merchant_not_found") ? "Erro de autenticação. Recarregue a página."
        : raw.includes("domain_already_registered") ? "Domínio já registrado por outra loja."
        : raw.includes("invalid_domain") ? "Formato de domínio inválido. Ex: meusite.com.br"
        : domainError(raw, "Erro ao adicionar domínio. Tente novamente.");
      setState((p) => ({ ...p, adding: false, error: msg }));
      showToast("error", msg);
    }
  }

  async function verifyDomain(domainId: string) {
    setState((p) => ({ ...p, verifying: domainId, error: null }));
    try {
      const result = await api.verifyDomain(domainId);
      setState((p) => ({
        ...p,
        domains: p.domains.map((d) =>
          d.id === domainId
            ? { ...d, ...result }
            : d
        ),
        verifying: null,
      }));
      if (result.verified) {
        showToast("success", `${result.domain} verificado com sucesso`);
      } else {
        const missing = [!result.cname_verified && "CNAME", !result.txt_verified && "TXT"].filter(Boolean);
        showToast("error", `Confira ${missing.join(" e ")} no provedor. Se acabou de salvar, aguarde a atualização do DNS.`);
      }
    } catch (e) {
      const msg = domainError(e instanceof DashboardHttpError ? e.responseBody : "", "Não foi possível verificar o domínio. Tente novamente.");
      setState((p) => ({ ...p, verifying: null, error: msg }));
      showToast("error", msg);
    }
  }

  async function removeDomain(domainId: string) {

    setState((p) => ({ ...p, error: null }));
    try {
      await api.removeDomain(domainId);
      setState((p) => ({
        ...p,
        domains: p.domains.filter((d) => d.id !== domainId),
      }));
      showToast("success", "Domínio removido");
    } catch (e) {
      const msg = e instanceof DashboardHttpError ? e.responseBody.slice(0, 180) : e instanceof Error ? e.message : "Erro ao remover domínio";
      setState((p) => ({ ...p, error: msg }));
      showToast("error", msg);
    }
  }

  return {
    state,
    reload: () => setLoadAttempt(value => value + 1),
    setNewDomain: (domain: string) => setState((p) => ({ ...p, newDomain: domain })),
    addDomain,
    verifyDomain,
    removeDomain,
    dismiss: () => setState((p) => ({ ...p, error: null })),
  };
}
