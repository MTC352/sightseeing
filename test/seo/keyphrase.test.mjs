import test from "node:test"
import assert from "node:assert/strict"

const mod = await import("../../.test-build/seo/keyphrase.js")
const {
  stem, keyphraseKey, keyphraseInText, keyphraseInSlug, countKeyphrase, keyphraseNearStart,
} = mod.default ?? mod

test("stem folds plural, -ing, -ed and final -e consistently", () => {
  assert.equal(stem("tours"), stem("tour"))
  assert.equal(stem("touring"), stem("tour"))
  assert.equal(stem("castles"), stem("castle"))
  assert.equal(stem("cities"), stem("city"))
  assert.equal(stem("buses"), stem("bus"))
  assert.equal(stem("guided"), stem("guide"))
  assert.equal(stem("shopping"), stem("shop"))
  assert.equal(stem("express"), "express")
})

test("keyphraseKey ignores order, plurals and small words", () => {
  assert.equal(keyphraseKey("Luxembourg City Bus Tour"), keyphraseKey("bus tours of the city of luxembourg"))
  assert.equal(keyphraseKey("hot water bags"), keyphraseKey("water bag hot"))
  assert.notEqual(keyphraseKey("luxembourg city tour"), keyphraseKey("luxembourg city bus tour"))
  assert.equal(keyphraseKey("the of and"), "")
})

test("keyphraseInText matches any word form, any order", () => {
  assert.ok(keyphraseInText("luxembourg city bus tour", "Our bus tours show Luxembourg City in 50 minutes."))
  assert.ok(keyphraseInText("holder for makeup brushes", "A makeup brush holder"))
  assert.ok(!keyphraseInText("luxembourg city bus tour", "A walking tour of Luxembourg City."))
  assert.ok(!keyphraseInText("", "anything"))
})

test("keyphraseInSlug reads hyphenated slugs", () => {
  assert.ok(keyphraseInSlug("city train luxembourg", "city-train-in-the-old-town-of-luxembourg"))
  assert.ok(!keyphraseInSlug("petrusse express", "city-train-in-the-old-town-of-luxembourg"))
})

test("countKeyphrase counts per sentence and catches repetition", () => {
  const natural = "The city bus tour of Luxembourg starts at Place de la Constitution. It takes 50 minutes. Buses run every 30 minutes."
  assert.equal(countKeyphrase("luxembourg city bus tour", natural), 1)

  const stuffed = "Luxembourg city bus tour. Book our luxembourg city bus tour. This luxembourg city bus tour is great. The luxembourg city bus tour, the luxembourg city bus tour."
  assert.equal(countKeyphrase("luxembourg city bus tour", stuffed), 5)
})

test("keyphraseNearStart wants every keyphrase word in the first half", () => {
  assert.ok(keyphraseNearStart("luxembourg city bus tour", "Luxembourg City Bus Tour: 50-Minute Hop-On Loop with Audio Guide"))
  assert.ok(keyphraseNearStart("luxembourg city bus tour", "Bus tour of Luxembourg City with audio guide in 8 languages"))
  assert.ok(!keyphraseNearStart("luxembourg city bus tour", "Audio guide in 8 languages and stops for a Luxembourg city bus tour"))
})
