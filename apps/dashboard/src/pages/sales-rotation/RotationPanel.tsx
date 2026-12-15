import { FormSelect, FormField } from "../../components/FormField.js";
import React, { useEffect, useState } from "react";
import { ToggleSwitch } from "../../components/ToggleSwitch.js";
import { ArrowUp, ArrowDown, X } from "lucide-react";
import { dashboardJson } from "../../api/http/client.js";
import { DataPanel } from "../../components/DataPanel.js";
import { Button } from "../../components/Button.js";
import type { TeamMember } from "../useTeamPage.js";
import "./sales.css";

type Entry = { id: string; paused: boolean; rateBps: number | null };
type Policy = {
  enabled: boolean;
  version: number;
  mode: string;
  members: Entry[];
  rateBps: number;
  lastSellerId?: string | null;
};
export function RotationPanel({
  merchantId,
  base,
  team,
  onMembers,
}: {
  merchantId: string;
  base: string;
  team: TeamMember[];
  onMembers: () => void;
}) {
  const [draft, set] = useState<Policy>(),
    [busy, setBusy] = useState(false),
    [message, note] = useState(""),
    [attempt, reload] = useState(0);
  const [dirty, setDirty] = useState(false);
  const path = "/merchants/" + encodeURIComponent(merchantId) + "/sales/policy";
  useEffect(() => {
    let live = true;
    dashboardJson<Policy>(base, path)
      .then((p) => {
        if (live) {
          set(p);
          setDirty(false);
          note("");
        }
      })
      .catch(() => {
        if (live) note("Não foi possível carregar o rodízio.");
      });
    return () => {
      live = false;
    };
  }, [base, path, attempt]);
  if (!draft && !message)
    return (
      <section className="panel admin-skeleton" aria-busy="true" aria-label="Carregando rodízio">
        {[1, 2, 3].map((n) => (
          <div key={n} className="skeleton-cell" />
        ))}
      </section>
    );
  if (!draft)
    return (
      <p role="alert">
        {message}{" "}
        {message && (
          <Button
            variant="outline"
            onClick={() => {
              note("");
              set(undefined);
              reload(attempt + 1);
            }}
          >
            Recarregar
          </Button>
        )}
      </p>
    );
  const sellers = new Map(team.filter((m) => m.role === "SELLER").map((m) => [m.userId, m.email]));
  const members = draft.members.filter((m) => sellers.has(m.id));
  const update = (patch: Partial<Policy>) => {
    setDirty(true);
    set({ ...draft, ...patch });
    note("");
  };
  const edit = (index: number, patch: Partial<Entry>) =>
    update({ members: members.map((m, i) => (index === i ? { ...m, ...patch } : m)) });
  const move = (i: number, j: number) => {
    const list = members.slice();
    [list[i], list[j]] = [list[j], list[i]];
    update({ members: list });
  };
  const start = draft.members.findIndex((m) => m.id === draft.lastSellerId) + 1;
  const next = [...draft.members.slice(start), ...draft.members.slice(0, start)].find(
    (m) => !m.paused && sellers.has(m.id)
  );
  const available = [...sellers].filter(([id]) => !members.some((m) => m.id === id));
  const limits = { min: 0, max: 100, step: 0.01, inputMode: "decimal" } as const;
  const standard = Number.isFinite(draft.rateBps) ? String(draft.rateBps / 100) : "";
  return (
    <form
      className="rotation"
      onSubmit={async (ev) => {
        ev.preventDefault();
        if (busy || !dirty) return;
        setBusy(true);
        try {
          const { version, rateBps, enabled, mode } = draft;
          const saved = await dashboardJson<Policy>(base, path, {
            method: "PUT",
            jsonBody: { version, rateBps, enabled, mode, members },
          });
          set(saved);
          setDirty(false);
          note("Rodízio salvo.");
        } catch {
          note("Não foi possível salvar. Recarregue e confira os dados da equipe.");
        } finally {
          setBusy(false);
        }
      }}
    >
      <fieldset disabled={busy}>
        <DataPanel
          title="Distribuição de vendas"
          trailing={
            <div className="rotation-switch">
              <label htmlFor="rotation-enabled">Ativar rodízio</label>
              <ToggleSwitch
                id="rotation-enabled"
                checked={draft.enabled}
                onChange={(enabled) => update({ enabled })}
              />
            </div>
          }
        >
          <div className="rotation-rules">
            <FormSelect
              label="Modelo de distribuição"
              value={draft.mode}
              onChange={(mode) => update({ mode })}
              options={[
                { value: "traditional", label: "Tradicional" },
                { value: "hybrid", label: "Híbrido" },
              ]}
              hint={
                draft.mode === "hybrid"
                  ? "Quem respondeu primeiro recebe a venda assistida. A fila mantém a ordem."
                  : "Cada venda segue a ordem da fila, mesmo quando um vendedor atende o cliente."
              }
            />
            <FormField
              label="Comissão padrão (%)"
              type="number"
              inputProps={{ ...limits, required: true }}
              value={standard}
              onChange={(value) => update({ rateBps: value ? Math.round(Number(value) * 100) : NaN })}
              hint="Calculada sobre os produtos após descontos e cashback, sem frete nem taxas."
            />
          </div>
        </DataPanel>
        <DataPanel
          title="Fila de vendedores"
          trailing={
            available.length > 0 && (
              <div className="rotation-add">
                <FormSelect
                  label="Adicionar vendedor"
                  value=""
                  options={[
                    { value: "", label: "Adicionar vendedor" },
                    ...available.map(([value, label]) => ({ value, label })),
                  ]}
                  onChange={(id) => {
                    if (id) update({ members: [...members, { id, rateBps: null, paused: false }] });
                  }}
                />
              </div>
            )
          }
        >
          {!members.length ? (
            <div className="rotation-empty">
              {sellers.size ? (
                "Adicione um vendedor à fila para distribuir as vendas."
              ) : (
                <>
                  <p>Convide alguém com a função Vendedor ou altere a função de um membro da equipe.</p>
                  <Button type="button" variant="outline" onClick={onMembers}>
                    Gerenciar membros
                  </Button>
                </>
              )}
            </div>
          ) : (
            <>
              <p className="rotation-note">
                Use a taxa padrão deixando o campo em branco. Vendedores em pausa mantêm a posição.
              </p>
              <div className="rotation-grid rotation-head" aria-hidden="true">
                <span>Ordem</span>
                <span>Vendedor</span>
                <span>Comissão (%)</span>
                <span>Ativo</span>
                <span>Ações</span>
              </div>
              <ol className="rotation-list">
                {members.map((m, i) => {
                  const email = sellers.get(m.id)!;
                  return (
                    <li className="rotation-grid" key={m.id}>
                      <span className="rotation-index">{i + 1}</span>
                      <span className="rotation-name">
                        {email}
                        {m.paused ? (
                          <span className="rotation-paused">Em pausa</span>
                        ) : (
                          draft.enabled && m.id === next?.id && <span className="badge ok">Próximo</span>
                        )}
                      </span>
                      <div className="rotation-rate">
                        <FormField
                          label="Comissão (%)"
                          type="number"
                          inputProps={{ ...limits, "aria-label": "Comissão de " + email }}
                          value={m.rateBps == null ? "" : String(m.rateBps / 100)}
                          placeholder={standard}
                          onChange={(value) =>
                            edit(i, { rateBps: value ? Math.round(Number(value) * 100) : null })
                          }
                        />
                      </div>
                      <div className="rotation-switch">
                        <label htmlFor={"pause-" + m.id}>
                          Ativo<span className="sr-only"> {email}</span>
                        </label>
                        <ToggleSwitch
                          id={"pause-" + m.id}
                          checked={!m.paused}
                          onChange={(active) => edit(i, { paused: !active })}
                        />
                      </div>
                      <div className="rotation-actions">
                        <Button
                          variant="ghost"
                          type="button"
                          aria-label={"Subir " + email}
                          title="Subir"
                          disabled={!i}
                          onClick={() => move(i, i - 1)}
                        >
                          <ArrowUp size={17} />
                        </Button>
                        <Button
                          variant="ghost"
                          type="button"
                          aria-label={"Descer " + email}
                          title="Descer"
                          disabled={i === members.length - 1}
                          onClick={() => move(i, i + 1)}
                        >
                          <ArrowDown size={17} />
                        </Button>
                        <Button
                          variant="ghost"
                          type="button"
                          aria-label={"Retirar " + email}
                          title="Retirar da fila"
                          onClick={() => update({ members: members.filter((x) => x.id !== m.id) })}
                        >
                          <X size={17} />
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </>
          )}
        </DataPanel>
      </fieldset>
      <div className="rotation-footer">
        <div aria-live="polite">
          <strong>
            {!draft.enabled
              ? "Rodízio desligado"
              : next
              ? "Próxima venda automática · " + sellers.get(next.id)
              : "Nenhum vendedor disponível para receber comissão"}
          </strong>
          {dirty && !message && <p>Alterações ainda não salvas</p>}
          {message && <p role={message.startsWith("Não") ? "alert" : "status"}>{message}</p>}
        </div>
        {message.startsWith("Não") && (
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              note("");
              set(undefined);
              reload(attempt + 1);
            }}
          >
            Descartar e recarregar
          </Button>
        )}
        <Button type="submit" disabled={!dirty} loading={busy}>
          Salvar rodízio
        </Button>
      </div>
    </form>
  );
}
