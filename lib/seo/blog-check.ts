/**
 * lib/seo/blog-check.ts
 *
 * SEO clean-up and checks for AI-generated blog posts (Markdown). Used by
 * app/api/admin/generate-blog after the article is written. PURE — no DB, no
 * React — so it runs under the node test runner.
 *
 *   cleanBlogMarkdown → removes problems in place (extra H1s, bolded keyphrase)
 *   checkBlogSeo      → reports what an editor must still fix (keyword
 *                       stuffing, pages competing for the same search, …)
 *
 * Blog posts are not product pages: the length floor stays at 600 words.
 */

import {
  countKeyphrase,
  keyphraseInText,
  keyphraseKey,
  keyphraseStems,
} from "./keyphrase"
import { findKeyphraseConflicts, titleFillers, type SiteKeyphrase } from "./score"

export const BLOG_MIN_WORDS = 600
const DENSITY_MIN = 0.5
const DENSITY_MAX = 3

const BOLD_RE = /\*\*([^*\n]+?)\*\*|__([^_\n]+?)__/g
const LINK_RE = /\[([^\]\n]+)\]\(([^)\s]+)\)/g

export interface BlogSeoIssue {
  id: string
  message: string
}

export interface BlogSeoReport {
  focusKeyphrase: string
  words: number
  keyphraseCount: number
  density: number
  /** Problems the editor still has to fix before publishing. */
  issues: BlogSeoIssue[]
  /** Pages already targeting this search (trips, categories, other posts). */
  competing: SiteKeyphrase[]
  /** What cleanBlogMarkdown changed automatically. */
  fixes: string[]
}

function boldTexts(md: string): string[] {
  return [...md.matchAll(BOLD_RE)].map((m) => (m[1] ?? m[2] ?? "").trim()).filter(Boolean)
}

