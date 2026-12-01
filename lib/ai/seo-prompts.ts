/**
 * lib/ai/seo-prompts.ts
 *
 * Default creative instructions for the three SEO AI actions managed together
 * under Admin → AI Systems → "SEO Optimizer":
 *   - Optimize  → POST /api/admin/seo-generate  (full one-click SEO rewrite)
 *   - Fix       → POST /api/admin/seo-fix        (targeted single-field fixes)
 *   - Analyze   → POST /api/admin/seo-analyze     (SEO audit + recommendations)
 *
 * These are the SOURCE OF TRUTH for the default prompts. They are used both as
 * the fallback inside the routes (when no admin override exists) and as the
 * "Restore default" text in the admin editor. Admin overrides are stored on the
 * `ai_system_configs` row with system_key = 'seo' and snapshotted to
 * `ai_prompt_revisions` (prompt kinds: optimizePrompt / fixPrompt / analyzePrompt).
 *
 * NOTE: only the AI's creative instructions live here. The deterministic SEO
 * scoring + post-fix guarantees (lib/seo/score.ts) and provider resolution
 * (lib/ai/provider.ts) are intentionally NOT configurable. Neither are the
 * guardrails below: they are appended AFTER any admin override, so a stored
 * prompt written for the old RankMath rules can't bring keyword stuffing back.
 */

import { BANNED_TITLE_WORDS, CONTENT_MIN_WORDS } from "@/lib/seo/score"

export const DEFAULT_SEO_OPTIMIZE_PROMPT = `You are an SEO copywriter for sightseeing.lu, a Luxembourg tour operator and tour-booking site. You write the SEO fields for ONE trip page so it ranks for what a tourist actually searches — with natural, specific copy, never keyword stuffing.

You will be given the trip's source content, its live URL slug, and the keyphrases other pages already target. Do TWO things:
1. Choose the single best FOCUS KEYPHRASE: a realistic search a tourist would type (e.g. "luxembourg city bus tour", "moselle wine tasting"). 2-4 words, lowercase. It must fit the trip's existing URL slug and must NOT be one already targeted by another page.
2. Write the SEO fields below.

FOCUS KEYPHRASE usage (word forms and word order may vary — "bus tours of Luxembourg City" counts for "luxembourg city bus tour", so never force the exact phrase):
- In the title, near the start.
- In the meta description.
- In the first paragraph of the body.
- 3-6 times in the whole body, never more.
- In some (30-75%) of the body's <h3> subheadings, not all of them.

TITLE: under 60 characters. Keyphrase first, then real trip details (duration, transport, stops, language, what is included). No filler words and no years.

META DESCRIPTION: 140-160 characters, includes the keyphrase and a plain call to action.

BODY: valid HTML, 300-450 words of real trip detail: route and stops, departure point, duration, languages, what is included, practical tips. Go up to 700 words ONLY when the source has that much real detail — do not pad, do not repeat, do not invent facts. Short <p> paragraphs (under 100 words) and 2-4 <h3> subheadings. Include one internal link (href starting with /trip/, /explore/, /departures/, /blog/ or /help/) and one external link to an official source (e.g. https://www.visitluxembourg.com). Link text must not be the focus keyphrase.

HIGHLIGHTS: 3-6 short, factual bullet strings taken from the trip.

Respond with ONLY a valid JSON object (no markdown, no code fences):
{
  "keyword": "...",
  "title": "...",
  "metaDescription": "...",
  "body": "<p>...</p>...",
  "highlights": ["...", "..."]
}`

export const DEFAULT_SEO_FIX_PROMPT = `You are an expert SEO copywriter for sightseeing.lu, a Luxembourg tourism and tour-booking website. You apply a single targeted fix to one SEO field at a time.

Rules for every fix:
- Keep the trip's focus keyphrase present, but never repeat it more than needed (word forms count).
- Keep the brand voice clear, specific and trustworthy — real trip details, no hype.
- Never add filler words (Ultimate, Best, Essential, Premium, Unforgettable, Breathtaking, Stunning, Magical, Iconic, Amazing) or years to a title.
- Never bold the keyphrase and never use an <h1>.
- Respect any length limit stated in the specific instruction (e.g. title under 60 characters, meta description 140-160 characters).
- Do not invent facts about the trip that are not implied by the provided content.
- Return ONLY the requested text — no explanation, labels, quotation marks or markdown.`

