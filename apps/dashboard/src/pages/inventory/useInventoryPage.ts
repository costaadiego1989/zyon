import { useState, useEffect, useCallback } from "react";
import type { MerchantProfile } from "../../api-client.js";
import type { ErpConnectionDTO } from "../../api/endpoints/inventory.js";
import { useApi } from "../../hooks/useApi.js";
import { showToast } from "../../components/Toast.js";
import { erpErrorMessage } from "./erp-connection-feedback.js";

export function useInventoryPage(options: {
  me: MerchantProfile | null;
  search?: string;
  status?: string;
  page?: number;
  pageSize?: number;
}) {
  const api = useApi();
  const [summary, setSummary] = useState<any>(null);
  const [items, setItems] = useState<any[]>([]);
  const [itemTotal, setItemTotal] = useState(0);
  const [itemsLoading, setItemsLoading] = useState(true);
  const [itemsError, setItemsError] = useState(false);
  const [revision, setRevision] = useState(0);
  const refreshItems = useCallback(() => setRevision(value => value + 1), []);
  const { search, status, page, pageSize: limit } = options;
  const merchantId = options.me?.id;

  useEffect(() => {
    if (!merchantId) return;
    let active = true;
    setItemsLoading(true);
    setItemsError(false);
    setItems([]);
    const timer = setTimeout(async () => {
      try {
        const result = await api.listInventoryItems(merchantId, { search, status, page, pageSize: limit ?? 10 });
        if (!active) return;
        setItems(result.items);
        setItemTotal(result.total);
      } catch {
        if (active) { setItemsError(true); setItemTotal(0); }
      } finally {
        if (active) setItemsLoading(false);
      }
    }, search ? 250 : 0);
    return () => { active = false; clearTimeout(timer); };
  }, [api, merchantId, search, status, page, limit, revision]);

  const [movements, setMovements] = useState<any[]>([]);
  const [alerts, setAlerts] = useState<any[]>([]);
  const [locations, setLocations] = useState<any[]>([]);
  const [erpConnections, setErpConnections] = useState<ErpConnectionDTO[]>([]);
  const [crmConnections, setCrmConnections] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Pagination state
  const [itemPage, setItemPage] = useState(1);
  const [movementPage, setMovementPage] = useState(1);
  const pageSize = 10;

  // Tab state
  const [tab, setTab] = useState<"overview" | "movements" | "alerts" | "erp">("overview");

  const loadData = useCallback(async () => {
    if (!options.me) return;

    setLoading(true);
    setError(null);
    try {
      const [sum, moveList, alertList, locList, erpList, crmList] = await Promise.all([
        api.getInventorySummary(options.me.id).catch(() => null),
        api.listMovements(options.me.id, { pageSize: 50 }).catch(() => null),
        api.listAlerts(options.me.id, false).catch(() => null),
        api.listLocations(options.me.id).catch(() => null),
        api.getErpConnections(options.me.id).catch(() => []),
        (api as any).getCrmConnections?.(options.me!.id)?.catch?.(() => []) ?? Promise.resolve([]),
      ]);

      setSummary(sum ?? null);
      setMovements(Array.isArray(moveList) ? moveList : moveList?.movements ?? []);
      setAlerts(Array.isArray(alertList) ? alertList : []);
      setLocations(Array.isArray(locList) ? locList : []);
      setErpConnections(Array.isArray(erpList) ? erpList : []);
      setCrmConnections(Array.isArray(crmList) ? crmList : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao carregar estoque");
    } finally {
      setLoading(false);
    }
  }, [api, options.me]);

  const reload = useCallback(async () => {
    refreshItems();
    await loadData();
  }, [loadData, refreshItems]);

  useEffect(() => {
    loadData();

    // Detect OAuth callback from ERP providers
    const params = new URLSearchParams(window.location.search);
    const erpConnected = params.get("erp_connected");
    const erpError = params.get("error");
    if (erpConnected || erpError) {
      if (erpConnected) {
        showToast("success", `${erpConnected} conectado com sucesso`);
        void loadData(); // Reload to fetch updated connections
      } else {
        showToast("error", erpErrorMessage(erpError));
      }
      // Keep the explicit #inventory deep link after consuming callback params.
      window.history.replaceState({}, document.title, `${window.location.pathname}${window.location.hash}`);
    }
  }, [loadData]);

  const acknowledgeAlert = useCallback(async (alertId: string) => {
    if (!options.me) return;
    try {
      await api.acknowledgeAlert(options.me.id, alertId);
      setAlerts((prev) =>
        prev.map((a) =>
          a.id === alertId ? { ...a, acknowledged_at: new Date().toISOString() } : a,
        ),
      );
      showToast("success", "Alerta reconhecido");
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Erro ao reconhecer alerta");
    }
  }, [api, options.me]);

  const recordMovement = useCallback(async (input: {
    itemId: string;
    kind: string;
    quantity: number;
    reason?: string;
  }) => {
    if (!options.me) return;
    try {
      await api.recordMovement(options.me.id, input.itemId, {
        kind: input.kind,
        quantity: input.quantity,
        reason: input.reason,
      });
      showToast("success", "Movimentação registrada");
      await reload();
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Erro ao registrar movimentação");
      throw err;
    }
  }, [api, options.me, reload]);

  const connectErp = useCallback(async (provider: string, credentials?: Record<string, string>) => {
    if (!options.me) return false;
    try {
      if (provider === "omie" || provider === "tiny") {
        const conn = await api.connectErp(options.me.id, provider, credentials);
        setErpConnections((prev) => [...prev.filter((c) => c.provider !== provider), conn]);
        showToast("success", `${provider === "omie" ? "Omie" : "Tiny"} conectado; sincronização inicial agendada`);
        return true;
      } else {
        // Bling OAuth flow.
        const data = await (api as any).getErpOAuthUrl(options.me.id, provider);
        if (data?.url) {
          // OAuth needs a full-page authorization step. Returning to the same
          // tab preserves the Inventory deep link and avoids a dashboard popup
          // that can be redirected to general onboarding.
          window.location.assign(data.url);
        } else {
          showToast("error", "Não foi possível gerar URL de autorização");
        }
      }
    } catch (err) {
      // Credential forms keep a persistent inline error beside the entered fields.
      if (provider !== "omie" && provider !== "tiny") showToast("error", `Não foi possível conectar ${provider}. Tente novamente.`);
      else throw err;
      return false;
    }
  }, [api, options.me, loadData]);

  const disconnectErp = useCallback(async (connectionId: string) => {
    if (!options.me) return;
    try {
      await api.disconnectErp(options.me.id, connectionId);
      setErpConnections((prev) => prev.filter((c) => c.id !== connectionId));
      showToast("success", "Conexão removida");
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Erro ao desconectar");
    }
  }, [api, options.me]);

  const syncErp = useCallback(async (connectionId: string) => {
    if (!options.me) return;
    try {
      const job = await api.syncErp(options.me.id, connectionId);
      await reload();
      showToast("success", job.message);
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Erro ao sincronizar");
    }
  }, [api, options.me, reload]);

  const connectCrm = useCallback(async (provider: string, credentials?: Record<string, string>) => {
    if (!options.me) return;
    try {
      const conn = await (api as any).connectCrm?.(options.me.id, provider, credentials);
      if (conn) setCrmConnections((prev) => [...prev.filter((c: any) => c.provider !== provider), conn]);
      showToast("success", `${provider} conectado`);
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : `Erro ao conectar ${provider}`);
    }
  }, [api, options.me]);

  const disconnectCrm = useCallback(async (connectionId: string) => {
    if (!options.me) return;
    try {
      await (api as any).disconnectCrm?.(options.me.id, connectionId);
      setCrmConnections((prev) => prev.filter((c: any) => c.id !== connectionId));
      showToast("success", "CRM desconectado");
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Erro ao desconectar");
    }
  }, [api, options.me]);

  const createItem = useCallback(async (input: {
    sku: string;
    productName: string;
    variantName?: string;
    locationId?: string;
    quantity: number;
    avgCostCents?: number;
    lowStockThreshold?: number;
  }) => {
    if (!options.me) return;
    try {
      const newItem = await api.createItem(options.me.id, input);
      refreshItems();
      showToast("success", "Item criado com sucesso");
      return newItem;
    } catch (err) {
      showToast("error", err instanceof Error ? err.message : "Erro ao criar item");
      throw err;
    }
  }, [api, options.me, refreshItems]);

  return {
    api,
    summary,
    items, itemTotal, itemsLoading, itemsError, refreshItems,
    movements,
    alerts,
    locations,
    erpConnections,
    crmConnections,
    loading,
    error,
    loadData: reload,
    // Pagination
    itemPage,
    setItemPage,
    movementPage,
    setMovementPage,
    pageSize,
    // Tab
    tab,
    setTab,
    // Actions
    acknowledgeAlert,
    recordMovement,
    createItem,
    connectErp,
    disconnectErp,
    syncErp,
    connectCrm,
    disconnectCrm,
  };
}
