import { ArrowLeft, Globe, MessageCircle, MessageSquare, MessagesSquare } from "lucide-react";
import React, { useEffect, useMemo, useRef, useState } from "react";

import type { MerchantProfile } from "../../api-client.js";
import {
  marketingApi,
  type MarketingConversation,
  type MarketingConversationDetail,
  type MarketingMessage,
  type MarketingPage,
} from "../../api/marketing.js";
import { PageHeader } from "../../components/PageHeader.js";
import { FilterToolbar, FilterSelect } from "../../components/FilterToolbar.js";
import { Button } from "../../components/Button.js";
import { EmptyState } from "../../components/EmptyState.js";
import { Pagination } from "../../components/Pagination.js";
import { PageLoader } from "../../components/PageLoader.js";
import {
  marketingError,
  originLabel,
  contactName,
  marketingDate,
} from "./marketing-format.js";
import "./marketing.css";

function conversationTitle(item: MarketingConversation) {
  if (item.contactName) return item.contactName;
  if (item.phoneTail) return "Contato • " + item.phoneTail;
  if (item.channel === "whatsapp") return "Contato do WhatsApp";
  if (item.channel === "unknown") return "Contato sem identificação";
  return item.contactId ? "Contato do site" : "Sessão anônima do site";
}

function mergeMessages(
  current: MarketingMessage[],
  incoming: MarketingMessage[]
) {
  const map = new Map(current.map((message) => [message.id, message]));
  for (const message of incoming) map.set(message.id, message);
  return [...map.values()].sort(
    (a, b) =>
      Date.parse(a.createdAt) - Date.parse(b.createdAt) ||
      (BigInt(a.sequence ?? "0") < BigInt(b.sequence ?? "0") ? -1 : 1)
  );
}
const messageStatus: Record<MarketingMessage["status"], string> = {
  queued: "Na fila",
  sending: "Verificando envio",
  accepted: "Aceita pelo provedor",
  delivered: "Entregue",
  read: "Lida",
  failed: "Falha no envio",
  suppressed: "Não enviada",
  unknown: "Resultado incerto",
  recorded: "Registro histórico",
};