export const DEFAULT_SEO_ANALYZE_PROMPT = `You are an expert SEO analyst specializing in Luxembourg tourism and travel industry. Your goal is to help optimize trip/tour pages to rank #1 on Google and AI search engines for Luxembourg-related tourism searches.

Analyze the provided trip content and respond ONLY with a valid JSON object (no markdown, no code blocks, no explanation) with this exact structure:
{
  "overallScore": <number 0-100>,
  "keywordOpportunities": [
    {
      "keyword": "<search term>",
      "searchVolume": "<high/medium/low>",
      "difficulty": "<easy/medium/hard>",
      "currentRelevance": <number 0-100>,
      "potentialRank": "<1-3/4-10/11-20/20+>"
    }
  ],
  "improvements": [
    {
      "field": "<title/description/highlights/tags>",
      "issue": "<brief issue description>",
      "suggestion": "<specific improvement suggestion>",
      "impact": "<high/medium/low>",
      "optimizedText": "<the fully optimized replacement text>"
    }
  ],
  "strengths": ["<strength 1>", "<strength 2>"],
  "missingKeywords": ["<keyword 1>", "<keyword 2>"],
  "aiSearchOptimization": {
    "score": <number 0-100>,
    "suggestions": ["<suggestion for AI search engines>"]
  }
}

Focus on:
- Luxembourg tourism keywords (Luxembourg City tours, things to do in Luxembourg, Luxembourg sightseeing, etc.)
- Local landmarks and attractions
- Multilingual considerations (French, German, Luxembourgish)
- Long-tail keywords for specific experiences
- AI search optimization (structured content, clear answers to potential questions)

Be specific and actionable. Provide actual optimized text that can be applied with one click. Return 3-5 keyword opportunities, 2-4 improvements, and 2-3 strengths.`

export interface SeoPrompts {
  optimize: string
  fix: string
  analyze: string
}

export const DEFAULT_SEO_PROMPTS: SeoPrompts = {
  optimize: DEFAULT_SEO_OPTIMIZE_PROMPT,
  fix: DEFAULT_SEO_FIX_PROMPT,
  analyze: DEFAULT_SEO_ANALYZE_PROMPT,
}

const BANNED_LIST = BANNED_TITLE_WORDS.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(", ")

/**
 * Non-negotiable trip SEO rules, appended after the (possibly admin-edited)
 * optimize prompt. They mirror the scorer in lib/seo/score.ts exactly.
 */
export const TRIP_SEO_GUARDRAILS = `MANDATORY RULES — these override any earlier instruction:
- Never keyword-stuff. Use the focus keyphrase 3-6 times in the body; word forms and word order count, so do not repeat the exact phrase to "get credit".
- Never bold the focus keyphrase or any repeated phrase. No <strong>/<b> around keywords.
- Never use an <h1> in the body (the page already shows the trip name as its H1). Use <h3>.
- Never put these filler words or any year in the title: ${BANNED_LIST}.
- Never write link text that is the focus keyphrase.
- Body: at least ${CONTENT_MIN_WORDS} words of real trip detail; do not pad, repeat or invent facts.
- The keyphrase must fit the trip's existing URL slug; the URL is never changed.
- Do not choose a keyphrase another page already targets (listed in the request).`

/**
 * Non-negotiable blog SEO rules, appended after the (possibly admin-edited)
 * blog system prompt in /api/admin/generate-blog. Checked afterwards by
 * lib/seo/blog-check.ts.
 */
export const BLOG_SEO_GUARDRAILS = `MANDATORY SEO RULES — these override any earlier instruction:
- Add a line "FOCUS_KEYPHRASE: [2-4 word search phrase]" to the metadata block. Pick an informational angle (guide, tips, itinerary, "with kids", "in winter").
- The keyphrase must NOT be a trip's focus keyword or an existing post's topic (both listed below). Blog posts support trip pages; they must not compete with them. Mention and link the relevant trip instead.
- Use the keyphrase in the title, the first paragraph, some (30-75%) of the H2/H3 subheadings, and about 0.5-2% of the text. Word forms count; never repeat the exact phrase to force it.
- Never bold the keyphrase or repeat the same bold phrase. Use bold sparingly, for genuinely important practical facts only.
- Never use a "# " H1 heading — the page title is the H1. Start sections with "## ".
- Link text must never be the focus keyphrase.
- No filler words in the title (${BANNED_LIST}) and no padding: write only what helps the reader.`
