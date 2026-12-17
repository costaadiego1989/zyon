import { pageLabels } from "./page-labels.js";
import {
  BookOpenCheck,
  Activity,
  CalendarDays,
  Landmark,
  AlertTriangle,
  Bot,
  Brain,
  Code2,
  CreditCard,
  Crown,
  FolderTree,
  Globe,
  Handshake,
  LayoutGrid,
  MessageSquare,
  Package,
  PackageSearch,
  Palette,
  Plug,
  Rocket,
  Save,
  Settings,
  Settings2,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Tag,
  Users,
  UsersRound,
  Webhook,
  Zap,
  BarChart3,
  CircleDashed,
  TrendingUp,
  ShoppingCart,
  Undo2,
  Smartphone,
  Network,
  Star,
  type LucideIcon
} from "lucide-react";

export type MerchantPlan = "CHECKOUT_ONLY" | "STORE_ONLY" | "BOTH" | "API";

export type TabKey =
  | "onboarding"
  | "overview"
  | "finance"
  | "integrations"
  | "fiscal-settings"
  | "fiscal-invoices"
  | "fiscal-detail"
  | "integrations-api"
  | "crm-integrations"
  | "erp-integrations"
  | "shipments"
  | "customers"
  | "conversations"
  | "marketing"
  | "returns"
  | "funnel"
  | "embed"
  | "preview"
  | "theme"
  | "theme-checkout"
  | "support"
  | "settings"
  | "rules"
  | "billing"
  | "billing-plans"
  | "payment-connections"
  | "audit-log"
  | "catalog"
  | "reviews"
  | "product-detail"
  | "service-attendance"
  | "service-appointments"
  | "categories"
  | "store-settings"
  | "custom-domain"
  | "cross-sell"
  | "cross-sell-checkout"
  | "agent-config"
  | "agent-config-checkout"
  | "experiments"
  | "coupons"
  | "cashback"
  | "stories"
  | "team"
  | "account-settings"
  | "marketplace"
  | "marketplace-payments"
  | "marketplace-shipments"
  | "marketplace-refunds"
  | "marketplace-asaas-wallet-returns"
  | "marketplace-contributions"
  | "marketplace-fees"
  | "marketplace-host-fees"
  | "whatsapp-seller"
  | "m2m-agents"
  | "checkout-protocol"
  | "checkout-programavel"
  | "intent-memory"
  | "negotiation-policy"
  | "revenue-lift"
  | "revenue-manager"
  | "meta-ads-agent"
  | "cart-recovery"
  | "inventory"
  | "chargebacks"
  | "delivery"
  | "post-sale"
  | "knowledge"
  | "advanced-layout";

/**
 * Section metadata drives the collapsible sidebar.
 * `order` controls vertical position. `defaultOpen: false` collapses
 * advanced/rarely-used sections so the sidebar stays scannable.
 */
export interface NavSection {
  id: string;
  label: string;
  icon: LucideIcon;
  order: number;
  defaultOpen: boolean;
}

export const NAV_SECTIONS: NavSection[] = [
  { id: "daily", label: "Diário", icon: Activity, order: 1, defaultOpen: true },
  { id: "sales", label: "Vendas", icon: TrendingUp, order: 2, defaultOpen: true },
  { id: "catalog", label: "Catálogo", icon: ShoppingBag, order: 3, defaultOpen: true },
  { id: "channels", label: "Canais", icon: Network, order: 4, defaultOpen: false },
  { id: "integrations", label: "Integrações", icon: Plug, order: 5, defaultOpen: false },
  { id: "intelligence", label: "Inteligência IA", icon: Brain, order: 6, defaultOpen: false },
  { id: "settings", label: "Configurações", icon: Settings, order: 7, defaultOpen: false },
];

export interface NavItem {
  key: TabKey;
  label: string;
  section: string;
  icon: LucideIcon;
  requiredPlan?: MerchantPlan | MerchantPlan[];
  /** Optional badge key — resolved at runtime to a count (pending orders, unread messages, etc). */
  badgeKey?: "orders" | "messages" | "cart-recovery";
  /** Search keywords for cmd+K filtering (Portuguese + English + old names). */
  keywords?: string[];
}

