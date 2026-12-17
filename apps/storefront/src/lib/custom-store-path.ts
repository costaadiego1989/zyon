/** A custom host always belongs to the store selected by the verified domain. */
export function customStorePath(pathname: string, slug: unknown): string | null {
  if (typeof slug !== "string" || !/^[a-z0-9][a-z0-9_-]*$/i.test(slug)) return null;
  // Global documents and buyer privacy settings are served outside the store route.
  if (/^\/(?:privacidade|politicas\/(?:termos|privacidade|cookies))$/.test(pathname)) return pathname;
  const suffix = pathname.replace(/^\/store(?:\/[^/]*)?(?=\/|$)/, "");
  return `/store/${slug}${suffix === "/" ? "" : suffix}`;
}