export function ConversationsPage({
  apiBaseUrl,
  me,
  initialConversationId,
  whatsappQueueRevision,
  onContact,
  onMarketing,
}: {
  apiBaseUrl: string;
  me: Pick<MerchantProfile, "user_id"> | null;
  whatsappQueueRevision?: number;
  initialConversationId?: string;
  onContact?: (id: string) => void;
  onMarketing?: () => void;
}) {
  const embedded = whatsappQueueRevision !== undefined;
  const api = useMemo(() => marketingApi(apiBaseUrl), [apiBaseUrl]);
  const [filters, setFilters] = useState({
    channel: embedded ? "whatsapp" : "",
    mode: "",
    assignment: "",
    search: "",
    offset: 0,
  });
  const [page, setPage] = useState<MarketingPage<MarketingConversation>>({
    items: [],
    total: 0,
  });
  const [selected, setSelected] = useState<string | null>(
    initialConversationId ?? null
  );
  const [detail, setDetail] = useState<MarketingConversationDetail | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [older, setOlder] = useState(false);
  const [listError, setListError] = useState("");
  const [error, setError] = useState("");
  const [text, setText] = useState("");
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);
  const currentId = useRef(selected);
  currentId.current = selected;
  const request = useRef<{ text: string; id: string } | null>(null);
  useEffect(() => {
    if (initialConversationId) setSelected(initialConversationId);
  }, [initialConversationId]);
  useEffect(() => {
    let active = true;
    let pending = false;
    setLoading(true);
    const read = async () => {
      if (pending) return;
      pending = true;
      try {
        const value = await api.conversations({ ...filters, limit: 25 });
        if (active) {
          setPage(value);
          setListError("");
        }
      } catch (error) {
        if (active) setListError(marketingError(error));
      } finally {
        pending = false;
        if (active) setLoading(false);
      }
    };
    const timer = filters.search ? setTimeout(read, 250) : undefined;
    if (!filters.search) void read();
    const refresh = () => { if (!document.hidden) void read(); };
    const interval = setInterval(refresh, 10000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      active = false;
      clearTimeout(timer);
      clearInterval(interval);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [api, filters, revision, whatsappQueueRevision]);
  useEffect(() => {
    setDetail(null);
    setText("");
    setError("");
    setNotice("");
    request.current = null;
    if (!selected) return;
    let active = true,
      pending = false;
    const read = async () => {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const value = await api.conversation(selected);
        if (active)
          setDetail((previous) => {
            if (
              previous?.conversation.id === selected &&
              previous.conversation.version > value.conversation.version
            )
              return previous;
            return {
              ...value,
              messages:
                previous?.conversation.id === selected
                  ? mergeMessages(previous.messages, value.messages)
                  : value.messages,
              before:
                previous?.conversation.id === selected &&
                previous.messages.length > 50
                  ? previous.before
                  : value.before,
              hasMore:
                previous?.conversation.id === selected &&
                previous.messages.length > 50
                  ? previous.hasMore
                  : value.hasMore,
            };
          });
      } catch (error) {
        if (active) {
          setDetail(previous => previous ? { ...previous, cart: null } : null);
          setError(marketingError(error));
        }
      } finally {
        pending = false;
      }
    };
    void read();
    const timer = setInterval(() => void read(), 3000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [api, selected]);
  const cartExpiry = detail?.cart?.expiresAt;
  useEffect(() => {
    if (!cartExpiry) return;
    const expire = () => setDetail(previous => previous?.cart?.expiresAt === cartExpiry
      ? { ...previous, cart: null } : previous);
    const remaining = Date.parse(cartExpiry) - Date.now();
    if (!Number.isFinite(remaining) || remaining <= 0) { expire(); return; }
    // Longer-lived carts are also checked on each refresh and render.
    if (remaining > 2147483647) return;
    const timer = setTimeout(expire, remaining);
    return () => clearTimeout(timer);
  }, [cartExpiry]);
  const filter = (
    key: "channel" | "mode" | "assignment" | "search",
    value: string
  ) => setFilters((previous) => ({ ...previous, [key]: value, offset: 0 }));
  const ownership = async (action: "claim" | "release") => {
    if (!detail) return;
    const id = detail.conversation.id;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const conversation = await api.ownership(
        id,
        action,
        detail.conversation.version
      );
      if (currentId.current === id)
        setDetail((previous) =>
          previous ? { ...previous, conversation, cart: null } : previous
        );
      setRevision((value) => value + 1);
    } catch (error) {
      if (currentId.current === id) setError(marketingError(error));
    } finally {
      setBusy(false);
    }
  };
  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!detail || !text.trim()) return;
    const id = detail.conversation.id;
    const content = text.trim();
    setBusy(true);
    setError("");
    setNotice("");
    if (request.current?.text !== content)
      request.current = { text: content, id: crypto.randomUUID() };
    try {
      const result = await api.reply(
        id,
        content,
        request.current.id,
        detail.conversation.version
      );
      if (currentId.current === id) {
        setDetail((previous) =>
          previous
            ? {
                ...previous,
                conversation: result.conversation,
                messages: mergeMessages(previous.messages, [result.message]),
              }
            : previous
        );
        setText("");
        request.current = null;
        setNotice(
          result.message.status === "unknown"
            ? "O resultado do envio é incerto. A mensagem não será repetida automaticamente."
            : result.message.status === "accepted"
            ? detail.conversation.channel === "site"
              ? "Resposta publicada no site."
              : "Mensagem aceita pelo provedor. Aguardando confirmação de entrega."
            : "A mensagem não foi enviada. Confira a situação no histórico."
        );
      }
      setRevision((value) => value + 1);
    } catch (error) {
      if (currentId.current === id) setError(marketingError(error));
    } finally {
      setBusy(false);
    }
  };
  const loadOlder = async () => {
    if (!detail?.before) return;
    const id = detail.conversation.id;
    setOlder(true);
    try {
      const value = await api.conversation(id, detail.before);
      if (currentId.current === id)
        setDetail((previous) =>
          previous
            ? {
                ...previous,
                messages: mergeMessages(value.messages, previous.messages),
                before: value.before,
                hasMore: value.hasMore,
              }
            : previous
        );
    } catch (error) {
      if (currentId.current === id) setError(marketingError(error));
    } finally {
      setOlder(false);
    }
  };
  const lastBuyer = detail?.messages.slice().reverse().find(message => message.role === "buyer");
  const cart = detail?.cart && Date.parse(detail.cart.expiresAt) > Date.now() ? detail.cart : null;
  const conversation = detail?.conversation;
  const own =
    conversation?.mode === "human" &&
    conversation.assignedUserId === me?.user_id;
  const expired =
    conversation?.channel === "whatsapp" &&
    Date.now() - Date.parse(conversation.lastInboundAt) >= 86400000;
  return (
    <div className={embedded ? "marketing-page conversations-page wa-history" : "page-container marketing-page conversations-page"}>
      {embedded ? <h2>Conversas do WhatsApp</h2> : <PageHeader
        title="Conversas"
        description="Atenda pelo site e WhatsApp e acompanhe o trabalho da IA."
      />}
      <FilterToolbar edgeToEdge
        tabs={embedded ? [] : [
          { key: "", label: "Todos os canais", icon: <MessagesSquare size={16} /> },
          { key: "whatsapp", label: "WhatsApp", icon: <MessageCircle size={16} /> },
          { key: "site", label: "Site", icon: <Globe size={16} /> },
        ]}
        activeTab={filters.channel}
        onTabChange={(value) => filter("channel", value)}
        search={filters.search}
        onSearchChange={(value) => filter("search", value)}
        searchWidth="100%"
        searchPlaceholder="Nome ou telefone"
        extra={
          <>
            <FilterSelect
              width="100%"
              value={filters.mode}
              onChange={(value) => filter("mode", value)}
              placeholder="IA e equipe"
              options={[
                { value: "ai", label: "Com a IA" },
                { value: "human", label: "Com a equipe" },
              ]}
            />
            <FilterSelect
              width="100%"
              value={filters.assignment}
              onChange={(value) => filter("assignment", value)}
              placeholder="Todos os responsáveis"
              options={[
                { value: "mine", label: "Meus atendimentos" },
                { value: "unassigned", label: "Sem agente humano" },
              ]}
            />
          </>
        }
      />
      {(listError || error) && (
        <div role="alert" className="marketing-notice">
          {listError || error}
          <Button
            variant="outline"
            onClick={() => {
              setRevision((value) => value + 1);
              if (selected) {
                const id = selected;
                void api
                  .conversation(id)
                  .then((value) => {
                    if (currentId.current === id) {
                      setDetail(value);
                      setError("");
                    }
                  })
                  .catch((error) => setError(marketingError(error)));
              }
            }}
          >
            Atualizar dados
          </Button>
        </div>
      )}
      <div
        className="marketing-inbox"
        data-selected={selected ? "true" : "false"}
      >
        <aside className="marketing-threads" aria-label="Lista de conversas">
          {loading ? (
            <PageLoader variant="section" />
          ) : listError && !page.items.length ? null : page.items.length ? (
            <>
              <p className="marketing-thread-count">
                {page.total.toLocaleString("pt-BR")} {page.total === 1 ? "conversa" : "conversas"}
              </p>
              {page.items.map((item) => (
                <button
                  type="button"
                  className="marketing-thread"
                  key={item.id}
                  aria-pressed={selected === item.id}
                  onClick={() => setSelected(item.id)}
                >
                  <span className="thread-channel" aria-hidden="true">
                    {item.channel === "whatsapp" ? <MessageCircle size={18} /> :
                      item.channel === "site" ? <Globe size={18} /> : <MessageSquare size={18} />}
                  </span>
                  <strong>
                    {conversationTitle(item)}
                  </strong>
                  <span className="marketing-thread-preview">
                    {item.preview?.trim() || "Sem prévia disponível"}
                  </span>
                  <span className="thread-meta">
                    <span>{originLabel(item.channel)} · {item.channel === "unknown"
                      ? "Somente leitura" : item.mode === "ai" ? "IA"
                      : item.assignedUserId === me?.user_id ? "Seu atendimento" : "Outro agente"}</span>
                    <time dateTime={item.updatedAt} title={marketingDate(item.updatedAt)}>
                      {new Date(item.updatedAt).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}
                    </time>
                  </span>
                </button>
              ))}
              <Pagination
                page={filters.offset / 25 + 1}
                pageSize={25}
                total={page.total}
                onChange={(value) =>
                  setFilters((previous) => ({
                    ...previous,
                    offset: (value - 1) * 25,
                  }))
                }
              />
            </>
          ) : (
            <EmptyState
              icon={MessageSquare}
              title="Nenhuma conversa neste filtro"
              description={embedded ? "As mensagens recebidas pelo WhatsApp aparecerão aqui." : "Novos atendimentos do site e WhatsApp aparecerão aqui."}
            />
          )}
        </aside>
        <section
          className="marketing-thread-detail"
          aria-label="Conversa selecionada"
        >
          {selected ? (
            <>
              <Button
                variant="ghost"
                className="marketing-back"
                onClick={() => setSelected(null)}
              >
                <ArrowLeft size={16} aria-hidden="true" /> Voltar à lista
              </Button>
              {!detail ? (
                !error && <PageLoader variant="section" />
              ) : (
                <>
                  <header className="marketing-thread-header">
                    <div>
                      <h2>
                        {detail.contact
                          ? contactName(detail.contact)
                          : conversationTitle(detail.conversation)}
                      </h2>
                      <p>
                        {originLabel(detail.conversation.channel)} ·{" "}
                        {detail.conversation.channel === "unknown"
                          ? "Histórico anterior (somente leitura)"
                          : detail.conversation.mode === "ai"
                          ? "IA ativa"
                          : own
                          ? "Atendimento com você"
                          : "Atendimento com outro agente"}
                      </p>
                    </div>
                    <div className="marketing-actions">
                      {detail.contact && onContact && (
                        <Button
                          variant="outline"
                          onClick={() => onContact(detail.contact!.id)}
                        >
                          Ver contato
                        </Button>
                      )}
                      {detail.conversation.mode === "ai" ? (
                        <Button
                          loading={busy}
                          disabled={detail.conversation.channel === "unknown"}
                          onClick={() => void ownership("claim")}
                        >
                          Assumir conversa
                        </Button>
                      ) : (
                        <Button
                          loading={busy}
                          disabled={!own}
                          onClick={() => void ownership("release")}
                        >
                          Finalizar atendimento
                        </Button>
                      )}
                    </div>
                  </header>
                  {own && (
                    <section className="marketing-handoff" aria-label="Resumo do atendimento">
                      <strong>Conversa · {originLabel(detail.conversation.channel)}</strong>
                      {detail.conversation.pendingQuestion
                        ? <p>Dúvida pendente · {detail.conversation.pendingQuestion}</p>
                        : lastBuyer && <p>Última mensagem do comprador · {lastBuyer.content}</p>}
                      {cart ? (
                        <>
                          <p>{cart.source === "site" ? "Carrinho da vitrine" : "Carrinho do WhatsApp"} atualizado em {new Date(cart.updatedAt).toLocaleString("pt-BR")}</p>
                          <p>{cart.stage === "pending_payment"
                            ? "Pagamento pendente. Confira a tentativa atual antes de pedir outro pagamento."
                            : cart.stage === "changed"
                            ? "Carrinho alterado após a abertura do checkout. Confira os itens com o comprador."
                            : cart.stage === "checkout" ? "Checkout iniciado." : "Carrinho em aberto."}</p>
                          <ul>{cart.items.map((item, index) =>
                            <li key={index}>{item.quantity} × {item.name} · {item.variant}</li>)}</ul>
                          <p>Total dos itens após desconto · {(cart.totalCents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}</p>
                          <small>Confira preço, estoque e regras antes de alterar o pedido. O checkout confirma frete e total final.</small>
                        </>
                      ) : <p>Carrinho indisponível</p>}
                      {expired && <p>Aguarde uma nova mensagem para responder no WhatsApp.</p>}
                    </section>
                  )}
                  {detail.hasMore && (
                    <Button
                      variant="ghost"
                      loading={older}
                      onClick={() => void loadOlder()}
                    >
                      Carregar mensagens anteriores
                    </Button>
                  )}
                  <ol
                    className="marketing-messages"
                    role="log"
                    aria-label="Mensagens da conversa"
                    aria-live="polite"
                  >
                    {detail.messages.map((message) => (
                      <li key={message.id} data-role={message.role}>
                        <div>
                          <small>
                            {message.role === "buyer"
                              ? "Cliente"
                              : message.role === "agent"
                              ? "Equipe"
                              : message.role === "ai"
                              ? "IA"
                              : "Sistema"}{" "}
                            · {marketingDate(message.createdAt)}
                          </small>
                          <p>{message.content}</p>
                          {message.role !== "buyer" &&
                            message.role !== "system" && (
                              <small>
                                {detail.conversation.channel === "site" &&
                                message.status === "accepted"
                                  ? "Publicada no site"
                                  : messageStatus[message.status]}
                              </small>
                            )}
                        </div>
                      </li>
                    ))}
                  </ol>
                  {expired && (
                    <div className="marketing-notice">
                      <p>
                        A janela de 24 horas do WhatsApp terminou. Aguarde uma
                        nova mensagem do cliente ou use uma campanha com
                        template aprovado e autorização.
                      </p>
                      {onMarketing && (
                        <Button variant="outline" onClick={onMarketing}>
                          Abrir campanhas
                        </Button>
                      )}
                    </div>
                  )}
                  {notice && (
                    <p role="status" className="marketing-notice">
                      {notice}
                    </p>
                  )}
                  <form
                    className="marketing-reply marketing-form"
                    onSubmit={send}
                  >
                    <label>
                      Responder ao cliente
                      <textarea
                        value={text}
                        maxLength={4000}
                        required
                        disabled={!own || expired || busy}
                        onChange={(event) => setText(event.target.value)}
                        placeholder={
                          own
                            ? "Escreva sua resposta"
                            : "Assuma a conversa para responder"
                        }
                      />
                    </label>
                    <Button
                      type="submit"
                      loading={busy}
                      disabled={!own || expired || !text.trim()}
                    >
                      Enviar resposta
                    </Button>
                    {own && (
                      <p className="marketing-help">
                        A IA fica pausada até você finalizar o atendimento.
                      </p>
                    )}
                  </form>
                </>
              )}
            </>
          ) : (
            <EmptyState
              icon={MessageSquare}
              title="Selecione uma conversa"
              description="Leia o histórico, assuma o atendimento e responda no canal do cliente."
            />
          )}
        </section>
      </div>
    </div>
  );
}
