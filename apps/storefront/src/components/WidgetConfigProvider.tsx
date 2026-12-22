"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { WidgetConfigContext, type WidgetConfig, type WidgetConfigState } from "@/lib/widget-config";
import { settingsApi } from "@/lib/api/api-client";

interface WidgetConfigProviderProps {
  merchantId?: string;
  children: ReactNode;
}

export function WidgetConfigProvider({ merchantId, children }: WidgetConfigProviderProps) {
  const [state, setState] = useState<WidgetConfigState>({
    config: null,
    loading: !!merchantId,
    error: null,
  });
  const pending = useRef(0);
  const fetchConfig = useCallback(async (id: string) => {
    const request = ++pending.current;
    try {
      const data = await settingsApi.getCheckoutSettings(id);
      if (request === pending.current) setState({ config: data as WidgetConfig, loading: false, error: null,
        refresh: () => { if (request === pending.current) void fetchConfig(id); } });
    } catch (err) {
      if (request !== pending.current) return;
      setState({
        config: null,
        loading: false,
        error: err instanceof Error ? err.message : "fetch_failed",
      });
    }
  }, []);
  useEffect(() => {
    if (!merchantId) {
      setState({ config: null, loading: false, error: null });
      return;
    }
    setState({ config: null, loading: true, error: null });
    void fetchConfig(merchantId);
    return () => { pending.current++; };
  }, [merchantId, fetchConfig]);
  return (
    <WidgetConfigContext.Provider value={state}>
      {children}
    </WidgetConfigContext.Provider>
  );
}
