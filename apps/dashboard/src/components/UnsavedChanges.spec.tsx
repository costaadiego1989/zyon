// @vitest-environment jsdom
import React, { act } from "react";
import { expect, it, vi } from "vitest";
import { UnsavedChanges, useUnsavedChanges } from "./UnsavedChanges.js";
import type { ConversationNavigationGuard } from "../pages/whatsapp-seller/useConversationNavigation.js";
import { ui } from "../pages/meta-ads-agent/test-helpers.js";

function Editor({ dirty }: { dirty: boolean }) {
  useUnsavedChanges(dirty);
  return <input defaultValue="rascunho" />;
}

it("protects editing on route changes and unload, then releases a clean form", async () => {
  const screen = ui();
  const proceed = vi.fn();
  const register = vi.fn<(guard: ConversationNavigationGuard | null) => void>();
  const render = (dirty: boolean) => screen.render(<UnsavedChanges register={register}><Editor dirty={dirty}/></UnsavedChanges>);
  try {
    await render(true);
    const request = () => act(async () => { register.mock.calls.at(-1)![0]!(proceed); });
    expect(window.dispatchEvent(new Event("beforeunload", {cancelable:true}))).toBe(false);
    await request();
    const click = (label: string) => act(async () => {
      Array.from(document.querySelectorAll("button")).find(button => button.textContent === label)!.click();
    });
    await click("Continuar editando");
    expect(proceed).not.toHaveBeenCalled();
    expect(screen.container.querySelector("input")!.value).toBe("rascunho");
    await request();
    await click("Descartar e sair");
    expect(proceed).toHaveBeenCalledTimes(1);
    await render(false);
    expect(register).toHaveBeenLastCalledWith(null);
    expect(window.dispatchEvent(new Event("beforeunload", {cancelable:true}))).toBe(true);
  } finally { await screen.close(); }
});
