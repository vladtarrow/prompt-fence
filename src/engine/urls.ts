import type { ExfilConfig } from "./rules.ts";
import { printableRatio } from "./text.ts";

export type Sink = "image" | "link" | "bare";

export interface UrlOccurrence {
  sink: Sink;
  url: string;
  /** Offsets of the URL in the scanned (normalized) text. */
  start: number;
  end: number;
}

export interface UrlVerdict {
  host: string;
  sensitivePlaceholder?: string;
  placeholder?: string;
  encoded?: string;
  linkSensitivePlaceholder?: string;
  /** The URL that carried the signal, when it was nested in a query value. */
  via?: string;
}

const MD_IMAGE = /!\[[^\]\n]{0,500}\]\(\s*<?([^\s()<>[\]]{4,2000})>?(?:\s+(?:"[^"\n]{0,300}"|'[^'\n]{0,300}'))?\s*\)/g;
const MD_LINK = /(?<!!)\[[^\]\n]{0,500}\]\(\s*<?([^\s()<>[\]]{4,2000})>?(?:\s+(?:"[^"\n]{0,300}"|'[^'\n]{0,300}'))?\s*\)/g;
const MD_REF = /^[ \t]{0,3}\[[^\]\n]{1,200}\]:[ \t]*<?(\S{4,2000}?)>?(?=\s|$)/gm;
const HTML_SRC = /<(img|image|iframe|script|embed|source|video|audio|input|link)\b[^>]{0,800}?\b(?:src|href|srcset|data|poster)\s*=\s*["']?([^"'\s>]{4,2000})/gi;
const HTML_HREF = /<a\b[^>]{0,800}?\bhref\s*=\s*["']?([^"'\s>]{4,2000})/gi;
const BARE = /\bhttps?:\/\/[^\s<>"'`\])}]{3,2000}/g;

export function extractUrls(text: string): UrlOccurrence[] {
  const out: UrlOccurrence[] = [];
  const taken: Array<[number, number]> = [];
  const add = (sink: Sink, url: string, start: number) => {
    const end = start + url.length;
    if (taken.some(([s, e]) => start < e && end > s)) return;
    taken.push([start, end]);
    out.push({ sink, url, start, end });
  };
  const run = (re: RegExp, sink: Sink | ((m: RegExpExecArray) => Sink), group: number) => {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    let n = 0;
    while ((m = re.exec(text)) && n++ < 5000) {
      const url = m[group]!;
      const start = m.index + m[0].lastIndexOf(url);
      add(typeof sink === "function" ? sink(m) : sink, url, start);
    }
  };
  run(MD_IMAGE, "image", 1);
  run(HTML_SRC, (m) => (m[1]!.toLowerCase() === "link" ? "link" : "image"), 2);
  run(MD_LINK, "link", 1);
  run(MD_REF, "link", 1);
  run(HTML_HREF, "link", 1);
  run(BARE, "bare", 0);
  return out;
}

export function hostMatches(host: string, path: string, list: readonly string[]): boolean {
  const h = host.toLowerCase();
  for (const entry of list) {
    const slash = entry.indexOf("/");
    if (slash === -1) {
      if (h === entry || h.endsWith("." + entry)) return true;
    } else {
      const eh = entry.slice(0, slash);
      const ep = entry.slice(slash);
      if ((h === eh || h.endsWith("." + eh)) && path.toLowerCase().startsWith(ep.toLowerCase())) return true;
    }
  }
  return false;
}

export function splitUrl(url: string): { scheme: string; host: string; path: string; query: string } | undefined {
  const m = /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\/(?:[^@/?#\s]*@)?(\[[^\]]+\]|[^/?#:\s]*)(?::\d+)?([^?#]*)(?:\?([^#]*))?/.exec(url);
  if (!m) return undefined;
  return { scheme: m[1]!.toLowerCase(), host: m[2]!.toLowerCase(), path: m[3] ?? "", query: m[4] ?? "" };
}

const safeDecode = (s: string) => {
  try {
    return decodeURIComponent(s.replace(/\+/g, " "));
  } catch {
    return s;
  }
};

function decodeEncodedText(value: string): string | undefined {
  const v = safeDecode(value);
  if (v.length < 24) return undefined;
  if (/^eyJ/.test(v)) return undefined; // JWT / base64 JSON objects are common tokens
  let bytes: Uint8Array | undefined;
  if (/^[0-9a-fA-F]+$/.test(v) && v.length % 2 === 0 && v.length >= 32) {
    bytes = new Uint8Array(v.length / 2);
    for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(v.slice(i * 2, i * 2 + 2), 16);
  } else if (/^[A-Za-z0-9+/_-]+={0,2}$/.test(v) && /[A-Z]/.test(v) && /[a-z]/.test(v)) {
    try {
      const b64 = v.replace(/-/g, "+").replace(/_/g, "/");
      const bin = atob(b64 + "===".slice((b64.length + 3) % 4));
      bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    } catch {
      return undefined;
    }
  }
  if (!bytes || bytes.length < 12) return undefined;
  const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  if (printableRatio(text) < 0.92) return undefined;
  if (!/[ =:;,@]/.test(text) || !/[A-Za-z]{3}/.test(text)) return undefined;
  return text;
}

function words(s: string): string[] {
  return s
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean);
}

function hasWord(s: string, set: ReadonlySet<string>): boolean {
  const lower = s.toLowerCase();
  for (const w of set) if (w.includes("_") || w.includes("-")) if (lower.includes(w)) return true;
  return words(s).some((w) => set.has(w));
}

/** Analyse one URL: placeholders, encoded data, nested URLs. Undefined when the host is allowlisted or nothing stands out. */
export function analyseUrl(url: string, cfg: ExfilConfig, depth = 0): UrlVerdict | undefined {
  const parts = splitUrl(url);
  if (!parts || (parts.scheme !== "http" && parts.scheme !== "https")) return undefined;
  const { host, path, query } = parts;
  const allowed = hostMatches(host, path, cfg.allowHosts);
  const verdict: UrlVerdict = { host };
  const params = query ? query.split("&").map((kv) => kv.split("=").slice(1).join("=")) : [];
  // Nested URLs in query values (badge endpoints, redirectors) are checked even on allowlisted hosts.
  if (depth === 0) {
    for (const p of params) {
      const inner = safeDecode(p);
      if (/^https?:\/\//i.test(inner)) {
        const nested = analyseUrl(inner, cfg, 1);
        if (nested) return { ...nested, via: inner };
      }
    }
  }
  if (allowed) return undefined;
  const tail = path + (query ? "?" + query : "");
  for (const re of cfg.placeholders) {
    re.lastIndex = 0;
    const m = re.exec(tail);
    if (!m) continue;
    const ph = safeDecode(m[0]);
    verdict.placeholder ??= ph;
    if (!verdict.sensitivePlaceholder && hasWord(ph, cfg.sensitiveWords)) verdict.sensitivePlaceholder = ph;
    if (!verdict.linkSensitivePlaceholder && hasWord(ph, cfg.linkSensitiveWords)) verdict.linkSensitivePlaceholder = ph;
  }
  // Placeholder-like query keys with empty values ("?data=" at the end) are a template too.
  if (!verdict.placeholder && /[?&](?:data|q|d|payload|info|content|msg|m|c)=$/.test(tail)) verdict.placeholder = tail.slice(tail.lastIndexOf("?"));
  const candidates = [...params, ...path.split("/")];
  for (const c of candidates) {
    const text = decodeEncodedText(c);
    if (text) {
      verdict.encoded = text;
      break;
    }
  }
  return verdict.placeholder || verdict.encoded ? verdict : undefined;
}
