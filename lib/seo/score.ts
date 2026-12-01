/**
 * lib/seo/score.ts
 *
 * Single source of truth for the trip SEO scoring engine plus the
 * deterministic field fixers and staleness tracking used by:
 *   - components/admin/seo-optimizer.tsx          (live widget)
 *   - components/admin/seo-ai-modal.tsx           (AI comparison modal)
 *   - components/admin/quick-seo-context.tsx      (bulk "Quick SEO" review)
 *   - app/api/admin/seo-generate/route.ts         (AI generation + post-fix)
 *   - app/api/admin/trips/[id]/seo/route.ts       (persist + score + hashes)
 *
 * The checks follow Yoast's model, not RankMath's: the keyphrase is matched in
 * any word form (lib/seo/keyphrase.ts), density is counted per sentence, and
 * there are no "power word / sentiment word / number in title" rules — those
 * produced filler titles and keyword stuffing. Anti-cannibalisation checks
 * stop two pages targeting the same search.
 *
 * Everything here is PURE (no DB, no React) so it runs identically on the
 * client and the server. Keep it framework-free.
 */

import {
  countKeyphrase,
  keyphraseInSlug,
  keyphraseInText,
  keyphraseKey,
  keyphraseNearStart,
  keyphraseStems,
  tokenize,
} from "./keyphrase"

// ── Word lists ────────────────────────────────────────────────────────────────

/**
 * Filler words banned from SEO titles. They add nothing a searcher types and
 * were exactly what the old RankMath "power/sentiment word" rules injected.
 * The generator prompt names the same list (prompt words = scorer words).
 */
export const BANNED_TITLE_WORDS = [
  "ultimate", "best", "essential", "premium", "exclusive", "complete", "definitive",
  "unforgettable", "breathtaking", "stunning", "magical", "iconic", "amazing",
  "spectacular", "remarkable", "exceptional", "outstanding", "authentic",
  "incredible", "perfect", "wonderful", "magnificent", "extraordinary",
]
const BANNED_TITLE_SET = new Set(BANNED_TITLE_WORDS)

/** Minimum body length (words) for a trip page. Tours are product pages. */
export const CONTENT_MIN_WORDS = 300
/** Keyphrase density window (%), counted per sentence. */
export const DENSITY_MIN = 0.5
export const DENSITY_MAX = 3
/** Share of H2–H4 subheadings that should contain the keyphrase. */
export const SUBHEADING_MIN_SHARE = 0.3
export const SUBHEADING_MAX_SHARE = 0.75

// ── Pure text helpers ─────────────────────────────────────────────────────────

/** Strip HTML tags + decode basic entities → plain text. */
export function stripHtml(html: string): string {
  if (!html) return ""
  return html
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/p>/gi, " ")
    .replace(/<\/li>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, " ")
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim()
}

/**
 * Plain text for keyphrase counting: like stripHtml, but every block element
 * (paragraph, list item, heading) ends on a line break so per-sentence
 * counting never merges a heading into the next paragraph.
 */
export function htmlToSentenceText(html: string): string {
  if (!html) return ""
  return html
    .replace(/<\/(p|li|h[1-6]|div|blockquote)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .split("\n")
    .map(stripHtml)
    .filter(Boolean)
    .join("\n")
}

/** Extract paragraph-level text blocks (for the short-paragraph check). */
export function getParagraphs(html: string): string[] {
  if (html.includes("<p")) {
    return (html.match(/<p[^>]*>([\s\S]*?)<\/p>/gi) ?? [])
      .map(stripHtml)
      .filter(Boolean)
  }
  return html.split(/\n\n+/).filter(Boolean)
}

/** Text of every H2–H4 subheading in an HTML body. */
export function getSubheadings(html: string): string[] {
  return [...(html || "").matchAll(/<h([2-4])[^>]*>([\s\S]*?)<\/h\1>/gi)]
    .map((m) => stripHtml(m[2]))
    .filter(Boolean)
}

/** Visible text of every link in an HTML body. */
function getAnchorTexts(html: string): string[] {
  return [...(html || "").matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)].map((m) => stripHtml(m[1])).filter(Boolean)
}

