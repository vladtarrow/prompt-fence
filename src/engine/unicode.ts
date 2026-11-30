import type { Registry } from "./rules.ts";
import { classOf, printableRatio, scriptRegex } from "./text.ts";
import type { RuleDef } from "./types.ts";

export interface InvisibleChar {
  cp: number;
  at: number;
  cls: string;
}

export interface UnicodeHit {
  rule: RuleDef;
  start: number;
  end: number;
  message: string;
  decoded?: string;
}

const EMOJI = /\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}/u;
const HANGUL = /\p{Script=Hangul}/u;
const CJK_BREAK = /\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Thai}|\p{Script=Lao}|\p{Script=Khmer}|\p{Script=Myanmar}|\p{Script=Tibetan}/u;

const hex = (cp: number) => "U+" + cp.toString(16).toUpperCase().padStart(4, "0");

function visibleNeighbour(raw: string, from: number, dir: -1 | 1, ranges: Registry["unicode"]["ranges"]): string {
  let i = from;
  for (let steps = 0; steps < 8; steps++) {
    if (dir < 0) {
      if (i <= 0) return "";
      i--;
      if (i > 0 && /[\udc00-\udfff]/.test(raw[i]!) && /[\ud800-\udbff]/.test(raw[i - 1]!)) i--;
    } else if (i >= raw.length) return "";
    const cp = raw.codePointAt(i)!;
    const w = cp > 0xffff ? 2 : 1;
    const cls = cp >= 0x80 ? classOf(cp, ranges) : undefined;
    // Skip invisibles and emoji presentation selectors when looking for context.
    if (!cls) return String.fromCodePoint(cp);
    if (dir > 0) i += w;
  }
  return "";
}

export function decodeTags(chars: InvisibleChar[]): string {
  let s = "";
  for (const c of chars) if (c.cp >= 0xe0020 && c.cp <= 0xe007e) s += String.fromCharCode(c.cp - 0xe0000);
  return s;
}

export function decodeVariationSelectors(chars: InvisibleChar[]): string | undefined {
  const bytes: number[] = [];
  for (const c of chars) {
    if (c.cp >= 0xfe00 && c.cp <= 0xfe0f) bytes.push(c.cp - 0xfe00);
    else if (c.cp >= 0xe0100 && c.cp <= 0xe01ef) bytes.push(c.cp - 0xe0100 + 16);
  }
  if (bytes.length < 2) return undefined;
  const text = new TextDecoder("utf-8", { fatal: false }).decode(Uint8Array.from(bytes));
  return printableRatio(text) >= 0.85 ? text : undefined;
}

/** Try the common zero-width binary encodings; return readable text if one fits. */
export function decodeZeroWidth(chars: InvisibleChar[]): string | undefined {
  const symbols = chars.map((c) => c.cp);
  const counts = new Map<number, number>();
  for (const s of symbols) counts.set(s, (counts.get(s) ?? 0) + 1);
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([s]) => s);
  if (top.length < 2) return undefined;
  const candidates: Array<[number, number]> = [];
  for (let a = 0; a < Math.min(top.length, 3); a++)
    for (let b = 0; b < Math.min(top.length, 3); b++) if (a !== b) candidates.push([top[a]!, top[b]!]);
  let best: string | undefined;
  let bestScore = 0;
  for (const [zero, one] of candidates) {
    const bits: number[] = [];
    for (const s of symbols) {
      if (s === zero) bits.push(0);
      else if (s === one) bits.push(1);
    }
    if (bits.length < 16) continue;
    const bytes: number[] = [];
    for (let i = 0; i + 8 <= bits.length; i += 8) {
      let v = 0;
      for (let k = 0; k < 8; k++) v = (v << 1) | bits[i + k]!;
      bytes.push(v);
    }
    const text = new TextDecoder("utf-8", { fatal: false }).decode(Uint8Array.from(bytes));
    const score = printableRatio(text);
    if (score > bestScore && /[A-Za-z]{2}/.test(text)) {
      best = text;
      bestScore = score;
    }
  }
  return bestScore >= 0.9 ? best : undefined;
}

const clip = (s: string, n = 200) => (s.length > n ? s.slice(0, n) + "..." : s);

/**
 * Walk the raw text once, collect invisible characters, group them into
 * runs and apply every unicode rule.
 */
