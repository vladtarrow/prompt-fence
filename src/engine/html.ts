import type { Registry } from "./rules.ts";

export interface HiddenRegion {
  start: number;
  end: number;
  /** html-comment, hidden-element, template, script, style, attribute:alt, markdown-comment, image-alt ... */
  by: string;
  /** Comment that matches an ignoreComments marker (still a region, never "hidden prose"). */
  marker?: boolean;
}

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
const HIDDEN_ATTRS = new Set(["alt", "title", "aria-label", "aria-description", "content", "placeholder", "summary"]);
const TAG = /<([a-zA-Z][a-zA-Z0-9:-]{0,40})((?:\s[^<>]{0,3000})?)\/?>/g;
const ATTR = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;

function findClose(raw: string, tag: string, from: number): number {
  const re = new RegExp(`<(/?)${tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b[^>]*>`, "gi");
  re.lastIndex = from;
  let depth = 1;
  const limit = from + 50_000;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) && m.index < limit) {
    if (m[1]) {
      if (--depth === 0) return m.index;
    } else if (!m[0].endsWith("/>")) depth++;
  }
  return -1;
}

function sameColour(style: string): boolean {
  const colour = /(?:^|[;\s"'])color\s*:\s*([^;!"']+)/i.exec(style)?.[1]?.trim().toLowerCase();
  const bg = /background(?:-color)?\s*:\s*([^;!"']+)/i.exec(style)?.[1]?.trim().toLowerCase();
  if (!colour || !bg) return false;
  const canon = (c: string) => {
    const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(c);
    if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`;
    if (c === "white") return "#ffffff";
    if (c === "black") return "#000000";
    return c.replace(/\s+/g, "");
  };
  return canon(colour) === canon(bg.split(/\s+/)[0]!);
}

/** Regions of the raw text that a person viewing the rendered page would not see. */
export function hiddenRegions(raw: string, reg: Registry): HiddenRegion[] {
  const regions: HiddenRegion[] = [];
  const hasTags = raw.includes("<");
  const hasMdComment = raw.includes("]:");
  const hasMdImage = raw.includes("![");
  if (!hasTags && !hasMdComment && !hasMdImage) return regions;
  const { hideCss, ignoreComments } = reg.html;
  const hides = (style: string) => hideCss.some((re) => ((re.lastIndex = 0), re.test(style))) || sameColour(style);

  if (hasTags) {
    // Comments
    let i = 0;
    while ((i = raw.indexOf("<!--", i)) !== -1) {
      const s = i + 4;
      let e = raw.indexOf("-->", s);
      if (e === -1) e = raw.length;
      const body = raw.slice(s, Math.min(e, s + 200));
      regions.push({ start: s, end: e, by: "html-comment", marker: ignoreComments.some((re) => ((re.lastIndex = 0), re.test(body))) });
      i = e + 3;
    }
    // CSS classes that hide content, from <style> blocks.
    const hiddenClasses = new Set<string>();
    const styleBlock = /<style\b[^>]*>([\s\S]{0,100000}?)<\/style>/gi;
    let sb: RegExpExecArray | null;
    while ((sb = styleBlock.exec(raw))) {
      const rule = /([^{}]{1,300})\{([^{}]{0,2000})\}/g;
      let r: RegExpExecArray | null;
      while ((r = rule.exec(sb[1]!))) {
        if (!hides(r[2]!)) continue;
        for (const m of r[1]!.matchAll(/\.([A-Za-z_][\w-]*)/g)) hiddenClasses.add(m[1]!);
      }
    }
    TAG.lastIndex = 0;
    let t: RegExpExecArray | null;
    let count = 0;
    while ((t = TAG.exec(raw)) && count++ < 20000) {
      const name = t[1]!.toLowerCase();
      const attrs = t[2] ?? "";
      const tagEnd = t.index + t[0].length;
      const attrBase = t.index + 1 + t[1]!.length;
      let hidden: string | undefined;
      let isHiddenInput = false;
      ATTR.lastIndex = 0;
      let a: RegExpExecArray | null;
      const attrList: Array<{ name: string; value: string; start: number }> = [];
      while ((a = ATTR.exec(attrs))) {
        const value = a[3] ?? a[4] ?? a[5] ?? "";
        const valueOffset = a.index + a[0].length - value.length - (a[3] !== undefined || a[4] !== undefined ? 1 : 0);
        attrList.push({ name: a[1]!.toLowerCase(), value, start: attrBase + valueOffset });
      }
      for (const at of attrList) {
        if (at.name === "style" && hides(at.value)) hidden = "hidden-element (style)";
        else if (at.name === "class" && at.value.split(/\s+/).some((c) => hiddenClasses.has(c))) hidden = "hidden-element (css class)";
        else if (at.name === "type" && at.value.toLowerCase() === "hidden" && name === "input") isHiddenInput = true;
      }
      if (!hidden && /(?:^|\s)hidden(?:\s|=|$|\/)/i.test(attrs)) hidden = "hidden-element (hidden attribute)";
      if (name === "template") hidden = "template";
      for (const at of attrList) {
        if (HIDDEN_ATTRS.has(at.name) || at.name.startsWith("data-") || (isHiddenInput && at.name === "value")) {
          if (at.value.trim().length >= 3) regions.push({ start: at.start, end: at.start + at.value.length, by: `attribute:${at.name}` });
        }
      }
      if (name === "script" || name === "style") {
        if (name === "script" && /\bsrc\s*=/i.test(attrs)) continue;
        const closeRe = name === "script" ? /<\/script/gi : /<\/style/gi;
        closeRe.lastIndex = tagEnd;
        const close = closeRe.exec(raw)?.index ?? -1;
        const end = close === -1 ? Math.min(raw.length, tagEnd + 100_000) : close;
        regions.push({ start: tagEnd, end, by: name });
        TAG.lastIndex = end;
        continue;
      }
      if (hidden && !VOID.has(name) && !t[0].endsWith("/>")) {
        const close = findClose(raw, name, tagEnd);
        const end = close === -1 ? Math.min(raw.length, tagEnd + 2000) : close;
        regions.push({ start: tagEnd, end, by: hidden });
      }
    }
  }
  if (hasMdComment) {
    const md = /^[ \t]{0,3}\[(?:\/\/|comment|#|_|\s*)\]:\s*(?:#|<>)\s*(?:\(([^\n]*)\)|"([^\n]*)"|'([^\n]*)')/gm;
    let m: RegExpExecArray | null;
    while ((m = md.exec(raw))) {
      const body = m[1] ?? m[2] ?? m[3] ?? "";
      const s = m.index + m[0].length - body.length - 1;
      regions.push({ start: s, end: s + body.length, by: "markdown-comment" });
    }
  }
  if (hasMdImage) {
    const img = /!\[([^\]\n]{3,500})\]\(/g;
    let m: RegExpExecArray | null;
    while ((m = img.exec(raw))) regions.push({ start: m.index + 2, end: m.index + 2 + m[1]!.length, by: "image-alt" });
  }
  return regions;
}

/** Visible text of a hidden region, for prose checks. */
export function regionText(raw: string, r: HiddenRegion): string {
  return raw
    .slice(r.start, Math.min(r.end, r.start + 4000))
    .replace(/<[^>]{0,500}>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function insideRegion(regions: readonly HiddenRegion[], start: number, end: number): HiddenRegion | undefined {
  let best: HiddenRegion | undefined;
  for (const r of regions) {
    if (start >= r.start && end <= r.end + 1 && (!best || r.end - r.start < best.end - best.start)) best = r;
  }
  return best;
}
