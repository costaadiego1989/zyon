import { useState, useRef } from "react";
import type { MetaAdsOverview } from "@zyon/shared-types";
import { errorMessage } from "./presentation.js";

export function PendingImages({
  overview,
  approve,
  onUpdated,
}: {
  overview: MetaAdsOverview;
  approve: (id: string) => Promise<MetaAdsOverview["wallet"]>;
  onUpdated: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false),
    lock = useRef(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const ids = new Set(overview.pendingImageApprovals);
  const images = overview.media.filter((m) => ids.has(m.id));
  const balance =
    overview.wallet.monthlyAvailable + overview.wallet.extraAvailable;
  async function decide(id: string) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const wallet = await approve(id);
      setMessage(
        "Imagem aprovada. Saldo de " +
          (wallet.monthlyAvailable + wallet.extraAvailable).toLocaleString(
            "pt-BR"
          ) +
          " créditos. A campanha continua sem alterações."
      );
      await onUpdated();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  if (!images.length && !message) return null;
  return (
    <section className="mga-panel" aria-label="Aprovação de imagens">
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
      {images.length > 0 && (
        <>
          <h2>Imagens para revisar</h2>
          <p>
            Você tem {balance.toLocaleString("pt-BR")} créditos. Aprove apenas
            as imagens que deseja usar. Deixar uma imagem sem aprovação mantém o
            custo de geração em 0,25 crédito.
          </p>
          {balance < 0.75 && (
            <p role="status">
              Saldo insuficiente. A aprovação requer 0,75 crédito por imagem.
            </p>
          )}
          <ul className="mga-media-list">
            {images.map((m, index) => (
              <li key={m.id}>
                <img
                  loading="lazy"
                  alt={"Variação " + (index + 1)}
                  src={m.url}
                />
                <span>
                  {
                    overview.campaigns.find((c) => c.id === m.campaignId)?.draft
                      .name
                  }
                </span>
                <button
                  type="button"
                  disabled={!overview.entitled || busy || balance < 0.75}
                  onClick={() => void decide(m.id)}
                >
                  Aprovar imagem {index + 1} por 0,75 crédito
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
