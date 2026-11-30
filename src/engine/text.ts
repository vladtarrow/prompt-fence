import type { UnicodeConfig } from "./rules.ts";

/** Binary search for the class of a code point. */
export function classOf(cp: number, ranges: ReadonlyArray<[number, number, string]>): string | undefined {
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const r = ranges[mid]!;
    if (cp < r[0]) hi = mid - 1;
    else if (cp > r[1]) lo = mid + 1;
    else return r[2];
  }
  return undefined;
}

const scriptCache = new Map<string, RegExp>();
export function scriptRegex(scripts: readonly string[], global = false): RegExp {
  const key = scripts.join(",") + (global ? "/g" : "");
  let re = scriptCache.get(key);
  if (!re) {
    re = new RegExp(scripts.map((s) => `\\p{Script=${s}}`).join("|"), global ? "gu" : "u");
    scriptCache.set(key, re);
  }
  return re;
}

export const isAsciiOnly = (s: string): boolean => !/[^\x00-\x7f]/.test(s);

/** Ranges whose characters have compatibility forms worth folding with NFKC. */
function needsNfkc(cp: number): boolean {
  return (
    (cp >= 0xff00 && cp <= 0xffef) || // fullwidth and halfwidth forms
    (cp >= 0x1d400 && cp <= 0x1d7ff) || // mathematical alphanumerics
    (cp >= 0x2460 && cp <= 0x24ff) || // enclosed alphanumerics
    (cp >= 0x1f100 && cp <= 0x1f14f) || // enclosed alphanumeric supplement (parenthesized, squared)
    (cp >= 0x2100 && cp <= 0x214f) || // letterlike symbols
    (cp >= 0xfb00 && cp <= 0xfb4f) || // ligatures
    (cp >= 0x3300 && cp <= 0x33ff) ||
    (cp >= 0x2070 && cp <= 0x209f) || // super and subscripts
    cp === 0x00a0 ||
    (cp >= 0x2000 && cp <= 0x200a) ||
    cp === 0x202f ||
    cp === 0x205f ||
    cp === 0x3000
  );
}

const NAMED_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", shy: "", zwj: "", zwnj: "", lrm: "", rlm: "" };
const ENTITY = /^&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z]{2,8}));/;

/** Classes removed from the normalized view (they are invisible). */
const DROP_CLASSES = new Set(["tag", "zero-width", "bidi-embed", "bidi-isolate", "bidi-mark", "vs", "vs-supplement", "hangul-filler", "invisible-math", "other-format", "soft-hyphen"]);

export interface Normalized {
  text: string;
  /** map[i] = raw offset of normalized char i; null when text === raw. */
  map: Int32Array | null;
}

export interface MixedWord {
  start: number;
  end: number;
  word: string;
}

/**
 * Fold look-alike letters to Latin inside words that mix Latin with them.
 * Returns a string of the same length (all confusables are single UTF-16 units).
 */
export function foldConfusables(raw: string, cfg: UnicodeConfig): { text: string; mixed: MixedWord[] } {
  if (cfg.confusables.size === 0 || !/[\u{250}-\u{2af}\u{370}-\u{52f}]/u.test(raw) || !/[A-Za-z]/.test(raw)) return { text: raw, mixed: [] };
  const mixed: MixedWord[] = [];
  const out = raw.replace(/[\p{L}\p{M}]{2,}/gu, (word, offset: number) => {
    if (!/[A-Za-z]/.test(word)) return word;
    let changed = false;
    let folded = "";
    for (const ch of word) {
      const f = cfg.confusables.get(ch);
      if (f !== undefined && f.length === 1) {
        folded += f;
        changed = true;
      } else folded += ch;
    }
    if (!changed) return word;
    // Only fold when the result is pure Latin; otherwise it is a genuine mixed-language token.
    if (!/^[A-Za-z]+$/.test(folded)) return word;
    mixed.push({ start: offset, end: offset + word.length, word });
    return folded;
  });
  return { text: out, mixed };
}

/**
 * The view that text rules run on: invisible characters, ANSI escapes and
 * HTML entities removed, compatibility forms folded with NFKC.
 */
