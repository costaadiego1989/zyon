import { CheckCircle2, CircleAlert, Clock3, FileVideo, MessageSquare, MessageSquareQuote, Star, Video, XCircle } from "lucide-react";
import { PageHeader } from "../../components/PageHeader.js";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { MerchantProfile } from "../../api-client.js";
import type { Product } from "../../api/endpoints/catalog.js";
import { dashboardJson } from "../../api/http/client.js";
import { DashboardHttpError } from "../../api/http/error.js";
import { Button } from "../../components/Button.js";
import { EmptyState } from "../../components/EmptyState.js";
import { FilterSelect } from "../../components/FilterToolbar.js";
import { PageLoader } from "../../components/PageLoader.js";
import { Pagination } from "../../components/Pagination.js";
import { PeriodFilter } from "../../components/PeriodFilter.js";
import { SectionHeader } from "../../components/SectionHeader.js";
import { Modal } from "../../components/Modal.js";
import { TabBar } from "../../components/TabBar.js";
import { showToast } from "../../components/Toast.js";
import { useCatalogApi } from "../../hooks/api/useCatalogApi.js";
import { StatCard, StatCardGroup } from "../overview/components/StatCard.js";
import "./reviews.css";

type ReviewKind = "testimonial" | "video";
type ModerationStatus = "all" | "pending" | "approved" | "rejected";
type ReviewStatus = Exclude<ModerationStatus, "all">;
type ReviewPeriod = "all" | "today" | "7d" | "15d" | "30d";

interface ProductReview {
  id: string;
  kind: ReviewKind;
  productId: string;
  productName: string;
  source: string;
  moderationStatus: Exclude<ModerationStatus, "all">;
  isPublished: boolean;
  createdAt: string;
  updatedAt: string;
  authorName?: string;
  authorAvatarUrl?: string | null;
  body?: string;
  rating?: number | null;
  title?: string;
  videoUrl?: string;
  thumbnailUrl?: string | null;
  durationSeconds?: number | null;
}

interface ReviewPageResponse {
  items: ProductReview[];
  page: number;
  pageSize: number;
  total: number;
}

interface ReviewStats {
  total: number;
  pending: number;
  approved: number;
  rejected: number;
}

export interface ReviewsLoadError {
  title: string;
  description: string;
  retryAfterSeconds?: number;
}

export interface ReviewsPageProps {
  apiBaseUrl: string;
  me: MerchantProfile | null;
}

const PAGE_SIZE = 20;
const EMPTY_REVIEW_STATS: ReviewStats = { total: 0, pending: 0, approved: 0, rejected: 0 };
const PERIOD_PRESETS = [
  { key: "all", label: "Todos" },
  { key: "today", label: "Hoje" },
  { key: "7d", label: "Últimos 7 dias" },
  { key: "15d", label: "Últimos 15 dias" },
  { key: "30d", label: "Últimos 30 dias" },
] as const;

export function reviewLoadError(error: unknown): ReviewsLoadError {
  if (error instanceof DashboardHttpError) {
    if (error.status === 429) {
      const retryAfterSeconds = error.retryAfterSeconds;
      const wait = retryAfterSeconds ? ` Aguarde ${formatRetryDelay(retryAfterSeconds)} antes de tentar novamente.` : " Aguarde um instante antes de tentar novamente.";
      return {
        title: "Muitas atualizações em sequência",
        description: `As avaliações continuam seguras; o servidor só precisa de uma pausa.${wait}`,
        retryAfterSeconds,
      };
    }
    if (error.status === 0) {
      return {
        title: "Não foi possível conectar ao servidor",
        description: "Confira sua conexão e tente atualizar as avaliações novamente.",
      };
    }
    if (error.status === 403) {
      return {
        title: "Sem permissão para acessar avaliações",
        description: "Use uma conta com acesso à moderação de produtos ou fale com o administrador da loja.",
      };
    }
  }
  return {
    title: "Não foi possível carregar as avaliações",
    description: "Tente atualizar novamente. Se o problema continuar, volte em alguns minutos.",
  };
}

