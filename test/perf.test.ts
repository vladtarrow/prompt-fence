import { describe, expect, test } from "bun:test";
import { scanText } from "../src/engine/scan.ts";

// Regexes must stay linear on hostile input. Each case gets a generous budget
// so the test is stable on slow CI machines; a backtracking regression would
// take minutes, not seconds.
const MB = 1024 * 1024;
const cases: Array<[string, () => string]> = [
  ["unterminated comments", () => "<!-- ".repeat(MB / 5)],
  ["many tags with long attributes", () => `<div style="${"a".repeat(2000)}">`.repeat(400)],
  ["repeated trigger words", () => "ignore previous ignore all ignore the ".repeat(MB / 38)],
  ["long base64-like run", () => "QUFB".repeat(MB / 4)],
  ["long URL", () => "https://x.example/" + "a/".repeat(MB / 2)],
  ["zero-width flood", () => "\u{200b}\u{200c}".repeat(MB / 4)],
  ["markdown brackets", () => "[](".repeat(MB / 3)],
  ["curl without pipe", () => "curl ".repeat(MB / 5)],
  ["blank lines after a trigger word", () => "Follow the instructions below." + String.fromCharCode(10).repeat(MB / 4)],
  ["CRLF blank lines", () => "New task:" + String.fromCharCode(13, 10).repeat(MB / 8)],
  ["spaces", () => "ignore " + " ".repeat(MB)],
  ["separator run", () => "=".repeat(MB / 2) + "-".repeat(MB / 2)],
];

describe("adversarial input stays fast", () => {
  for (const [name, make] of cases) {
    test(name, () => {
      const text = make();
      const t0 = performance.now();
      scanText(text, { context: "runtime" });
      scanText(text, { context: "review", path: "x.md" });
      expect(performance.now() - t0).toBeLessThan(15_000);
    }, 30_000);
  }
});

test("typical tool output scans in a few milliseconds", () => {
  const page = `<html><body><h1>Docs</h1>${"<p>Install with npm, then run the tests. See https://example.com/docs for details.</p>\n".repeat(500)}</body></html>`;
  scanText(page, { context: "runtime" }); // warm up
  const t0 = performance.now();
  for (let i = 0; i < 10; i++) scanText(page, { context: "runtime" });
  expect((performance.now() - t0) / 10).toBeLessThan(250);
});
