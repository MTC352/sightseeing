/**
 * lib/seo/site-keyphrases.ts
 *
 * Server-only loader for the "previously used keyphrase" check: every search
 * target already claimed by a published trip (its focus keyword), a category
 * (its name) or a published blog post (its title). The page being scored is
 * excluded so it never conflicts with itself.
 */

import { query } from "@/lib/db"
import { categories } from "@/lib/data"
import type { SiteKeyphrase } from "@/lib/seo/score"

/**
 * Returns `undefined` when the lookup fails, so callers leave the check out
 * instead of falsely reporting "no conflicts".
 */
export async function loadSiteKeyphrases(
  opts: { excludeTripId?: string; excludePostId?: string } = {},
): Promise<SiteKeyphrase[] | undefined> {
  try {
    const [trips, posts] = await Promise.all([
      query<{ title: string; slug: string | null; keyword: string }>(
        `SELECT COALESCE(NULLIF(title_override, ''), title) AS title, slug, seo_keyword AS keyword
           FROM trips
          WHERE status = 'published' AND COALESCE(seo_keyword, '') <> '' AND id <> $1`,
        [opts.excludeTripId ?? ""],
      ),
      query<{ title: string; slug: string }>(
        `SELECT title, slug FROM blog_posts
          WHERE status = 'published' AND COALESCE(title, '') <> '' AND id::text <> $1`,
        [opts.excludePostId ?? ""],
      ),
    ])
    return [
      ...trips.map((t) => ({ kind: "trip" as const, phrase: t.keyword, label: t.title, href: t.slug ? `/trip/${t.slug}` : undefined })),
      ...categories.map((c) => ({ kind: "category" as const, phrase: c.name, label: c.name })),
      ...posts.map((p) => ({ kind: "post" as const, phrase: p.title, label: p.title, href: `/blog/${p.slug}` })),
    ]
  } catch (err) {
    console.error("[seo] failed to load site keyphrases:", err)
    return undefined
  }
}
