import { useEffect, useState } from "react";
import type { ConversionView } from "@zyon/shared-types";
import { cartFromExperience } from "@/api/checkout-session";
import { cartStatusFromExperience, useCheckoutStore } from "@/store/checkout-store";
import ConversionPanel from "./ConversionPanel";
import type { Respond } from "./ConversionPromotion";

export function CheckoutConversion() {
  const api = useCheckoutStore(s => s.api);
  const cart = useCheckoutStore(s => s.cart);
  const session = useCheckoutStore(s => s.sessionId);
  const method = useCheckoutStore(s => s.selectedPaymentMethod);
  const ready = useCheckoutStore(s => s.status === "active" && !s.cartUpdating && !s.paymentCreating &&
    !s.paymentSubmitting && !s.paymentIntent && !s.crossSellRecoveryRequired && !s.isTyping);
  const [view, setView] = useState<ConversionView>();
  const [message, setMessage] = useState("");
  const [generation, refresh] = useState(0);

  useEffect(() => {
    setView(undefined);
    if (!ready || !api || !session || !cart.items.length) return;
    const request = new AbortController();
    void api.readConversion(request.signal, method).then(result => {
      if (request.signal.aborted) return;
      useCheckoutStore.setState({ conversionActive: !!result });
      setView(result);
    }).catch(() => {
      if (!request.signal.aborted) useCheckoutStore.setState({ conversionActive: false });
    });
    return () => request.abort();
  }, [api, cart, session, method, ready, generation]);

  const respond: Respond = async (action, decision) => {
    const state = useCheckoutStore.getState();
    if (!api || state.api !== api || state.sessionId !== session || state.cart !== cart ||
      state.cartUpdating || state.paymentIntent || state.paymentCreating || state.paymentSubmitting || !ready) return;
    useCheckoutStore.setState({ cartUpdating: true });
    try {
      const experience = await api.answerConversion(action, decision);
      if (useCheckoutStore.getState().api !== api) return;
      if (experience) {
        const updated = cartFromExperience(experience);
        useCheckoutStore.setState({
          cart: { ...updated, status: cartStatusFromExperience(experience) },
          pendingPriceReview: null,
          preparedCrossSellQuotes: {}, crossSellQuoteGeneration: {}, activeDiscount: null,
        });
      }
      setMessage(experience ? "Carrinho atualizado." : "Oferta recusada.");
    } catch {
      if (useCheckoutStore.getState().api === api) setMessage("Não foi possível confirmar a oferta. Confira o carrinho.");
    } finally {
      if (useCheckoutStore.getState().api === api) {
        useCheckoutStore.setState({ cartUpdating: false });
        refresh(n => n + 1);
      }
    }
  };

  return <>
    {message && <span role="status">{message}</span>}
    {ready && <ConversionPanel view={view} respond={respond}
      expose={action => { void api?.exposeConversion(action).catch(() => undefined); }} />}
  </>;
}
