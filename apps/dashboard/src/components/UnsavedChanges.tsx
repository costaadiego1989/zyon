import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { ConversationNavigation } from "../pages/whatsapp-seller/useConversationNavigation.js";
import { ConfirmDialog } from "./ConfirmDialog.js";

type Track = (saving: boolean) => () => void;
const DraftContext = createContext<Track | null>(null);

export function useUnsavedChanges(dirty: boolean, saving = false) {
  const track = useContext(DraftContext);
  useEffect(() => {
    if (!dirty || !track) return;
    return track(saving);
  }, [dirty, saving, track]);
}

/** A page can have several editors. Only subscribe while an editor has a draft,
 * leaving the dedicated product and conversation guards in charge on their routes. */
export function UnsavedChanges({ register, children }: {
  register?: ConversationNavigation["register"]; children: React.ReactNode;
}) {
  const drafts = useRef(new Map<symbol, boolean>());
  const [pending, setPending] = useState<(() => void) | null>(null);
  const track = useCallback<Track>((saving) => {
    const id = Symbol();
    const entries = drafts.current;
    entries.set(id, saving);
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", beforeUnload);
    if (entries.size === 1) {
      register?.(proceed => {
        if (![...entries.values()].some(Boolean)) setPending(() => proceed);
        return true;
      });
    }
    return () => {
      entries.delete(id);
      window.removeEventListener("beforeunload", beforeUnload);
      if (!entries.size) {
        register?.(null);
        setPending(null);
      }
    };
  }, [register]);
  return <DraftContext.Provider value={track}>
    {children}
    <ConfirmDialog open={!!pending} title="Descartar alterações?"
      description="Você tem alterações não salvas. Se sair agora, vai perdê-las."
      confirmLabel="Descartar e sair" cancelLabel="Continuar editando"
      onCancel={() => setPending(null)}
      onConfirm={() => { setPending(null); pending?.(); }} />
  </DraftContext.Provider>;
}
