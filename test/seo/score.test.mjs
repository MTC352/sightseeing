import test from "node:test"
import assert from "node:assert/strict"

const mod = await import("../../.test-build/seo/score.js")
const {
  computeSeoSections, scoreInputFromFields, findKeyphraseConflicts, ensureTitleChecks, ensureBody,
  ensureHighlights, liveSeoFieldsFromTrip, titleFillers, keyphraseStats,
} = mod.default ?? mod

const checks = (input) =>
  Object.fromEntries(computeSeoSections(input).flatMap((s) => s.checks).map((c) => [c.id, c]))

const GOOD_BODY = `
<p>Our Luxembourg city bus tour takes you past the Grand Ducal Palace and the Adolphe Bridge in 50 minutes.</p>
<h3>Route of the Luxembourg City bus tour</h3>
<p>The loop starts at Place de la Constitution and passes the Kirchberg plateau, the Philharmonie and the old town.</p>
<h3>Audio guide in eight languages</h3>
<p>Headphones are provided. Commentary is available in English, French, German, Dutch, Spanish, Italian, Portuguese and Luxembourgish.</p>
<h3>Practical information</h3>
<p>Buses leave every 30 minutes from 10:00. Tickets are valid for 24 hours, so you can hop off and back on. See the <a href="https://www.visitluxembourg.com">official tourism site</a> or our <a href="/explore/">other tours</a>.</p>`

const base = {
  focusKeyword: "luxembourg city bus tour",
  seoTitle: "Luxembourg City Bus Tour: 50-Minute Loop with Audio Guide",
  metaDescription: "Luxembourg city bus tour with audio guide in 8 languages. Departures every 30 minutes from Place de la Constitution. Book online today.",
  bodyHtml: GOOD_BODY,
  permalink: "luxembourg-city-bus-tour",
  image: "https://example.com/bus.jpg",
  highlights: ["50-minute loop", "Audio guide in 8 languages", "Departures every 30 minutes"],
}

test("old RankMath title rules are gone", () => {
  const ids = computeSeoSections(base).flatMap((s) => s.checks).map((c) => c.id)
  for (const removed of ["title-power-word", "title-sentiment", "title-number"]) {
    assert.ok(!ids.includes(removed), `${removed} should be removed`)
  }
})

test("keyword in any word form satisfies title/meta/intro checks", () => {
  const c = checks({ ...base, seoTitle: "Bus Tour of Luxembourg City: 50-Minute Audio-Guided Loop" })
  assert.ok(c["kw-in-title"].pass)
  assert.ok(c["kw-at-title-start"].pass)
  assert.ok(c["kw-in-intro"].pass)
  assert.ok(c["kw-in-url"].pass)
})

test("keyword stuffing fails the density check", () => {
  const stuffed = "<p>" + Array.from({ length: 12 }, () => "Book the luxembourg city bus tour today.").join(" ") + "</p>"
  const c = checks({ ...base, bodyHtml: stuffed })
  assert.equal(c["keyword-density"].pass, false)
  assert.match(c["keyword-density"].message, /stuffing/)
})

test("bolded keyword, body H1 and keyword-anchored links fail", () => {
  const body = GOOD_BODY + '<h1>Extra</h1><p>Try the <strong>luxembourg city bus tour</strong>. <a href="/trip/x">Luxembourg city bus tour</a></p>'
  const c = checks({ ...base, bodyHtml: body })
  assert.equal(c["kw-not-bolded"].pass, false)
  assert.equal(c["single-h1"].pass, false)
  assert.equal(c["competing-links"].pass, false)
})

test("filler words and years in the title fail", () => {
  const c = checks({ ...base, seoTitle: "Ultimate Luxembourg City Bus Tour — Unforgettable (2024)" })
  assert.equal(c["title-no-filler"].pass, false)
  assert.deepEqual(titleFillers("Ultimate Luxembourg City Bus Tour — Unforgettable (2024)").sort(), ["2024", "ultimate", "unforgettable"])
})

