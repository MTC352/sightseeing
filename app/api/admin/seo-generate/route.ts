import { generateText } from "ai"
import { resolveAi } from "@/lib/ai/provider"
import { requirePermission } from "@/lib/auth-server"
import { dbGetTrip, dbGetSeoPrompts } from "@/lib/db/queries"
import { logError, logCaughtError, requestMeta } from "@/lib/error-log"
import { TRIP_SEO_GUARDRAILS } from "@/lib/ai/seo-prompts"
import { loadSiteKeyphrases } from "@/lib/seo/site-keyphrases"
import { keyphraseKey } from "@/lib/seo/keyphrase"
import {
  computeSeoSections,
  summarizeScore,
  scoreInputFromFields,
  ensureTitleChecks,
  ensureMeta,
  ensureHighlights,
  ensureBody,
  findKeyphraseConflicts,
  liveSlugOfTrip,
  stripHtml,
  type SeoFields,
  type SiteKeyphrase,
} from "@/lib/seo/score"

// Up to two AI calls (one retry when the keyphrase is already taken).
export const maxDuration = 90
export const dynamic = "force-dynamic"

function isUnauthorized(err: unknown): boolean {
  return err instanceof Error && (err as { status?: number }).status === 401
}

function isForbidden(err: unknown): boolean {
  return err instanceof Error && (err as { status?: number }).status === 403
}

function buildSource(trip: Record<string, unknown>): string {
  const g = (k: string) => {
    const v = trip[k]
    if (v == null) return ""
    if (Array.isArray(v)) return v.join("; ")
    return String(v)
  }
  return [
    `Title: ${g("title") || "—"}`,
    `Short Description: ${g("shortDescription") || "—"}`,
    `Description: ${stripHtml(g("description")) || "—"}`,
    g("longDescription") ? `Long Description: ${stripHtml(g("longDescription"))}` : "",
    `Category: ${g("category") || "—"}`,
    `City: ${g("city") || "Luxembourg"}`,
    g("country") ? `Country: ${g("country")}` : "",
    g("tourType") ? `Tour Type: ${g("tourType")}` : "",
    g("duration") ? `Duration: ${g("duration")}` : "",
    g("departureLocation") ? `Departure: ${g("departureLocation")}` : "",
    g("highlights") ? `Highlights: ${g("highlights")}` : "",
    g("included") ? `Includes: ${g("included")}` : "",
    g("itinerary") ? `Itinerary: ${stripHtml(g("itinerary"))}` : "",
    g("tags") ? `Tags: ${g("tags")}` : "",
  ].filter(Boolean).join("\n")
}

/** Prompt block listing the search targets this trip must not reuse. */
function buildTakenBlock(site: SiteKeyphrase[], batch: string[]): string {
  const lines = [
    ...site.filter((s) => s.kind === "trip").map((s) => `- "${s.phrase}" (trip: ${s.label})`),
    ...site.filter((s) => s.kind === "category").map((s) => `- "${s.phrase}" (category)`),
    ...site.filter((s) => s.kind === "post").map((s) => `- "${s.phrase}" (blog post title — don't target its topic)`),
    ...batch.map((k) => `- "${k}" (chosen for another trip in this batch)`),
  ].slice(0, 120)
  return lines.length
    ? `KEYPHRASES ALREADY TARGETED BY OTHER PAGES — do NOT choose any of these (or a reordering / plural of them):\n${lines.join("\n")}`
    : ""
}

/** Pages (or batch siblings) already targeting `keyword`. */
function keywordConflicts(keyword: string, site: SiteKeyphrase[], batch: string[]): string[] {
  const key = keyphraseKey(keyword)
  return [
    ...findKeyphraseConflicts(keyword, site).map((s) => `${s.kind} "${s.label}"`),
    ...batch.filter((k) => key && keyphraseKey(k) === key).map((k) => `"${k}" in this batch`),
  ]
}

function extractJson(text: string): Record<string, unknown> | null {
  let t = text.trim()
  if (t.startsWith("```")) t = t.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim()
  const start = t.indexOf("{")
  const end = t.lastIndexOf("}")
  if (start === -1 || end === -1) return null
  try {
    return JSON.parse(t.slice(start, end + 1))
  } catch {
    return null
  }
}