/** Markdown → plain text, one block per line (for per-sentence counting). */
export function markdownToPlainText(md: string): string {
  return String(md || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(LINK_RE, "$1")
    .replace(BOLD_RE, (_m, a, b) => a ?? b ?? "")
    .split("\n")
    .map((line) =>
      line
        .replace(/^\s{0,3}#{1,6}\s+/, "")
        .replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "")
        .replace(/^\s*>\s?/, "")
        .replace(/[*_`]/g, "")
        .trim(),
    )
    .filter(Boolean)
    .join("\n")
}

/** H2–H4 subheading texts of a Markdown body. */
function subheadings(md: string): string[] {
  return [...String(md || "").matchAll(/^\s{0,3}#{2,4}\s+(.+?)\s*#*\s*$/gm)].map((m) => m[1].trim())
}

/**
 * Remove problems that never need an editor's judgement: every `# H1` becomes
 * `## H2` (the blog page renders the post title as the only H1), and bold
 * markers around the focus keyphrase are dropped.
 */
export function cleanBlogMarkdown(md: string, keyphrase: string): { markdown: string; fixes: string[] } {
  const fixes: string[] = []
  let out = String(md || "")

  let h1 = 0
  out = out.replace(/^(\s{0,3})#(?!#)(\s+)/gm, (_m, lead, space) => {
    h1++
    return `${lead}##${space}`
  })
  if (h1) fixes.push(`Changed ${h1} H1 heading${h1 === 1 ? "" : "s"} to H2 (the page title is the only H1).`)

  if (keyphraseStems(keyphrase).length) {
    let unbolded = 0
    out = out.replace(BOLD_RE, (whole, a, b) => {
      const inner = a ?? b ?? ""
      if (!keyphraseInText(keyphrase, inner)) return whole
      unbolded++
      return inner
    })
    if (unbolded) fixes.push(`Removed bold from the focus keyphrase ${unbolded}× (bolded keywords read as stuffing).`)
  }

  return { markdown: out, fixes }
}

/**
 * Check a generated post. `site` holds every other page's search target;
 * the caller must exclude the post being edited.
 */
export function checkBlogSeo(input: {
  title: string
  markdown: string
  focusKeyphrase: string
  site: SiteKeyphrase[]
  fixes?: string[]
}): BlogSeoReport {
  const kw = (input.focusKeyphrase || "").trim()
  const hasKw = keyphraseStems(kw).length > 0
  const text = markdownToPlainText(input.markdown)
  const words = text.trim() ? text.trim().split(/\s+/).length : 0
  const count = hasKw ? countKeyphrase(kw, text) : 0
  const density = words > 0 ? (count / words) * 100 : 0
  const issues: BlogSeoIssue[] = []

  // ── Competing pages ───────────────────────────────────────────────────────
  const competing = new Map<string, SiteKeyphrase>()
  const add = (s: SiteKeyphrase) => competing.set(`${s.kind}:${s.label}`, s)
  if (hasKw) findKeyphraseConflicts(kw, input.site).forEach(add)
  // A post titled after a trip's keyword ("City Train Luxembourg in the Old
  // Town" vs a trip targeting "city train luxembourg") competes with that trip
  // even when the post's own keyphrase differs.
  for (const s of input.site) {
    if (s.kind === "post") {
      if (keyphraseKey(s.phrase) && keyphraseKey(s.phrase) === keyphraseKey(input.title)) add(s)
    } else if (keyphraseStems(s.phrase).length >= 2 && keyphraseInText(s.phrase, input.title)) {
      add(s)
    }
  }
  for (const s of competing.values()) {
    issues.push({
      id: "competing-page",
      message:
        s.kind === "trip"
          ? `Competes with the trip "${s.label}" for "${s.phrase}". Give the post a different angle and link to the trip instead of targeting its keyword.`
          : s.kind === "category"
            ? `Competes with the category "${s.label}". Pick a more specific angle.`
            : `Very similar to the existing post "${s.label}". Choose a different topic or update that post instead.`,
    })
  }

  // ── Keyphrase usage ───────────────────────────────────────────────────────
  if (!hasKw) {
    issues.push({ id: "kw-set", message: "No focus keyphrase was set for this post." })
  } else {
    if (!keyphraseInText(kw, input.title)) {
      issues.push({ id: "kw-in-title", message: `The title doesn't contain the focus keyphrase "${kw}".` })
    }
    const firstPara = text.split("\n").find((l) => l.split(/\s+/).length >= 8) ?? ""
    if (!keyphraseInText(kw, firstPara)) {
      issues.push({ id: "kw-in-intro", message: "Use the focus keyphrase in the first paragraph." })
    }
    if (density > DENSITY_MAX) {
      issues.push({ id: "keyword-stuffing", message: `Keyword stuffing: the keyphrase is used ${count}× (${density.toFixed(1)}%). Keep it between ${DENSITY_MIN}% and ${DENSITY_MAX}%.` })
    } else if (density < DENSITY_MIN) {
      issues.push({ id: "keyword-density", message: `The keyphrase is used ${count}× (${density.toFixed(1)}%). Aim for ${DENSITY_MIN}–${DENSITY_MAX}%.` })
    }
    const subs = subheadings(input.markdown)
    if (subs.length > 1) {
      const share = subs.filter((h) => keyphraseInText(kw, h)).length / subs.length
      if (share > 0.75) issues.push({ id: "kw-in-headings", message: "The keyphrase is in almost every subheading. Use it in 30–75% of them." })
      else if (share < 0.3) issues.push({ id: "kw-in-headings", message: "Use the keyphrase in a few (30–75%) of the subheadings." })
    }
    const kwLinks = [...input.markdown.matchAll(LINK_RE)].filter((m) => keyphraseInText(kw, m[1]))
    if (kwLinks.length) {
      issues.push({ id: "competing-links", message: `A link uses the keyphrase as its text ("${kwLinks[0][1]}"). That points Google to another page for this keyword — reword it.` })
    }
  }

  // ── Repeated bold phrases (the client's "bolded keyword" finding) ─────────
  const boldCounts = new Map<string, number>()
  for (const b of boldTexts(input.markdown)) {
    const k = keyphraseKey(b)
    if (k) boldCounts.set(k, (boldCounts.get(k) ?? 0) + 1)
  }
  const repeated = [...boldCounts.entries()].filter(([, n]) => n >= 2)
  if (repeated.length) {
    issues.push({ id: "bold-repeated", message: `The same phrase is bolded several times (${repeated.map(([k, n]) => `"${k}" ${n}×`).join(", ")}). Remove the repeated bold.` })
  }

  const fillers = titleFillers(input.title)
  if (fillers.length) {
    issues.push({ id: "title-no-filler", message: `Remove filler/dated words from the title: ${fillers.join(", ")}.` })
  }

  if (/^\s{0,3}#(?!#)\s/m.test(input.markdown)) {
    issues.push({ id: "single-h1", message: "The article contains an H1. Use H2/H3 — the page title is the H1." })
  }
  if (words < BLOG_MIN_WORDS) {
    issues.push({ id: "content-length", message: `The article is ${words} words. Aim for at least ${BLOG_MIN_WORDS}.` })
  }

  return {
    focusKeyphrase: kw,
    words,
    keyphraseCount: count,
    density,
    issues,
    competing: [...competing.values()],
    fixes: input.fixes ?? [],
  }
}
