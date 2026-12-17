// @vitest-environment jsdom
import React, { act } from "react";
import { it, expect, vi } from "vitest";
import { SignupWizard } from "./SignupWizard.js";
import { ui } from "../pages/meta-ads-agent/test-helpers.js";

it("associates signup errors with the first invalid input and preserves data on step return", async () => {
  const screen = ui();
  try {
    await screen.render(<SignupWizard busy={false} hint={null} onRegister={vi.fn()} onSaveTheme={vi.fn()}
      onComplete={vi.fn()} onSwitchToLogin={vi.fn()} turnstileSiteKey="" captchaToken={null} setCaptchaToken={vi.fn()} />);
    const submit = () => act(async () => { screen.container.querySelector<HTMLButtonElement>('[type="submit"]')!.click(); });
    await submit();
    expect(document.activeElement?.id).toBe("signup-name");
    expect(document.activeElement?.getAttribute("aria-describedby")).toBe("signup-name-error");
    expect(screen.container.querySelector("#signup-name-error")?.textContent).toContain("nome completo");
    await screen.change("Nome completo", "Ana Oliveira");
    await submit();
    expect(document.activeElement?.id).toBe("signup-role");
    const role = screen.container.querySelector("select")!;
    await screen.change("Cargo / papel na empresa", role.options[1].value);
    await submit();
    await screen.click("Voltar para Quem é você");
    expect(screen.container.querySelector<HTMLInputElement>("#signup-name")?.value).toBe("Ana Oliveira");
  } finally {
    await screen.close();
  }
});
