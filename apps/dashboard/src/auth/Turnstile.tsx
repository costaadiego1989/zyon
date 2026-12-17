import { useEffect, useRef, useState } from "react";

export interface TurnstileProps {
  siteKey: string | undefined;
  required?: boolean;
  action?: string;
  resetKey?: string | number;
  onChange: (token: string | null) => void;
  onExpire?: () => void;
  className?: string;
  theme?: "dark" | "light" | "auto";
}

declare global {
  interface Window {
    turnstile?: {
      render: (container: HTMLElement, options: {
        sitekey: string;
        action?: string;
        callback: (token: string) => void;
        "expired-callback": () => void;
        "error-callback": (code: string) => boolean;
        "timeout-callback": () => void;
        "unsupported-callback": () => void;
        appearance: "always";
        theme: "dark" | "light" | "auto";
        size: "flexible" | "compact";
        language: "pt-br";
      }) => string;
      remove: (widgetId: string) => void;
    };
  }
}

let scriptLoading: Promise<void> | null = null;

function loadTurnstile(): Promise<void> {
  if (window.turnstile) return Promise.resolve();
  if (scriptLoading) return scriptLoading;
  scriptLoading = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    const timer = window.setTimeout(fail, 15000);
    function fail() {
      window.clearTimeout(timer);
      script.onload = null;
      script.onerror = null;
      script.remove();
      reject(new Error("turnstile_script_unavailable"));
    }
    script.onerror = fail;
    script.onload = () => {
      if (!window.turnstile) { fail(); return; }
      window.clearTimeout(timer);
      resolve();
    };
    document.head.appendChild(script);
  }).catch(error => { scriptLoading = null; throw error; });
  return scriptLoading;
}

/** Keep verification required, while giving failed challenges a way to recover. */
export function Turnstile(props: TurnstileProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const callbacks = useRef(props);
  callbacks.current = props;
  const [attempt, setAttempt] = useState(0);
  const [compact, setCompact] = useState(false);
  const [status, setStatus] = useState<"loading" | "verifying" | "ready" | "error">("loading");
  const [message, setMessage] = useState("");

  useEffect(() => {
    const container = containerRef.current;
    if (!props.siteKey?.trim() || !container) return;
    const resize = () => setCompact(container.clientWidth > 0 && container.clientWidth < 300);
    resize();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    return () => observer.disconnect();
  }, [props.siteKey]);

  useEffect(() => {
    if (!props.siteKey?.trim()) return;
    let cancelled = false;
    let widgetId: string | undefined;
    let verificationTimer: number | undefined;
    callbacks.current.onChange(null);
    setStatus("loading");
    setMessage("");
    const fail = (text: string) => {
      if (cancelled) return;
      window.clearTimeout(verificationTimer);
      callbacks.current.onChange(null);
      setStatus("error");
      setMessage(text);
    };
    void loadTurnstile().then(() => {
      if (cancelled || !containerRef.current || !window.turnstile) return;
      setStatus("verifying");
      verificationTimer = window.setTimeout(() => fail("A verificação está demorando. Tente novamente ou use outro navegador."), 30000);
      widgetId = window.turnstile.render(containerRef.current, {
        sitekey: props.siteKey!.trim(),
        action: props.action,
        callback: token => {
          if (cancelled) return;
          window.clearTimeout(verificationTimer);
          callbacks.current.onChange(token);
          setStatus("ready");
          setMessage("");
        },
        "expired-callback": () => {
          fail("A verificação expirou. Verifique novamente para continuar.");
          if (!cancelled) callbacks.current.onExpire?.();
        },
        "error-callback": () => { fail("Não foi possível verificar seu navegador. Tente novamente ou use outro navegador."); return true; },
        "timeout-callback": () => fail("O tempo da verificação acabou. Tente novamente."),
        "unsupported-callback": () => fail("Este navegador não é compatível com a verificação. Abra o cadastro em outro navegador."),
        appearance: "always",
        theme: props.theme ?? "dark",
        size: compact ? "compact" : "flexible",
        language: "pt-br",
      });
    }).catch(() => fail("Não foi possível carregar a verificação. Confira sua conexão e tente novamente."));

    return () => {
      cancelled = true;
      window.clearTimeout(verificationTimer);
      if (widgetId && window.turnstile) {
        try { window.turnstile.remove(widgetId); } catch { /* Widget already removed. */ }
      }
      callbacks.current.onChange(null);
    };
  }, [props.siteKey, props.theme, props.action, props.resetKey, attempt, compact]);

  if (!props.siteKey?.trim()) return props.required ?
    <p className="auth-verification__status" role="alert">A verificação de segurança está indisponível por configuração. Tente novamente mais tarde.</p> : null;
  return (
    <div className={props.className ?? "auth-verification"} style={{ minWidth: 0, maxWidth: "100%" }}>
      <div ref={containerRef} data-testid="cf-turnstile" />
      <p className="auth-verification__status" role="status" aria-live="polite" style={{ fontSize: 14, lineHeight: 1.5, color: "inherit" }}>
        {status === "loading" ? "Carregando verificação de segurança…" : status === "verifying" ? "Aguarde a verificação de segurança. Se aparecer uma caixa, marque-a para confirmar que você é uma pessoa." : status === "ready" ? "Verificação concluída." : message}
      </p>
      {status === "error" && <button type="button" className="auth-btn-secondary" onClick={() => setAttempt(value => value + 1)}>Tentar verificação novamente</button>}
    </div>
  );
}