export function normalize(raw: string, cfg: UnicodeConfig): Normalized {
  // Long whitespace runs are collapsed (see below), so they also force the slow path.
  const fast = isAsciiOnly(raw) && !raw.includes("\x1b") && !/&(?:#|[a-zA-Z]{2,8};)/.test(raw) && !/\s{4}/.test(raw);
  if (fast) return { text: raw, map: null };
  const out: string[] = [];
  const map: number[] = [];
  const push = (s: string, at: number) => {
    for (let k = 0; k < s.length; k++) {
      out.push(s[k]!);
      map.push(at);
    }
  };
  let i = 0;
  const n = raw.length;
  while (i < n) {
    const cp = raw.codePointAt(i)!;
    const width = cp > 0xffff ? 2 : 1;
    if (cp === 0x20 || cp === 0x09 || cp === 0x0a || cp === 0x0d) {
      // A run of 4+ whitespace characters becomes one (a newline if it holds one). Rules use \s+
      // between words, and an unbounded run would make every such rule re-scan it.
      let j = i;
      let nl = false;
      while (j < n && (raw[j] === " " || raw[j] === "\t" || raw[j] === "\n" || raw[j] === "\r")) {
        if (raw[j] === "\n") nl = true;
        j++;
      }
      if (j - i >= 4) {
        push(nl ? "\n" : " ", i);
        i = j;
        continue;
      }
    }
    if (cp === 0x1b) {
      // ANSI escape: CSI ... final byte, OSC ... BEL/ST, or ESC + one char.
      let j = i + 1;
      if (raw[j] === "[") {
        j++;
        while (j < n && !/[@-~]/.test(raw[j]!)) j++;
        j++;
      } else if (raw[j] === "]") {
        j++;
        while (j < n && raw[j] !== "\x07" && !(raw[j] === "\x1b" && raw[j + 1] === "\\")) j++;
        j += raw[j] === "\x07" ? 1 : 2;
      } else j++;
      i = Math.min(j, n);
      continue;
    }
    if (cp === 0x26) {
      const m = ENTITY.exec(raw.slice(i, i + 12));
      if (m) {
        let rep: string | undefined;
        if (m[1] || m[2]) {
          const v = parseInt(m[1] ?? m[2]!, m[1] ? 10 : 16);
          if (v > 0 && v <= 0x10ffff) rep = String.fromCodePoint(v);
        } else rep = NAMED_ENTITIES[m[3]!.toLowerCase()];
        if (rep !== undefined) {
          // A decoded invisible character is dropped like a raw one.
          const rc = rep.codePointAt(0);
          const cls = rc === undefined ? undefined : classOf(rc, cfg.ranges);
          if (!(cls && DROP_CLASSES.has(cls))) push(rep, i);
          i += m[0].length;
          continue;
        }
      }
    }
    if (cp >= 0x80) {
      const cls = classOf(cp, cfg.ranges);
      if (cls && DROP_CLASSES.has(cls)) {
        i += width;
        continue;
      }
      if (needsNfkc(cp)) {
        push(String.fromCodePoint(cp).normalize("NFKC"), i);
        i += width;
        continue;
      }
    }
    push(raw.slice(i, i + width), i);
    i += width;
  }
  return { text: out.join(""), map: Int32Array.from(map) };
}

function unitLength(raw: string, i: number): number {
  const c = raw.codePointAt(i);
  if (c === undefined) return 0;
  if (c === 0x26) {
    const m = ENTITY.exec(raw.slice(i, i + 12));
    if (m) return m[0].length;
  }
  return c > 0xffff ? 2 : 1;
}

/** Map a [start, end) span in the normalized view back to the raw text. */
export function toRaw(norm: Normalized, start: number, end: number, raw: string): [number, number] {
  if (!norm.map) return [start, end];
  const m = norm.map;
  if (m.length === 0) return [0, 0];
  const s = m[Math.min(start, m.length - 1)]!;
  const last = m[Math.min(Math.max(end - 1, start), m.length - 1)]!;
  const e = last + unitLength(raw, last);
  return [s, Math.min(Math.max(e, s), raw.length)];
}

export class LineIndex {
  private starts: number[] | undefined;
  constructor(private readonly text: string) {}
  private build(): number[] {
    const s = [0];
    for (let i = 0; i < this.text.length; i++) if (this.text.charCodeAt(i) === 10) s.push(i + 1);
    return s;
  }
  pos(offset: number): { line: number; column: number } {
    const s = (this.starts ??= this.build());
    let lo = 0;
    let hi = s.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (s[mid]! <= offset) lo = mid;
      else hi = mid - 1;
    }
    return { line: lo + 1, column: offset - s[lo]! + 1 };
  }
}

const hex = (cp: number) => cp.toString(16).toUpperCase().padStart(4, "0");

/** Render text for display: invisible and control characters become <U+XXXX>, runs are collapsed. */
export function visualize(s: string, cfg: UnicodeConfig, max = 160): string {
  let out = "";
  let i = 0;
  while (i < s.length && out.length < max) {
    const cp = s.codePointAt(i)!;
    const w = cp > 0xffff ? 2 : 1;
    const cls = cp >= 0x80 ? classOf(cp, cfg.ranges) : undefined;
    if (cls && cls !== "soft-hyphen") {
      let j = i + w;
      let count = 1;
      while (j < s.length) {
        const c2 = s.codePointAt(j)!;
        if (classOf(c2, cfg.ranges) !== cls) break;
        j += c2 > 0xffff ? 2 : 1;
        count++;
      }
      out += count > 2 ? `<${count} x ${cls} U+${hex(cp)}..>` : count === 2 ? `<U+${hex(cp)}><U+${hex(s.codePointAt(i + w)!)}>` : `<U+${hex(cp)}>`;
      i = j;
      continue;
    }
    if (cp === 10) out += "\\n";
    else if (cp === 13) out += "\\r";
    else if (cp === 9) out += " ";
    else if (cp < 0x20 || cp === 0x7f) out += `<U+${hex(cp)}>`;
    else out += s.slice(i, i + w);
    i += w;
  }
  if (i < s.length) out += "...";
  return out;
}

/** A short excerpt around [start, end) of raw text, on one line. */
export function excerpt(raw: string, start: number, end: number, cfg: UnicodeConfig, max = 140): string {
  const pad = 30;
  let a = Math.max(0, start - pad);
  const lineStart = raw.lastIndexOf("\n", start - 1) + 1;
  if (lineStart > a) a = lineStart;
  let b = Math.min(raw.length, Math.max(end, start + 1) + pad);
  const lineEnd = raw.indexOf("\n", end);
  if (lineEnd !== -1 && lineEnd < b && lineEnd > start) b = lineEnd;
  if (b - a > max * 2) b = a + max * 2;
  // Do not cut a surrogate pair.
  if (a > 0 && /[\udc00-\udfff]/.test(raw[a] ?? "")) a--;
  const body = visualize(raw.slice(a, b), cfg, max);
  return (a > 0 ? "..." : "") + body.trim();
}

export function printableRatio(s: string): number {
  if (!s.length) return 0;
  let ok = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if ((c >= 0x20 && c < 0x7f) || c === 9 || c === 10 || c === 13 || (c >= 0xa0 && c !== 0xfffd)) ok++;
  }
  return ok / [...s].length;
}
