import test from "node:test"
import assert from "node:assert/strict"

const mod = await import("../../.test-build/seo/blog-check.js")
const { cleanBlogMarkdown, checkBlogSeo, markdownToPlainText } = mod.default ?? mod

const SITE = [
  { kind: "trip", phrase: "city train luxembourg", label: "City Train in the Old Town", href: "/trip/city-train" },
  { kind: "post", phrase: "Top 5 Castles to Visit in Luxembourg", label: "Top 5 Castles to Visit in Luxembourg" },
]

const words = (n) => Array.from({ length: n }, (_, i) => `word${i}`).join(" ")

test("cleanBlogMarkdown demotes H1 and unbolds the keyphrase only", () => {
  const md = "# Old town with kids\n\nThe **old town with kids** guide. **Opening hours** matter.\n\n## Section"
  const { markdown, fixes } = cleanBlogMarkdown(md, "old town with kids")
  assert.ok(markdown.startsWith("## Old town with kids"))
  assert.ok(!markdown.includes("**old town with kids**"))
  assert.ok(markdown.includes("**Opening hours**"))
  assert.equal(fixes.length, 2)
})

test("a post titled after a trip keyword competes with that trip", () => {
  const r = checkBlogSeo({
    title: "City Train Luxembourg in the Old Town",
    markdown: `Ride the city train. ${words(700)}`,
    focusKeyphrase: "old town luxembourg",
    site: SITE,
  })
  assert.equal(r.competing.length, 1)
  assert.equal(r.competing[0].kind, "trip")
  assert.ok(r.issues.some((i) => i.id === "competing-page" && /link to the trip/.test(i.message)))
})

test("a duplicate post topic is flagged", () => {
  const r = checkBlogSeo({
    title: "Top 5 castles to visit in Luxembourg",
    markdown: words(700),
    focusKeyphrase: "luxembourg castles",
    site: SITE,
  })
  assert.ok(r.competing.some((s) => s.kind === "post"))
})

test("a different angle passes the competing check", () => {
  const body = `Exploring the old town with kids is easy on foot. ${words(700)}`
  const r = checkBlogSeo({
    title: "Exploring Luxembourg Old Town with Kids",
    markdown: body,
    focusKeyphrase: "luxembourg old town with kids",
    site: SITE,
  })
  assert.equal(r.competing.length, 0)
})

test("keyword stuffing and repeated bold phrases are reported", () => {
  const stuffed = Array.from({ length: 30 }, () => "Visit the **luxembourg christmas market**.").join("\n")
  const r = checkBlogSeo({
    title: "Luxembourg Christmas Market Guide",
    markdown: stuffed,
    focusKeyphrase: "luxembourg christmas market",
    site: [],
  })
  const ids = r.issues.map((i) => i.id)
  assert.ok(ids.includes("keyword-stuffing"))
  assert.ok(ids.includes("bold-repeated"))
  assert.ok(ids.includes("content-length"))
})

test("markdownToPlainText drops syntax but keeps link text", () => {
  assert.equal(markdownToPlainText("## Head\n- **Bold** [City Train](/trip/x)"), "Head\nBold City Train")
})

test("filler words in a blog title are reported", () => {
  const r = checkBlogSeo({ title: "Discover the Best Castles in Luxembourg (2026)", markdown: words(700), focusKeyphrase: "castles luxembourg", site: [] })
  const issue = r.issues.find((i) => i.id === "title-no-filler")
  assert.ok(issue)
  assert.match(issue.message, /best/)
  assert.match(issue.message, /2026/)
})
