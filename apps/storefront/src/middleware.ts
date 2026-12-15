import { isPlatformHostname, storefrontRequestHostname } from './lib/platform-hostname';
import { customStorePath } from './lib/custom-store-path';
import { NextRequest, NextResponse } from 'next/server';

function protectRecovery(request: NextRequest, response: NextResponse) {
  if (request.nextUrl.searchParams.has("recovery")) {
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
    response.headers.set("Cache-Control", "private, no-store");
  }
  return response;
}

export async function middleware(request: NextRequest) {
  const hostname = storefrontRequestHostname(request.headers.get('host'), request.nextUrl.hostname);
  const isKnownHost = isPlatformHostname(hostname, process.env.RAILWAY_PUBLIC_DOMAIN);
  if (isKnownHost) {
    return protectRecovery(request, NextResponse.next());
  }

  const unavailable = (status: number) => protectRecovery(request,
    new NextResponse(null, { status, headers: { "Cache-Control": "no-store" } }));
  const api = process.env.AACP_API_URL;
  if (!api) return unavailable(503);
  try {
    const response = await fetch(`${api.replace(/\/$/, "")}/domains/check?domain=${encodeURIComponent(hostname)}`, {
      cache: "no-store", signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return unavailable(response.status === 404 ? 404 : 503);
    const store = await response.json();
    if (!store.ok || store.domain !== hostname) return unavailable(404);
    const path = customStorePath(request.nextUrl.pathname, store.slug);
    if (!path) return unavailable(404);
    if (path === request.nextUrl.pathname) return protectRecovery(request, NextResponse.next());
    const url = new URL("https://" + hostname);
    url.pathname = path;
    url.search = request.nextUrl.search;
    return protectRecovery(request, NextResponse.redirect(url, 307));
  } catch {
    return unavailable(503);
  }
}
export const config = {
  matcher: ['/((?!_next|api|favicon.ico|sitemap.xml|robots.txt).*)'],
};