const STORE = ["STORE_ONLY", "BOTH"] as MerchantPlan[];

export const NAV_ITEMS: NavItem[] = [
  { key: "fiscal-invoices", label: "Notas fiscais", section: "sales", icon: BookOpenCheck, keywords: ["nf-e", "fiscal", "notas", "invoice"] },
  { key: "fiscal-settings", label: pageLabels["fiscal-settings"], section: "integrations", icon: BookOpenCheck, keywords: ["emissor", "focus", "nf-e", "fiscal", "contador"] },
  // ─── Início (não numa seção — sempre no topo quando presente) ───
  { key: "onboarding", label: "Primeiros passos", section: "daily", icon: Rocket, keywords: ["onboarding", "começar", "setup", "início"] },

  // ─── DIÁRIO ─── operações que o lojista abre todo dia
  { key: "overview", label: "Visão Geral", section: "daily", icon: Activity, keywords: ["dashboard", "home", "resumo", "métricas"] },
  { key: "finance", label: "Financeiro", section: "daily", icon: Landmark, requiredPlan: STORE, keywords: ["financeiro", "finance", "transações", "receita", "reembolsos", "relatórios"] },
  { key: "shipments", label: "Pedidos e envios", section: "daily", icon: PackageSearch, requiredPlan: STORE, badgeKey: "orders", keywords: ["pedidos", "orders", "envios", "shipments", "entregas"] },
  { key: "service-appointments", label: "Agendamentos", section: "daily", icon: CalendarDays, keywords: ["agenda", "agendamentos", "serviços", "consultas", "kanban"] },
  { key: "service-attendance", label: "Atendimento", section: "daily", icon: CalendarDays, keywords: ["profissionais", "serviços", "horários", "disponibilidade"] },
  { key: "customers", label: "Clientes", section: "daily", icon: UsersRound, requiredPlan: STORE, keywords: ["clientes", "customers", "compradores"] },
  { key: "conversations", label: "Conversas", section: "daily", icon: MessageSquare, keywords: ["conversas", "whatsapp", "site", "chat", "handoff", "atendimento humano"] },
  { key: "marketing", label: "Marketing", section: "sales", icon: UsersRound, keywords: ["marketing", "crm", "leads", "contatos", "campanhas", "promoções", "funil de relacionamento"] },
  { key: "cart-recovery", label: "Recuperação de carrinho", section: "daily", icon: ShoppingCart, requiredPlan: STORE, badgeKey: "cart-recovery", keywords: ["carrinho", "cart", "recovery", "abandonado", "recuperação"] },
  { key: "support", label: pageLabels["support"], section: "daily", icon: MessageSquare, badgeKey: "messages", keywords: ["suporte", "support", "atendimento", "chamados", "tickets", "mensagens"] },

  // ─── VENDAS ─── otimização de conversão
  { key: "funnel", label: "Funil de conversão", section: "sales", icon: BarChart3, requiredPlan: STORE, keywords: ["funil", "funnel", "conversão", "conversion"] },
  { key: "settings", label: "Checkout", section: "sales", icon: Settings2, requiredPlan: STORE, keywords: ["checkout", "configurações checkout", "widget config"] },
  { key: "coupons", label: "Cupons", section: "sales", icon: Tag, requiredPlan: STORE, keywords: ["cupons", "coupons", "desconto", "discount", "promoção"] },
  { key: "cashback", label: "Cashback", section: "sales", icon: Undo2, keywords: ["cashback", "fidelidade", "saldo", "recompra", "crédito"] },
  { key: "cross-sell", label: "Produtos complementares", section: "sales", icon: Sparkles, requiredPlan: STORE, keywords: ["cross-sell", "cross sell", "venda cruzada", "sugestões"] },
  { key: "experiments", label: "Testes A/B", section: "sales", icon: Zap, requiredPlan: STORE, keywords: ["testes", "experimentos", "a/b", "experiments", "ab test"] },
  { key: "negotiation-policy", label: "Limites de negociação", section: "sales", icon: Handshake, requiredPlan: STORE, keywords: ["negociação", "negotiation", "barganha", "oferta"] },
  // Disabled: M2M / Checkout Programável hidden — no market applicability at this stage. Route + page code retained; re-enable when ACP/M2M becomes a strategy priority.
  // { key: "checkout-programavel", label: "Automações", section: "sales", icon: Code2, requiredPlan: STORE, keywords: ["automações", "programável", "regras", "rules", "automation"] },

  // ─── CATÁLOGO ─── gestão de produtos
  { key: "catalog", label: "Produtos", section: "catalog", icon: ShoppingBag, requiredPlan: STORE, keywords: ["produtos", "products", "catálogo", "catalog", "itens"] },
  { key: "reviews", label: "Avaliações", section: "catalog", icon: Star, requiredPlan: STORE, keywords: ["avaliações", "reviews", "depoimentos", "vídeos", "moderação"] },
  { key: "categories", label: "Categorias", section: "catalog", icon: FolderTree, requiredPlan: STORE, keywords: ["categorias", "categories", "coleções"] },
  { key: "inventory", label: "Estoque", section: "catalog", icon: Package, requiredPlan: STORE, keywords: ["estoque", "inventory", "inventário", "quantidade"] },
  { key: "delivery", label: "Frete e entregas", section: "catalog", icon: PackageSearch, requiredPlan: STORE, keywords: ["frete", "entrega", "delivery", "shipping", "melhor envio", "etiqueta", "rastreio"] },
  { key: "stories", label: "Stories", section: "catalog", icon: CircleDashed, requiredPlan: STORE, keywords: ["stories", "histórias", "destaques"] },
  { key: "advanced-layout", label: "Conteúdo do produto", section: "catalog", icon: LayoutGrid, requiredPlan: STORE, keywords: ["conteúdo avançado", "advanced", "layout", "blocos", "structured content", "product page"] },

  // ─── CANAIS ─── multi-channel + aparência
  { key: "agent-config", label: "Agente IA", section: "channels", icon: Bot, requiredPlan: STORE, keywords: ["agente", "agent", "ia", "ai", "assistente", "bot"] },
  { key: "theme", label: "Aparência do checkout", section: "channels", icon: Palette, requiredPlan: STORE, keywords: ["tema", "theme", "aparência", "cores", "visual", "branding"] },
  { key: "whatsapp-seller", label: "WhatsApp", section: "channels", icon: Smartphone, keywords: ["whatsapp", "zap", "wpp", "vendedor"] },
  // Marketplace is outside the MVP in every plan; keep its routes for reactivation.
  { key: "custom-domain", label: "Domínio", section: "channels", icon: Globe, requiredPlan: STORE, keywords: ["domínio", "domain", "dns", "url", "site"] },

  // ─── INTEGRAÇÕES ─── conexões técnicas
  { key: "payment-connections", label: "Pagamentos", section: "integrations", icon: CreditCard, keywords: ["pagamentos", "payments", "asaas", "stripe", "mercado pago", "gateway"] },
  { key: "integrations", label: "API e webhooks", section: "integrations", icon: Webhook, keywords: ["api", "webhooks", "chaves", "keys", "desenvolvedor", "integração", "shopify", "woocommerce", "vtex"] },
  { key: "crm-integrations", label: pageLabels["crm-integrations"], section: "integrations", icon: Plug, keywords: ["crm", "marketing", "hubspot", "pipedrive", "rd station"] },
  { key: "erp-integrations", label: "ERP e marketplaces", section: "integrations", icon: Package, requiredPlan: STORE, keywords: ["erp", "estoque", "bling", "tiny", "omie", "mercado livre", "shopee", "tiktok shop"] },

  // ─── INTELIGÊNCIA IA ─── features avançadas/analytics
  { key: "revenue-manager", label: "Otimização com IA", section: "intelligence", icon: Brain, requiredPlan: STORE, keywords: ["otimizador", "revenue manager", "ia", "hipóteses", "otimização"] },
  { key: "meta-ads-agent", label: "Anúncios com IA", section: "intelligence", icon: Sparkles, requiredPlan: STORE, keywords: ["anúncios", "meta", "facebook", "instagram", "tráfego", "campanhas", "criativos"] },
  { key: "revenue-lift", label: "Impacto na receita", section: "intelligence", icon: TrendingUp, requiredPlan: STORE, keywords: ["revenue lift", "impacto", "incremento", "holdout", "atribuição"] },
  { key: "intent-memory", label: "Memória de intenção", section: "intelligence", icon: Brain, requiredPlan: STORE, keywords: ["intent", "intenção", "memória", "memory", "perfil"] },
  { key: "post-sale", label: "Pós-venda", section: "intelligence", icon: Brain, requiredPlan: STORE, keywords: ["pós-venda", "post-sale", "follow-up", "reviews", "nps", "engajamento"] },
  { key: "knowledge", label: "Base de conhecimento", section: "intelligence", icon: Brain, requiredPlan: STORE, keywords: ["base de conhecimento", "knowledge", "políticas", "faq", "chunks"] },
  // Temporarily hidden while M2M is outside the current product scope. Route and page remain available for a future reactivation.

  // ─── CONFIGURAÇÕES ─── raramente mexido
  { key: "account-settings", label: "Minha conta", section: "settings", icon: Settings, keywords: ["conta", "account", "perfil", "senha", "email"] },
  { key: "team", label: "Equipe", section: "settings", icon: Users, keywords: ["equipe", "team", "membros", "usuários", "convidar"] },
  { key: "billing-plans", label: pageLabels["billing-plans"], section: "settings", icon: Crown, keywords: ["planos", "plans", "faturamento", "billing", "assinatura", "upgrade"] },
  { key: "billing", label: "Histórico de cobranças", section: "settings", icon: CreditCard, keywords: ["cobrança", "faturas", "invoices", "histórico", "pagamento"] },
  { key: "chargebacks", label: "Contestações de pagamento", section: "sales", icon: AlertTriangle, keywords: ["chargebacks", "disputas", "contestações", "estornos"] },
  { key: "audit-log", label: "Histórico de atividades", section: "settings", icon: ShieldCheck, keywords: ["auditoria", "audit", "log", "histórico", "segurança"] },
  { key: "store-settings", label: "Configurações da loja", section: "settings", icon: Save, requiredPlan: STORE, keywords: ["configurações loja", "store settings", "políticas", "seo"] },
];

