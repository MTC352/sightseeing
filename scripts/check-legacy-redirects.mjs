#!/usr/bin/env node
/**
 * Dry-run every Search Console URL (docs/seo/gsc-urls-2026-10.tsv) against a
 * running site and check that it ends on the right page in ONE hop:
 *
 *   - old WordPress files / cron URLs → 410, no redirect
 *   - everything else     → 200, directly or after a single 301/308
 *   - every 200 page      → exactly one canonical tag, pointing at itself
 *                           (no query string, no trailing slash). A /fr or
 *                           /de page whose canonical is its English version
 *                           is a warning (hreflang, task T2.3), not a failure.
 *
 * Usage:
 *   node scripts/check-legacy-redirects.mjs [baseUrl] [--all]
 *
 * baseUrl defaults to http://127.0.0.1:5000 (the app origin on the server —
 * the public domain is behind Cloudflare, which challenges scripted requests).
 * --all prints every row, not only failures. Exits 1 when any row fails.
 */
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import path from "node:path"

const args = process.argv.slice(2)
const showAll = args.includes("--all")
const base = new URL(args.find((a) => !a.startsWith("--")) ?? "http://127.0.0.1:5000")
const here = path.dirname(fileURLToPath(import.meta.url))
const tsv = readFileSync(path.join(here, "../docs/seo/gsc-urls-2026-10.tsv"), "utf8")

const rows = tsv
  .split("\n")
  .filter((l) => l && !l.startsWith("#"))
  .map((l) => {
    const [category, clicks, impressions, p] = l.split("\t")
    return { category, clicks: +clicks, impressions: +impressions, path: p.split("#")[0] }
  })

// Retired paths (lib/seo/legacy-redirects.ts 410 rules), in any category.
const GONE = /^\/(?:fr\/|de\/)?(?:wp-content|import-normal-regiondo-offers-cron)(?:\/|$)/i
const stripLocale = (p) => p.replace(/^\/(?:fr|de)(?=\/|$)/, "") || "/"

const MAX_HOPS = 5
const CONCURRENCY = 6

async function check(row) {
  let url = new URL(row.path, base)
  const hops = []
  let res
  for (let i = 0; i <= MAX_HOPS; i++) {
    res = await fetch(url, { redirect: "manual", headers: { "user-agent": "sightseeing-redirect-check" } })
    const loc = res.headers.get("location")
    if (res.status < 300 || res.status >= 400 || !loc) break
    hops.push(res.status)
    const next = new URL(loc, url)
    url = new URL(next.pathname + next.search, base) // stay on the origin under test
  }
  const final = `${url.pathname}${url.search}`
  const problems = []
  const warnings = []

  if (row.category === "old-file" || GONE.test(row.path)) {
    if (res.status !== 410 || hops.length) problems.push(`expected 410, got ${hops.join("→") || ""}${hops.length ? "→" : ""}${res.status}`)
  } else {
    if (res.status !== 200) problems.push(`final status ${res.status}`)
    if (hops.length > 1) problems.push(`${hops.length} hops (${hops.join("→")})`)
    if (res.status === 200) {
      const html = await res.text()
      const canon = [...html.matchAll(/<link rel="canonical" href="([^"]+)"/g)].map((m) => m[1])
      if (canon.length !== 1) problems.push(`${canon.length} canonical tags`)
      else {
        const c = new URL(canon[0])
        const want = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : "/"
        const got = c.pathname.length > 1 ? c.pathname : "/"
        if (c.search) problems.push(`canonical has a query: ${c.pathname}${c.search}`)
        else if (got === want) {
          // self canonical
        } else if (stripLocale(got) === stripLocale(want)) warnings.push(`canonical is the English page ${got}`)
        else problems.push(`canonical ${got} ≠ ${want}`)
      }
    } else {
      await res.body?.cancel()
    }
  }
  return { ...row, status: res.status, hops, final, problems, warnings }
}

const results = []
let next = 0
await Promise.all(
  Array.from({ length: CONCURRENCY }, async () => {
    while (next < rows.length) {
      const row = rows[next++]
      try {
        results.push(await check(row))
      } catch (err) {
        results.push({ ...row, status: 0, hops: [], final: "", problems: [`request failed: ${err.message}`], warnings: [] })
      }
    }
  }),
)

results.sort((a, b) => b.impressions - a.impressions)
const failed = results.filter((r) => r.problems.length)
for (const r of showAll ? results : results.filter((x) => x.problems.length || x.warnings.length)) {
  const verdict = r.problems.length ? `FAIL ${r.problems.join("; ")}` : r.warnings.length ? `WARN ${r.warnings.join("; ")}` : "ok"
  const via = r.hops.length ? ` → ${r.final}` : ""
  console.log(`${verdict.padEnd(6)}  [${r.category}] ${r.path}${via}  (${r.status})`)
}

const byCat = {}
for (const r of results) {
  byCat[r.category] ??= { ok: 0, fail: 0, impressions: 0 }
  byCat[r.category][r.problems.length ? "fail" : "ok"]++
  byCat[r.category].impressions += r.impressions
}
const warned = results.filter((r) => !r.problems.length && r.warnings.length).length
console.log(`\n${base.origin}: ${results.length - failed.length}/${results.length} ok (${warned} with warnings)`)
for (const [cat, c] of Object.entries(byCat)) {
  console.log(`  ${cat.padEnd(15)} ${String(c.ok).padStart(3)} ok  ${String(c.fail).padStart(3)} fail  (${c.impressions} impr.)`)
}
process.exit(failed.length ? 1 : 0)
