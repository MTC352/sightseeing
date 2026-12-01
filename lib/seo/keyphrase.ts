/**
 * lib/seo/keyphrase.ts
 *
 * Yoast-style focus-keyphrase matching, shared by the trip SEO scorer and the
 * blog generator's SEO check. PURE — no imports, no DB, no React — so it runs
 * on the client, the server and under the node test runner alike.
 *
 * A keyphrase counts as "found" in a piece of text when ALL of its content
 * words appear there, in any word form and any order: "holder for makeup
 * brushes" matches "makeup brush holder". Small function words ("for", "the",
 * "in" …) are ignored on both sides. Word forms come from a tiny suffix stemmer
 * that only needs to be CONSISTENT, not linguistically correct, because both
 * the keyphrase and the text go through it.
 *
 * Counting is per sentence: a sentence contributes one occurrence per full set
 * of the keyphrase's words, so repeating the phrase is still detected as
 * stuffing while natural variations ("bus tours of Luxembourg City") count.
 */

/** English function words ignored on both sides of a match. */
export const STOP_WORDS = new Set([
  "a", "an", "the", "and", "or", "but", "nor", "so", "yet",
  "of", "in", "on", "at", "to", "for", "from", "by", "with", "without", "into", "onto",
  "over", "under", "about", "around", "through", "via", "per", "as", "than",
  "is", "are", "was", "were", "be", "been", "being", "am",
  "do", "does", "did", "has", "have", "had",
  "this", "that", "these", "those", "it", "its", "it's",
  "you", "your", "yours", "we", "our", "ours", "they", "their", "them", "he", "she", "his", "her",
  "my", "me", "i", "us",
  "what", "which", "who", "whom", "whose", "how", "when", "where", "why",
  "all", "any", "some", "each", "every", "no", "not",
  "can", "will", "would", "should", "could", "may", "might", "must",
  "very", "just", "also", "too", "only",
  "up", "out", "off", "down",
])

/** Lowercase, strip accents, split into alphanumeric word tokens. */
export function tokenize(text: string): string[] {
  if (!text) return []
  return String(text)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/['’]s\b/g, "")
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

/**
 * Minimal suffix stemmer: plural, -ing, -ed and a final -e. It deliberately
 * over-stems ("tour"/"tours"/"touring" → "tour", "castle"/"castles" → "castl");
 * consistency on both sides is all that matters.
 */
export function stem(word: string): string {
  let w = word.toLowerCase()
  if (w.length <= 3 || /^\d+$/.test(w)) return w

  if (w.endsWith("ies") && w.length > 4) w = w.slice(0, -3) + "y"
  else if (w.endsWith("sses")) w = w.slice(0, -2)
  else if (/(?:ch|sh|x|z)es$/.test(w)) w = w.slice(0, -2)
  else if (w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us") && !w.endsWith("is")) w = w.slice(0, -1)

  if (w.endsWith("ing") && w.length > 5) w = w.slice(0, -3)
  else if (w.endsWith("ed") && w.length > 4) w = w.slice(0, -2)

  // "shopping" → "shopp" → "shop", "planned" → "plann" → "plan".
  if (/([b-df-hj-np-tv-z])\1$/.test(w) && !/(?:ll|ss|zz)$/.test(w)) w = w.slice(0, -1)

  if (w.endsWith("e") && w.length > 3) w = w.slice(0, -1)
  return w
}

/** Stems of the content (non-stop) words of a text, in order. */
export function contentStems(text: string): string[] {
  return tokenize(text).filter((t) => !STOP_WORDS.has(t)).map(stem)
}

/** Unique content stems of a keyphrase (order irrelevant). */
export function keyphraseStems(keyphrase: string): string[] {
  return [...new Set(contentStems(keyphrase))]
}

/**
 * Canonical comparison key: sorted unique stems. "Hot Water Bags" and
 * "water bag hot" share a key, so they count as the same keyphrase.
 */
export function keyphraseKey(keyphrase: string): string {
  return keyphraseStems(keyphrase).sort().join(" ")
}

/** True when every content word of the keyphrase occurs somewhere in `text`. */
export function keyphraseInText(keyphrase: string, text: string): boolean {
  const need = keyphraseStems(keyphrase)
  if (need.length === 0) return false
  const have = new Set(contentStems(text))
  return need.every((s) => have.has(s))
}

/** True when every content word of the keyphrase occurs in a URL slug. */
export function keyphraseInSlug(keyphrase: string, slug: string): boolean {
  return keyphraseInText(keyphrase, String(slug || "").replace(/[-_/]+/g, " "))
}

/** Split plain text into sentences (also on line breaks). */
export function splitSentences(text: string): string[] {
  return String(text || "")
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean)
}

/**
 * Number of keyphrase occurrences in plain text, counted per sentence: each
 * sentence contributes as many occurrences as it holds FULL sets of the
 * keyphrase's content words (the minimum count across those words).
 */
export function countKeyphrase(keyphrase: string, text: string): number {
  const need = keyphraseStems(keyphrase)
  if (need.length === 0) return 0
  let total = 0
  for (const sentence of splitSentences(text)) {
    const counts = new Map<string, number>()
    for (const s of contentStems(sentence)) counts.set(s, (counts.get(s) ?? 0) + 1)
    total += Math.min(...need.map((s) => counts.get(s) ?? 0))
  }
  return total
}

/**
 * True when all keyphrase words appear within the first half of the text's
 * words (any form, any order) — the "keyphrase near the start" title rule.
 */
export function keyphraseNearStart(keyphrase: string, text: string): boolean {
  const need = keyphraseStems(keyphrase)
  if (need.length === 0) return false
  const stems = tokenize(text).map(stem)
  if (stems.length === 0) return false
  const half = Math.ceil(stems.length / 2)
  return need.every((s) => {
    const i = stems.indexOf(s)
    return i !== -1 && i < half
  })
}
