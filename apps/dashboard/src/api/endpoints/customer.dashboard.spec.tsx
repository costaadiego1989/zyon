import { it, expect } from "vitest";
import { customerEndpoints } from "./customer.js";
const query = {
  term: "Ana",
  sort: "name",
  dir: "asc",
  period: "all",
  from: "",
  to: "",
} as const;
it("CLI-01 sends page and filters outside the URL", async () => {
  const api = customerEndpoints("https://example.test", async (url, init) => {
    expect(String(url)).toBe(
      "https://example.test/v1/dashboard/customers/search"
    );
    expect(JSON.parse(String(init?.body))).toEqual({ ...query, page: "2" });
    return Response.json({ data: [], total: 12 });
  });
  expect((await api.searchCustomers(query, 2)).total).toBe(12);
});
it("CLI-07 downloads filtered CSV without page or error payloads", async () => {
  const api = customerEndpoints("https://example.test", async (url, init) => {
    expect(String(url)).toContain("/customers/export");
    expect(JSON.parse(String(init?.body))).toEqual(query);
    return new Response("Ana", { headers: { "content-type": "text/csv" } });
  });
  expect((await api.exportCustomers(query)).size).toBe(3);
  await expect(
    customerEndpoints("", async () => Response.json({})).exportCustomers(query)
  ).rejects.toThrow();
});
