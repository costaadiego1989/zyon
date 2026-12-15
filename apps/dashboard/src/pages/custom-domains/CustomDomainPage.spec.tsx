import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { CustomDomainPage } from "./CustomDomainPage.js";

const state = vi.hoisted(() => ({
  loading: false, newDomain: "", domains: [{
    id: "domain-1", domain: "loja.example.com", verified: false,
    cname_target: "edge.example.com", txt_name: "_zyon-verification.loja.example.com",
    txt_value: "zyon-verification=AbO0", cname_verified: true, txt_verified: false,
  }],
}));
vi.mock("./useDomainsPage.js", () => ({ useDomainsPage: () => ({ state }) }));

test("shows both provider records and identifies an outstanding ownership check", () => {
  const html = renderToStaticMarkup(<CustomDomainPage />);
  expect(html).toContain("edge.example.com");
  expect(html).toContain("_zyon-verification.loja.example.com");
  expect(html).toContain("zyon-verification=AbO0");
  expect(html).toContain("Falta confirmar o TXT");
  expect(html).not.toContain("Conferir loja");
});

test("never offers a placeholder to copy when a legacy API sends it", () => {
  const original = state.domains[0].cname_target;
  try {
    state.domains[0].cname_target = "stores.zyon.com";
    const html = renderToStaticMarkup(<CustomDomainPage />);
    expect(html).toContain("Configuração indisponível");
    expect(html).not.toContain("stores.zyon.com");
    expect(html).not.toContain("Verificar domínio");
  } finally {
    state.domains[0].cname_target = original;
  }
});

test("DOM-01 presents the DNS guide before the setup form and records",()=>{
 const html=renderToStaticMarkup(<CustomDomainPage/>);
 const guide=html.indexOf("Passo a passo para conectar o domínio");
 expect(guide).toBeGreaterThan(-1);
 expect(guide).toBeLessThan(html.indexOf("<form"));
 expect(guide).toBeLessThan(html.indexOf("loja.example.com"));
});