/**
 * Resolve which sections are visible for a plan (a section shows only if it
 * has at least one item the plan can see).
 */
export function visibleItemsForPlan(items: NavItem[], plan: MerchantPlan): NavItem[] {
  // The API continues to accept CHECKOUT_ONLY for existing merchants, but
  // authorizes it as BOTH. Keep the console's navigation consistent with that
  // server-side compatibility rule until those records are migrated.
  const effectivePlan: MerchantPlan = plan === "CHECKOUT_ONLY" ? "BOTH" : plan;
  return items.filter((item) => {
    if (!item.requiredPlan) return true;
    const allowed = Array.isArray(item.requiredPlan) ? item.requiredPlan : [item.requiredPlan];
    return allowed.includes(effectivePlan);
  });
}

/** Mode changes the business surface. Role and plan filters remain independent. */
export function navigationForBusiness(items: NavItem[], profile: import("../lib/auth/permissions.js").SupportPermissionProfile | null | undefined): NavItem[] {
  const services = profile?.businessMode === "services" && profile.businessModeSelectionState === "selected";
  const manage = services && Boolean(profile.id?.trim() && profile.user_id?.trim()) && (profile.role === "OWNER" || profile.role === "ADMIN");
  return items.filter(item => item.key === "service-attendance" || item.key === "service-appointments" ? manage : !(services && item.key === "shipments"))
    .map(item => services && item.key === "catalog" ? { ...item, label: "Serviços" } : item);
}
