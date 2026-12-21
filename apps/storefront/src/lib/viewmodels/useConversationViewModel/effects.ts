"use client";

import { useEffect, useRef } from "react";
import { setupIdleTrigger, setupExitIntentTrigger, type TriggerName, type IdleEpisode } from "@/lib/triggers";
import { trackPurchase } from "@/lib/analytics";

export function useNudgeTriggers(
  merchantId: string | undefined,
  conversationIdRef: { current: string | null },
  fireNudge: (t: TriggerName, episode?: IdleEpisode) => unknown,
  idleSeconds?: number,
) {
  const fireNudgeRef = useRef(fireNudge);
  fireNudgeRef.current = fireNudge;
  const idleActivityRef = useRef({ merchantId, lastActivityAt: Date.now(), triggered: false });

  useEffect(() => {
    if (idleActivityRef.current.merchantId !== merchantId) {
      idleActivityRef.current = { merchantId, lastActivityAt: Date.now(), triggered: false };
    }
    const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:3009";
    const cfg = {
      idleSeconds: idleSeconds ?? 180,
      apiBaseUrl: API_BASE,
      merchantId,
      get sessionId() {
        return conversationIdRef.current || undefined;
      },
    };
    const onTrigger = (t: TriggerName, episode?: IdleEpisode) => fireNudgeRef.current(t, episode);
    const cleanupIdle = setupIdleTrigger(cfg, onTrigger, idleActivityRef.current);
    const cleanupExit = setupExitIntentTrigger(cfg, onTrigger);
    return () => {
      cleanupIdle();
      cleanupExit();
    };
  }, [merchantId, idleSeconds]);
}

export function useProactiveMode(
  agentMode: "silent_until_trigger" | "proactive" | "manual_only" | undefined,
  agentInitialDelaySeconds: number | undefined,
  initConversation: () => void,
  selectChannel: (ch: "chat" | "voice") => void,
) {
  const selectChannelRef = useRef(selectChannel);
  selectChannelRef.current = selectChannel;
  const initConversationRef = useRef(initConversation);
  initConversationRef.current = initConversation;
  const proactiveFiredRef = useRef(false);

  useEffect(() => {
    if (agentMode !== "proactive") return;
    if (proactiveFiredRef.current) return;
    initConversationRef.current();
    const delaySec = agentInitialDelaySeconds ?? 5;
    const timer = setTimeout(() => {
      proactiveFiredRef.current = true;
      selectChannelRef.current("chat");
    }, delaySec * 1000);
    return () => clearTimeout(timer);
  }, [agentMode, agentInitialDelaySeconds]);
}

export function useReturnOrderTracking(returnOrderId: string | undefined) {
  const trackedOrderRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!returnOrderId) return;
    if (trackedOrderRef.current === returnOrderId) return;
    trackedOrderRef.current = returnOrderId;
    trackPurchase(returnOrderId, 0);
  }, [returnOrderId]);
}
