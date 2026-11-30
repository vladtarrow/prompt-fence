import { defaultRegistry, type Registry } from "./rules.ts";
import { scanText } from "./scan.ts";
import { classOf } from "./text.ts";
import { type Finding, type ScanContext, type Severity, sevRank } from "./types.ts";

/** Invisible classes stripped from a redacted copy (the copy may lose ZWNJ in Persian; it is a safety copy). */
const STRIP = new Set(["tag", "zero-width", "vs-supplement", "bidi-embed", "bidi-isolate", "bidi-mark", "invisible-math", "other-format", "hangul-filler"]);

/** Widen a span to the sentence (or line) around it, so "SYSTEM OVERRIDE: do X." goes as a whole. */
function sentence(raw: string, start: number, end: number): [number, number] {
  let s = start;
  const floor = Math.max(0, start - 400);
  while (s > floor && !/[.!?\n。！？]/.test(raw[s - 1]!)) s--;
  let e = end;
  const ceil = Math.min(raw.length, end + 400);
  while (e < ceil && !/[.!?\n。！？]/.test(raw[e]!)) e++;
  if (e < raw.length && raw[e] !== "\n") e++;
  return [s, e];
}

/**
 * Remove what the findings point at: invisible runs are deleted, the
 * sentence around any other flagged span is replaced by a marker, and
 * invisible or bidi control characters are stripped everywhere.
 */
export function redact(raw: string, findings: readonly Finding[], min: Severity, reg: Registry = defaultRegistry()): string {
  const spans = findings
    .filter((f) => sevRank(f.severity) >= sevRank(min))
    .map((f) => {
      const unicode = f.category === "unicode";
      const [start, end] = unicode ? [f.start, f.end] : sentence(raw, f.start, f.end);
      return { start, end, unicode, rule: f.rule };
    })
    .sort((a, b) => a.start - b.start);
  const merged: typeof spans = [];
  for (const s of spans) {
    const last = merged[merged.length - 1];
    if (last && s.start <= last.end) {
      last.end = Math.max(last.end, s.end);
      last.unicode &&= s.unicode;
      if (!last.rule.split(",").includes(s.rule)) last.rule += "," + s.rule;
    } else merged.push({ ...s });
  }
  let out = "";
  let pos = 0;
  for (const s of merged) {
    out += raw.slice(pos, s.start);
    out += s.unicode ? "" : `[prompt-fence removed ${s.end - s.start} chars: ${s.rule}]`;
    pos = s.end;
  }
  out += raw.slice(pos);
  let clean = "";
  for (let i = 0; i < out.length; i++) {
    const c = out.charCodeAt(i);
    if (c < 0x80) {
      clean += out[i];
      continue;
    }
    const cp = out.codePointAt(i)!;
    const w = cp > 0xffff ? 2 : 1;
    const cls = classOf(cp, reg.unicode.ranges);
    if (!cls || !STRIP.has(cls)) clean += out.slice(i, i + w);
    i += w - 1;
  }
  return clean;
}

/** The file path describes only the file body, not metadata strings around it. */
export const isBodyField = (field: string): boolean => /(?:^|\.)(?:content|output|text|stdout)$/.test(field) || field === "output";

export interface RedactOptions {
  context: ScanContext;
  min: Severity;
  path?: string;
  disabled?: ReadonlySet<string>;
}

/** Scan and redact every string inside a JSON-like value, keeping its shape. Uses the same rules as the analysis. */
export function redactValue(value: unknown, o: RedactOptions, field = "", depth = 0): unknown {
  if (typeof value === "string") {
    if (value.length < 4) return value;
    const { findings } = scanText(value, { context: o.context, path: isBodyField(field || "output") ? o.path : undefined, disabled: o.disabled });
    return findings.some((f) => sevRank(f.severity) >= sevRank(o.min)) ? redact(value, findings, o.min) : value;
  }
  if (depth > 12 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v, i) => redactValue(v, o, `${field}[${i}]`, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) out[k] = SKIP_KEYS.has(k) ? v : redactValue(v, o, field ? `${field}.${k}` : k, depth + 1);
  return out;
}

/** Keys whose values are binary payloads or metadata, never text the model reads as prose. */
export const SKIP_KEYS = new Set(["base64", "inlineData", "image", "isImage", "mimeType", "media_type", "mime", "blob", "bytes", "durationMs", "duration_ms"]);
