import { mapInboxNotification, campaignReviewHash, campaignReviewLocation } from "../components/notification-inbox.js";
import "../components/dashboard-ui.css";
import "./dashboard-responsive.css";
import React, { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { UnsavedChanges } from "../components/UnsavedChanges.js";
import { useDialogLayer } from "../components/useDialogLayer.js";
import { Menu, LogOut, ExternalLink, ChevronDown, Search, X, CalendarDays } from "lucide-react";
import { PageErrorBoundary } from "./PageErrorBoundary.js";
import { NAV_ITEMS, NAV_SECTIONS, visibleItemsForPlan, navigationForBusiness, type TabKey } from "./nav-config.js";
import { resolveDashboardApiBaseUrl, type MerchantProfile as MerchantDashboardProfile } from "../api-client.js";
import { dashboardFetch } from "../api/http/client.js";
import { ToastContainer } from "../components/Toast.js";
import { PlatformFeedbackFab } from "../components/PlatformFeedbackFab.js";
import { FreeTrialNotice } from "../pages/billing-plans/FreeTrialNotice.js";
import { PlanProvider } from "../components/FeatureGate.js";
import { PremiumFeatureGate } from "../components/PremiumFeatureGate.js";
import { StrategyReviewModal } from "../pages/revenue-manager/StrategyReviewModal.js";
import { STRATEGY_REVIEW_EVENT, STRATEGY_CHANGED_EVENT } from "../pages/revenue-manager/strategy-review.js";
import { NotificationBell, type NotificationItem } from "../components/NotificationBell.js";
import { useSupportSocket } from "../hooks/useSupportSocket.js";
import { useNavCounts } from "./useNavCounts.js";
import { ImportProgressProvider } from "../components/spreadsheet-import/ImportProgressProvider.js";
import { ImportProgressBanner } from "../components/spreadsheet-import/ImportProgressBanner.js";
import { useCatalogApi } from "../hooks/api/useCatalogApi.js";
import { filterNavByRole, canManageServiceAttendance } from "../lib/auth/permissions.js";
import { RestrictedAccessModal } from "../components/RestrictedAccessModal.js";
import { RouteGuard } from "../components/RouteGuard.js";
import { EmptyState } from "../components/EmptyState.js";
import { PageHeader } from "../components/PageHeader.js";
import { AccessModalProvider } from "../lib/auth/access-modal-context.js";
import { MerchantStoreSwitcher } from "./MerchantStoreSwitcher.js";
import { SUBSCRIPTION_RECOVERY_TABS } from "./subscription-route-policy.js";
import { SubscriptionAccessGate } from "./SubscriptionAccessGate.js";
import { MarketplaceRemediationActions } from "../pages/onboarding-wizard/MarketplaceRemediationActions.js";
import { Button } from "../components/Button.js";
import { fiscalHash, readFiscalNavigation } from "./fiscal-navigation.js";
import {marketingHash,readMarketingNavigation} from "./marketing-navigation.js";
import {MarketingAccessGate} from "../pages/marketing/MarketingAccessGate.js";
import type { FiscalEnvironment } from "../api/fiscal.js";
import type { ConversationNavigation } from "../pages/whatsapp-seller/useConversationNavigation.js";

function ShellImportProgressProvider({ children, suspended = false }: { children: React.ReactNode; suspended?: boolean }) {
  const catalog = useCatalogApi();
  if (suspended) return <>{children}</>;
  return (
    <ImportProgressProvider getImportJob={catalog.getImportJob}>
      {children}
    </ImportProgressProvider>
  );
}

const API_BASE_URL = resolveDashboardApiBaseUrl(import.meta.env);

type DomainRecord = { domain?: unknown; verified?: unknown };

function verifiedDomain(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const domain = value.trim().toLowerCase();
  if (!domain || domain.includes("://") || domain.includes("/") || domain.includes("@")) return undefined;
  return domain;
}

function getStorefrontUrl(slug: string | undefined, customDomain?: string): string | undefined {
  const publicSlug = slug?.trim();
  if (!publicSlug) return undefined;
  if (customDomain) return `https://${customDomain}/store/${encodeURIComponent(publicSlug)}`;

  const env = import.meta.env;
  const storefrontUrl = (env.VITE_STOREFRONT_URL as string | undefined)?.trim();
  if (storefrontUrl) return `${storefrontUrl.replace(/\/+$/, "")}/store/${encodeURIComponent(publicSlug)}`;

  const apiUrl = new URL(API_BASE_URL);
  apiUrl.port = "3001";
  return `${apiUrl.origin}/store/${encodeURIComponent(publicSlug)}`;
}

const OverviewPage = lazy(() => import("../pages/overview/index.js").then(m => ({ default: m.OverviewPage })));
const MerchantRulesAuthenticatedPage = lazy(() => import("../pages/merchant-rules-page.js").then(m => ({ default: m.MerchantRulesAuthenticatedPage })));
const CheckoutSettingsPage = lazy(() => import("../pages/checkout-settings/index.js").then(m => ({ default: m.CheckoutSettingsPage })));
const SupportSettingsPage = lazy(() => import("../pages/support-settings-page.js").then(m => ({ default: m.SupportSettingsPage })));
const IntegrationsPage = lazy(() => import("../pages/integrations-page.js").then(m => ({ default: m.IntegrationsPage })));
const FiscalSettingsPage = lazy(() => import("../pages/fiscal/FiscalSettingsPage.js").then(m => ({ default: m.FiscalSettingsPage })));
const FiscalInvoicesPage = lazy(() => import("../pages/fiscal/FiscalInvoicesPage.js").then(m => ({ default: m.FiscalInvoicesPage })));
const FiscalInvoiceDetail = lazy(() => import("../pages/fiscal/FiscalInvoiceDetail.js").then(m => ({ default: m.FiscalInvoiceDetail })));
const CrmIntegrationsPage = lazy(() => import("../pages/crm-integrations/index.js").then(m => ({ default: m.IntegrationsPage })));
const OrdersShipmentsPage = lazy(() => import("../pages/orders-shipments-page.js").then(m => ({ default: m.OrdersShipmentsPage })));
const FinancePage = lazy(() => import("../pages/finance/FinancePage.js").then(m => ({ default: m.FinancePage })));
const CustomersPage = lazy(() => import("../pages/customers-page.js").then(m => ({ default: m.CustomersPage })));
const MarketingPage=lazy(()=>import("../pages/marketing/MarketingPage.js").then(m=>({default:m.MarketingPage})));
const ConversationsPage=lazy(()=>import("../pages/marketing/ConversationsPage.js").then(m=>({default:m.ConversationsPage})));
const FunnelPage = lazy(() => import("../pages/funnel/index.js").then(m => ({ default: m.FunnelPage })));
const EmbedPage = lazy(() => import("../pages/embed-page.js").then(m => ({ default: m.EmbedPage })));
const ThemePage = lazy(() => import("../pages/theme-page.js").then(m => ({ default: m.ThemePage })));
const OnboardingWizard = lazy(() => import("../pages/onboarding-wizard/index.js").then(m => ({ default: m.OnboardingWizard })));
const BillingPage = lazy(() => import("../pages/billing-page.js").then(m => ({ default: m.BillingPage })));
const PaymentConnectionsPage = lazy(() => import("../pages/payment-connections/index.js").then(m => ({ default: m.PaymentConnectionsPage })));
const AuditLogPage = lazy(() => import("../pages/audit-log-page.js").then(m => ({ default: m.AuditLogPage })));
const CatalogPage = lazy(() => import("../pages/catalog-page.js").then(m => ({ default: m.CatalogPage })));
const ReviewsPage = lazy(() => import("../pages/reviews/ReviewsPage.js").then(m => ({ default: m.ReviewsPage })));
const ProductDetailPage = lazy(() => import("../pages/product-detail-page.js").then(m => ({ default: m.ProductDetailPage })));
const ServiceAttendancePage = lazy(() => import("../pages/service-attendance/ServiceAttendancePage.js").then(m => ({ default: m.ServiceAttendancePage })));
const ServiceAppointmentsPage = lazy(() => import("../pages/service-appointments/ServiceAppointmentsPage.js").then(m => ({ default: m.ServiceAppointmentsPage })));
const CategoriesPage = lazy(() => import("../pages/categories/index.js"));
const StoreSettingsPage = lazy(() => import("../pages/store-settings/index.js").then(m => ({ default: m.StoreSettingsPage })));
const AgentConfigPage = lazy(() => import("../pages/agent-config-page.js").then(m => ({ default: m.AgentConfigPage })));
const StoriesPage = lazy(() => import("../pages/stories-page.js").then(m => ({ default: m.StoriesPage })));
const BillingPlansPage = lazy(() => import("../pages/billing-plans/index.js").then(m => ({ default: m.BillingPlansPage })));
const TeamPage = lazy(() => import("../pages/team-page.js").then(m => ({ default: m.TeamPage })));
const AccountSettingsPage = lazy(() => import("../pages/account-settings-page.js").then(m => ({ default: m.AccountSettingsPage })));
const CustomDomainPage = lazy(() => import("../pages/custom-domains/index.js").then(m => ({ default: m.CustomDomainPage })));
const CrossSellPage = lazy(() => import("../pages/cross-sell/index.js").then(m => ({ default: m.CrossSellPage })));
const MarketplacePage = lazy(() => import("../pages/marketplace/index.js").then(m => ({ default: m.MarketplacePage })));
const MarketplacePaymentsPage = lazy(() => import("../pages/marketplace/MarketplacePaymentsPage.js").then(m => ({ default: m.MarketplacePaymentsPage })));
const MarketplaceShipmentsPage = lazy(() => import("../pages/marketplace/MarketplaceShipmentsPage.js").then(m => ({ default: m.MarketplaceShipmentsPage })));
const MarketplaceRefundsPage = lazy(() => import("../pages/marketplace/MarketplaceRefundsPage.js").then(m => ({ default: m.MarketplaceRefundsPage })));
const MarketplaceAsaasWalletReturnsPage = lazy(() => import("../pages/marketplace/MarketplaceAsaasWalletReturnsPage.js").then(m => ({ default: m.MarketplaceAsaasWalletReturnsPage })));
const MarketplaceContributionsPage = lazy(() => import("../pages/marketplace/MarketplaceContributionsPage.js").then(m => ({ default: m.MarketplaceContributionsPage })));
const MarketplaceSellerFeesPage = lazy(() => import("../pages/marketplace/MarketplaceSellerFeesPage.js").then(m => ({ default: m.MarketplaceSellerFeesPage })));
const WhatsAppSellerPage = lazy(() => import("../pages/whatsapp-seller/WhatsAppSellerPage.js").then(m => ({ default: m.WhatsAppSellerPage })));
const ExperimentsPage = lazy(() => import("../pages/experiments-page.js").then(m => ({ default: m.ExperimentsPage })));
const CouponsPage = lazy(() => import("../pages/coupons/index.js").then(m => ({ default: m.CouponsPage })));
const CashbackPage = lazy(() => import("../pages/cashback/index.js").then(m => ({ default: m.CashbackPage })));
const RevenueLiftPage = lazy(() => import("../pages/revenue-lift/index.js").then(m => ({ default: m.RevenueLiftPage })));
const RevenueManagerPage = lazy(() => import("../pages/revenue-manager/index.js").then(m => ({ default: m.RevenueManagerPage })));
const MetaAdsAgentPage = lazy(() => import("../pages/meta-ads-agent/index.js").then(m => ({ default: m.MetaAdsAgentPage })));
const CartRecoveryPage = lazy(() => import("../pages/cart-recovery/index.js").then(m => ({ default: m.CartRecoveryPage })));
const M2MAgentsPage = lazy(() => import("../pages/m2m-agents/M2MAgentsPage.js").then(m => ({ default: m.M2MAgentsPage })));
const ProtocolPage = lazy(() => import("../pages/checkout-protocol/ProtocolPage.js").then(m => ({ default: m.ProtocolPage })));
const CheckoutProgramavelPage = lazy(() => import("../pages/checkout-programavel/CheckoutProgramavelPage.js").then(m => ({ default: m.CheckoutProgramavelPage })));
const IntentMemoryPage = lazy(() => import("../pages/intent-memory/IntentMemoryPage.js").then(m => ({ default: m.IntentMemoryPage })));
const InventoryPage = lazy(() => import("../pages/inventory/index.js").then(m => ({ default: m.InventoryPage })));
const NegotiationPolicyPage = lazy(() => import("../pages/negotiation-policy/NegotiationPolicyPage.js").then(m => ({ default: m.NegotiationPolicyPage })));
const ChargebacksPage = lazy(() => import("../pages/chargebacks/OwnChargebacksPage.js").then(m => ({ default: m.OwnChargebacksPage })));
const ReturnExchangesPage = lazy(() => import("../pages/returns/ReturnExchangesPage.js").then(m => ({ default: m.ReturnExchangesPage })));
const DeliveryPage = lazy(() => import("../pages/delivery/index.js").then(m => ({ default: m.DeliveryPage })));
const PostSalePage = lazy(() => import("../pages/post-sale/index.js").then(m => ({ default: m.PostSalePage })));
const KnowledgePage = lazy(() => import("../pages/knowledge/index.js").then(m => ({ default: m.KnowledgePage })));
const AdvancedLayoutListPage = lazy(() => import("../pages/advanced-layout/index.js").then(m => ({ default: m.AdvancedLayoutListPage })));

import { PageLoader } from "../components/PageLoader.js";

function LoadingFallback() {
  return <PageLoader />;
}

export interface DashboardShellProps {
  me: MerchantDashboardProfile;
  initialTab?: TabKey;
  onLogout: () => void;
  onboardingCompleted?: boolean;
  subscriptionRequired?: boolean;
  onRefreshSubscription?: () => Promise<void>;
  conversationNavigation?: ConversationNavigation;
}

export function DashboardShell({ me, initialTab, onLogout, onboardingCompleted: initialOnboardingCompleted, subscriptionRequired = false, onRefreshSubscription, conversationNavigation }: DashboardShellProps) {
  const resolveInitialTab = (): TabKey => {
    const hash = window.location.hash.slice(1).split("?")[0];
    if (hash) return hash as TabKey;
    if (new URLSearchParams(window.location.search).get("tab") === "meta-ads-agent") return "meta-ads-agent";
    return initialTab ?? "overview";
  };
  const [requestedTab, setTab] = useState<TabKey>(resolveInitialTab);
  const tab = requestedTab;
  const[marketingNavigation,setMarketingNavigation]=useState(()=>readMarketingNavigation(window.location.hash));
  function navigateMarketing(page:"marketing"|"conversations",input:Parameters<typeof marketingHash>[1]={}){
    const hash=marketingHash(page,input);setMarketingNavigation(readMarketingNavigation(hash));window.location.hash=hash;setTab(page);
  }

  const fiscalNavigation = readFiscalNavigation(window.location.hash);
  function navigateFiscal(target: "fiscal-settings" | "fiscal-invoices" | "fiscal-detail", environment: FiscalEnvironment, intentId?: string) {
    window.location.hash = fiscalHash(target, environment, intentId);
    setTab(target);
  }
  const serviceScope = JSON.stringify([me.id, me.user_id, me.role, me.businessMode, me.businessModeSelectionState]);
  const [editingProductId, setEditingProductId] = useState<string | null>(() => new URLSearchParams(window.location.hash.split("?")[1] ?? "").get("productId"));
  const [hideOnboarding, setHideOnboarding] = useState(initialOnboardingCompleted !== false);
  const appliedOnboardingTabRef = React.useRef(false);
  const notificationMerchant = React.useRef(me.id);
  notificationMerchant.current = me.id;
  const [inventoryNotice, setInventoryNotice] = useState<{ id: string; itemId?: string; alertId?: string } | null>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [campaignReview,setCampaignReview]=useState(()=>campaignReviewLocation(window.location.hash,me.id,me.role??''));
  useEffect(()=>{const read=()=>setCampaignReview(campaignReviewLocation(window.location.hash,me.id,me.role??''));read();window.addEventListener('hashchange',read);return()=>window.removeEventListener('hashchange',read);},[me.id,me.role]);
  const [reviewStrategyId, setReviewStrategyId] = useState<string | null>(null);
  useEffect(() => {
    setReviewStrategyId(null);
    if (subscriptionRequired) return;
    const review = (event: Event) => {
      const id = (event as CustomEvent<{ hypothesisId?: string }>).detail?.hypothesisId;
      if (typeof id === "string" && id.trim()) setReviewStrategyId(id);
    };
    window.addEventListener(STRATEGY_REVIEW_EVENT, review);
    return () => window.removeEventListener(STRATEGY_REVIEW_EVENT, review);
  }, [me.id, subscriptionRequired]);
  const [customDomain, setCustomDomain] = useState<string>();
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(() => {
    const saved = localStorage.getItem("aacp_nav_collapsed");
    if (saved) {
      try {
        return new Set(JSON.parse(saved));
      } catch {
        return new Set();
      }
    }
    return new Set(NAV_SECTIONS.filter((s) => !s.defaultOpen).map((s) => s.id));
  });

  const [searchQuery, setSearchQuery] = useState("");
  const searchInputRef = React.useRef<HTMLInputElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [mobileCollapsed, setMobileCollapsed] = useState<Set<string>>(new Set());
  const menuRef = React.useRef<HTMLElement>(null);
  const pageRef = React.useRef<HTMLElement>(null);
  const closeMenu = useCallback(() => {
    setMenuOpen(false);
    setMobileCollapsed(new Set());
    setSearchQuery("");
  }, []);
  useDialogLayer(menuOpen, menuRef, closeMenu, searchInputRef);
  useEffect(() => {
    if (!menuOpen || !window.matchMedia) return;
    const desktop = window.matchMedia("(min-width: 901px)");
    const onResize = () => { if (desktop.matches) closeMenu(); };
    desktop.addEventListener("change", onResize);
    return () => desktop.removeEventListener("change", onResize);
  }, [menuOpen, closeMenu]);
  useEffect(() => {
    if (pageRef.current) pageRef.current.scrollTop = 0;
    closeMenu();
  }, [tab, closeMenu]);

  useEffect(() => {
    const onHashChange = () => {
      const hash = window.location.hash.slice(1).split("?")[0];
      if (hash === "product-detail") setEditingProductId(new URLSearchParams(window.location.hash.split("?")[1] ?? "").get("productId"));
      setMarketingNavigation(readMarketingNavigation(window.location.hash));
      if (hash) setTab(hash as TabKey);
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  // Onboarding state resolves asynchronously in the parent (after
  // getOnboardingState). useState reads props only on mount, so react to
  // initialTab/onboardingCompleted landing after mount: reveal the nav item and
  // jump to the wizard once. One-shot ref keeps later manual navigation intact.
  useEffect(() => {
    if (initialOnboardingCompleted === false) {
      setHideOnboarding(false);
    }
    if (initialTab === "onboarding" && !appliedOnboardingTabRef.current) {
      appliedOnboardingTabRef.current = true;
      const hash = window.location.hash.slice(1);
      // Don't override an explicit hash the user landed on (e.g. deep link).
      if (!hash || hash === "onboarding") {
        setTab("onboarding");
        window.location.hash = "onboarding";
      }
    }
  }, [initialTab, initialOnboardingCompleted]);

  useEffect(() => {
    if (subscriptionRequired) return;
    let active = true;
    void dashboardFetch(API_BASE_URL, "/merchants/me/domains")
      .then(async (response) => {
        if (!response.ok) return;
        const payload: unknown = await response.json();
        if (!Array.isArray(payload)) return;
        const match = payload.find((entry): entry is DomainRecord =>
          typeof entry === "object" && entry !== null && (entry as DomainRecord).verified === true,
        );
        const domain = match ? verifiedDomain(match.domain) : undefined;
        if (active) setCustomDomain(domain);
      })
      .catch(() => {
        if (active) setCustomDomain(undefined);
      });
    return () => { active = false; };
  }, [subscriptionRequired]);

  useEffect(() => {
    localStorage.setItem("aacp_nav_collapsed", JSON.stringify(Array.from(collapsedSections)));
  }, [collapsedSections]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        if (window.matchMedia?.("(max-width: 900px)").matches) setMenuOpen(true);
        else searchInputRef.current?.focus();
      }
      if (e.key === "Escape" && searchQuery) {
        setSearchQuery("");
        searchInputRef.current?.blur();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [searchQuery]);

  const changeTab = useCallback((next: TabKey) => {
    const commit = () => { setTab(next); window.location.hash = next; };
    if (conversationNavigation) conversationNavigation.request("#" + next, commit);
    else commit();
  }, [conversationNavigation]);

  const followServiceLink = useCallback((event: React.MouseEvent<HTMLElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const anchor = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
    const href = anchor?.getAttribute("href");
    if (!anchor || !href?.startsWith("#") || anchor.hasAttribute("download") || anchor.target && anchor.target !== "_self") return;
    const next = href.slice(1).split("?")[0];
    if (next !== "service-attendance" && next !== "service-appointments") return;
    event.preventDefault();
    const commit = () => { setTab(next); window.location.hash = href; };
    if (conversationNavigation) conversationNavigation.request(href, commit);
    else commit();
  }, [conversationNavigation]);

  const toggleSectionCollapse = useCallback((sectionId: string) => {
    (menuOpen ? setMobileCollapsed : setCollapsedSections)((prev) => {
      const next = new Set(prev);
      if (next.has(sectionId)) {
        next.delete(sectionId);
      } else {
        next.add(sectionId);
      }
      return next;
    });
  }, [menuOpen]);

  const socket = useSupportSocket(API_BASE_URL, subscriptionRequired ? undefined : me.id, me.name || undefined);
  const { counts: navCounts, markViewed: markBadgeViewed } = useNavCounts(!subscriptionRequired);
  const storefrontHref = useMemo(() => getStorefrontUrl(me.slug, customDomain), [me.slug, customDomain]);

  React.useEffect(() => {
    if (subscriptionRequired) return;
    if (socket.newTickets.length === 0) return;
    const newNotifs: NotificationItem[] = socket.newTickets.map((t) => ({
      id: t.id,
      type: "handoff" as const,
      title: `Novo chamado: ${t.buyerMessage.slice(0, 50)}`,
      ticketId: t.id,
      createdAt: new Date().toISOString(),
    }));
    setNotifications((prev) => [...newNotifs, ...prev]);
    socket.clearNewTickets();
  }, [socket.newTickets, subscriptionRequired]); // eslint-disable-line react-hooks/exhaustive-deps

  React.useEffect(() => {
    let stopped = false;
    let polling = false;
    setNotifications([]);
    setInventoryNotice(null);
    if (subscriptionRequired) return;
    const poll = async () => {
      if (polling) return;
      polling = true;
      try {
        const res = await dashboardFetch(API_BASE_URL, `/merchants/${me.id}/notifications`);
        if (!res.ok || stopped) return;
        const data = await res.json();
        if (!Array.isArray(data.items) || stopped) return;
        const incoming: NotificationItem[] = data.items.map(mapInboxNotification).filter((item: NotificationItem | null): item is NotificationItem => item !== null);
        setNotifications(prev => {
          const merged = new Map(prev.filter(n => n.ticketId).map(n => [n.id, n]));
          incoming.forEach(n => merged.set(n.id, n));
          return [...merged.values()].sort((a,b) => b.createdAt.localeCompare(a.createdAt));
        });
      } catch { /* Keep the last successful snapshot; the next poll retries. */ }
      finally { polling = false; }
    };
    void poll();
    const timer = setInterval(() => { if (!stopped) void poll(); }, 30_000);
    const reload = () => { void poll(); };
    window.addEventListener(STRATEGY_CHANGED_EVENT, reload);
    return () => { stopped = true; clearInterval(timer); window.removeEventListener(STRATEGY_CHANGED_EVENT, reload); };
  }, [me.id, subscriptionRequired]);

  const allowedNavItems = useMemo(
    () => {
      let items = hideOnboarding ? NAV_ITEMS.filter((item) => item.key !== "onboarding") : NAV_ITEMS;
      items = navigationForBusiness(items, me);
      items = visibleItemsForPlan(items, me.plan ?? "BOTH");
      items = filterNavByRole(items, me.role);

      return items;
    },
    [hideOnboarding, me.id, me.user_id, me.businessMode, me.businessModeSelectionState, me.plan, me.role, subscriptionRequired]
  );

  const visibleNavItems = useMemo(() => {
    const normalize = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    const query = normalize(searchQuery.trim());
    return query ? allowedNavItems.filter(item =>
      [item.label, ...(item.keywords ?? [])].some(text => normalize(text).includes(query))
    ) : allowedNavItems;
  }, [allowedNavItems, searchQuery]);

  const visibleSectionIds = useMemo(
    () => new Set(visibleNavItems.map((item) => item.section)),
    [visibleNavItems]
  );

  const orderedSections = useMemo(
    () =>
      NAV_SECTIONS.filter((s) => visibleSectionIds.has(s.id)).sort((a, b) => a.order - b.order),
    [visibleSectionIds]
  );

  const navigationTab = tab === "product-detail" ? "catalog" : tab === "fiscal-detail" ? "fiscal-invoices" : tab;
  const activeItem = allowedNavItems.find((item) => item.key === navigationTab) ?? NAV_ITEMS[0]!;
  const ActiveIcon = activeItem.icon;
  const activeSection = NAV_SECTIONS.find(section => section.id === activeItem.section)?.label ?? activeItem.section;

  return (
    <>
    <AccessModalProvider>
    <PlanProvider merchantPlan={me.plan}>
      <ShellImportProgressProvider suspended={subscriptionRequired}>
      <UnsavedChanges register={conversationNavigation?.register}>
      <div className="merchant-console" style={{ "--ink": "oklch(96% 0.002 145)", "--muted": "oklch(70% 0.006 145)", "--faint": "oklch(52% 0.006 145)", "--border": "oklch(27% 0.006 145)", "--bg": "oklch(13% 0.002 145)", "--card": "oklch(18.5% 0.004 145)", "--accent": "oklch(74% 0.19 149)", "--accent-dark": "oklch(60% 0.17 149)", "--accent-soft": "oklch(26% 0.05 149)", "--accent-line": "oklch(42% 0.1 149)", "--warn": "oklch(76% 0.15 80)", "--warn-soft": "oklch(26% 0.05 80)", "--good": "oklch(74% 0.17 149)", "--good-soft": "oklch(26% 0.05 149)", "--danger": "oklch(68% 0.18 25)", "--danger-soft": "oklch(28% 0.06 25)", "--sidebar-bg": "oklch(8% 0.002 145)", "--sidebar-border": "oklch(20% 0.006 145)", "--sidebar-text": "oklch(96% 0.002 145)", "--sidebar-muted": "oklch(58% 0.008 145)", "--sidebar-active": "oklch(23% 0.045 149)", "--serif": "'Source Serif 4', Georgia, 'Times New Roman', serif", "--mono": "'IBM Plex Mono', ui-monospace, 'SF Mono', Menlo, monospace", "--sans": "'Manrope', -apple-system, BlinkMacSystemFont, sans-serif", display: "flex", width: "100%", minWidth: 0, height: "100dvh", minHeight: 0, background: "var(--bg)", fontFamily: "var(--sans)", color: "var(--ink)", letterSpacing: "-0.001em" } as React.CSSProperties}>
      {/* ── SIDEBAR ── */}
      {menuOpen && <div className="console-menu-backdrop" aria-hidden="true" onClick={closeMenu} />}
      <aside ref={menuRef} id="dashboard-menu" className={menuOpen ? "console-menu-open" : undefined}
        role={menuOpen ? "dialog" : undefined} aria-modal={menuOpen || undefined} aria-label="Menu do painel"
        style={{ width: 252, flex: "none", background: "var(--sidebar-bg)", display: "flex", flexDirection: "column", padding: "20px 14px", overflowY: "auto" }}>
        {menuOpen && <button type="button" className="ui-icon-button console-menu-close" onClick={closeMenu} aria-label="Fechar menu"><X size={18} /></button>}
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "6px 8px 18px", borderBottom: "1px solid var(--sidebar-border)", marginBottom: 14 }}>
          <img src="/zyon-z.png" alt="Zyon" width="44" height="33" style={{ width: 44, height: 33, objectFit: "contain", flex: "none" }} />
          <div style={{ minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, font: "600 15px var(--serif)", letterSpacing: "-0.01em", color: "var(--sidebar-text)" }}>
              Zyon Console
              <span style={{ width: 6, height: 6, borderRadius: "50%", background: "oklch(70% 0.14 150)", flex: "none" }} />
            </div>
            <div style={{ font: "11px var(--mono)", color: "var(--sidebar-muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{me.name || me.id}</div>
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "0 10px 14px" }}>
          <span style={{ font: "600 10px var(--font-mono)", letterSpacing: "0.06em", padding: "3px 7px", borderRadius: 5, background: "var(--sidebar-active)", color: "var(--color-brand)" }}>PRODUÇÃO</span>
          <span style={{ font: "11px var(--font-mono)", color: "var(--sidebar-muted)" }}>v1.0</span>
        </div>

        {/* Search input */}
        <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "6px 8px", marginBottom: 14, borderRadius: 9, background: "var(--sidebar-active)", border: "1px solid var(--sidebar-border)" }}>
          <Search size={14} color="var(--sidebar-muted)" style={{ flex: "none" }} />
          <input
            ref={searchInputRef}
            aria-label="Buscar no menu"
            type="text"
            placeholder="Cmd+K"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            style={{
              flex: 1,
              background: "transparent",
              border: "none",
              font: "12px var(--font-sans)",
              color: "var(--sidebar-text)",
              outline: "none"
            } as React.CSSProperties}
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              style={{
                background: "transparent",
                border: "none",
                cursor: "pointer",
                padding: 0,
                display: "flex",
                alignItems: "center",
                justifyContent: "center"
              }}
            >
              <X size={14} color="var(--sidebar-muted)" />
            </button>
          )}
        </div>

        {/* Sections */}
        <nav style={{ flex: 1 }} aria-label="Módulos do painel">
          {!visibleNavItems.length && <p role="status">Nenhuma página encontrada.</p>}
          {orderedSections.map((section) => {
            const sectionItems = visibleNavItems.filter((item) => item.section === section.id);
            const isCollapsed = (menuOpen ? mobileCollapsed : collapsedSections).has(section.id);
            const isSearchActive = searchQuery.trim().length > 0;
            const SectionIcon = section.icon;

            return (
              <div key={section.id} style={{ marginBottom: 16 }}>
                {/* Section header */}
                <button
                  type="button"
                  aria-expanded={!isCollapsed || isSearchActive}
                  disabled={isSearchActive}
                  onClick={() => toggleSectionCollapse(section.id)}
                  style={{
                    width: "100%",
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    padding: "0 10px 6px",
                    font: "600 10px var(--font-mono)",
                    letterSpacing: "0.08em",
                    color: "var(--sidebar-muted)",
                    background: "transparent",
                    border: "none",
                    cursor: "pointer",
                    textAlign: "left"
                  }}
                >
                  <SectionIcon size={11} style={{ flex: "none", opacity: 0.5 }} />
                  <span>{section.label}</span>
                  {!isSearchActive && (
                    <>
                      <span style={{ marginLeft: "auto" }}>
                        ({sectionItems.length})
                      </span>
                      <ChevronDown
                        size={12}
                        style={{
                          flex: "none",
                          transition: "transform 0.2s",
                          transform: isCollapsed ? "rotate(-90deg)" : "rotate(0deg)"
                        }}
                      />
                    </>
                  )}
                </button>

                {/* Section items */}
                {(isSearchActive || !isCollapsed) && (
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: 1,
                      maxHeight: isCollapsed && !isSearchActive ? 0 : "none",
                      overflow: "hidden",
                      transition: "max-height 0.2s ease-out"
                    }}
                  >
                    {sectionItems.map((item) => {
                      const Icon = item.icon;
                      const active = navigationTab === item.key;
                      const rawCount = item.badgeKey
                        ? item.badgeKey === "cart-recovery"
                          ? navCounts.cartRecovery
                          : navCounts[item.badgeKey]
                        : 0;
                      const badgeCount = rawCount > 99 ? "99+" : rawCount > 0 ? String(rawCount) : null;

                      return (
                        <button
                          key={item.key}
                          aria-current={active ? "page" : undefined}
                          type="button"
                          onClick={() => {
                            if (item.badgeKey && rawCount > 0) {
                              markBadgeViewed(item.badgeKey);
                            }
                            closeMenu();
                            changeTab(item.key);
                          }}
                          style={{
                            width: "100%",
                            display: "flex",
                            alignItems: "center",
                            gap: 9,
                            padding: "6px 8px",
                            borderRadius: 9,
                            cursor: "pointer",
                            background: active ? "var(--sidebar-active)" : "transparent",
                            border: "none",
                            textAlign: "left",
                            font: "inherit"
                          }}
                        >
                          <div style={{
                            width: 24,
                            height: 24,
                            borderRadius: 7,
                            background: active ? "oklch(30% 0.03 149)" : "transparent",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            flex: "none"
                          }}>
                            <Icon size={14} color={active ? "var(--color-brand)" : "var(--sidebar-muted)"} />
                          </div>
                          <span style={{
                            font: "13px var(--font-sans)",
                            color: active ? "var(--sidebar-text)" : "var(--sidebar-muted)",
                            fontWeight: active ? 600 : 400,
                            flex: 1
                          }}>
                            {item.label}
                          </span>
                          {badgeCount && (
                            <span style={{
                              minWidth: 18,
                              height: 18,
                              padding: "0 5px",
                              borderRadius: 9,
                              background: "var(--good)",
                              color: "oklch(13% 0.002 145)",
                              font: "600 10.5px var(--font-mono)",
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "center",
                              flex: "none"
                            }}>
                              {badgeCount}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        {/* Logout button */}
        <div style={{ marginTop: "auto", paddingTop: 12, borderTop: "1px solid var(--sidebar-border)" }}>
          <button
            type="button"
            onClick={() => void onLogout()}
            style={{ width: "100%", display: "flex", alignItems: "center", gap: 10, padding: "8px 10px", borderRadius: 7, cursor: "pointer", border: "none", background: "transparent", font: "inherit", textAlign: "left" }}
          >
            <LogOut size={16} color="oklch(62% 0.13 25)" />
            <span style={{ font: "13px var(--font-sans)", color: "oklch(62% 0.13 25)" }}>Sair</span>
          </button>
        </div>
      </aside>

      {/* ── MAIN ── */}
      <main className="dashboard-main" style={{ flex: 1, display: "flex", flexDirection: "column", minWidth: 0, overflow: "hidden", position: "relative", padding: 0 }}>
        <div className="console-topbar" style={{ flex: "none", display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 32px", borderBottom: "1px solid var(--color-border)", background: "var(--surface-2)" }}>
          <button className="console-mobile-nav" type="button" aria-label="Abrir menu" aria-controls="dashboard-menu"
            aria-expanded={menuOpen} onClick={() => setMenuOpen(true)}>
            <Menu size={20} aria-hidden="true" /><span>{activeItem.label}</span>
          </button>
          <div className="console-desktop-heading" style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div className="ui-breadcrumb"><ActiveIcon size={17} aria-hidden="true" /><span>{activeSection}</span><span aria-hidden="true">/</span><span className="ui-breadcrumb__current">{activeItem.label}</span></div>
          </div>
          <div className="console-topbar-actions" style={{ display: "flex", alignItems: "center", gap: 10 }}>
            {!subscriptionRequired && <PlatformFeedbackFab key={me.id} apiBaseUrl={API_BASE_URL} merchantId={me.id} presentation="inline" />}
            {!subscriptionRequired && (me.plan === "STORE_ONLY" || me.plan === "BOTH") && storefrontHref && (
              <a
                href={storefrontHref}
                target="_blank"
                rel="noopener noreferrer"
                style={{ display: "flex", alignItems: "center", gap: 6, padding: "7px 12px", borderRadius: 9, border: "1px solid var(--color-border)", background: "var(--surface-2)", font: "12.5px var(--font-sans)", color: "var(--color-brand)", textDecoration: "none", cursor: "pointer", transition: "background 0.15s" }}
              >
                <ExternalLink size={14} />
                Acessar loja
              </a>
            )}
            <NotificationBell
              notifications={notifications}
              key={me.id}
              onClear={async () => {
                const response = await dashboardFetch(API_BASE_URL, `/merchants/${me.id}/notifications/read-all`, { method: "POST" });
                if (!response.ok) throw new Error("notification_read_failed");
                if (notificationMerchant.current === me.id) setNotifications([]);
              }}
              onClickNotification={async (n) => {
                if(n.type==='campaign_ready'){
                  const hash=campaignReviewHash(n,me.id,me.role??'');
                  if (hash) {
                    const commit = () => {
                      setCampaignReview(campaignReviewLocation(hash, me.id, me.role ?? ""));
                      setTab("meta-ads-agent");
                      window.location.hash = hash;
                    };
                    if (conversationNavigation) conversationNavigation.request(hash, commit);
                    else commit();
                  }
                }
                if (n.hypothesisId) setReviewStrategyId(n.hypothesisId);
                if (n.type === "inventory_alert") { setInventoryNotice({ id: n.id, itemId: n.inventoryItemId, alertId: n.inventoryAlertId }); changeTab("inventory"); }
                if (n.type === "plan_expiry") changeTab("billing-plans");
                if (n.type === "shipping_wallet_low_balance") changeTab("delivery");
                if (n.ticketId) changeTab("support");
                else {
                  const response = await dashboardFetch(API_BASE_URL, `/merchants/${me.id}/notifications/${encodeURIComponent(n.id)}/read`, { method: "POST" });
                  if (!response.ok) throw new Error("notification_read_failed");
                }
                if (notificationMerchant.current === me.id) setNotifications(prev => prev.filter(x => x.id !== n.id));
              }}
            />
            {!subscriptionRequired && <MerchantStoreSwitcher currentStoreId={me.id} currentStoreName={me.name || me.id} />}
          </div>
        </div>
        <section ref={pageRef} className={"console-content" + (tab === "overview" ? "" : " dashboard-ui")} data-dashboard-page={tab} onClick={followServiceLink} style={{ flex: 1, overflowY: "auto", padding: "48px 32px 60px", scrollbarWidth: "thin", scrollbarColor: "rgba(255,255,255,0.06) transparent" }}>
          {!subscriptionRequired && reviewStrategyId && <StrategyReviewModal key={me.id + reviewStrategyId} hypothesisId={reviewStrategyId} merchantId={me.id} onClose={() => setReviewStrategyId(null)} />}
          {subscriptionRequired ? <>
            <aside className="free-trial-notice" role="status">
              <div className="free-trial-notice__body">
                <strong className="free-trial-notice__title">Assinatura necessária para novas vendas</strong>
                <p className="free-trial-notice__text">{me.role === "OWNER"
                  ? "Confira seu plano e a situação do pagamento. Pedidos existentes, devoluções e suporte continuam disponíveis."
                  : "Peça ao proprietário para regularizar a assinatura. Você ainda pode acompanhar os pedidos e acessar o suporte conforme suas permissões."}</p>
              </div>
              <Button variant="outline" onClick={() => void onRefreshSubscription?.()}>Atualizar assinatura</Button>
            </aside>
            <MarketplaceRemediationActions visible={me.role === "OWNER" && tab === "marketplace"} actions={SUBSCRIPTION_RECOVERY_TABS.map(id => ({
              id, label: ({
                "marketplace-payments": "Gerenciar cobranças existentes do marketplace",
                "marketplace-shipments": "Gerenciar remessas existentes do marketplace",
                "marketplace-refunds": "Gerenciar estornos existentes do marketplace",
                "marketplace-asaas-wallet-returns": "Gerenciar retornos Asaas do marketplace",
                "marketplace-contributions": "Gerenciar aportes para estornos do marketplace",
                "marketplace-fees": "Gerenciar taxas existentes do marketplace",
                "marketplace-host-fees": "Gerenciar taxas existentes da loja principal",
              })[id], onSelect: () => changeTab(id),
            }))} />
          </> : <FreeTrialNotice onViewPlans={() => changeTab("billing-plans")} />}
          <PageErrorBoundary key={tab}>
            <SubscriptionAccessGate required={subscriptionRequired} role={me.role} tab={tab} onViewPlans={() => changeTab("billing-plans")} onRefresh={onRefreshSubscription}>
            <Suspense fallback={<LoadingFallback />}>
            {tab === "onboarding" ? (
              <RouteGuard me={me} require="onboarding">
                <OnboardingWizard
                  apiBaseUrl={API_BASE_URL}
                  me={me}
                  onNavigate={(target: TabKey) => changeTab(target)}
                  onFinished={() => { setHideOnboarding(true); changeTab("overview"); }}
                />
              </RouteGuard>
            ) : null}
            {tab === "overview" ? (
              <RouteGuard me={me} require="overview">
                <OverviewPage apiBaseUrl={API_BASE_URL} defaultMerchantId={me.id} me={me} />
              </RouteGuard>
            ) : null}
            {tab === "rules" ? <RouteGuard me={me} require="rules"><MerchantRulesAuthenticatedPage apiBaseUrl={API_BASE_URL} me={me} /></RouteGuard> : null}
            {tab === "settings" ? <RouteGuard me={me} require="settings"><CheckoutSettingsPage apiBaseUrl={API_BASE_URL} me={me} /></RouteGuard> : null}
            {tab === "support" ? <RouteGuard me={me} require="support"><SupportSettingsPage apiBaseUrl={API_BASE_URL} me={me} /></RouteGuard> : null}
            {(tab === "integrations" || tab === "integrations-api") ? <RouteGuard me={me} require="integrations"><IntegrationsPage apiBaseUrl={API_BASE_URL} me={me} /></RouteGuard> : null}
            {tab === "erp-integrations" ? <RouteGuard me={me} require="erp-integrations"><InventoryPage key={me.id} apiBaseUrl={API_BASE_URL} me={me} connectorsOnly /></RouteGuard> : null}
            {tab === "fiscal-settings" ? <RouteGuard me={me} require="fiscal-settings"><FiscalSettingsPage key={`${me.id}:${fiscalNavigation.environment}`} apiBaseUrl={API_BASE_URL} merchantId={me.id} initialEnvironment={fiscalNavigation.environment} intentId={fiscalNavigation.intentId ?? undefined} /></RouteGuard> : null}
            {tab === "fiscal-invoices" ? <RouteGuard me={me} require="fiscal-invoices"><FiscalInvoicesPage key={`${me.id}:${fiscalNavigation.environment}`} apiBaseUrl={API_BASE_URL} merchantId={me.id} initialEnvironment={fiscalNavigation.environment} onOpen={(id, environment) => navigateFiscal("fiscal-detail", environment, id)} onSettings={() => navigateFiscal("fiscal-settings", fiscalNavigation.environment)} /></RouteGuard> : null}
            {tab === "fiscal-detail" ? <RouteGuard me={me} require="fiscal-detail">{fiscalNavigation.intentId ? <FiscalInvoiceDetail key={`${me.id}:${fiscalNavigation.environment}:${fiscalNavigation.intentId}`} apiBaseUrl={API_BASE_URL} merchantId={me.id} intentId={fiscalNavigation.intentId} environment={fiscalNavigation.environment} onBack={() => navigateFiscal("fiscal-invoices", fiscalNavigation.environment)} onSettings={() => navigateFiscal("fiscal-settings", fiscalNavigation.environment, fiscalNavigation.intentId!)} /> : <p role="alert">Selecione uma nota na área fiscal.</p>}</RouteGuard> : null}
            {tab === "crm-integrations" ? (
              <RouteGuard me={me} require="crm-integrations">
                <PremiumFeatureGate
                  feature="crmIntegrations"
                  requiredPlan="Growth"
                  featureLabel="CRM & Marketing"
                  description="Conecte sua loja a CRMs (HubSpot, Pipedrive, RD Station) e ferramentas de marketing automation para sincronizar leads e clientes."
                >
                  <CrmIntegrationsPage key={me.id} apiBaseUrl={API_BASE_URL} me={me} />
                </PremiumFeatureGate>
              </RouteGuard>
            ) : null}
            {tab === "shipments" ? <RouteGuard me={me} require="shipments"><OrdersShipmentsPage apiBaseUrl={API_BASE_URL} me={me} /></RouteGuard> : null}
            {tab === "finance" ? <RouteGuard me={me} require="finance"><FinancePage apiBaseUrl={API_BASE_URL} me={me} /></RouteGuard> : null}
            {tab === "customers" ? <RouteGuard me={me} require="customers"><CustomersPage apiBaseUrl={API_BASE_URL} me={me} /></RouteGuard> : null}
            {tab==="marketing"?<RouteGuard me={me} require="marketing"><MarketingAccessGate key={me.id} apiBaseUrl={API_BASE_URL} canUpgrade={me.role==="OWNER"}>
              <MarketingPage key={`${me.id}:${marketingNavigation.contactId??""}:${marketingNavigation.view}`} apiBaseUrl={API_BASE_URL} me={me} initialTab={marketingNavigation.view} initialContactId={marketingNavigation.contactId} onConversation={conversationId=>navigateMarketing("conversations",{conversationId})}/>
            </MarketingAccessGate></RouteGuard>:null}
            {tab==="conversations"?<RouteGuard me={me} require="conversations"><MarketingAccessGate key={me.id} apiBaseUrl={API_BASE_URL} canUpgrade={me.role==="OWNER"}>
              <ConversationsPage key={me.id} apiBaseUrl={API_BASE_URL} me={me} initialConversationId={marketingNavigation.conversationId} onContact={contactId=>navigateMarketing("marketing",{contactId})} onMarketing={me.role==="OWNER"||me.role==="ADMIN"?()=>navigateMarketing("marketing",{view:"campaigns"}):undefined}/>
            </MarketingAccessGate></RouteGuard>:null}
            {tab === "funnel" ? <RouteGuard me={me} require="funnel"><FunnelPage apiBaseUrl={API_BASE_URL} me={me} /></RouteGuard> : null}
            {tab === "embed" ? <RouteGuard me={me} require="embed"><EmbedPage apiBaseUrl={API_BASE_URL} me={me} /></RouteGuard> : null}
            {tab === "theme" ? <RouteGuard me={me} require="theme"><ThemePage apiBaseUrl={API_BASE_URL} me={me} /></RouteGuard> : null}
            {tab === "theme-checkout" ? <RouteGuard me={me} require="theme-checkout"><ThemePage apiBaseUrl={API_BASE_URL} me={me} /></RouteGuard> : null}
            {tab === "billing" ? <RouteGuard me={me} require="billing"><BillingPage apiBaseUrl={API_BASE_URL} me={me} /></RouteGuard> : null}
            {tab === "billing-plans" ? <RouteGuard me={me} require="billing-plans"><BillingPlansPage /></RouteGuard> : null}
            {tab === "payment-connections" ? <RouteGuard me={me} require="payment-connections"><PaymentConnectionsPage apiBaseUrl={API_BASE_URL} me={me} /></RouteGuard> : null}
            {tab === "audit-log" ? <RouteGuard me={me} require="audit-log"><AuditLogPage apiBaseUrl={API_BASE_URL} me={me} /></RouteGuard> : null}
            {tab === "catalog" ? (
              <RouteGuard me={me} require="catalog">
                <CatalogPage
                  apiBaseUrl={API_BASE_URL}
                  me={me}
                  onCreate={() => { setEditingProductId(null); changeTab("product-detail"); }}
                  onEdit={(id) => { setEditingProductId(id); setTab("product-detail"); window.location.hash = `product-detail?productId=${encodeURIComponent(id)}`; }}
                />
              </RouteGuard>
            ) : null}
            {tab === "service-attendance" ? canManageServiceAttendance(me)
              ? <RouteGuard me={me} require="service-attendance"><ServiceAttendancePage key={serviceScope} me={me} /></RouteGuard>
              : <div><PageHeader title="Atendimento" /><EmptyState icon={CalendarDays} title="Atendimento indisponível para esta conta" description="A gestão de atendimento exige uma empresa de serviços e permissão de administração." /></div> : null}
            {tab === "service-appointments" ? canManageServiceAttendance(me)
              ? <RouteGuard me={me} require="service-appointments"><ServiceAppointmentsPage key={serviceScope} me={me} /></RouteGuard>
              : <div><PageHeader title="Agendamentos" /><EmptyState icon={CalendarDays} title="Agendamentos indisponíveis para esta conta" description="Esta área exige uma empresa de serviços e permissão de administração." /></div> : null}
            {tab === "reviews" ? (
              <RouteGuard me={me} require="reviews">
                <PremiumFeatureGate
                  feature="advancedProductLayout"
                  requiredPlan="Growth"
                  featureLabel="Avaliações de produto"
                  description="Revise avaliações escritas e em vídeo antes de publicá-las na loja."
                >
                  <ReviewsPage apiBaseUrl={API_BASE_URL} me={me} />
                </PremiumFeatureGate>
              </RouteGuard>
            ) : null}
            {tab === "product-detail" ? (
              <RouteGuard me={me} require="product-detail">
                <ProductDetailPage
                  registerNavigationGuard={conversationNavigation?.register}
                  apiBaseUrl={API_BASE_URL}
                  me={me}
                  productId={editingProductId}
                  onBack={() => changeTab("catalog")}
                  onSaved={() => { if (me.businessMode !== "services") changeTab("catalog"); }}
                />
              </RouteGuard>
            ) : null}
            {tab === "categories" ? <RouteGuard me={me} require="categories"><CategoriesPage apiBaseUrl={API_BASE_URL} me={me} /></RouteGuard> : null}
            {tab === "store-settings" ? <RouteGuard me={me} require="store-settings"><StoreSettingsPage /></RouteGuard> : null}
            {tab === "custom-domain" ? (
              <RouteGuard me={me} require="custom-domain">
                <PremiumFeatureGate feature="customDomain" requiredPlan="Starter" featureLabel="Domínio próprio" description="Use seu próprio domínio na loja a partir do plano Starter.">
                  <CustomDomainPage slug={me.slug} />
                </PremiumFeatureGate>
              </RouteGuard>
            ) : null}
            {tab === "cross-sell" ? <RouteGuard me={me} require="cross-sell"><CrossSellPage context="store" /></RouteGuard> : null}
            {tab === "cross-sell-checkout" ? <RouteGuard me={me} require="cross-sell-checkout"><CrossSellPage context="checkout" /></RouteGuard> : null}
            {tab === "agent-config" ? <RouteGuard me={me} require="agent-config"><AgentConfigPage apiBaseUrl={API_BASE_URL} me={me} context="storefront" /></RouteGuard> : null}
            {tab === "agent-config-checkout" ? <RouteGuard me={me} require="agent-config-checkout"><AgentConfigPage apiBaseUrl={API_BASE_URL} me={me} context="checkout" /></RouteGuard> : null}
            {tab === "stories" ? <RouteGuard me={me} require="stories"><StoriesPage key={me.id} apiBaseUrl={API_BASE_URL} me={me} /></RouteGuard> : null}
            {tab === "team" ? <RouteGuard me={me} require="team"><TeamPage apiBaseUrl={API_BASE_URL} me={me} /></RouteGuard> : null}
            {tab === "account-settings" ? <RouteGuard me={me} require="account-settings"><AccountSettingsPage apiBaseUrl={API_BASE_URL} me={me} /></RouteGuard> : null}
            {tab === "marketplace" ? (
              <RouteGuard me={me} require="marketplace">
                <PremiumFeatureGate feature="marketplace" requiredPlan="Scale" featureLabel="Marketplace" description="Venda em rede com outras lojas, catálogo federado e settlement automático entre vendedores.">
                  <MarketplacePage apiBaseUrl={API_BASE_URL} me={me} />
                </PremiumFeatureGate>
              </RouteGuard>
            ) : null}
            {tab === "marketplace-payments" ? <RouteGuard me={me} require="marketplace-payments"><MarketplacePaymentsPage me={me} /></RouteGuard> : null}
            {tab === "marketplace-shipments" ? <RouteGuard me={me} require="marketplace-shipments"><MarketplaceShipmentsPage me={me} /></RouteGuard> : null}
            {tab === "marketplace-refunds" ? <RouteGuard me={me} require="marketplace-refunds"><MarketplaceRefundsPage me={me} /></RouteGuard> : null}
            {tab === "marketplace-asaas-wallet-returns" ? <RouteGuard me={me} require="marketplace-asaas-wallet-returns"><MarketplaceAsaasWalletReturnsPage me={me} /></RouteGuard> : null}
            {tab === "marketplace-contributions" ? <RouteGuard me={me} require="marketplace-contributions"><MarketplaceContributionsPage me={me} /></RouteGuard> : null}
            {tab === "marketplace-fees" ? <RouteGuard me={me} require="marketplace-fees"><MarketplaceSellerFeesPage me={me} /></RouteGuard> : null}
            {tab === "marketplace-host-fees" ? <RouteGuard me={me} require="marketplace-host-fees"><MarketplaceSellerFeesPage family="host" me={me} /></RouteGuard> : null}
            {tab === "whatsapp-seller" ? <RouteGuard me={me} require="whatsapp-seller"><WhatsAppSellerPage apiBaseUrl={API_BASE_URL} me={me} navigation={conversationNavigation} /></RouteGuard> : null}
            {tab === "coupons" ? <RouteGuard me={me} require="coupons"><CouponsPage apiBaseUrl={API_BASE_URL} me={me} /></RouteGuard> : null}
            {tab === "cashback" ? <RouteGuard me={me} require="cashback"><CashbackPage key={`${me.id}:${me.user_id}:${me.role}`} merchantId={me.id} apiBaseUrl={API_BASE_URL} scopeKey={`${me.id}:${me.user_id}:${me.role}`} /></RouteGuard> : null}
            {tab === "experiments" ? (
              <RouteGuard me={me} require="experiments">
                <PremiumFeatureGate feature="abTests" requiredPlan="Scale" featureLabel="Testes A/B" description="Experimente variações de prompts e estratégias do agente com significância estatística e promoção automática do vencedor.">
                  <ExperimentsPage apiBaseUrl={API_BASE_URL} me={me} />
                </PremiumFeatureGate>
              </RouteGuard>
            ) : null}
            {tab === "revenue-lift" ? (
              <RouteGuard me={me} require="revenue-lift">
                <PremiumFeatureGate feature="revenueLift" requiredPlan="Scale" featureLabel="Impacto no Revenue" description="Meça o incremento real de receita gerado pela IA com grupos de holdout e atribuição científica.">
                  <RevenueLiftPage apiBaseUrl={API_BASE_URL} me={me} />
                </PremiumFeatureGate>
              </RouteGuard>
            ) : null}
            {tab === "revenue-manager" ? (
              <RouteGuard me={me} require="revenue-manager">
                <PremiumFeatureGate feature="revenueManager" requiredPlan="Scale" featureLabel="Otimizador IA" description="IA autônoma que gera hipóteses de otimização e ajusta estratégias de conversão continuamente.">
                  <RevenueManagerPage apiBaseUrl={API_BASE_URL} me={me} />
                </PremiumFeatureGate>
              </RouteGuard>
            ) : null}
            {tab === "meta-ads-agent" ? <RouteGuard me={me} require="meta-ads-agent">{campaignReview.error&&<p role="alert">{campaignReview.error}</p>}<MetaAdsAgentPage apiBaseUrl={API_BASE_URL} merchantId={me.id} reviewTarget={campaignReview.target??undefined} /></RouteGuard> : null}
            {tab === "cart-recovery" ? <RouteGuard me={me} require="cart-recovery"><CartRecoveryPage apiBaseUrl={API_BASE_URL} me={me} /></RouteGuard> : null}
            {tab === "m2m-agents" ? (
              <RouteGuard me={me} require="m2m-agents">
                <PremiumFeatureGate feature="m2mAgents" requiredPlan="Scale" featureLabel="Agentes M2M" description="Negociação máquina-a-máquina: agentes autônomos que negociam com compradores via protocolo dedicado.">
                  <M2MAgentsPage apiBaseUrl={API_BASE_URL} me={me} />
                </PremiumFeatureGate>
              </RouteGuard>
            ) : null}
            {tab === "checkout-protocol" ? <RouteGuard me={me} require="checkout-protocol"><ProtocolPage apiBaseUrl={API_BASE_URL} me={me} /></RouteGuard> : null}
            {tab === "checkout-programavel" ? <RouteGuard me={me} require="checkout-programavel"><CheckoutProgramavelPage apiBaseUrl={API_BASE_URL} me={me} /></RouteGuard> : null}
            {tab === "intent-memory" ? (
              <RouteGuard me={me} require="intent-memory">
                <PremiumFeatureGate feature="intentMemory" requiredPlan="Scale" featureLabel="Memória de Intenção" description="IA personalizada que lembra o perfil e a intenção de compra de cada cliente (LGPD-compliant).">
                  <IntentMemoryPage apiBaseUrl={API_BASE_URL} me={me} />
                </PremiumFeatureGate>
              </RouteGuard>
            ) : null}
            {tab === "inventory" ? <RouteGuard me={me} require="inventory"><InventoryPage key={me.id} apiBaseUrl={API_BASE_URL} me={me} notificationTarget={inventoryNotice} /></RouteGuard> : null}
            {tab === "negotiation-policy" ? (
              <RouteGuard me={me} require="negotiation-policy">
                <NegotiationPolicyPage apiBaseUrl={API_BASE_URL} me={me} />
              </RouteGuard>
            ) : null}
            {tab === "chargebacks" ? (
              <RouteGuard me={me} require="chargebacks">
                <ChargebacksPage apiBaseUrl={API_BASE_URL} me={me} />
              </RouteGuard>
            ) : null}
            {tab === "returns" ? <RouteGuard me={me} require="returns"><ReturnExchangesPage apiBaseUrl={API_BASE_URL} me={me} /></RouteGuard> : null}
            {tab === "delivery" ? <RouteGuard me={me} require="delivery"><DeliveryPage apiBaseUrl={API_BASE_URL} me={me} /></RouteGuard> : null}
            {tab === "post-sale" ? (
              <RouteGuard me={me} require="post-sale">
                <PremiumFeatureGate feature="postSale" requiredPlan="Starter" featureLabel="Pós-Venda" description="NPS, reviews, win-back, programa de fidelidade e reativação automática de clientes.">
                  <PostSalePage apiBaseUrl={API_BASE_URL} me={me} />
                </PremiumFeatureGate>
              </RouteGuard>
            ) : null}
            {tab === "knowledge" ? (
              <RouteGuard me={me} require="knowledge">
                <PremiumFeatureGate
                  feature="knowledgeBase"
                  requiredPlan="Growth"
                  featureLabel="Base de Conhecimento"
                  description="Alimente seu agente com FAQs, políticas e documentos da loja para respostas mais precisas e personalizadas."
                >
                  <KnowledgePage apiBaseUrl={API_BASE_URL} me={me} />
                </PremiumFeatureGate>
              </RouteGuard>
            ) : null}
            {tab === "advanced-layout" ? (
              <RouteGuard me={me} require="advanced-layout">
                <PremiumFeatureGate
                  feature="advancedProductLayout"
                  requiredPlan="Growth"
                  featureLabel="Conteúdo Avançado"
                  description="Páginas de produto ricas com blocos estruturados, FAQ, depoimentos e vídeos — paridade com referências de mercado."
                >
                  <AdvancedLayoutListPage
                    me={me}
                    onEditProduct={(id) => { setEditingProductId(id); setTab("product-detail"); window.location.hash = `product-detail?productId=${encodeURIComponent(id)}`; }}
                  />
                </PremiumFeatureGate>
              </RouteGuard>
            ) : null}
            </Suspense>
            </SubscriptionAccessGate>
          </PageErrorBoundary>
        </section>
      </main>
      <ToastContainer />
      {!subscriptionRequired && <ImportProgressBanner />}
      </div>
      </UnsavedChanges>
      </ShellImportProgressProvider>
    </PlanProvider>
    <RestrictedAccessModal />
    </AccessModalProvider>
    </>
  );
}