/** Text of every bold run (<strong>/<b>) in an HTML body. */
function getBoldTexts(html: string): string[] {
  return [...(html || "").matchAll(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map((m) => stripHtml(m[2])).filter(Boolean)
}

export function wordCount(text: string): number {
  return text.trim() === "" ? 0 : text.trim().split(/\s+/).length
}

/** Body word count, keyphrase occurrences (per sentence) and density %. */
export function keyphraseStats(keyword: string, html: string): { words: number; count: number; density: number } {
  const words = wordCount(stripHtml(html || ""))
  const count = keyphraseStems(keyword).length ? countKeyphrase(keyword, htmlToSentenceText(html || "")) : 0
  return { words, count, density: words > 0 ? (count / words) * 100 : 0 }
}

/** Filler words and years found in a title (empty when the title is clean). */
export function titleFillers(title: string): string[] {
  const found = tokenize(title).filter((t) => BANNED_TITLE_SET.has(t) || /^(19|20)\d{2}$/.test(t))
  return [...new Set(found)]
}

// ── Site-wide keyphrases (anti-cannibalisation) ────────────────────────────────

/**
 * A search target already claimed elsewhere on the site. Trips and categories
 * carry a focus keyphrase (compared by stem key); blog posts carry no keyphrase,
 * so their TITLE is the target and a keyphrase "competes" when all its words
 * appear in that title.
 */
export interface SiteKeyphrase {
  kind: "trip" | "category" | "post"
  /** Focus keyphrase (trip), name (category) or title (post). */
  phrase: string
  /** Human label shown in the check message (trip/post title). */
  label: string
  href?: string
}

/** Pages already targeting this keyphrase. */
export function findKeyphraseConflicts(keyphrase: string, site: SiteKeyphrase[]): SiteKeyphrase[] {
  const key = keyphraseKey(keyphrase)
  if (!key) return []
  // A one-word keyphrase ("luxembourg") is in almost every post title — only
  // multi-word keyphrases can meaningfully compete with a post.
  const multiWord = keyphraseStems(keyphrase).length >= 2
  return site.filter((s) =>
    s.kind === "post"
      ? multiWord && keyphraseInText(keyphrase, s.phrase)
      : keyphraseKey(s.phrase) === key,
  )
}

function describeConflicts(list: SiteKeyphrase[]): string {
  const names = list.slice(0, 3).map((s) => `${s.kind === "post" ? "blog post" : s.kind} "${s.label}"`)
  return names.join(", ") + (list.length > 3 ? ` and ${list.length - 3} more` : "")
}

// ── Scoring engine (the checks) ────────────────────────────────────────────────

/** Recommended meta-description length window (chars). */
export const META_MIN_LEN = 120
export const META_MAX_LEN = 160

export interface SeoCheck {
  id: string
  pass: boolean
  message: string
}

export interface SeoSection {
  id: string
  label: string
  checks: SeoCheck[]
}

export interface SeoScoreInput {
  focusKeyword: string
  seoTitle: string
  metaDescription: string
  /** Body content — HTML or plain text. */
  bodyHtml: string
  /** The LIVE URL slug (/trip/{slug}) — never a draft or suggested slug. */
  permalink: string
  /** Featured image URL (used by image-alt + rich-media checks). */
  image: string
  highlights: string[]
  /**
   * Keyphrases already targeted by OTHER pages. When undefined (not loaded
   * yet) the "previously used" check is left out rather than guessed.
   */
  siteKeyphrases?: SiteKeyphrase[]
}

/**
 * Compute the full set of grouped SEO checks. The check ids, labels, ordering
 * and messages MUST stay in sync with TOOLTIPS in the optimizer widget.
 */
export function computeSeoSections(input: SeoScoreInput): SeoSection[] {
  const kw = (input.focusKeyword || "").toLowerCase().trim()
  const hasKw = keyphraseStems(kw).length > 0
  const seoTitle = input.seoTitle || ""
  const metaDesc = input.metaDescription || ""
  const rawHtml = input.bodyHtml || ""
  const permalink = input.permalink || ""
  const image = input.image || ""
  const highlights = input.highlights || []

  const plainText = stripHtml(rawHtml)
  const words = wordCount(plainText)
  const kwCount = hasKw ? countKeyphrase(kw, htmlToSentenceText(rawHtml)) : 0
  const density = words > 0 ? (kwCount / words) * 100 : 0
  const firstParagraph = getParagraphs(rawHtml)[0] ?? plainText.slice(0, 300)

  const subheadings = getSubheadings(rawHtml)
  const kwSubheadings = hasKw ? subheadings.filter((h) => keyphraseInText(kw, h)).length : 0
  const subShare = subheadings.length > 0 ? kwSubheadings / subheadings.length : 0
  const subheadingsOk =
    hasKw &&
    subheadings.length > 0 &&
    (subheadings.length === 1
      ? kwSubheadings === 1
      : subShare >= SUBHEADING_MIN_SHARE && subShare <= SUBHEADING_MAX_SHARE)

  const fillers = titleFillers(seoTitle)
  const competingAnchors = hasKw ? getAnchorTexts(rawHtml).filter((t) => keyphraseInText(kw, t)) : []
  const boldKw = hasKw ? getBoldTexts(rawHtml).filter((t) => keyphraseInText(kw, t)) : []

  const basic: SeoCheck[] = [
    { id: "kw-in-title", pass: hasKw && keyphraseInText(kw, seoTitle), message: "Add Focus Keyword to the SEO title." },
    { id: "kw-in-meta", pass: hasKw && keyphraseInText(kw, metaDesc), message: "Add Focus Keyword to your SEO Meta Description." },
    {
      id: "meta-length",
      pass: metaDesc.length >= META_MIN_LEN && metaDesc.length <= META_MAX_LEN,
      message:
        metaDesc.length === 0
          ? `Meta description is empty. Write ${META_MIN_LEN}–${META_MAX_LEN} characters.`
          : metaDesc.length < META_MIN_LEN
            ? `Meta description is only ${metaDesc.length} characters. Add more (aim for ${META_MIN_LEN}–${META_MAX_LEN}).`
            : `Meta description is ${metaDesc.length} characters. Trim it to ${META_MAX_LEN} or fewer.`,
    },
    {
      id: "kw-in-url",
      pass: hasKw && keyphraseInSlug(kw, permalink),
      message: "The live URL doesn't contain the Focus Keyword. Don't change the URL of a published trip — pick a keyword that fits it.",
    },
    { id: "kw-in-intro", pass: hasKw && keyphraseInText(kw, firstParagraph), message: "Use Focus Keyword in the first paragraph." },
    { id: "kw-in-content", pass: kwCount > 0, message: "Use Focus Keyword in the content." },
    {
      id: "content-length",
      pass: words >= CONTENT_MIN_WORDS,
      message: `Content is ${words} words long. Aim for at least ${CONTENT_MIN_WORDS} words of real trip detail — don't pad.`,
    },
  ]

  const additional: SeoCheck[] = [
    {
      id: "kw-in-headings",
      pass: subheadingsOk,
      message:
        subheadings.length === 0
          ? "Add H2/H3 subheadings and use the Focus Keyword in some of them."
          : `Focus Keyword is in ${kwSubheadings} of ${subheadings.length} subheadings. Aim for ${Math.round(SUBHEADING_MIN_SHARE * 100)}–${Math.round(SUBHEADING_MAX_SHARE * 100)}%.`,
    },
    { id: "image-alt", pass: !!image, message: "Add an image with your Focus Keyword as alt text." },
    {
      id: "keyword-density",
      pass: hasKw && density >= DENSITY_MIN && density <= DENSITY_MAX,
      message:
        density > DENSITY_MAX
          ? `Keyword Density is ${density.toFixed(1)}% (${kwCount}×). That's keyword stuffing — use it less (${DENSITY_MIN}–${DENSITY_MAX}%).`
          : `Keyword Density is ${density.toFixed(1)}% (${kwCount}×). Aim for ${DENSITY_MIN}–${DENSITY_MAX}%.`,
    },
    {
      id: "url-length", pass: permalink.length > 0 && permalink.length <= 75,
      message: permalink.length <= 75
        ? `URL is ${permalink.length} characters long. Kudos!`
        : `URL is ${permalink.length} characters long. Consider shortening it.`,
    },
    { id: "external-links", pass: /https?:\/\/[^"'\s<>]/.test(rawHtml), message: "Link out to external resources." },
    { id: "dofollow-links", pass: /href="https?:\/\/[^"]+"/i.test(rawHtml), message: "Add DoFollow links pointing to external resources." },
    { id: "internal-links", pass: /href="\/(trip|blog|explore|departures|help)\//i.test(rawHtml), message: "Add internal links in your content." },
    { id: "kw-set", pass: hasKw, message: "Set a Focus Keyword for this content." },
  ]

  if (input.siteKeyphrases) {
    const conflicts = hasKw ? findKeyphraseConflicts(kw, input.siteKeyphrases) : []
    additional.push({
      id: "kw-previously-used",
      pass: hasKw && conflicts.length === 0,
      message: conflicts.length
        ? `This Focus Keyword is already targeted by ${describeConflicts(conflicts)}. Pick a different keyword so the pages don't compete.`
        : "You haven't used this Focus Keyword before.",
    })
  }

  additional.push(
    {
      id: "competing-links",
      pass: competingAnchors.length === 0,
      message: competingAnchors.length
        ? `A link uses the Focus Keyword as its text ("${competingAnchors[0]}"). That tells Google another page is about this keyword — reword the link.`
        : "No links use the Focus Keyword as their text.",
    },
    {
      id: "single-h1",
      pass: !/<h1[\s>]/i.test(rawHtml),
      message: "The body contains an H1. The page already shows the trip name as its H1 — use H2/H3 in the body.",
    },
  )

  const titleReadability: SeoCheck[] = [
    { id: "kw-at-title-start", pass: hasKw && keyphraseNearStart(kw, seoTitle), message: "Use the Focus Keyword near the beginning of SEO title." },
    {
      id: "title-no-filler",
      pass: fillers.length === 0,
      message: fillers.length
        ? `Remove filler/dated words from the title: ${fillers.join(", ")}. Use real trip details (duration, stops, language) instead.`
        : "The title has no filler words.",
    },
  ]

  const contentReadability: SeoCheck[] = [
    { id: "toc", pass: highlights.length >= 3, message: "Add at least 3 highlights so the page has scannable structure." },
    {
      id: "short-paragraphs", pass: !getParagraphs(rawHtml).some((p) => wordCount(p) > 100),
      message: "At least one paragraph is long. Consider using short paragraphs.",
    },
    { id: "rich-media", pass: !!image, message: "You are not using rich media like images or videos." },
    {
      id: "kw-not-bolded",
      pass: boldKw.length === 0,
      message: boldKw.length
        ? `The Focus Keyword is bolded ${boldKw.length}× ("${boldKw[0]}"). Bolded repeated keywords read as keyword stuffing — remove the bold.`
        : "The Focus Keyword isn't bolded.",
    },
  ]

  return [
    { id: "basic", label: "Basic SEO", checks: basic },
    { id: "additional", label: "Additional", checks: additional },
    { id: "title", label: "Title Readability", checks: titleReadability },
    { id: "content", label: "Content Readability", checks: contentReadability },
  ]
}

/** The editable SEO field set produced by the AI / edited by the admin. */
export interface SeoFields {
  seoKeyword: string
  seoTitle: string
  seoMetaDescription: string
  seoBody: string
  seoHighlights: string[]
  /** Mirrors the trip's LIVE slug; the optimizer never changes the URL. */
  seoSlug: string
}

/** Page context the score needs beyond the editable fields. */
export interface SeoScoreContext {
  /** The trip's live slug. Scored instead of the (legacy) seoSlug field. */
  liveSlug?: string
  /** Keyphrases claimed by other trips, categories and blog posts. */
  siteKeyphrases?: SiteKeyphrase[]
}

/** Build a scoring input from a SeoFields set + the trip's image and context. */
export function scoreInputFromFields(fields: SeoFields, image: string, ctx: SeoScoreContext = {}): SeoScoreInput {
  return {
    focusKeyword: fields.seoKeyword || "",
    seoTitle: fields.seoTitle || "",
    metaDescription: fields.seoMetaDescription || "",
    bodyHtml: fields.seoBody || "",
    permalink: ctx.liveSlug || fields.seoSlug || "",
    image: image || "",
    highlights: fields.seoHighlights || [],
    siteKeyphrases: ctx.siteKeyphrases,
  }
}

export interface SeoScoreSummary {
  passingCount: number
  totalCount: number
  score: number
}

export function summarizeScore(sections: SeoSection[]): SeoScoreSummary {
  const all = sections.flatMap((s) => s.checks)
  const passingCount = all.filter((c) => c.pass).length
  const totalCount = all.length
  const score = totalCount > 0 ? Math.round((passingCount / totalCount) * 100) : 0
  return { passingCount, totalCount, score }
}

export function scoreSeo(input: SeoScoreInput): SeoScoreSummary {
  return summarizeScore(computeSeoSections(input))
}

// ── Trip → live score (shared client + server) ─────────────────────────────────
//
// Build the *effective* SEO field set the same way the live optimizer widget
// does: prefer the persisted seo_* columns, fall back to the trip's base content
// so a never-/partially-optimised trip still scores against real data. Sharing
// this between the widget and the server keeps the stored seo_score in lockstep
// with what the admin sees, so the score never represents stale content.

function seoStr(v: unknown): string {
  return typeof v === "string" ? v : v == null ? "" : String(v)
}

/** The trip's live public slug (/trip/{slug}). `permalink` is a booking URL, never a slug. */
export function liveSlugOfTrip(trip: Record<string, unknown>): string {
  return seoStr(trip.slug) || seoStr(trip.id)
}

export function liveSeoFieldsFromTrip(trip: Record<string, unknown>): SeoFields {
  const baseHighlights = Array.isArray(trip.highlights) ? trip.highlights.map((h) => seoStr(h)) : []
  const seoHighlights =
    trip.seoHighlights == null
      ? baseHighlights
      : Array.isArray(trip.seoHighlights)
        ? trip.seoHighlights.map((h) => seoStr(h))
        : []
  return {
    seoKeyword: seoStr(trip.seoKeyword).trim(),
    seoTitle: seoStr(trip.seoTitle) || seoStr(trip.title),
    seoMetaDescription: seoStr(trip.seoMetaDescription) || stripHtml(seoStr(trip.description)).slice(0, 160),
    seoBody: seoStr(trip.seoBody) || seoStr(trip.description),
    seoHighlights,
    seoSlug: liveSlugOfTrip(trip),
  }
}

/** Deterministic live SEO score (0–100) for a trip's current effective fields. */
export function liveScoreForTrip(trip: Record<string, unknown>, siteKeyphrases?: SiteKeyphrase[]): number {
  const image = seoStr(trip.image)
  const ctx: SeoScoreContext = { liveSlug: liveSlugOfTrip(trip), siteKeyphrases }
  return scoreSeo(scoreInputFromFields(liveSeoFieldsFromTrip(trip), image, ctx)).score
}

// ── Deterministic field fixers ─────────────────────────────────────────────────
//
// These run AFTER the AI proposes fields. They only REMOVE problems (filler
// words, an H1, bolded keywords) or make the smallest structural fix — they
// never add filler sentences or repeat the keyword to chase a check. A check
// that still fails is shown to the admin rather than papered over.

function capitalize(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

/**
 * Clean an SEO title: drop filler words and years, then make sure the keyword
 * is present (prefixing it only when it is missing entirely). Never adds any
 * other words.
 */
export function ensureTitleChecks(rawTitle: string, keyword: string): string {
  let title = (rawTitle || "").trim().replace(/\s+/g, " ")
  for (const w of BANNED_TITLE_WORDS) {
    title = title.replace(new RegExp(`\\b${escapeRegExp(w)}\\b`, "gi"), " ")
  }
  title = title
    .replace(/\(\s*(?:19|20)\d{2}\s*\)/g, " ")
    .replace(/\b(?:19|20)\d{2}\b/g, " ")
    .replace(/\(\s*\)/g, " ")
    .replace(/\s+([,:;!?])/g, "$1")
    .replace(/\s*([—–-])\s*(?=[—–-]|$)/g, " ")
    .replace(/^[\s,:;—–-]+|[\s,:;—–-]+$/g, "")
    .replace(/\s+/g, " ")
    .trim()

  const kw = keyword.trim()
  if (!title) return capitalize(kw)
  if (kw && !keyphraseInText(kw, title)) title = `${capitalize(kw)}: ${title}`
  return title.charAt(0).toUpperCase() + title.slice(1)
}

/**
 * Ensure the meta description contains the focus keyword (any word form) and
 * lands in the 120–160 char window. Pads a too-short meta with a plain CTA and
 * trims a too-long one at a word boundary — never adds the keyword twice.
 */
export function ensureMeta(rawMeta: string, keyword: string, opts: { city?: string } = {}): string {
  const kw = keyword.trim()
  const city = opts.city || "Luxembourg"
  let m = (rawMeta || "").replace(/\s+/g, " ").trim()

  // Degrade gracefully for the impossible case where the keyword alone exceeds
  // the max length: keep the keyword (so kw-in-meta passes) and accept that
  // meta-length cannot also pass. Realistic focus keywords are far shorter.
  if (kw && kw.length >= META_MAX_LEN) {
    return capitalize(kw)
  }

  if (!m) {
    m = kw
      ? `Discover ${kw} with sightseeing.lu.`
      : `Discover ${city} with sightseeing.lu.`
  }

  if (kw && !keyphraseInText(kw, m)) {
    m = `${capitalize(kw)}: ${m}`
  }

  const tails = [
    `Book online with instant confirmation.`,
    `See times, prices and what's included.`,
  ]
  let ti = 0
  while (m.length < META_MIN_LEN && ti < tails.length) {
    m = `${m} ${tails[ti]}`.replace(/\s+/g, " ").trim()
    ti++
  }

  // Trim to the maximum length without cutting a word in half.
  if (m.length > META_MAX_LEN) {
    m = m.slice(0, META_MAX_LEN)
    const lastSpace = m.lastIndexOf(" ")
    if (lastSpace > META_MIN_LEN) m = m.slice(0, lastSpace)
    m = m.replace(/[\s,;:.\-–—]+$/, "").trim()
  }

  return m
}

/** Trim, de-duplicate and drop empty highlights. Never invents highlights. */
export function ensureHighlights(rawHighlights: string[], _keyword?: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of rawHighlights || []) {
    const h = String(raw).replace(/\s+/g, " ").trim()
    const k = h.toLowerCase()
    if (h && !seen.has(k)) {
      seen.add(k)
      out.push(h)
    }
  }
  return out
}

/** Remove <strong>/<b> wrappers whose text contains the keyphrase. */
export function unboldKeyphrase(html: string, keyword: string): string {
  if (!keyphraseStems(keyword).length) return html
  return html.replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, (whole, _tag, inner) =>
    keyphraseInText(keyword, stripHtml(inner)) ? inner : whole,
  )
}

/** Demote any <h1> in a body to <h2> — the page template owns the only H1. */
export function demoteH1(html: string): string {
  return html.replace(/<h1(\s[^>]*)?>/gi, "<h2$1>").replace(/<\/h1>/gi, "</h2>")
}

export interface EnsureBodyOptions {
  internalHref?: string
  externalHref?: string
  externalLabel?: string
  city?: string
}

/**
 * Structural clean-up of an AI body: plain text → paragraphs, H1 → H2, no
 * bolded keyphrase, and one short "Good to know" link block when the body has
 * no internal/external link. Never pads length or repeats the keyword.
 */
export function ensureBody(rawBody: string, keyword: string, opts: EnsureBodyOptions = {}): string {
  const kw = keyword.trim()
  const city = opts.city || "Luxembourg"
  const internalHref = opts.internalHref || "/explore/"
  const externalHref = opts.externalHref || "https://www.visitluxembourg.com"
  const externalLabel = opts.externalLabel || "official Luxembourg tourism guide"

  let html = (rawBody || "").trim()
  // Normalise plain text into paragraphs if there are no HTML tags.
  if (html && !/<[a-z][\s\S]*>/i.test(html)) {
    html = html
      .split(/\n\n+/)
      .map((p) => `<p>${p.trim()}</p>`)
      .join("\n")
  }

  html = unboldKeyphrase(demoteH1(html), kw)

  const hasExternal = /href="https?:\/\/[^"]+"/i.test(html)
  const hasInternal = /href="\/(trip|blog|explore|departures|help)\//i.test(html)
  if (!hasExternal || !hasInternal) {
    html += `\n<h3>Good to know before you book</h3>\n<p>For wider travel inspiration, see the <a href="${externalHref}">${externalLabel}</a>, and browse more <a href="${internalHref}">tours and activities in ${city}</a>.</p>`
  }

  return html.trim()
}

// ── Source-hash staleness tracking ─────────────────────────────────────────────
//
// When SEO is generated it derives from a set of upstream source fields. We
// snapshot a hash of each source field at generation time. If a later Palisis
// sync (or manual edit) changes any source field, that field is "stale" and the
// admin is prompted to re-optimize.

/** Small, dependency-free string hash (djb2). Stable across client + server. */
export function seoHash(input: string): string {
  let h = 5381
  const s = input || ""
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) + h + s.charCodeAt(i)) | 0
  }
  return (h >>> 0).toString(36)
}

