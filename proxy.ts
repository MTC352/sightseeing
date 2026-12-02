import { NextResponse } from "next/server"
import type { NextRequest } from "next/server"
import { verifySession } from "@/lib/auth"
import { canAccessPath } from "@/lib/admin-permissions"
import { PATHNAME_HEADER, PATHNAME_SIG_HEADER, signPathname } from "@/lib/site-protection"
import { classifyLocaleRequest, addLocale, type Locale } from "@/lib/i18n/routing"
import { LANG_COOKIE } from "@/lib/i18n/config"
import { matchLegacyRedirect } from "@/lib/seo/legacy-redirects"

const PUBLIC_AUTH_PATHS = [
  "/admin/login",
  "/api/admin/auth/login",
  "/api/admin/auth/logout",
]

// Legacy trip-URL segment: internal id (`tcms_21`) or raw palisis_id (`21`).
// WordPress-style slugs are kebab text and never match these, so this only ever
// fires for old/canonical id links — never for real slug URLs.
const LEGACY_TRIP_ID = /^(?:tcms_\d+|\d+)$/

/** Absolute URL for `pathname` on this request's origin, query kept. Built from
 *  request.url, not nextUrl.clone(): with skipTrailingSlashRedirect the clone
 *  re-appends the incoming URL's trailing slash to whatever path is set. */
function urlFor(request: NextRequest, pathname: string): URL {
  const url = new URL(request.url)
  url.pathname = pathname
  return url
}

// ── Blog migration redirect map (cached) ──────────────────────────────────
// Old blog posts were indexed at root URLs (`/BLOG-title`); the new site serves
// them under `/blog/BLOG-title`. The compiled map (manual redirects + auto
// bare-slug entries) is fetched from the internal loopback and cached in-memory
// with a short TTL, so redirects cost O(1) per request instead of a DB round-trip.
type CompiledRedirect = { source: string; to: string; status: number }
let redirectCache: { map: Map<string, CompiledRedirect>; expires: number } | null = null
const REDIRECT_TTL_MS = 60_000
const REDIRECT_RETRY_MS = 10_000

async function getRedirectMap(): Promise<Map<string, CompiledRedirect>> {
  const now = Date.now()
  if (redirectCache && redirectCache.expires > now) return redirectCache.map
  try {
    const port = process.env.PORT || "5000"
    const res = await fetch(`http://127.0.0.1:${port}/api/redirects/map`, {
      headers: { accept: "application/json" },
    })
    if (res.ok) {
      const data = (await res.json()) as { entries?: CompiledRedirect[] }
      const map = new Map<string, CompiledRedirect>()
      for (const e of data.entries ?? []) map.set(e.source, e)
      redirectCache = { map, expires: now + REDIRECT_TTL_MS }
      return map
    }
  } catch {
    // Lookup failed — keep serving the last-known map (below) rather than
    // dropping every redirect during a transient blip.
  }
  if (redirectCache) {
    redirectCache.expires = now + REDIRECT_RETRY_MS // retry sooner, keep stale map
    return redirectCache.map
  }
  redirectCache = { map: new Map(), expires: now + REDIRECT_RETRY_MS }
  return redirectCache.map
}

// ── Trip slug alias map (cached) ───────────────────────────────────────────
// Alternate `/trip/{alias}` URLs that permanently redirect to a trip's current
// canonical slug (managed per-trip in the admin editor). Kept as an in-memory
// map with the same short TTL as the blog map so a text-slug alias costs O(1)
// per request — the legacy numeric-id branch below still uses /api/trip-slug.
let tripAliasCache: { map: Map<string, string>; expires: number } | null = null

async function getTripAliasMap(): Promise<Map<string, string>> {
  const now = Date.now()
  if (tripAliasCache && tripAliasCache.expires > now) return tripAliasCache.map
  try {
    const port = process.env.PORT || "5000"
    const res = await fetch(`http://127.0.0.1:${port}/api/trip-alias-map`, {
      headers: { accept: "application/json" },
    })
    if (res.ok) {
      const data = (await res.json()) as { entries?: Array<{ alias: string; slug: string }> }
      const map = new Map<string, string>()
      for (const e of data.entries ?? []) map.set(e.alias, e.slug)
      tripAliasCache = { map, expires: now + REDIRECT_TTL_MS }
      return map
    }
  } catch {
    // Lookup failed — keep serving the last-known map rather than dropping every
    // alias redirect during a transient blip.
  }
  if (tripAliasCache) {
    tripAliasCache.expires = now + REDIRECT_RETRY_MS // retry sooner, keep stale map
    return tripAliasCache.map
  }
  tripAliasCache = { map: new Map(), expires: now + REDIRECT_RETRY_MS }
  return tripAliasCache.map
}

