/**
 * lib/seo/legacy-redirects.ts
 *
 * Old WordPress URLs (Google's index of the previous site) → their page on the
 * new site. Built from the Search Console export (491 URLs, 25 Jun 2025 →
 * 24 Oct 2026; Appendix B of the SEO developer task set). PURE — no DB, no
 * Next imports — so proxy.ts and the node test runner both load it.
 *
 * Paths are locale-free: `/fr/trip/x` and `/de/trip/x` use the `/trip/x` row and
 * land on the matching `/fr/…` / `/de/…` target (proxy.ts re-adds the prefix).
 * Matching ignores case and trailing slashes.
 *
 * Rules:
 *   - Every `to` must be a live 200 page — never another source here, a trip
 *     alias or a blog redirect (that would be a redirect chain).
 *   - Old trip slugs that already have a row in Admin → Trip redirects
 *     (luxembourg-city-bus-tour-50-min, best-guided-walking-tour-in-luxembourg-city)
 *     and old blog URLs in Admin → Blog redirects are NOT repeated here.
 *   - A row here wins over a live page with the same path. If a removed trip
 *     is published again under its old slug, delete its row.
 *   - `confirm: true` marks a closest-match target chosen without a 1:1
 *     replacement product — the client should confirm or change it.
 *
 * Check every row end-to-end with `node scripts/check-legacy-redirects.mjs`.
 */

export type LegacyRedirect =
  | { from: string; to: string; status?: 301; prefix?: boolean; confirm?: boolean }
  | { from: string; status: 410; prefix?: boolean }