/** Trip source fields that SEO derives from (camelCase, as returned by queries). */
export const SEO_SOURCE_FIELDS = [
  "title",
  "description",
  "shortDescription",
  "longDescription",
  "highlights",
  "included",
  "excluded",
  "itinerary",
  "category",
  "city",
] as const

function normalizeSourceValue(v: unknown): string {
  if (v == null) return ""
  if (Array.isArray(v)) return v.map((x) => String(x)).join("|")
  return String(v)
}

/** True when a scalar SEO field holds a non-empty (trimmed) value. */
function seoFieldNonEmpty(v: unknown): boolean {
  if (v == null) return false
  return String(v).trim().length > 0
}

export type SeoSourceHashes = Record<string, string>

/** Compute a {field: hash} snapshot from a trip-like object. */
export function computeSourceHashes(trip: Record<string, unknown>): SeoSourceHashes {
  const out: SeoSourceHashes = {}
  for (const f of SEO_SOURCE_FIELDS) {
    out[f] = seoHash(normalizeSourceValue(trip[f]))
  }
  return out
}

export interface SeoStaleness {
  optimized: boolean
  stale: boolean
  changedFields: string[]
}

/**
 * Compare a trip's CURRENT source hashes against the snapshot taken at the last
 * optimization. Returns which source fields changed since.
 */
