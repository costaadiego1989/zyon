/** @vitest-environment jsdom */
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { it, expect } from "vitest";
import { SupportNotificationSettings } from "./support-notification-settings.js";
import type { MerchantProfile } from "../../api/types.js";
const me = { id: "shop", role: "OWNER", user_id: "user" } as MerchantProfile;
for (const enabled of [false, true])
  it(
    enabled
      ? "SUP-02 reload reflects saved destination"
      : "SUP-01 explains event and inactive destination",
    async () => {
      Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
      let fallbackPhone: string | null = enabled ? "+5511999998888" : null;
      const read = async () => ({
        channel: "whatsapp" as const,
        fallbackPhone,
        version: 1,
        updatedAt: null,
      });
      const api = {
        getSupportNotificationSettings: read,
        putSupportNotificationSettings: async (value: string | null) => {
          fallbackPhone = value;
          return read();
        },
      };
      const host = document.createElement("div"),
        root = createRoot(host);
      try {
        const mount = async (key: number) =>
          act(async () =>
            root.render(
              <SupportNotificationSettings key={key} api={api} me={me} />
            )
          );
        await mount(1);
        expect(host.textContent).toContain("solicita atendimento humano");
        if (enabled) {
          expect(host.textContent).toContain("(11) 99999-8888");
          const remove = Array.from(host.querySelectorAll("button")).find(
            (b) => b.textContent === "Remover telefone"
          )!;
          await act(async () => remove.click());
          await mount(2);
          expect(fallbackPhone).toBeNull();
        }
        expect(host.textContent).toContain("Avisos desativados");
      } finally {
        act(() => root.unmount());
      }
    }
  );
