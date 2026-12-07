import { test } from "node:test";
import assert from "node:assert/strict";
import { QUOTES, quoteOfDay, quoteCredit } from "./stoicQuotes";

function day(offset: number) {
  return new Date(Date.UTC(2026, 11, 7) + offset * 86_400_000).toISOString().slice(0, 10);
}

test("the same day always gives the same quote", () => {
  assert.deepEqual(quoteOfDay("2026-12-07"), quoteOfDay("2026-12-07"));
});

test("every quote is used once before any repeats (any run of QUOTES.length days inside one cycle)", () => {
  // find a cycle start: day number divisible by the list length
  const n = QUOTES.length;
  let start = 0;
  while (Math.floor((Date.UTC(2026, 11, 7) / 86_400_000) + start) % n !== 0) start++;
  const seen = new Set<string>();
  for (let i = 0; i < n; i++) seen.add(quoteOfDay(day(start + i)).quote);
  assert.equal(seen.size, n);
});

test("never the same quote two days running, over ten years", () => {
  let prev = quoteOfDay(day(-1)).quote;
  for (let i = 0; i < 3653; i++) {
    const q = quoteOfDay(day(i)).quote;
    assert.notEqual(q, prev, `repeat on ${day(i)}`);
    prev = q;
  }
});

test("the list covers the nine people Ilies named, with clean text", () => {
  const authors = new Set(QUOTES.map((q) => q.author));
  for (const a of ["Seneca", "Marcus Aurelius", "René Descartes", "Socrates", "Plato", "Alexander the Great", "Bob Proctor", "Epictetus", "Zeno of Citium"]) {
    assert.ok(authors.has(a), a);
  }
  for (const q of QUOTES) {
    assert.ok(q.quote.length > 5 && q.quote.length <= 160, q.quote);
    assert.ok(!/[$"]/.test(q.quote), q.quote);
  }
  assert.equal(new Set(QUOTES.map((q) => q.quote)).size, QUOTES.length);
});

test("the credit line", () => {
  assert.equal(quoteCredit({ quote: "x", author: "Plato", source: "Republic, 377a" }), "— Plato · Republic, 377a");
  assert.equal(quoteCredit({ quote: "x", author: "Bob Proctor" }), "— Bob Proctor");
});
