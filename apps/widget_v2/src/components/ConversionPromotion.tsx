import { useEffect, useRef, useState } from "react";
import type { ConversionAction } from "@zyon/shared-types";
import { money } from "./ConversionBenefits";

export type Respond = (action: ConversionAction, decision: "accept" | "decline") => Promise<void>;

export default function ConversionPromotion({ action, countdown, respond, expose }: {
  action: ConversionAction; countdown?: boolean; respond: Respond; expose?: (action: ConversionAction) => void;
}) {
  const deadline = action.expiresAt ? Date.parse(action.expiresAt) : Infinity;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!Number.isFinite(deadline)) return;
    const timer = setInterval(() => {
      setNow(Date.now());
      if (Date.now() >= deadline) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [deadline]);
  const sent = useRef<string>();
  const [answered, setAnswered] = useState<string>();
  const element = useRef<HTMLDivElement>(null);
  const seen = useRef(new Set<string>());
  useEffect(() => {
    const node = element.current;
    if (!node || !expose || seen.current.has(action.offerId) || typeof IntersectionObserver === "undefined") return;
    let visible = false;
    const report = () => {
      if (!visible || document.visibilityState !== "visible" || !node.isConnected ||
          seen.current.has(action.offerId) || deadline <= Date.now() || getComputedStyle(node).visibility !== "visible") return;
      seen.current.add(action.offerId);
      expose(action);
    };
    const observer = new IntersectionObserver(entries => {
      const entry = entries[entries.length - 1];
      visible = !!entry && entry.isIntersecting && entry.intersectionRatio > 0;
      report();
    });
    observer.observe(node);
    document.addEventListener("visibilitychange", report);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", report);
    };
  }, [action, deadline, expose]);
  function answer(decision: "accept" | "decline") {
    if (sent.current === action.offerId || deadline <= Date.now()) return;
    sent.current = action.offerId;
    setAnswered(action.offerId);
    void respond(action, decision);
  }
  if (answered === action.offerId || !(deadline > now)) return null;
  const seconds = Math.ceil((deadline - now) / 1000);
  const coupon = action.kind === "coupon";
  return <div ref={element} style={{ display: "grid", gap: 8, overflowWrap: "anywhere" }}>
    <strong>{coupon ? action.benefit : action.name}</strong>
    <span>{coupon ? <>Cupom <b>{action.code}</b></> : money(action.priceCents)}</span>
    {countdown && Number.isFinite(seconds) && <time dateTime={action.expiresAt}>
      Termina em {[Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
        .map(value => String(value).padStart(2, "0")).join(":")}
    </time>}
    <button type="button" onClick={() => answer("accept")}
      style={{ border: 0, borderRadius: 10, minHeight: 44, fontWeight: 700, cursor: "pointer",
        color: "#fff", background: "var(--aacp-accent, #0f766e)" }}>
      {coupon ? "Aplicar" : "Adicionar"}
    </button>
    <button type="button" onClick={() => answer("decline")}
      style={{ background: "transparent", color: "inherit", cursor: "pointer", border: 0, minHeight: 44 }}>
      Agora não
    </button>
  </div>;
}