function formatRetryDelay(seconds: number): string {
  if (seconds < 60) return `${seconds} ${seconds === 1 ? "segundo" : "segundos"}`;
  const minutes = Math.ceil(seconds / 60);
  return `${minutes} ${minutes === 1 ? "minuto" : "minutos"}`;
}

/** Merchant moderation inbox for buyer-written and buyer-video reviews. */
export function ReviewsPage({ apiBaseUrl, me }: ReviewsPageProps) {
  const catalog = useCatalogApi();
  const merchantId = me?.id;
  const [kind, setKind] = useState<ReviewKind>("testimonial");
  const [status, setStatus] = useState<ModerationStatus>("pending");
  const [productId, setProductId] = useState("");
  const [productQuery, setProductQuery] = useState("");
  const productListId = React.useId();
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [period, setPeriod] = useState<ReviewPeriod>("all");
  const [page, setPage] = useState(1);
  const [reviews, setReviews] = useState<ReviewPageResponse>({ items: [], page: 1, pageSize: PAGE_SIZE, total: 0 });
  const [stats, setStats] = useState<ReviewStats>(EMPTY_REVIEW_STATS);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [productsLoading, setProductsLoading] = useState(true);
  const [error, setError] = useState<ReviewsLoadError | null>(null);
  const [retryAfterSeconds, setRetryAfterSeconds] = useState<number | null>(null);
  const [selected, setSelected] = useState<ProductReview | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const loadRequestId = useRef(0);
  const moderationBusy = useRef(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [productsError, setProductsError] = useState(false);
  const [productsReload, setProductsReload] = useState(0);

  const load = useCallback(async () => {
    if (!merchantId) return;
    const requestId = ++loadRequestId.current;
    setLoading(true);
    setError(null);
    setRetryAfterSeconds(null);
    const requestReviews = (moderationStatus?: ReviewStatus, requestedPage = 1, requestedPageSize = 1) => {
      const params = new URLSearchParams({ kind, page: String(requestedPage), pageSize: String(requestedPageSize) });
      if (moderationStatus) params.set("moderationStatus", moderationStatus);
      if (productId) params.set("productId", productId);
      if (dateFrom) params.set("dateFrom", dateFrom);
      if (dateTo) params.set("dateTo", dateTo);
      return dashboardJson<ReviewPageResponse>(
        apiBaseUrl,
        `/merchants/${encodeURIComponent(merchantId)}/reviews?${params.toString()}`,
        { method: "GET" },
      );
    };
    try {
      const requestedStatus = status === "all" ? undefined : status;
      const requestedStatuses: ReviewStatus[] = ["pending", "approved", "rejected"];
      const missingStatuses = requestedStatuses.filter((candidate) => candidate !== requestedStatus);
      const [next, ...remaining] = await Promise.all([
        requestReviews(requestedStatus, page, PAGE_SIZE),
        ...(status === "all" ? [] : [requestReviews()]),
        ...missingStatuses.map((candidate) => requestReviews(candidate)),
      ]);
      if (requestId !== loadRequestId.current) return;
      const total = status === "all" ? next : remaining.shift()!;
      const counts = Object.fromEntries(
        remaining.map((response, index) => [missingStatuses[index], response.total]),
      ) as Partial<Record<ReviewStatus, number>>;
      if (requestedStatus) counts[requestedStatus] = next.total;
      setReviews(next);
      const lastPage = Math.max(1, Math.ceil(next.total / PAGE_SIZE));
      if (page > lastPage) setPage(lastPage);
      setStats({
        total: total.total,
        pending: counts.pending ?? 0,
        approved: counts.approved ?? 0,
        rejected: counts.rejected ?? 0,
      });
    } catch (caught) {
      if (requestId !== loadRequestId.current) return;
      const nextError = reviewLoadError(caught);
      setError(nextError);
      setRetryAfterSeconds(nextError.retryAfterSeconds ?? null);
    } finally {
      if (requestId === loadRequestId.current) setLoading(false);
    }
  }, [apiBaseUrl, dateFrom, dateTo, kind, merchantId, page, productId, status]);

  useEffect(() => {
    setLoading(true);
    const timeout = window.setTimeout(() => void load(), 180);
    return () => { window.clearTimeout(timeout); loadRequestId.current += 1; };
  }, [load]);

  useEffect(() => {
    if (!retryAfterSeconds) return;
    const interval = window.setInterval(() => {
      setRetryAfterSeconds((current) => current && current > 1 ? current - 1 : null);
    }, 1_000);
    return () => window.clearInterval(interval);
  }, [retryAfterSeconds]);

  useEffect(() => {
    if (!merchantId) return;
    let cancelled = false;
    setProductsLoading(true); setProductsError(false);
    catalog.listProducts(merchantId, { limit: 200 })
      .then((result) => {
        if (!cancelled) setProducts(result.products);
      })
      .catch(() => {
        if (!cancelled) { setProducts([]); setProductsError(true); }
      })
      .finally(() => {
        if (!cancelled) setProductsLoading(false);
      });
    return () => { cancelled = true; };
  }, [catalog, merchantId, productsReload]);

  const resetPage = (change: () => void) => {
    change();
    setPage(1);
  };

  const setReviewPeriod = (next: ReviewPeriod) => {
    const range = dateRangeForPeriod(next);
    resetPage(() => {
      setPeriod(next);
      setDateFrom(range.from);
      setDateTo(range.to);
    });
  };

  const setReviewDate = (field: "from" | "to", value: string) => {
    resetPage(() => {
      if (field === "from") setDateFrom(value);
      else setDateTo(value);
      setPeriod("all");
    });
  };

  const moderate = async (review: ProductReview, nextStatus: "approved" | "rejected") => {
    if (!merchantId || moderationBusy.current) return;
    moderationBusy.current = true; setActionError(null);
    setBusyId(review.id);
    try {
      const segment = review.kind === "testimonial" ? "testimonials" : "videos";
      await dashboardJson(
        apiBaseUrl,
        `/merchants/${encodeURIComponent(merchantId)}/products/${encodeURIComponent(review.productId)}/${segment}/${encodeURIComponent(review.id)}/moderate`,
        { method: "POST", jsonBody: { moderationStatus: nextStatus, isPublished: nextStatus === "approved" } },
      );
      setSelected(null);
      showToast("success", nextStatus === "approved" ? "Avaliação aprovada e publicada." : "Avaliação rejeitada.");
      await load();
    } catch (caught) {
      setActionError("Não foi possível atualizar a avaliação. A decisão anterior foi mantida. Tente novamente.");
    } finally {
      moderationBusy.current = false; setBusyId(null);
    }
  };

  const panelTitle = selected?.kind === "video" ? "Avaliação em vídeo" : "Avaliação escrita";
  const currentProducts = useMemo(
    () => {
      const counts = new Map<string, number>();
      products.forEach(item => counts.set(item.name, (counts.get(item.name) ?? 0) + 1));
      return products.map((item, index) => ({
        id: item.id,
        label: counts.get(item.name) === 1 ? item.name : item.name + " · " + (item.variants?.[0]?.sku || "Opção " + (index + 1)),
      })).sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));
    },
    [products],
  );

  if (!me) return null;

  return (
    <div className="reviews-page page-container">
      <PageHeader title="Avaliações" description="Revise contribuições dos compradores antes que apareçam na página do produto." actions={<>
<Button variant="outline" size="sm" onClick={() => void load()} disabled={loading || retryAfterSeconds !== null}>Atualizar</Button>
</>} />

      {error ? (
        <div role="alert" className="reviews-error">
          <div>
            <CircleAlert size={18} aria-hidden="true" />
            <div>
              <strong>{error.title}</strong>
              <p>{error.description}</p>
            </div>
          </div>
          <Button variant="outline" onClick={() => void load()} disabled={loading || retryAfterSeconds !== null}>
            {retryAfterSeconds ? `Tente novamente em ${formatRetryDelay(retryAfterSeconds)}` : "Tentar novamente"}
          </Button>
        </div>
      ) : null}

      {!error && <StatCardGroup>
        <StatCard label="Recebidas" value={loading ? "—" : stats.total} icon={<MessageSquare size={16} />} />
        <StatCard label="Pendentes" value={loading ? "—" : stats.pending} icon={<Clock3 size={16} />} accent="var(--color-warning)" />
        <StatCard label="Publicadas" value={loading ? "—" : stats.approved} icon={<CheckCircle2 size={16} />} accent="var(--color-success)" />
        <StatCard label="Rejeitadas" value={loading ? "—" : stats.rejected} icon={<XCircle size={16} />} accent="var(--color-error)" />
      </StatCardGroup>}

      <section className="panel reviews-filter-panel" aria-label="Filtros de avaliações">
        <div className="reviews-filter-panel__toolbar">
          <TabBar
            tabs={[
              { key: "testimonial", label: "Avaliações escritas", panelId: "reviews-testimonial-list", icon: <MessageSquareQuote size={16} /> },
              { key: "video", label: "Vídeos", panelId: "reviews-video-list", icon: <Video size={16} /> },
            ]}
            activeTab={kind}
            onTabChange={(next) => resetPage(() => setKind(next as ReviewKind))}
            label="Tipo de avaliação"
          />
          <div className="reviews-filter-panel__controls ui-filter-fields">
            <FilterSelect
              ariaLabel="Status da moderação"
              width={150}
              size="md"
              value={status}
              onChange={(next) => resetPage(() => setStatus(next as ModerationStatus))}
              options={[
                { value: "all", label: "Todos os status" },
                { value: "pending", label: "Pendentes" },
                { value: "approved", label: "Aprovadas" },
                { value: "rejected", label: "Rejeitadas" },
              ]}
            />
            <input type="search" list={productListId} aria-label="Produto" className="zyn-input"
              style={{ width: 260, maxWidth: "100%", minWidth: 0 }}
              placeholder={productsLoading ? "Carregando produtos..." : "Buscar produto"}
              value={productQuery}
              onChange={event => {
                const text = event.target.value;
                setProductQuery(text);
                const selected = currentProducts.find(product => product.label === text);
                if (selected || productId) resetPage(() => setProductId(selected?.id ?? ""));
              }} />
            <datalist id={productListId}>
              {currentProducts.map(product => <option key={product.id} value={product.label} />)}
            </datalist>
          </div>
        </div>
        {productsError && <div className="reviews-products-error" role="alert"><span>Não foi possível carregar os produtos para o filtro. As avaliações continuam disponíveis.</span><Button variant="outline" size="sm" onClick={() => setProductsReload(value => value + 1)}>Atualizar produtos</Button></div>}
        <PeriodFilter
          presets={PERIOD_PRESETS}
          active={dateFrom || dateTo ? period === "all" ? "custom" : period : "all"}
          onPreset={(next) => setReviewPeriod(next as ReviewPeriod)}
          from={dateFrom}
          to={dateTo}
          onDate={setReviewDate}
        />
      </section>

      {!error && <section id={`reviews-${kind}-list`} className="panel reviews-list" aria-busy={loading} role="tabpanel" aria-labelledby={`reviews-${kind}-list-tab`}>
        <div className="reviews-list__header">
          <SectionHeader
            variant="secondary"
            title={kind === "video" ? "Vídeos enviados por clientes" : "Avaliações enviadas por clientes"}
            trailing={<span className="reviews-list__count">{loading ? "Carregando…" : `${reviews.total} resultado${reviews.total === 1 ? "" : "s"}`}</span>}
          />
        </div>

        {loading ? <div className="reviews-list__loading"><PageLoader /></div> : reviews.items.length === 0 ? (
          <div className="reviews-list__empty">
            <EmptyState
              icon={kind === "video" ? FileVideo : MessageSquare}
              title={status === "pending" ? "Nenhuma avaliação pendente" : "Nenhuma avaliação encontrada"}
              action={productQuery || dateFrom || dateTo || status !== "pending" ? <Button variant="outline" onClick={() => { setStatus("pending"); setProductId(""); setProductQuery(""); setReviewPeriod("all"); }}>Limpar filtros</Button> : undefined}
              description={status === "pending"
                ? "Quando um cliente enviar uma avaliação, ela aparecerá aqui para sua decisão."
                : "Ajuste os filtros para consultar outras avaliações."}
            />
          </div>
        ) : (
          <div className="reviews-list__table">
            <table style={{ width: "100%", borderCollapse: "collapse" }}>
              <thead>
                <tr>
                  {[
                    kind === "video" ? "Vídeo" : "Cliente",
                    "Produto",
                    "Situação",
                    "Enviada em",
                    "",
                  ].map((label) => <th key={label} style={headerCellStyle}>{label}</th>)}
                </tr>
              </thead>
              <tbody>
                {reviews.items.map((review) => (
                  <tr key={review.id}>
                    <td style={bodyCellStyle}>
                      {review.kind === "video" ? (
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><FileVideo size={16} /> {review.title || "Vídeo sem título"}</span>
                      ) : (
                        <div>
                          <strong style={{ font: "600 13px var(--font-sans)", color: "var(--color-text)" }}>{review.authorName || "Cliente"}</strong>
                          <ReviewRating value={review.rating} />
                        </div>
                      )}
                    </td>
                    <td style={bodyCellStyle}>{review.productName}</td>
                    <td style={bodyCellStyle}><StatusBadge value={review.moderationStatus} /></td>
                    <td style={bodyCellStyle}>{formatDate(review.createdAt)}</td>
                    <td style={{ ...bodyCellStyle, textAlign: "right" }}>
                      <Button variant="outline" aria-label={"Ver avaliação de " + (review.authorName || "cliente") + " sobre " + review.productName} onClick={() => { setActionError(null); setSelected(review); }}>Ver avaliação</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {!loading && reviews.total > reviews.pageSize ? (
          <Pagination
            page={reviews.page}
            pageSize={reviews.pageSize}
            total={reviews.total}
            onChange={setPage}
          />
        ) : null}
      </section>}

      <Modal isOpen={Boolean(selected)} title={panelTitle} subtitle="Confira o conteúdo antes de decidir o que aparece na loja." presentation="center" size="lg" onClose={() => { if (!busyId) setSelected(null); }} footer={selected?.moderationStatus === "pending" ? <><Button variant="outline" disabled={Boolean(busyId)} onClick={() => void moderate(selected, "rejected")}><XCircle size={16} /> Rejeitar</Button><Button variant="primary" loading={Boolean(busyId)} disabled={Boolean(busyId)} onClick={() => void moderate(selected, "approved")}><CheckCircle2 size={16} /> Aprovar e publicar</Button></> : <Button variant="outline" onClick={() => setSelected(null)}>Fechar</Button>}>
        {actionError && <div className="panel-error" role="alert">{actionError}</div>}
        {selected && <ReviewInspector review={selected} />}
      </Modal>
    </div>
  );
}

function ReviewInspector({ review }: { review: ProductReview }) {
  return (
    <div className="review-inspector" style={{ display: "flex", flexDirection: "column", gap: 24 }}>
      <div style={detailCardStyle}>
        <Detail label="Produto" value={review.productName} />
        <Detail label="Enviada em" value={formatDate(review.createdAt, true)} />
        <Detail label="Status" value={<StatusBadge value={review.moderationStatus} />} />
      </div>

      {review.kind === "testimonial" ? (
        <>
          <div style={detailCardStyle}>
            <Detail label="Cliente" value={review.authorName || "Cliente"} />
            <Detail label="Nota" value={<ReviewRating value={review.rating} expanded />} />
          </div>
          <section>
            <p style={detailLabelStyle}>Avaliação</p>
            <p style={{ margin: 0, color: "var(--color-text)", font: "14px/1.65 var(--font-sans)", whiteSpace: "pre-wrap" }}>{review.body}</p>
          </section>
        </>
      ) : (
        <section>
          <p style={detailLabelStyle}>Vídeo</p>
          <h3 style={{ margin: "0 0 10px", color: "var(--color-text)", font: "600 15px var(--font-sans)" }}>{review.title || "Vídeo sem título"}</h3>
          {review.videoUrl ? (
            <video controls preload="metadata" src={review.videoUrl} style={{ display: "block", width: "100%", borderRadius: 10, background: "var(--surface-1)" }}>
              Seu navegador não suporta a reprodução deste vídeo.
            </video>
          ) : null}
        </section>
      )}


    </div>
  );
}

function Detail({ label, value }: { label: string; value: React.ReactNode }) {
  return <div style={{ display: "grid", gap: 4 }}><span style={detailLabelStyle}>{label}</span><span style={{ color: "var(--color-text)", font: "13px var(--font-sans)" }}>{value}</span></div>;
}

function dateRangeForPeriod(period: ReviewPeriod): { from: string; to: string } {
  if (period === "all") return { from: "", to: "" };
  const end = new Date();
  const start = new Date(end);
  if (period === "7d") start.setDate(start.getDate() - 6);
  if (period === "15d") start.setDate(start.getDate() - 14);
  if (period === "30d") start.setDate(start.getDate() - 29);
  return { from: toDateInput(start), to: toDateInput(end) };
}

function toDateInput(date: Date): string {
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 10);
}

function ReviewRating({ value, expanded = false }: { value?: number | null; expanded?: boolean }) {
  if (typeof value !== "number" || value < 1 || value > 5) return <span style={{ color: "var(--color-text-faint)", font: "12px var(--font-sans)" }}>Sem nota</span>;
  return <span aria-label={`${value} de 5 estrelas`} style={{ display: "inline-flex", alignItems: "center", gap: 2, color: "var(--color-warning, #D97706)", marginTop: expanded ? 0 : 4 }}>{Array.from({ length: value }).map((_, index) => <Star key={index} size={expanded ? 16 : 12} fill="currentColor" />)}</span>;
}

function StatusBadge({ value }: { value: Exclude<ModerationStatus, "all"> }) {
  const labels = { pending: "Pendente", approved: "Aprovada", rejected: "Rejeitada" } as const;
  const color = value === "approved" ? "var(--color-success)" : value === "rejected" ? "var(--color-error)" : "var(--color-warning, #D97706)";
  return <span style={{ display: "inline-flex", alignItems: "center", minHeight: 24, padding: "0 8px", borderRadius: 999, color, background: `color-mix(in srgb, ${color} 14%, transparent)`, font: "600 12px var(--font-sans)", letterSpacing: "normal" }}>{labels[value]}</span>;
}

function formatDate(value: string, withTime = false): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "—";
  return parsed.toLocaleDateString("pt-BR", withTime ? { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" } : { day: "2-digit", month: "2-digit", year: "numeric" });
}

const headerCellStyle: React.CSSProperties = { textAlign: "left", padding: "10px 20px", borderBottom: "1px solid var(--color-border)", color: "var(--color-text-faint)", font: "600 13px var(--font-sans)", letterSpacing: "normal" };
const bodyCellStyle: React.CSSProperties = { padding: "13px 20px", borderBottom: "1px solid var(--color-border)", color: "var(--color-text-muted)", font: "13px var(--font-sans)", verticalAlign: "middle" };
const detailCardStyle: React.CSSProperties = { display: "grid", gap: 20, padding: "0 0 24px", borderBottom: "1px solid var(--color-border)" };
const detailLabelStyle: React.CSSProperties = { color: "var(--color-text-faint)", font: "500 13px var(--font-sans)", letterSpacing: "normal" };
