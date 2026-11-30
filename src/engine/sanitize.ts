import { defaultRegistry, type Registry } from "./rules.ts";
import { scanText } from "./scan.ts";
import { classOf } from "./text.ts";
import { type Finding, type ScanContext, type Severity, sevRank } from "./types.ts";

/** Invisible classes that are always stripped from redacted output. */
const STRIP = new Set(["tag", "vs-supplement", "bidi-embed", "invisible-math", "other-format", "hangul-filler"]);

/**
 * Remove what the findings point at: invisible runs are deleted, other
 * flagged spans are replaced by a marker. Tag characters, bidi overrides and
 * similar are stripped everywhere.
 */
export function redact(raw: string, findings: readonly Finding[], min: Severity, reg: Registry = defaultRegistry()): string {
  const spans = findings
    .filter((f) => sevRank(f.severity) >= sevRank(min))
    .map((f) => ({ start: f.start, end: f.end, unicode: f.category === "unicode", rule: f.rule }))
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

/** Scan and redact every string inside a JSON-like value, keeping its shape. */
export function redactValue(value: unknown, context: ScanContext, min: Severity, path?: string, depth = 0): unknown {
  if (typeof value === "string") {
    if (value.length < 4) return value;
    const { findings } = scanText(value, { context, path });
    return findings.some((f) => sevRank(f.severity) >= sevRank(min)) ? redact(value, findings, min) : value;
  }
  if (depth > 12 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v) => redactValue(v, context, min, path, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) out[k] = SKIP_KEYS.has(k) ? v : redactValue(v, context, min, path, depth + 1);
  return out;
}

/** Keys whose values are binary payloads or metadata, never text the model reads as prose. */
export const SKIP_KEYS = new Set(["base64", "inlineData", "image", "isImage", "mimeType", "media_type", "mime", "blob", "bytes", "durationMs", "duration_ms"]);