export const LEGACY_REDIRECTS: LegacyRedirect[] = [
  // ── LUGA 2025 (ended event) ───────────────────────────────────────────────
  { from: "/trip/city-tour-hop-on-hop-off-luga-2025", to: "/trip/luxembourg-city-bus-tour" },
  { from: "/trip/combi-ticket-for-the-petrusse-casemates-aquatunnel-entry-a", to: "/trip/combi-ticket-casemate-petrusse-city-tour", confirm: true },
  { from: "/trip/aquatunnel-eingang-a-the-lower-world-luga-2025", to: "/experiences/culture", confirm: true },
  { from: "/trip/aquatunnel-eingang-b-the-lower-world-luga-2025", to: "/experiences/culture", confirm: true },
  { from: "/trip/aquatunnel-entrance-a-the-lower-world-luga-2025", to: "/experiences/culture", confirm: true },
  { from: "/trip/aquatunnel-entrance-b-the-lower-world-luga-2025", to: "/experiences/culture", confirm: true },
  { from: "/trip/entry-a-the-lower-world-an-exceptional-sound-installation-luga-2025", to: "/experiences/culture", confirm: true },
  { from: "/trip/entry-b-the-lower-world-an-exceptional-sound-installation-luga-2025", to: "/experiences/culture", confirm: true },
  { from: "/trip/combined-ticket-admission-to-the-lower-world-installation-mudam", to: "/experiences/culture", confirm: true },
  { from: "/trip/combi-ticket-to-aquatunnel-the-lower-world-mudam", to: "/experiences/culture", confirm: true },
  { from: "/luga", to: "/experiences/tours" },
  { from: "/categories/luga-2025", to: "/experiences/tours" },

  // ── Dated / past-event product URLs ───────────────────────────────────────
  { from: "/trip/luxembourg-city-bus-tour-2024", to: "/trip/luxembourg-city-bus-tour" },
  { from: "/trip/city-train-in-the-old-town-luxembourg-2024", to: "/trip/city-train-in-the-old-town-of-luxembourg" },
  { from: "/city-train-luxembourg-in-the-old-town-2024", to: "/blog/discover-the-famous-city-train-luxembourg-in-the-old-town" },
  { from: "/trip/gentlemen-night-tour-2024", to: "/trip/gentlemen-night-on-the-dinner-hopping-bus" },
  { from: "/trip/gentlemen-night-tour-in-the-american-school-bus", to: "/trip/gentlemen-night-on-the-dinner-hopping-bus" },
  { from: "/trip/american-food-in-an-authentic-school-bus-2024", to: "/experiences/dinnerhopping", confirm: true },
  { from: "/trip/best-bus-tour-lunch-american-bus-luxembourg", to: "/experiences/dinnerhopping", confirm: true },
  { from: "/trip/charity-dinner-2025-rotary-bascharage-kordall", to: "/experiences/food-events", confirm: true },
  { from: "/trip/wine-tasting-proufdag-01-05-2026-domaines-vinsmoselle", to: "/experiences/food-events", confirm: true },
  { from: "/trip/proufdag-01-05-2025-domaines-vinsmoselle", to: "/experiences/food-events", confirm: true },
  { from: "/trip/proufdag-01-05-2026-domaines-vinsmoselle", to: "/experiences/food-events", confirm: true },
  { from: "/trip/discover-festive-flavors-at-luxembourg-christmas-market-food-tour", to: "/trip/discover-luxembourgs-christmas-market-food-tour" },

  // ── Renamed products (same product, new slug) ─────────────────────────────
  { from: "/trip/best-guided-2-hour-walking-tour", to: "/trip/luxembourg-multilingual-walking-tour" },
  { from: "/trip/best-guided-25-hour-walking-tour-in-luxembourg-city", to: "/trip/luxembourg-multilingual-walking-tour" },
  { from: "/trip/food-tour-uncover-the-tastes-of-luxembourg", to: "/trip/3-hour-food-tour-uncover-the-tastes-of-luxembourg" },
  { from: "/trip/food-tour-uncover-the-tastes-of-luxengerger-tastes", to: "/trip/3-hour-food-tour-uncover-the-tastes-of-luxembourg" },
  { from: "/trip/famous-cathedral-notre-dame-self-guided-audio-tour", to: "/trip/cathedral-notre-dame-self-guided-audio-tour" },
  { from: "/trip/combi-ticket-bock-casemates-city-train", to: "/trip/combi-ticket-casemate-bock-city-train" },
  { from: "/trip/entry-ticket-to-chateau-de-beaufort", to: "/trip/beaufort-guided-tour-of-the-renaissance-castle" },
  { from: "/trip/luxembourg-city-unesco-e-bike-tour", to: "/trip/unesco-e-bike-tour-in-luxembourg-city" },
  { from: "/trip/e-bike-tour-the-best-of-luxembourg-in-3-hours", to: "/trip/guided-e-bike-tour-the-best-of-luxembourg-in-3-hour" },
  { from: "/trip/museums-mile-7-museums-of-luxembourg", to: "/trip/museums-mile-7-museums-ticket" },
  { from: "/trip/wine-tasting-caves-de-wellenstein", to: "/trip/wine-tasting-at-caves-de-wellenstein" },
  { from: "/trip/wine-tasting-caves-des-vignerons-de-grevenmacher", to: "/trip/wine-tasting-at-caves-des-vignerons-grevenmacher" },
  { from: "/trip/wine-tasting-at-caves-des-vignerons", to: "/trip/wine-tasting-at-caves-des-vignerons-grevenmacher" },
  { from: "/trip/e-bike-rental-pop-up-store", to: "/trip/discover-the-charm-of-luxembourg-on-1-day-e-bike-rentals" },

  // ── Removed products (closest live page) ──────────────────────────────────
  { from: "/trip/entry-ticket-to-vianden-castle", to: "/trip/nature-and-castles-of-luxembourg-8-hour-day-tour", confirm: true },
  { from: "/trip/luxembourg-city-bus-tour-7-museums-pass", to: "/trip/museums-mile-7-museums-ticket", confirm: true },
  { from: "/trip/luxembourg-city-highlights-instagram-tour-by-minibus", to: "/experiences/tours", confirm: true },
  { from: "/trip/boat-ticket-m-s-princesse-marie-astrid", to: "/experiences/tours", confirm: true },
  { from: "/trip/moselle-tour-with-wine-tasting-and-boat-ticket", to: "/experiences/tours", confirm: true },
  { from: "/trip/discover-luxembourg-city-through-the-eyes-of-artist-jacques-schneider", to: "/experiences/culture", confirm: true },
  { from: "/trip/guided-tour-historical-tour-of-esch-sur-alzette", to: "/experiences/culture", confirm: true },
  { from: "/trip/slate-museum-mine-johanna-42m", to: "/experiences/culture", confirm: true },
  { from: "/trip/look-360-panorama-a-fantastic-experience-at-71-metres-high", to: "/explore", confirm: true },
  { from: "/trip/entry-ticket-to-parc-merveilleux", to: "/explore", confirm: true },
  { from: "/trip/chocolate-workshop-for-children-and-teenagers-aged-8", to: "/experiences/food-events", confirm: true },
  { from: "/trip/visit-of-the-brasserie-nationale-brewery", to: "/experiences/food-events", confirm: true },
  { from: "/tour/luxembourg-ville-une-histoire-a-travers-le-temps-en-e-bike", to: "/trip/unesco-e-bike-tour-in-luxembourg-city", confirm: true },
  { from: "/tour/city-e-bike-tour-les-quartiers-modernes-de-luxembourg-ville", to: "/trip/city-e-bike-luxembourg-perfect-for-nature-lovers", confirm: true },
  { from: "/tripregions/vianden", to: "/explore", confirm: true },

  // ── Old site pages ────────────────────────────────────────────────────────
  { from: "/trip", to: "/explore" },
  { from: "/create-trip", to: "/planner" },
  { from: "/history", to: "/about" },
  { from: "/vouchers", to: "/explore", confirm: true },
  { from: "/job", to: "/careers", prefix: true },
  { from: "/become-a-freelance-guide", to: "/careers" },

  // ── Gone for good ─────────────────────────────────────────────────────────
  { from: "/wp-content", status: 410, prefix: true },
  { from: "/import-normal-regiondo-offers-cron", status: 410, prefix: true },
]

/** Lowercase, collapse repeated slashes, drop trailing slashes ("/" stays "/"). */
export function normalizeLegacyPath(path: string): string {
  const p = String(path || "").toLowerCase().replace(/\/{2,}/g, "/").replace(/\/+$/, "")
  return p || "/"
}

const EXACT = new Map<string, LegacyRedirect>()
const PREFIXES: LegacyRedirect[] = []
for (const r of LEGACY_REDIRECTS) {
  if (r.prefix) PREFIXES.push(r)
  else EXACT.set(normalizeLegacyPath(r.from), r)
}

/** The rule for a locale-free path, or null. Exact rows win over prefix rows. */
export function matchLegacyRedirect(path: string): LegacyRedirect | null {
  const p = normalizeLegacyPath(path)
  const exact = EXACT.get(p)
  if (exact) return exact
  return PREFIXES.find((r) => p === r.from || p.startsWith(r.from + "/")) ?? null
}
