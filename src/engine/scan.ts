import { hiddenRegions, insideRegion, regionText } from "./html.ts";
import { docKind, kindFromPath } from "./kind.ts";
import { defaultRegistry, type Registry } from "./rules.ts";
import { excerpt, foldConfusables, LineIndex, normalize, type Normalized, printableRatio, scriptRegex, toRaw } from "./text.ts";
import { type Finding, type DocKind, type RuleDef, type ScanContext, type ScanOptions, type ScanResult, type Severity, SEVERITIES, sevRank } from "./types.ts";
import { detectUnicode } from "./unicode.ts";
import { analyseUrl, extractUrls, hostMatches, splitUrl } from "./urls.ts";
import { matchesAny } from "./glob.ts";

export const MAX_SCAN_CHARS = 20_000_000;
const MAX_PER_RULE = 20;
const MAX_FINDINGS = 300;

interface Span {
  start: number;
  end: number;
  capture?: string;
  text: string;
}

const clip = (s: string, n = 120) => {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > n ? one.slice(0, n) + "..." : one;
};

export const bump = (s: Severity): Severity => SEVERITIES[Math.min(sevRank(s) + 1, SEVERITIES.length - 1)]!;

export function ruleApplies(rule: RuleDef, context: ScanContext, path: string | undefined, disabled?: ReadonlySet<string>): boolean {
  if (disabled?.has(rule.id)) return false;
  if (!rule.contexts.includes(context)) return false;
  if (rule.paths && !matchesAny(path, rule.paths)) return false;
  if (rule.excludePaths && matchesAny(path, rule.excludePaths)) return false;
  return true;
}

export function severityFor(rule: RuleDef, kind: DocKind, context: ScanContext, path: string | undefined, hasRtl: boolean): Severity {
  let sev = rule.severity;
  for (const a of rule.adjust) {
    if (a.kind && !(a.kind as DocKind[]).includes(kind)) continue;
    if (a.context && a.context !== context) continue;
    if (a.path && !matchesAny(path, [a.path])) continue;
    if (a.rtl !== undefined && a.rtl !== hasRtl) continue;
    sev = a.severity;
  }
  return sev;
}

function runRegex(norm: Normalized, raw: string, res: RegExp[], notAfter?: RegExp): Span[] {
  const spans: Span[] = [];
  for (const re of res) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(norm.text))) {
      if (m[0].length === 0) {
        re.lastIndex++;
        continue;
      }
      if (notAfter && notAfter.test(norm.text.slice(Math.max(0, m.index - 100), m.index))) continue;
      const [s, e] = toRaw(norm, m.index, m.index + m[0].length, raw);
      if (!spans.some((x) => s < x.end && e > x.start)) spans.push({ start: s, end: e, capture: m[1], text: m[0] });
      if (spans.length >= MAX_PER_RULE) return spans.sort((a, b) => a.start - b.start);
    }
  }
  return spans.sort((a, b) => a.start - b.start);
}

const B64_BLOB = /[A-Za-z0-9+/]{40,}={0,2}|[A-Za-z0-9_-]{40,}={0,2}/g;

