import test from "node:test"
import assert from "node:assert/strict"

const mod = await import("../../.test-build/seo/legacy-redirects.js")
const { LEGACY_REDIRECTS, matchLegacyRedirect, normalizeLegacyPath } = mod.default ?? mod

test("matching ignores case and trailing slashes", () => {
  assert.equal(normalizeLegacyPath("/Trip/Luxembourg-City-Bus-Tour-2024//"), "/trip/luxembourg-city-bus-tour-2024")
  assert.equal(normalizeLegacyPath("/"), "/")
  assert.equal(matchLegacyRedirect("/trip/luxembourg-city-bus-tour-2024/").to, "/trip/luxembourg-city-bus-tour")
  assert.equal(matchLegacyRedirect("/LUGA/").to, "/experiences/tours")
})

test("live pages and unknown paths don't match", () => {
  assert.equal(matchLegacyRedirect("/trip/luxembourg-city-bus-tour"), null)
  assert.equal(matchLegacyRedirect("/help"), null)
  assert.equal(matchLegacyRedirect("/"), null)
  // Prefix rules match whole segments only.
  assert.equal(matchLegacyRedirect("/jobs-board"), null)
  assert.equal(matchLegacyRedirect("/wp-contents"), null)
})

test("prefix rules: old media is gone, old job posts go to careers", () => {
  assert.equal(matchLegacyRedirect("/wp-content/uploads/2024/09/Bus-parking-Luxembourg-Sightseeing.lu_.pdf").status, 410)
  assert.equal(matchLegacyRedirect("/wp-content/uploads/2023/01/x-cropped600-400.jpg").status, 410)
  assert.equal(matchLegacyRedirect("/import-normal-regiondo-offers-cron/").status, 410)
  assert.equal(matchLegacyRedirect("/job/chauffeur-de-bus-cdd-28-avril-au-31-octobre-2025-luxembourg-sud/").to, "/careers")
  assert.equal(matchLegacyRedirect("/job").to, "/careers")
})

test("no redirect chains, duplicates or malformed targets", () => {
  const seen = new Set()
  for (const r of LEGACY_REDIRECTS) {
    const from = normalizeLegacyPath(r.from)
    assert.equal(from, r.from, `${r.from} must be written normalized`)
    assert.ok(!seen.has(from), `duplicate source ${r.from}`)
    seen.add(from)
    if (r.status === 410) continue
    assert.match(r.to, /^\/[a-z0-9/-]*[a-z0-9]$/, `${r.to} must be a slash-less path`)
    assert.equal(matchLegacyRedirect(r.to), null, `${r.from} → ${r.to} → … is a chain`)
  }
})

test("rows already handled in Admin → Trip/Blog redirects are not repeated", () => {
  for (const p of [
    "/trip/luxembourg-city-bus-tour-50-min",
    "/trip/best-guided-walking-tour-in-luxembourg-city",
    "/city-train-luxembourg-in-the-old-town",
    "/nature-and-castles-of-luxembourg-8-hour-day-tour",
    "/famous-cathedral-notre-dame-self-guided-audio-tour",
  ]) {
    assert.equal(matchLegacyRedirect(p), null, p)
  }
})
