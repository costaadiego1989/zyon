/** Never log Graph messages, request bodies, recipients or access tokens. */
export async function metaRejection(response: Response): Promise<string> {
  let error: { code?: unknown; error_subcode?: unknown } | undefined;
  try { error = (await response.json())?.error; } catch { /* HTTP status remains available */ }
  const safe = (value: unknown) => Number.isSafeInteger(value) ? String(value) : "unknown";
  return "http=" + response.status + " code=" + safe(error?.code) + " subcode=" + safe(error?.error_subcode);
}