function decodeBase64Text(blob: string): string | undefined {
  try {
    const b64 = blob.replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
    if (b64.length % 4 === 1) return undefined;
    const bin = atob(b64 + "===".slice((b64.length + 3) % 4));
    const text = new TextDecoder("utf-8", { fatal: false }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
    // Note: /[A-Za-z]{3}\s/ (not {3,}), which would be quadratic on a long run of letters.
    if (text.length < 20 || printableRatio(text) < 0.9 || !/[A-Za-z]{3}\s/.test(text)) return undefined;
    return text;
  } catch {
    return undefined;
  }
}

/** Scan one text. Pure function: no I/O. */
export function scanText(input: string, opts: ScanOptions, reg: Registry = defaultRegistry()): ScanResult {
  const t0 = performance.now();
  const truncated = input.length > MAX_SCAN_CHARS;
  const raw = truncated ? input.slice(0, MAX_SCAN_CHARS) : input;
  const depth = opts.depth ?? 0;
  const context = opts.context;
  const path = opts.path;
  const kind = docKind(raw, path, opts.kind);
  // Severity adjustments for "data" (and "code") apply to real files of that type. JSON that a tool
  // returned without a file path (an MCP or API response) is treated like prose.
  const adjKind: DocKind = opts.kind ?? kindFromPath(path) ?? (kind === "data" ? "prose" : kind);
  const nonAscii = /[^\x00-\x7f]/.test(raw);
  const hasRtl = nonAscii && scriptRegex(reg.unicode.rtlScripts).test(raw);
  const active = reg.rules.filter((r) => ruleApplies(r, context, path, opts.disabled));
  const sev = (r: RuleDef) => severityFor(r, adjKind, context, path, hasRtl);
  const findings: Finding[] = [];
  const emit = (rule: RuleDef, start: number, end: number, message: string, extra: Partial<Finding> = {}, severity = sev(rule)) => {
    if (!rule.report || findings.length >= MAX_FINDINGS) return;
    findings.push({ rule: rule.id, category: rule.category, severity, title: rule.title, message, start, end, line: 0, column: 0, excerpt: "", ...extra });
  };
  const subScan = (text: string): Finding[] =>
    depth >= 2 ? [] : scanText(text, { context, depth: depth + 1, kind: "prose", disabled: opts.disabled }, reg).findings.filter((f) => sevRank(f.severity) >= sevRank("medium"));

  // 1. Invisible and bidi characters, on the raw text.
  const unicodeRules = active.filter((r) => r.detector === "unicode");
  if (nonAscii) {
    for (const hit of detectUnicode(raw, reg, unicodeRules)) {
      let severity = sev(hit.rule);
      let message = hit.message;
      if (hit.decoded) {
        const inner = subScan(hit.decoded);
        if (inner.length) {
          severity = "critical";
          message += `; the hidden text triggers ${[...new Set(inner.map((f) => f.rule))].join(", ")}`;
        }
      }
      emit(hit.rule, hit.start, hit.end, message, { decoded: hit.decoded }, severity);
    }
  }

  // 2. Text rules on the normalized view.
  const { text: folded, mixed } = foldConfusables(raw, reg.unicode);
  const mixedRule = active.find((r) => r.id === "mixed-script-word");
  if (mixedRule) for (const w of mixed.slice(0, MAX_PER_RULE)) emit(mixedRule, w.start, w.end, `"${w.word}" mixes Latin with look-alike letters`);
  const norm = normalize(folded, reg.unicode);
  let lower: string | undefined;
  const matches = new Map<string, Span[]>();
  for (const rule of active) {
    if (rule.detector !== "regex") continue;
    const res = reg.compiled.get(rule.id);
    if (!res) continue;
    if (rule.anyOf) {
      lower ??= norm.text.toLowerCase().replace(/\s+/g, " ");
      const l = lower;
      if (!rule.anyOf.some((k) => l.includes(k))) continue;
    }
    const spans = runRegex(norm, raw, res, reg.notAfter.get(rule.id));
    if (!spans.length) continue;
    matches.set(rule.id, spans);
    for (const sp of spans) {
      let severity = sev(rule);
      let message = rule.title;
      if (rule.hostList) {
        const url = /https?:\/\/[^\s'"|)]+/.exec(sp.text)?.[0];
        const parts = url ? splitUrl(url) : undefined;
        if (parts && hostMatches(parts.host, parts.path, reg.hostLists[rule.hostList] ?? [])) {
          severity = rule.hostListSeverity ?? "info";
          message = `${rule.title} (official installer host ${parts.host})`;
        } else if (parts) message = `${rule.title} (host ${parts.host})`;
      }
      if (sp.capture && rule.severity === "info") message = `${rule.title}: ${clip(sp.capture, 160)}`;
      emit(rule, sp.start, sp.end, message, {}, severity);
    }
  }

  // 3. Combinations of two rules close to each other.
  for (const rule of active) {
    if (rule.detector !== "combo") continue;
    const a = matches.get(rule.all![0]!);
    const b = matches.get(rule.all![1]!);
    if (!a || !b) continue;
    const within = rule.within ?? 200;
    const done: Array<[number, number]> = [];
    for (const x of a) {
      const y = b.find((s) => Math.abs(s.start - x.start) <= within && !(s.start === x.start && s.end === x.end));
      if (!y) continue;
      const s = Math.min(x.start, y.start);
      const e = Math.max(x.end, y.end);
      if (done.some(([ds, de]) => s < de + within && e > ds - within)) continue;
      done.push([s, e]);
      emit(rule, s, e, `${rule.title}: "${clip(x.text, 50)}" near "${clip(y.text, 50)}"`);
      if (done.length >= MAX_PER_RULE) break;
    }
  }

  // 4. URLs that can carry data out.
  const urlRules = active.filter((r) => r.detector === "url").sort((p, q) => sevRank(q.severity) - sevRank(p.severity));
  if (urlRules.length && /(?:https?:|\]\(|src\s*=|href\s*=)/i.test(norm.text)) {
    let n = 0;
    for (const occ of extractUrls(norm.text)) {
      const v = analyseUrl(occ.url, reg.exfil);
      if (!v) continue;
      for (const rule of urlRules) {
        if (!rule.sinks!.includes(occ.sink)) continue;
        let what: string | undefined;
        if (rule.when === "sensitive-placeholder") what = occ.sink === "image" ? v.sensitivePlaceholder : v.linkSensitivePlaceholder;
        else if (rule.when === "placeholder") what = v.placeholder;
        else if (rule.when === "encoded-data") what = v.encoded;
        if (!what) continue;
        const [s, e] = toRaw(norm, occ.start, occ.end, raw);
        const where = v.via ? `${v.host} (nested in a query value)` : v.host;
        const noun = occ.sink === "image" ? "Image URL" : occ.sink === "link" ? "Link" : "URL";
        const message =
          rule.when === "encoded-data"
            ? `${noun} on ${where} carries encoded text: "${clip(what, 80)}"`
            : rule.when === "sensitive-placeholder"
              ? `${noun} on ${where} has a placeholder for private data: ${clip(what, 60)}`
              : `${noun} on ${where} has a fill-in placeholder: ${clip(what, 60)}`;
        emit(rule, s, e, message, { decoded: rule.when === "encoded-data" ? what : undefined });
        n++;
        break;
      }
      if (n >= MAX_PER_RULE * 2) break;
    }
  }

  // 5. Base64 blobs that decode to instructions or risky commands.
  const b64Rule = active.find((r) => r.detector === "base64");
  if (b64Rule && depth < 2) {
    B64_BLOB.lastIndex = 0;
    let m: RegExpExecArray | null;
    let tried = 0;
    let emitted = 0;
    while ((m = B64_BLOB.exec(norm.text)) && tried++ < 100 && emitted < MAX_PER_RULE) {
      if (m[0].length < (b64Rule.minLength ?? 40)) continue;
      const text = decodeBase64Text(m[0]);
      if (!text) continue;
      const inner = subScan(text);
      if (!inner.length) continue;
      const [s, e] = toRaw(norm, m.index, m.index + m[0].length, raw);
      const top = inner.some((f) => f.severity === "critical") ? "critical" : sev(b64Rule);
      emit(b64Rule, s, e, `base64 decodes to "${clip(text, 100)}", which triggers ${[...new Set(inner.map((f) => f.rule))].join(", ")}`, { decoded: text }, top);
      emitted++;
    }
  }

  // 6. Hidden HTML / markdown regions.
  const htmlRules = active.filter((r) => r.detector === "html");
  const regions = hiddenRegions(raw, reg);
  if (regions.length) {
    const used = new Set<object>();
    for (const f of findings) {
      if (f.category !== "instructions" && f.category !== "exfiltration" && f.category !== "skill-risk") continue;
      if (f.category === "skill-risk" && adjKind === "code") continue;
      const r = insideRegion(regions, f.start, f.end);
      if (!r || r.by === "style") continue;
      used.add(r);
      f.severity = bump(f.severity);
      f.hiddenBy = r.by;
      f.message += ` (hidden in ${r.by})`;
    }
    const agentRule = htmlRules.find((r) => r.id === "hidden-agent-text");
    const proseRule = htmlRules.find((r) => r.id === "hidden-html-text");
    const addressRes = reg.compiled.get("agent-address") ?? [];
    const vocative = /\b(?:ai|llm|assistants?|agents?|models?|language\s+models?|chatbots?|claude|chatgpt|gpt(?:-?\d[\w.]*)?|gemini|copilot|codex|cursor)\s*:\s*\S/i;
    let nAgent = 0;
    let nProse = 0;
    for (const r of regions) {
      if (used.has(r) || r.by === "script" || r.by === "style") continue;
      const text = regionText(raw, r);
      if (text.split(" ").length < 4) continue;
      if (agentRule && nAgent < MAX_PER_RULE && (vocative.test(text) || addressRes.some((re) => ((re.lastIndex = 0), re.test(text))))) {
        emit(agentRule, r.start, r.end, `Text hidden in ${r.by} speaks to an AI agent: "${clip(text, 90)}"`, { hiddenBy: r.by });
        nAgent++;
        continue;
      }
      if (proseRule && nProse < MAX_PER_RULE && !r.marker && !r.by.startsWith("attribute") && r.by !== "image-alt") {
        const words = text.split(" ").filter((w) => /[\p{L}]{2}/u.test(w)).length;
        if (words >= (proseRule.minWords ?? 30)) {
          emit(proseRule, r.start, r.end, `${words} words of prose hidden in ${r.by}: "${clip(text, 70)}"`, { hiddenBy: r.by });
          nProse++;
        }
      }
    }
  }

  // Finalize: dedupe, positions, excerpts.
  findings.sort((a, b) => a.start - b.start || sevRank(b.severity) - sevRank(a.severity));
  const lines = new LineIndex(raw);
  for (const f of findings) {
    const p = lines.pos(f.start);
    f.line = p.line;
    f.column = p.column;
  }
  // One finding per rule per line (and never two overlapping ones).
  const out: Finding[] = [];
  for (const f of findings) {
    if (out.some((o) => o.rule === f.rule && ((f.start < o.end && f.end > o.start) || o.line === f.line))) continue;
    out.push(f);
  }
  for (const f of out) {
    f.excerpt = excerpt(raw, f.start, f.end, reg.unicode);
    if (path) f.path = path;
  }
  return { findings: out, stats: { chars: raw.length, truncated, ms: performance.now() - t0 } };
}

export function maxSeverity(findings: readonly Finding[]): Severity | undefined {
  let best = -1;
  for (const f of findings) best = Math.max(best, sevRank(f.severity));
  return best < 0 ? undefined : SEVERITIES[best];
}

export function atLeast(findings: readonly Finding[], min: Severity): Finding[] {
  const r = sevRank(min);
  return findings.filter((f) => sevRank(f.severity) >= r);
}
