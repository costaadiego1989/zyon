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
export function KnowledgeTest({ status }: { status: KnowledgeStatusResponse }) {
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
  return (
    <section className="configuration-section" aria-label="Teste da base">
      <h2>Indexação</h2>
      <p>
        {status.pending ?? "—"} fontes em processamento · {status.failed ?? "—"}{" "}
        falhas · Última atualização{" "}
        {status.lastIndexedAt ? local(status.lastIndexedAt) : "indisponível"}
      </p>
      {quota && (
        <>
          <h2>Teste uma pergunta</h2>
          <p>
            Confira os trechos que a IA encontra na base da loja. Os testes têm
            franquia própria e ficam fora das conversas dos clientes.
          </p>
          <p role="status">
            {quota.remaining
              ? quota.remaining +
                " de " +
                quota.limit +
                " perguntas disponíveis"
              : "Franquia mensal esgotada"}
            . Renovação em {local(quota.renewsAt)} (Brasília).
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
              rows={3}
              style={{ display: "block", width: "100%", marginBlock: "12px" }}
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
            <Button
              type="submit"
              disabled={busy || !quota.remaining || !question.trim()}
            >
              {busy ? "Consultando…" : "Testar pergunta"}
            </Button>
          </form>
          {error && <p role="alert">{error}</p>}
          {result && (
            <div role="status" style={{ overflowWrap: "anywhere" }}>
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
        </>
      )}
    </section>
  );
}
