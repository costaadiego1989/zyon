export function validWebhook(value: string) {
  const raw = value.trim();
  if (!/^https:\/\//i.test(raw) || /[\s\\]/.test(raw)) return false;
  try {
    const url = new URL(raw);
    return url.hostname !== "localhost" && !url.hostname.replace(/\.$/, "").endsWith(".localhost") && !url.port && !url.username && !url.password && validDomain(url.hostname);
  } catch { return false; }
}

export function validDomain(value: string) {
  const domain = value.trim().toLowerCase().replace(/\.$/, "");
  const labels = domain.split(".");
  return domain.length <= 253 && labels.length >= 2 && /^[a-z]{2,63}$/.test(labels.at(-1) ?? "") &&
    labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
}