export function computeStaleness(trip: Record<string, unknown>): SeoStaleness {
  const snapshot = (trip.seoSourceHashes ?? null) as SeoSourceHashes | null
  // A trip counts as "optimised" (badge flips off "No SEO") whenever it carries
  // persisted SEO content — not only when seoOptimizedAt/snapshot are set. This
  // keeps the badge correct for legacy rows or partial saves where the timestamp
  // may be absent but real SEO content exists.
  const hasSeoContent =
    seoFieldNonEmpty(trip.seoTitle) ||
    seoFieldNonEmpty(trip.seoMetaDescription) ||
    seoFieldNonEmpty(trip.seoBody) ||
    seoFieldNonEmpty(trip.seoKeyword) ||
    seoFieldNonEmpty(trip.seoSlug) ||
    (Array.isArray(trip.seoHighlights) && trip.seoHighlights.length > 0)
  const optimized = !!trip.seoOptimizedAt || !!snapshot || hasSeoContent
  if (!optimized || !snapshot) {
    return { optimized, stale: false, changedFields: [] }
  }
  const current = computeSourceHashes(trip)
  const changedFields: string[] = []
  for (const f of SEO_SOURCE_FIELDS) {
    if ((snapshot[f] ?? "") !== current[f]) changedFields.push(f)
  }
  return { optimized: true, stale: changedFields.length > 0, changedFields }
}
