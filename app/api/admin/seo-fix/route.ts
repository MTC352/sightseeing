/**
 * POST /api/admin/seo-fix
 *
 * AI-powered SEO fixer. Receives a fix type + current content and returns
 * an improved version powered by OpenAI via the Vercel AI Gateway.
 *
 * Fix types:
 *   content-expand     — add real trip detail (never padding) up to ~300–450 words
 *   short-paragraphs   — break long paragraphs into shorter ones
 *   meta-description   — write an optimised meta description
 */

import { generateText } from "ai"
import { resolveAi } from "@/lib/ai/provider"
import { requirePermission } from "@/lib/auth-server"
import { dbGetSeoPrompts } from "@/lib/db/queries"
import { logCaughtError, requestMeta } from "@/lib/error-log"

export const dynamic = "force-dynamic"
export const maxDuration = 30

const PROMPTS: Record<string, (p: { currentValue: string; focusKeyword: string; category?: string; city?: string }) => string> = {
  "content-expand": ({ currentValue, focusKeyword, category, city }) =>
    `You are an SEO and travel content writer for a Luxembourg tourism platform. ` +
    `Expand the following trip description to about 300-450 words using ONLY facts implied by the text: route and stops, ` +
    `departure point, duration, languages, what is included, practical tips. Do not pad, repeat or invent details — stop ` +
    `when the facts run out. Use the focus keyphrase "${focusKeyword}" 3-6 times at most (word forms count) and never bold it. ` +
    `Category: ${category ?? "Tours"}. City/Region: ${city ?? "Luxembourg"}. ` +
    `Current description:\n"${currentValue}"\n\nReturn ONLY the expanded description, no explanation.`,

  "short-paragraphs": ({ currentValue, focusKeyword }) =>
    `You are a content editor. Rewrite the following trip description by breaking any long paragraphs ` +
    `into shorter ones (maximum 3-4 sentences per paragraph, separated by blank lines). ` +
    `Keep ALL the same information — do not add or remove content. Focus keyword: "${focusKeyword}". ` +
    `Current description:\n"${currentValue}"\n\nReturn ONLY the restructured description, no explanation.`,

  "meta-description": ({ currentValue, focusKeyword, category, city }) =>
    `You are an SEO expert for a Luxembourg tourism website. Write an optimised meta description for this trip. ` +
    `Trip title: "${currentValue}". Category: ${category ?? "Tours"}. City: ${city ?? "Luxembourg"}. ` +
    `Focus keyword: "${focusKeyword}". ` +
    `Requirements: 140-160 characters, include the focus keyword naturally, include a call to action (e.g. "Book now", "Discover", "Explore"). ` +
    `Return ONLY the meta description text, no explanation.`,
}

export async function POST(request: Request) {
  try {
    await requirePermission("implementation")
    const body = await request.json()
    const { fixType, currentValue, focusKeyword = "", tripData = {} } = body

    if (!fixType || !PROMPTS[fixType]) {
      return Response.json({ error: `Unknown fix type: ${fixType}` }, { status: 400 })
    }

    const prompt = PROMPTS[fixType]({
      currentValue: currentValue ?? "",
      focusKeyword,
      category: tripData.category,
      city: tripData.city,
    })

    // Task #15 — route through the active provider's fast model.
    const ai = await resolveAi({ defaultTier: "fast" })
    if (!ai.model) {
      return Response.json(
        { error: "AI is not configured. Add an Anthropic or OpenAI API key in Admin → Integrations." },
        { status: 503 },
      )
    }

    // Admin-editable shared system prompt for all fix actions (Admin → AI
    // Systems → SEO Optimizer). The per-fix-type instruction stays in `prompt`.
    const { fix: fixSystemPrompt } = await dbGetSeoPrompts()

    const { text } = await generateText({
      model: ai.model,
      system: fixSystemPrompt,
      prompt,
      temperature: 0.7,
      maxOutputTokens: 1200,
    })

    return Response.json({ result: text.trim() })
  } catch (err) {
        if (err instanceof Error && (err as { status?: number }).status === 403) return Response.json({ error: "Forbidden" }, { status: 403 })
        if (err instanceof Error && (err as { status?: number }).status === 401) {
      return Response.json({ error: "Unauthorized" }, { status: 401 })
    }
    console.error("[seo-fix] error:", err)
    void logCaughtError("ai:seo", err, { ...requestMeta(request), phase: "fix" })
    return Response.json(
      { error: err instanceof Error ? err.message : "AI request failed" },
      { status: 500 },
    )
  }
}
