export function validWebhook(value: string) {
  const raw = value.trim();
  if (!/^https:\/\//i.test(raw) || /[\s\\]/.test(raw)) return false;
  try {
    const url = new URL(raw);
    return !url.port && !url.username && !url.password && url.hostname.includes(".") && !url.hostname.includes("..");
  } catch { return false; }
}
