import { describe, expect, test } from "bun:test";
import { expandDsl } from "../src/engine/dsl.ts";
import { buildRegistry, defaultRegistry, RuleError } from "../src/engine/rules.ts";
import { scanText } from "../src/engine/scan.ts";

const reg = defaultRegistry();

describe("rule packs", () => {
  test("load and compile", () => {
    expect(reg.rules.length).toBeGreaterThan(30);
    const ids = reg.rules.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("every reported rule has a description and at least one positive test", () => {
    for (const r of reg.rules) {
      if (!r.report || r.detector === "file") continue; // file rules are covered by cli.test.ts
      expect(r.description.length, r.id).toBeGreaterThan(20);
      expect(r.tests?.match?.length ?? 0, `${r.id} has no tests.match`).toBeGreaterThan(0);
    }
  });

  test("bad packs are rejected with a clear error", () => {
    expect(() => buildRegistry([{ pack: "x", rules: [{ id: "Bad Id", category: "unicode", severity: "high", title: "t" }] }])).toThrow(RuleError);
    expect(() => buildRegistry([{ pack: "x", rules: [{ id: "bad-re", category: "instructions", severity: "high", title: "t", patterns: ["("] }] }])).toThrow(/invalid regex/);
    expect(() => buildRegistry([{ pack: "x", rules: [{ id: "c", detector: "combo", category: "instructions", severity: "high", title: "t", all: ["nope", "agent-target"] }] }])).toThrow(/unknown rule/);
  });

  test("a later pack can override a built-in rule", () => {
    const r2 = buildRegistry([{ pack: "mine", rules: [{ id: "bidi-mark", detector: "unicode", category: "unicode", severity: "high", title: "Bidi mark", classes: ["bidi-mark"], allow: ["rtl-text"], tests: { match: ["a{{U+200F}}b"] } }] }]);
    expect(r2.byId.get("bidi-mark")!.severity).toBe("high");
    expect(r2.rules.length).toBe(reg.rules.length);
  });
});

describe("rule self-tests from the YAML files", () => {
  for (const rule of reg.rules) {
    const t = rule.tests;
    if (!t) continue;
    const context = t.context ?? (rule.contexts.includes("runtime") ? "runtime" : "review");
    for (const [i, sample] of (t.match ?? []).entries()) {
      test(`${rule.id} matches #${i + 1}`, () => {
        const { findings } = scanText(expandDsl(sample), { context, path: t.path });
        const ids = findings.map((f) => f.rule);
        expect(ids, JSON.stringify(findings.map((f) => [f.rule, f.message]))).toContain(rule.id);
      });
    }
    for (const [i, sample] of (t.nomatch ?? []).entries()) {
      test(`${rule.id} does not match #${i + 1}`, () => {
        const { findings } = scanText(expandDsl(sample), { context, path: t.path });
        expect(findings.map((f) => f.rule)).not.toContain(rule.id);
      });
    }
  }
});