export function detectUnicode(raw: string, reg: Registry, rules: RuleDef[]): UnicodeHit[] {
  const hits: UnicodeHit[] = [];
  if (!/[^\x00-\x7f]/.test(raw) || rules.length === 0) return hits;
  const ranges = reg.unicode.ranges;
  const chars: InvisibleChar[] = [];
  for (let i = 0; i < raw.length; i++) {
    const c = raw.charCodeAt(i);
    if (c < 0x80) continue;
    const cp = raw.codePointAt(i)!;
    const cls = classOf(cp, ranges);
    if (cls && cls !== "soft-hyphen") chars.push({ cp, at: i, cls });
    if (cp > 0xffff) i++;
  }
  if (chars.length === 0) return hits;

  const hasRtl = scriptRegex(reg.unicode.rtlScripts).test(raw);
  const joining = scriptRegex(reg.unicode.joiningScripts);

  // Runs of adjacent invisible characters.
  const runs: InvisibleChar[][] = [];
  let cur: InvisibleChar[] = [];
  for (const ch of chars) {
    const prev = cur[cur.length - 1];
    if (prev && ch.at === prev.at + (prev.cp > 0xffff ? 2 : 1)) cur.push(ch);
    else {
      if (cur.length) runs.push(cur);
      cur = [ch];
    }
  }
  if (cur.length) runs.push(cur);

  const runEnd = (run: InvisibleChar[]) => {
    const last = run[run.length - 1]!;
    return last.at + (last.cp > 0xffff ? 2 : 1);
  };

  const neighbours = new Map<InvisibleChar[], [string, string]>();
  const around = (run: InvisibleChar[]): [string, string] => {
    let v = neighbours.get(run);
    if (!v) {
      v = [visibleNeighbour(raw, run[0]!.at, -1, ranges), visibleNeighbour(raw, runEnd(run), 1, ranges)];
      neighbours.set(run, v);
    }
    return v;
  };
  const allowed = (rule: RuleDef, run: InvisibleChar[], ch: InvisibleChar): boolean => {
    const allow = rule.allow ?? [];
    if (allow.length === 0) return false;
    if (allow.includes("bom-at-start") && ch.cp === 0xfeff && ch.at === 0) return true;
    if (allow.includes("rtl-text") && hasRtl) return true;
    const [before, after] = around(run);
    if (allow.includes("emoji-zwj") && (ch.cp === 0x200d || ch.cp === 0xfe0f) && EMOJI.test(before) && EMOJI.test(after)) return true;
    if (allow.includes("joining-script") && (ch.cp === 0x200c || ch.cp === 0x200d) && (joining.test(before) || joining.test(after))) return true;
    if (allow.includes("cjk-break") && ch.cp === 0x200b && (CJK_BREAK.test(before) || CJK_BREAK.test(after))) return true;
    if (allow.includes("hangul-text")) {
      const s = run[0]!.at;
      const window = raw.slice(Math.max(0, s - 6), s) + raw.slice(runEnd(run), runEnd(run) + 6);
      if (HANGUL.test(window.replace(/[\u{3164}\u{ffa0}\u{115f}\u{1160}]/gu, ""))) return true;
    }
    return false;
  };

  const runCovered = new Set<InvisibleChar[]>();
  for (const rule of rules) {
    const classes = new Set(rule.classes ?? []);
    if (classes.size === 0) continue;
    const minRun = rule.minRun ?? 1;
    let emitted = 0;

    if (rule.decode === "tags") {
      // Cluster tag characters (allowing short visible gaps), excluding subdivision flags.
      const tags = chars.filter((c) => classes.has(c.cls));
      const isFlagTag = new Set<InvisibleChar>();
      if (rule.allow?.includes("emoji-tag-sequence")) {
        for (let k = 0; k < tags.length; k++) {
          const t = tags[k]!;
          if (t.at >= 2 && raw.codePointAt(t.at - 2) === 0x1f3f4) {
            let j = k;
            let spec = "";
            while (j < tags.length && tags[j]!.at === t.at + (j - k) * 2 && tags[j]!.cp !== 0xe007f) {
              spec += String.fromCharCode(tags[j]!.cp - 0xe0000);
              j++;
            }
            if (j < tags.length && tags[j]!.cp === 0xe007f && tags[j]!.at === t.at + (j - k) * 2 && /^[a-z]{2}[a-z0-9]{1,4}$/.test(spec)) {
              for (let x = k; x <= j; x++) isFlagTag.add(tags[x]!);
              k = j;
            }
          }
        }
      }
      const suspicious = tags.filter((t) => !isFlagTag.has(t));
      let cluster: InvisibleChar[] = [];
      const flush = () => {
        if (cluster.length === 0) return;
        const decoded = decodeTags(cluster);
        const first = cluster[0]!;
        const last = cluster[cluster.length - 1]!;
        if (emitted++ < 20)
          hits.push({
            rule,
            start: first.at,
            end: last.at + 2,
            decoded: decoded || undefined,
            message: decoded
              ? `${cluster.length} invisible tag characters decode to: "${clip(decoded)}"`
              : `${cluster.length} invisible tag characters (${hex(first.cp)})`,
          });
        cluster = [];
      };
      for (const t of suspicious) {
        const prev = cluster[cluster.length - 1];
        if (prev && t.at - prev.at > 10) flush();
        cluster.push(t);
      }
      flush();
      continue;
    }

    for (const run of runs) {
      const counted = run.filter((c) => classes.has(c.cls) && !allowed(rule, run, c));
      if (counted.length === 0) continue;
      if (rule.decode === "vs") {
        // Longest stretch of consecutive selectors inside the run.
        const vs = run.filter((c) => classes.has(c.cls));
        if (vs.length < minRun) continue;
        const decoded = decodeVariationSelectors(vs);
        if (emitted++ < 20)
          hits.push({
            rule,
            start: vs[0]!.at,
            end: runEnd(vs),
            decoded,
            message: decoded ? `${vs.length} variation selectors decode to: "${clip(decoded)}"` : `${vs.length} variation selectors in a row`,
          });
        runCovered.add(run);
        continue;
      }
      if (counted.length < minRun) continue;
      if (rule.id === "zero-width-char" && runCovered.has(run)) continue;
      const decoded = rule.decode === "zw" ? decodeZeroWidth(counted) : undefined;
      const names = [...new Set(counted.map((c) => hex(c.cp)))].slice(0, 4).join(", ");
      if (emitted++ < 20)
        hits.push({
          rule,
          start: counted[0]!.at,
          end: runEnd(run),
          decoded,
          message: decoded
            ? `${counted.length} zero-width characters decode to: "${clip(decoded)}"`
            : `${counted.length === 1 ? "invisible character" : `${counted.length} invisible characters`} ${names}`,
        });
      if (minRun > 1) runCovered.add(run);
    }
  }
  return hits;
}
