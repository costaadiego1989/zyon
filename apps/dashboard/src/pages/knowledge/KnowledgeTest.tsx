import type { ReactNode } from "react";
import { Database, Send } from "lucide-react";
import "./knowledge-status.css";
import { useEffect, useState, useRef } from "react";
import type {
  KnowledgeStatusResponse,
  KnowledgeAnswer,
} from "../../api/endpoints/knowledge.js";
import { useApi } from "../../hooks/useApi.js";
import { Button } from "../../components/Button.js";
const local = (date: string) =>
  new Date(date).toLocaleString("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "America/Sao_Paulo",
  });
const labels: Record<string, string> = {
  product: "Produto",
  policy: "Política",
  faq: "Pergunta frequente",
  config: "Configuração",
};
export function KnowledgeTest({
  status,
  refreshAction,
}: {
  status: KnowledgeStatusResponse;
  refreshAction?: ReactNode;
}) {
  const api = useApi();
  const [question, setQuestion] = useState(""),
    [result, setResult] = useState<KnowledgeAnswer>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [quota, setQuota] = useState(status.quota);
  const key = useRef(""),
    active = useRef<AbortController | null>(null);
  useEffect(() => {
    setQuota(status.quota);
  }, [status]);
  useEffect(() => () => active.current?.abort(), []);
  async function send() {
    if (active.current || !question.trim() || !quota?.remaining) return;
    const request = new AbortController();
    active.current = request;
    key.current ||= crypto.randomUUID();
    setBusy(true);
    setError("");
    setResult(undefined);
    try {
      const response = await api.testKnowledge(
        question.trim(),
        key.current,
        request.signal
      );
      if (request.signal.aborted) return;
      setQuota(response.quota);
      setResult(response);
      key.current = "";
    } catch {
      if (request.signal.aborted) return;
      setError(
        "Não foi possível confirmar a resposta. Tente novamente com a mesma pergunta para consultar a solicitação."
      );
      const current = await api.getKnowledgeStatus().catch(() => null);
      if (current && !request.signal.aborted) setQuota(current.quota);
    } finally {
      active.current = null;
      if (!request.signal.aborted) setBusy(false);
    }
  }
  const sources = [
    ["Produtos", status.products],
    ["Políticas", status.policies],
    ["Perguntas frequentes", status.faq],
    ["Configurações", status.config],
  ] as const;
  return (
    <section className="knowledge-status" aria-label="Teste da base">
      <aside className="knowledge-index" aria-label="Indexação">
        <h2>
          <Database size={18} aria-hidden="true" /> Conteúdo da base
        </h2>
        <p className="knowledge-total">
          <strong>{status.total}</strong> trechos indexados
        </p>
        <p>Uma mesma fonte pode gerar vários trechos para consulta.</p>
        <dl>
          {sources.map(([name, count]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{count ?? "—"}</dd>
            </div>
          ))}
        </dl>
        <div className="knowledge-sync">
          <h3>Indexação</h3>
          <p>
            {status.pending ?? "—"} em processamento ·{" "}
            <span data-error={!!status.failed}>
              {status.failed ?? "—"} {status.failed === 1 ? "falha" : "falhas"}
            </span>
          </p>
          <p>
            Última atualização
            <br />
            {status.lastIndexedAt
              ? local(status.lastIndexedAt) + " (Brasília)"
              : "Indisponível"}
          </p>
          {refreshAction}
        </div>
      </aside>
      {quota && (
        <div className="knowledge-lab">
          <h2>Teste uma pergunta</h2>
          <p>
            Veja como a IA responde com base no conteúdo da loja. O teste é
            privado e não consome a cota de conversas dos clientes.
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <label htmlFor="knowledge-question">Pergunta sobre a loja</label>
            <textarea
              id="knowledge-question"
              className="zyn-input"
              rows={5}
              aria-describedby="knowledge-quota"
              maxLength={500}
              value={question}
              placeholder="Como funciona a troca de produtos?"
              disabled={busy || !quota.remaining}
              onChange={(e) => {
                setQuestion(e.target.value);
                key.current = "";
                setResult(undefined);
                setError("");
              }}
            />
            <div className="knowledge-actions">
              <div id="knowledge-quota" role="status">
                <strong>
                  {quota.remaining
                    ? `${quota.remaining} de ${quota.limit} perguntas disponíveis`
                    : "Franquia mensal esgotada"}
                </strong>
                <span>Renovação em {local(quota.renewsAt)} (Brasília)</span>
              </div>
              <Button
                type="submit"
                disabled={busy || !quota.remaining || !question.trim()}
              >
                <Send size={15} aria-hidden="true" />
                {busy ? "Consultando…" : "Testar pergunta"}
              </Button>
            </div>
          </form>
          {error && <p role="alert">{error}</p>}
          {result && (
            <div className="knowledge-answer" role="status">
              {result.status === "insufficient" && (
                <p>Não há evidência suficiente na base para responder.</p>
              )}
              {result.status === "duplicate" && (
                <p>
                  Solicitação já registrada. Nenhuma pergunta adicional foi
                  descontada.
                </p>
              )}
              {result.answer && (
                <>
                  <h3>Resposta da base</h3>
                  <p style={{ whiteSpace: "pre-line" }}>{result.answer}</p>
                  <h3>Fontes consultadas</h3>
                  <ol>
                    {result.sources.map((s, i) => (
                      <li key={i}>
                        {labels[s.type] ?? s.type} · {s.id}
                      </li>
                    ))}
                  </ol>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
