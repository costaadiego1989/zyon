import { test, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { IntentBars } from "./IntentCharts.js";
for (const count of [0, 5])
  test("MEM-02 MEM-03 consented chart text " + count, () => {
    const html = renderToStaticMarkup(
      <IntentBars
        data={{
          days: 7,
          from: "",
          to: "",
          intent: [],
          interests: count ? [{ label: "Livros", count }] : [],
          behavior: [{ label: "items_viewed", count: 12 }],
          urgency: [{ label: "high", count: 3 }],
        }}
      />
    );
    expect(html).toContain("7 dias");
    expect(html).toContain("Viram produtos");
    expect(html).toContain("Alta");
    expect(html).toContain("<strong>12");
    expect(html).toContain(count ? "Livros" : "Sem sinais");
  });
