import { isIP } from "node:net";

function usableTarget(value?: string | null): string | null {
  const host = value?.trim().toLowerCase().replace(/\.$/, "");
  if (!host || host === "stores.zyon.com" || host.length > 253 || isIP(host)) return null;
  const labels = host.split(".");
  if (labels.length < 2 || labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return null;
  return host;
}

// Preserve dedicated targets. Old registrations stored the placeholder literally.
export function resolveDomainCnameTarget(storedTarget?: string | null): string | null {
  return usableTarget(storedTarget) ?? usableTarget(process.env.STOREFRONT_CNAME_TARGET);
}