export async function POST(request: Request) {
  try {
    await requirePermission("trips")
    const body = await request.json()
    const tripId = body?.tripId
    if (!tripId || typeof tripId !== "string") {
      return Response.json({ error: "tripId is required." }, { status: 400 })
    }
    // Bulk "Quick SEO": keyphrases already chosen for other trips in the same
    // batch (not saved yet, so the DB can't know them) — forbid duplicates.
    const batchKeywords: string[] = Array.isArray(body?.batchKeywords)
      ? body.batchKeywords.map((k: unknown) => String(k ?? "").trim().slice(0, 80)).filter(Boolean).slice(0, 50)
      : []

    const trip = (await dbGetTrip(tripId)) as Record<string, unknown> | null
    if (!trip) {
      return Response.json({ error: "Trip not found." }, { status: 404 })
    }

    const ai = await resolveAi({ defaultTier: "fast" })
    if (!ai.model) {
      return Response.json(
        { error: "AI is not configured. Add an Anthropic or OpenAI API key in Admin → Integrations." },
        { status: 503 },
      )
    }

    // Admin-editable creative prompt (Admin → AI Systems → SEO Optimizer),
    // falls back to the default when no override is stored. The guardrails are
    // always appended so an old stored prompt can't reintroduce stuffing.
    const { optimize } = await dbGetSeoPrompts()
    const systemPrompt = `${optimize}\n\n${TRIP_SEO_GUARDRAILS}`

    const liveSlug = liveSlugOfTrip(trip)
    const siteKeyphrases = await loadSiteKeyphrases({ excludeTripId: String(trip.id) })
    const takenBlock = buildTakenBlock(siteKeyphrases ?? [], batchKeywords)
    const basePrompt = [
      "Optimise this trip page for SEO. Return ONLY the JSON object.",
      `Live URL slug (never changes): /trip/${liveSlug}`,
      takenBlock,
      buildSource(trip),
    ].filter(Boolean).join("\n\n")

    const ask = async (extra: string) => {
      const result = await generateText({
        model: ai.model!,
        system: systemPrompt,
        prompt: extra ? `${basePrompt}\n\n${extra}` : basePrompt,
        temperature: 0.5,
        maxOutputTokens: 3000,
      })
      return extractJson(result.text)
    }

    let parsed = await ask("")
    // One retry when the AI picked a keyphrase another page already targets.
    let conflicts = parsed ? keywordConflicts(String(parsed.keyword || ""), siteKeyphrases ?? [], batchKeywords) : []
    if (parsed && conflicts.length) {
      const retry = await ask(
        `Your previous focus keyphrase "${String(parsed.keyword)}" is already targeted by ${conflicts.join(", ")}. Choose a DIFFERENT, more specific keyphrase for this trip and rewrite all fields around it.`,
      )
      if (retry) {
        parsed = retry
        conflicts = keywordConflicts(String(retry.keyword || ""), siteKeyphrases ?? [], batchKeywords)
      }
    }
    if (!parsed) {
      void logError({
        source: "ai:seo",
        level: "error",
        message: "SEO generate: AI returned an unparseable response.",
        statusCode: 502,
        context: { ...requestMeta(request), phase: "parse" },
      })
      return Response.json({ error: "The AI returned an unexpected response. Please try again." }, { status: 502 })
    }

    // ── Deterministic clean-up: remove filler, H1s and bolded keywords ───────
    const keyword = String(parsed.keyword || "").trim() || String(trip.category || "Luxembourg tour")
    const image = String(trip.image || "")

    const fields: SeoFields = {
      seoKeyword: keyword,
      seoTitle: ensureTitleChecks(String(parsed.title || trip.title || ""), keyword),
      seoMetaDescription: ensureMeta(String(parsed.metaDescription || ""), keyword, {
        city: String(trip.city || "Luxembourg"),
      }),
      seoBody: ensureBody(String(parsed.body || trip.description || ""), keyword, {
        city: String(trip.city || "Luxembourg"),
      }),
      seoHighlights: ensureHighlights(
        Array.isArray(parsed.highlights) ? parsed.highlights.map((h) => String(h)) : [],
      ),
      // The URL of a published trip is never changed by the optimizer.
      seoSlug: liveSlug,
    }

    const scoreContext = { liveSlug, siteKeyphrases }
    const sections = computeSeoSections(scoreInputFromFields(fields, image, scoreContext))
    const summary = summarizeScore(sections)

    return Response.json({
      fields,
      scoreContext,
      keywordConflicts: conflicts,
      score: summary.score,
      passingCount: summary.passingCount,
      totalCount: summary.totalCount,
      sections,
      hasImage: !!image,
    })
  } catch (err) {
    if (isForbidden(err)) return Response.json({ error: "Forbidden" }, { status: 403 })
    if (isUnauthorized(err)) {
      return Response.json({ error: "Unauthorized" }, { status: 401 })
    }
    console.error("[seo-generate] error:", err)
    void logCaughtError("ai:seo", err, { ...requestMeta(request), phase: "generate" })
    return Response.json({ error: "Failed to generate SEO suggestions." }, { status: 500 })
  }
}