export async function proxy(request: NextRequest) {
  const { pathname: rawPathname } = request.nextUrl

  // ── Language subdirectory (/de, /fr) ────────────────────────────────────
  // Old Weglot URLs live at /de/… /fr/…. Rewrite (not redirect) to the bare
  // route so it renders in place; expose the locale to server components via
  // x-locale + the site_lang cookie. Uppercase prefixes 301 to lowercase.
  const localeDecision = classifyLocaleRequest(rawPathname)
  if (localeDecision.kind === "redirect") {
    const target = request.nextUrl.clone()
    target.pathname = localeDecision.to
    return NextResponse.redirect(target, 301)
  }
  const locale: Locale = localeDecision.kind === "rewrite" ? localeDecision.locale : "en"
  const localePath = localeDecision.kind === "rewrite" ? localeDecision.path : rawPathname

  // ── Trailing slash ──────────────────────────────────────────────────────
  // next.config sets skipTrailingSlashRedirect, so `/path/` reaches us intact.
  // Every check below runs on the slash-less path and redirects straight to
  // the final URL; only when none of them matches does `/path/` get its own
  // 301 to `/path` (bottom of this block). One hop, never a chain.
  const hadTrailingSlash = rawPathname.length > 1 && rawPathname.endsWith("/")
  const pathname = hadTrailingSlash ? localePath.replace(/\/+$/, "") || "/" : localePath
  const isRead = request.method === "GET" || request.method === "HEAD"

  // ── Legacy WordPress URLs (SEO 301 / 410) ───────────────────────────────
  // The committed old → new map from the Search Console export.
  if (isRead && !pathname.startsWith("/admin") && !pathname.startsWith("/api")) {
    const rule = matchLegacyRedirect(pathname)
    if (rule?.status === 410) {
      return new NextResponse("Gone", { status: 410, headers: { "content-type": "text/plain; charset=utf-8" } })
    }
    if (rule) {
      const target = urlFor(request, addLocale(rule.to, locale))
      return NextResponse.redirect(target, 301)
    }
  }

  // ── Blog migration redirect (SEO 301) ───────────────────────────────────
  // Serve a true edge 301 for old blog URLs BEFORE the request 404s, so Google
  // ranking transfers. Only GET/HEAD navigations to non-admin/api/trip content
  // paths are candidates; the reserved-route guard lives in the compiled map.
  if (
    isRead &&
    !pathname.startsWith("/admin") &&
    !pathname.startsWith("/api") &&
    !pathname.startsWith("/trip/") &&
    !pathname.startsWith("/blog/") &&
    !/\.[a-z0-9]+$/i.test(pathname)
  ) {
    const norm = pathname.length > 1 ? pathname.replace(/\/+$/, "").toLowerCase() : pathname
    const hit = (await getRedirectMap()).get(norm)
    if (hit) {
      const target = urlFor(request, addLocale(hit.to, locale))
      return NextResponse.redirect(target, hit.status || 301)
    }
  }

  // ── Canonical trip-slug redirect (SEO 301) ──────────────────────────────
  // Old id / palisis_id trip URLs permanently redirect to `/trip/{slug}`.
  // Done here (before rendering) so Next emits a true HTTP 308 — a page-level
  // redirect() degrades to a soft client redirect under streaming SSR.
  if (pathname.startsWith("/trip/")) {
    const seg = pathname.slice("/trip/".length)
    if (seg && !seg.includes("/")) {
      if (LEGACY_TRIP_ID.test(seg)) {
        try {
          // Resolve the slug over the internal loopback rather than the public
          // host — the container can't reliably self-fetch its own external URL
          // (it round-trips the edge proxy and fails), but localhost always works.
          const port = process.env.PORT || "5000"
          const lookup = `http://127.0.0.1:${port}/api/trip-slug/${encodeURIComponent(seg)}`
          const res = await fetch(lookup, { headers: { accept: "application/json" } })
          if (res.ok) {
            const { slug } = (await res.json()) as { slug: string | null }
            if (slug && slug !== seg) {
              const target = urlFor(request, addLocale(`/trip/${slug}`, locale))
              return NextResponse.redirect(target, 308)
            }
          }
        } catch {
          // Lookup failed — fall through and let the page render normally.
        }
      } else {
        // Text slug — permanently redirect a registered redirect-alias to the
        // trip's canonical slug. Uses the cached alias map (O(1), no per-request
        // DB), matching the blog-redirect approach; canonical slugs miss the map
        // and fall through to render normally.
        const canonical = (await getTripAliasMap()).get(seg)
        if (canonical && canonical !== seg) {
          const target = urlFor(request, addLocale(`/trip/${canonical}`, locale))
          return NextResponse.redirect(target, 308)
        }
      }
    }
  }

  if (hadTrailingSlash) {
    const target = urlFor(request, addLocale(pathname, locale))
    // 308 keeps the method and body for non-GET requests (e.g. a POST form).
    return NextResponse.redirect(target, isRead ? 301 : 308)
  }

  // ── Admin auth guard ────────────────────────────────────────────────────
  const isAdminPage = pathname.startsWith("/admin")
  const isAdminApi = pathname.startsWith("/api/admin")

  if (isAdminPage || isAdminApi) {
    const isPublic = PUBLIC_AUTH_PATHS.some((p) => pathname === p || pathname.startsWith(p + "/"))

    if (!isPublic) {
      const token = request.cookies.get("admin_session")?.value
      const session = token ? await verifySession(token) : null

      if (!session) {
        if (isAdminApi) {
          return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
        }
        const loginUrl = new URL("/admin/login", request.url)
        loginUrl.searchParams.set("redirect", pathname)
        return NextResponse.redirect(loginUrl)
      }

      // ── Role/permission gate ──────────────────────────────────────────────
      // Employees (non-superadmin) are limited to the sections granted on their
      // account. The superadmin role bypasses all of these checks.
      if (!canAccessPath(pathname, session.role, session.permissions)) {
        if (isAdminApi) {
          return NextResponse.json({ error: "Forbidden" }, { status: 403 })
        }
        const home = new URL("/admin", request.url)
        home.searchParams.set("denied", "1")
        return NextResponse.redirect(home)
      }
    }
  }

  // ── AEO & AI crawler headers ────────────────────────────────────────────
  // Expose the request pathname to server components (the root layout reads it
  // to bypass the frontend password gate on /admin routes). The companion
  // signature header is what makes this trustworthy: `/` is excluded from the
  // matcher, so the layout only honours `x-pathname` when the signature (derived
  // from ADMIN_JWT_SECRET) verifies. Setting both here overwrites any client-
  // supplied values, and a bare `/` request (proxy never runs) carries no valid
  // signature, so the layout treats it as the gated public homepage.
  const requestHeaders = new Headers(request.headers)
  requestHeaders.set(PATHNAME_HEADER, pathname)
  requestHeaders.set(PATHNAME_SIG_HEADER, await signPathname(pathname))
  requestHeaders.set("x-locale", locale)

  let response: NextResponse
  if (localeDecision.kind === "rewrite") {
    const rewriteUrl = request.nextUrl.clone()
    rewriteUrl.pathname = pathname // bare route
    response = NextResponse.rewrite(rewriteUrl, { request: { headers: requestHeaders } })
    response.cookies.set(LANG_COOKIE, locale, {
      path: "/",
      maxAge: 31536000,
      sameSite: "lax",
    })
  } else {
    response = NextResponse.next({ request: { headers: requestHeaders } })
  }
  response.headers.set(
    "X-Robots-Tag",
    "all, max-snippet:-1, max-image-preview:large, max-video-preview:-1"
  )
  const base = process.env.NEXT_PUBLIC_SITE_URL ?? "https://sightseeing.lu"
  response.headers.set(
    "Link",
    `<${base}/llms.txt>; rel="ai-agent"; type="text/plain", <${base}/api/trips>; rel="api"; type="application/json"`
  )

  return response
}

// Next.js 16 requires the named "proxy" export — default is kept for compatibility
export { proxy as default }

export const config = {
  // The trailing `.+` (NOT `.*`) deliberately EXCLUDES the bare root path `/`
  // from middleware. The autoscale deploy startup probe hits `GET /`, and `/` is
  // a statically-prerendered (ISR) page — so with `/` excluded the probe is
  // served pure static HTML with ZERO per-request JS. Running middleware on `/`
  // forces the Edge runtime to cold-compile its bundle (jose + auth + perms) on
  // the first request, which on a contended 2-vCPU cold instance overruns the
  // probe deadline ("context deadline exceeded") and fails every publish. Every
  // other route (≥1 char after the leading slash) still runs middleware, so the
  // admin auth/permission gate is unchanged. `/` only loses the AEO `X-Robots-Tag`
  // / `Link` headers, which are redundant with the layout's robots metadata.
  matcher: [
    "/((?!_next/static|_next/image|favicon\\.ico|images/|.*\\.svg$|.*\\.png$|.*\\.jpg$).+)",
    // Old WordPress media (incl. .jpg/.png) must reach the legacy 410 rule.
    "/wp-content/:path*",
  ],
}