test("subheading share must be 30–75%", () => {
  const all = '<h3>Luxembourg city bus tour route</h3><p>a</p><h3>Bus tour of Luxembourg City times</h3><p>b</p>'
  assert.equal(checks({ ...base, bodyHtml: all })["kw-in-headings"].pass, false)
  assert.ok(checks(base)["kw-in-headings"].pass)
})

test("content-length threshold is 300 words for trips", () => {
  assert.match(checks({ ...base, bodyHtml: "<p>short</p>" })["content-length"].message, /300/)
})

test("previously-used keyphrase: trips by stem key, posts by title containment", () => {
  const site = [
    { kind: "trip", phrase: "bus tour luxembourg city", label: "Other bus tour" },
    { kind: "post", phrase: "City Train Luxembourg in the Old Town", label: "City Train Luxembourg in the Old Town" },
    { kind: "category", phrase: "Culture", label: "Culture" },
  ]
  assert.equal(findKeyphraseConflicts("luxembourg city bus tour", site).length, 1)
  assert.equal(findKeyphraseConflicts("city train luxembourg", site)[0].kind, "post")
  assert.equal(findKeyphraseConflicts("culture", site)[0].kind, "category")
  // One-word keyphrases never "compete" with a post title.
  assert.equal(findKeyphraseConflicts("luxembourg", site).length, 0)

  const c = checks({ ...base, siteKeyphrases: site })
  assert.equal(c["kw-previously-used"].pass, false)
  assert.match(c["kw-previously-used"].message, /Other bus tour/)
  // Left out (not guessed) when the site list isn't loaded.
  assert.equal(checks(base)["kw-previously-used"], undefined)
})

test("scoring uses the live slug, not the legacy seoSlug", () => {
  const fields = {
    seoKeyword: "luxembourg city bus tour", seoTitle: base.seoTitle, seoMetaDescription: base.metaDescription,
    seoBody: GOOD_BODY, seoHighlights: base.highlights, seoSlug: "some-other-draft-slug",
  }
  const input = scoreInputFromFields(fields, base.image, { liveSlug: "luxembourg-city-bus-tour" })
  assert.equal(input.permalink, "luxembourg-city-bus-tour")
  // `permalink` on a trip is a booking URL — never used as the slug.
  const live = liveSeoFieldsFromTrip({ id: "tcms_2", slug: "luxembourg-city-tour", permalink: "https://live.tourcms.com/x" })
  assert.equal(live.seoSlug, "luxembourg-city-tour")
})

test("ensureTitleChecks removes filler and never adds words", () => {
  assert.equal(
    ensureTitleChecks("Ultimate Luxembourg City Bus Tour — Unforgettable (2026)", "luxembourg city bus tour"),
    "Luxembourg City Bus Tour",
  )
  assert.equal(
    ensureTitleChecks("Audio-guided loop past the palace", "luxembourg city bus tour"),
    "Luxembourg city bus tour: Audio-guided loop past the palace",
  )
  const clean = "Luxembourg City Bus Tour: 50-Minute Loop"
  assert.equal(ensureTitleChecks(clean, "luxembourg city bus tour"), clean)
})

test("ensureBody never pads or repeats the keyword", () => {
  const out = ensureBody("<h1>Title</h1><p>Short text with <strong>luxembourg city bus tour</strong>.</p>", "luxembourg city bus tour")
  assert.ok(!/<h1/i.test(out))
  assert.ok(!/<strong>/i.test(out))
  assert.equal(keyphraseStats("luxembourg city bus tour", out).count, 1)
  assert.ok(keyphraseStats("luxembourg city bus tour", out).words < 60)
})

test("ensureHighlights never invents highlights", () => {
  assert.deepEqual(ensureHighlights(["  A ", "a", "", "B"]), ["A", "B"])
})
