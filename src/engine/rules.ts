import unicodePack from "../../rules/unicode.yaml";
import instructionsPack from "../../rules/instructions.yaml";
import exfiltrationPack from "../../rules/exfiltration.yaml";
import hiddenHtmlPack from "../../rules/hidden-html.yaml";
import skillRiskPack from "../../rules/skill-risk.yaml";
import {
  type Adjust,
  type Category,
  CATEGORIES,
  type DetectorName,
  type DocKind,
  isSeverity,
  type RuleDef,
  type ScanContext,
} from "./types.ts";

export const BUILTIN_PACKS: unknown[] = [unicodePack, instructionsPack, exfiltrationPack, hiddenHtmlPack, skillRiskPack];

export interface UnicodeConfig {
  /** Sorted, non-overlapping ranges [lo, hi, class]. */
  ranges: Array<[number, number, string]>;
  joiningScripts: string[];
  rtlScripts: string[];
  confusables: Map<string, string>;
}

export interface ExfilConfig {
  allowHosts: string[];
  installerHosts: string[];
  placeholders: RegExp[];
  sensitiveWords: Set<string>;
  linkSensitiveWords: Set<string>;
}

export interface HtmlConfig {
  hideCss: RegExp[];
  ignoreComments: RegExp[];
}

export interface Registry {
  rules: RuleDef[];
  byId: Map<string, RuleDef>;
  /** Compiled global regexes for regex-type rules (and patternsFrom targets). */
  compiled: Map<string, RegExp[]>;
  /** Compiled notAfter checks, anchored at the end of the preceding window. */
  notAfter: Map<string, RegExp>;
  unicode: UnicodeConfig;
  exfil: ExfilConfig;
  html: HtmlConfig;
  hostLists: Record<string, string[]>;
}

const DETECTORS: DetectorName[] = ["regex", "unicode", "url", "html", "combo", "base64", "file"];
const KINDS: DocKind[] = ["prose", "markdown", "html", "code", "data"];
const CONTEXTS: ScanContext[] = ["runtime", "review"];

export class RuleError extends Error {}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const strList = (v: unknown, where: string): string[] => {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) throw new RuleError(`${where}: expected a list of strings`);
  return v as string[];
};

function parseRange(spec: string, where: string): [number, number] {
  const m = /^([0-9A-Fa-f]{1,6})(?:-([0-9A-Fa-f]{1,6}))?$/.exec(spec.trim());
  if (!m) throw new RuleError(`${where}: bad code point range "${spec}"`);
  const lo = parseInt(m[1]!, 16);
  const hi = m[2] ? parseInt(m[2], 16) : lo;
  if (hi < lo) throw new RuleError(`${where}: range "${spec}" is reversed`);
  return [lo, hi];
}

export function compilePattern(src: string, caseSensitive: boolean, where: string): RegExp {
  try {
    return new RegExp(src, caseSensitive ? "gu" : "giu");
  } catch (e) {
    throw new RuleError(`${where}: invalid regex: ${(e as Error).message}`);
  }
}

function parseAdjust(v: unknown, where: string): Adjust[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new RuleError(`${where}.adjust: expected a list`);
  return v.map((a, i) => {
    const w = `${where}.adjust[${i}]`;
    if (!isObj(a) || !isSeverity(a.severity)) throw new RuleError(`${w}: needs a valid severity`);
    const kinds = a.kind === undefined ? undefined : Array.isArray(a.kind) ? a.kind : [a.kind];
    if (kinds && kinds.some((k) => !KINDS.includes(k as DocKind))) throw new RuleError(`${w}: unknown kind`);
    if (a.context !== undefined && !CONTEXTS.includes(a.context as ScanContext)) throw new RuleError(`${w}: unknown context`);
    return {
      severity: a.severity,
      kind: kinds as DocKind[] | undefined,
      path: typeof a.path === "string" ? a.path : undefined,
      context: a.context as ScanContext | undefined,
      rtl: typeof a.rtl === "boolean" ? a.rtl : undefined,
    };
  });
}

function parseRule(r: unknown, pack: string, index: number): RuleDef {
  const where = `${pack}.rules[${index}]`;
  if (!isObj(r)) throw new RuleError(`${where}: expected a mapping`);
  const id = r.id;
  if (typeof id !== "string" || !/^[a-z][a-z0-9-]*$/.test(id)) throw new RuleError(`${where}: id must be kebab-case`);
  const w = `${pack}/${id}`;
  const detector = (r.detector ?? "regex") as DetectorName;
  if (!DETECTORS.includes(detector)) throw new RuleError(`${w}: unknown detector "${String(r.detector)}"`);
  if (!CATEGORIES.includes(r.category as Category)) throw new RuleError(`${w}: unknown category "${String(r.category)}"`);
  if (!isSeverity(r.severity)) throw new RuleError(`${w}: unknown severity "${String(r.severity)}"`);
  if (typeof r.title !== "string" || !r.title) throw new RuleError(`${w}: title is required`);
  const contexts = strList(r.contexts, `${w}.contexts`);
  if (contexts.some((c) => !CONTEXTS.includes(c as ScanContext))) throw new RuleError(`${w}: unknown context`);
  const rule: RuleDef = {
    id,
    pack,
    detector,
    category: r.category as Category,
    severity: r.severity,
    title: r.title,
    description: typeof r.description === "string" ? r.description.trim() : r.title,
    contexts: (contexts.length ? contexts : CONTEXTS) as ScanContext[],
    report: r.report !== false,
    adjust: parseAdjust(r.adjust, w),
    paths: r.paths === undefined ? undefined : strList(r.paths, `${w}.paths`),
    excludePaths: r.excludePaths === undefined ? undefined : strList(r.excludePaths, `${w}.excludePaths`),
    cwe: typeof r.cwe === "string" ? r.cwe : undefined,
    patterns: r.patterns === undefined ? undefined : strList(r.patterns, `${w}.patterns`),
    patternsFrom: typeof r.patternsFrom === "string" ? r.patternsFrom : undefined,
    caseSensitive: r.caseSensitive === true,
    anyOf: r.anyOf === undefined ? undefined : strList(r.anyOf, `${w}.anyOf`).map((k) => k.toLowerCase()),
    notAfter: typeof r.notAfter === "string" ? r.notAfter : undefined,
    hostList: typeof r.hostList === "string" ? r.hostList : undefined,
    hostListSeverity: isSeverity(r.hostListSeverity) ? r.hostListSeverity : undefined,
    classes: r.classes === undefined ? undefined : strList(r.classes, `${w}.classes`),
    minRun: typeof r.minRun === "number" ? r.minRun : undefined,
    allow: r.allow === undefined ? undefined : strList(r.allow, `${w}.allow`),
    decode: r.decode === "tags" || r.decode === "zw" || r.decode === "vs" ? r.decode : undefined,
    all: r.all === undefined ? undefined : strList(r.all, `${w}.all`),
    within: typeof r.within === "number" ? r.within : undefined,
    sinks: r.sinks === undefined ? undefined : (strList(r.sinks, `${w}.sinks`) as RuleDef["sinks"]),
    when: r.when as RuleDef["when"],
    minWords: typeof r.minWords === "number" ? r.minWords : undefined,
    minLength: typeof r.minLength === "number" ? r.minLength : undefined,
  };
  if (isObj(r.tests)) {
    const t = r.tests;
    rule.tests = {
      match: strList(t.match, `${w}.tests.match`),
      nomatch: strList(t.nomatch, `${w}.tests.nomatch`),
      context: CONTEXTS.includes(t.context as ScanContext) ? (t.context as ScanContext) : undefined,
      path: typeof t.path === "string" ? t.path : undefined,
    };
  }
  if (detector === "regex" && !rule.patterns && !rule.patternsFrom) throw new RuleError(`${w}: regex rule needs patterns or patternsFrom`);
  if (detector === "combo" && (!rule.all || rule.all.length !== 2)) throw new RuleError(`${w}: combo rule needs exactly two ids in "all"`);
  if (detector === "url" && (!rule.sinks || !rule.when)) throw new RuleError(`${w}: url rule needs sinks and when`);
  return rule;
}

/** Build the rule registry from the built-in packs plus optional extra packs (same format). */
export function buildRegistry(extraPacks: unknown[] = []): Registry {
  const packs = [...BUILTIN_PACKS, ...extraPacks];
  const byId = new Map<string, RuleDef>();
  const order: string[] = [];
  const classes = new Map<string, Array<[number, number]>>();
  const joiningScripts: string[] = [];
  const rtlScripts: string[] = [];
  const confusables = new Map<string, string>();
  const hostLists: Record<string, string[]> = {};
  const placeholders: RegExp[] = [];
  const sensitiveWords = new Set<string>();
  const linkSensitiveWords = new Set<string>();
  const hideCss: RegExp[] = [];
  const ignoreComments: RegExp[] = [];

  packs.forEach((p, pi) => {
    if (!isObj(p)) throw new RuleError(`rule pack #${pi + 1}: expected a mapping`);
    const name = typeof p.pack === "string" ? p.pack : `pack-${pi + 1}`;
    if (isObj(p.classes)) {
      for (const [cls, specs] of Object.entries(p.classes)) {
        const list = classes.get(cls) ?? [];
        for (const spec of strList(specs, `${name}.classes.${cls}`)) list.push(parseRange(spec, `${name}.classes.${cls}`));
        classes.set(cls, list);
      }
    }
    joiningScripts.push(...strList(p.joiningScripts, `${name}.joiningScripts`));
    rtlScripts.push(...strList(p.rtlScripts, `${name}.rtlScripts`));
    if (isObj(p.confusables)) {
      for (const [k, v] of Object.entries(p.confusables)) {
        if (typeof v !== "string" || [...k].length !== 1 || k.length !== 1) throw new RuleError(`${name}.confusables: "${k}" must map one BMP character to a string`);
        confusables.set(k, v);
      }
    }
    for (const key of ["allowHosts", "installerHosts"]) {
      if (p[key] !== undefined) (hostLists[key] ??= []).push(...strList(p[key], `${name}.${key}`).map((h) => h.toLowerCase()));
    }
    for (const src of strList(p.placeholders, `${name}.placeholders`)) placeholders.push(compilePattern(src, true, `${name}.placeholders`));
    for (const wd of strList(p.sensitiveWords, `${name}.sensitiveWords`)) sensitiveWords.add(wd.toLowerCase());
    for (const wd of strList(p.linkSensitiveWords, `${name}.linkSensitiveWords`)) linkSensitiveWords.add(wd.toLowerCase());
    for (const src of strList(p.hideCss, `${name}.hideCss`)) hideCss.push(compilePattern(src, false, `${name}.hideCss`));
    for (const src of strList(p.ignoreComments, `${name}.ignoreComments`)) ignoreComments.push(compilePattern(src, false, `${name}.ignoreComments`));
    if (p.rules !== undefined) {
      if (!Array.isArray(p.rules)) throw new RuleError(`${name}.rules: expected a list`);
      p.rules.forEach((r, i) => {
        const rule = parseRule(r, name, i);
        if (!byId.has(rule.id)) order.push(rule.id);
        byId.set(rule.id, rule); // a later pack overrides a built-in rule with the same id
      });
    }
  });

  const rules = order.map((id) => byId.get(id)!);
  const compiled = new Map<string, RegExp[]>();
  for (const r of rules) {
    if (r.patterns) compiled.set(r.id, r.patterns.map((src, i) => compilePattern(src, !!r.caseSensitive, `${r.pack}/${r.id}.patterns[${i}]`)));
  }
  const notAfter = new Map<string, RegExp>();
  for (const r of rules) {
    if (r.patternsFrom) {
      const src = compiled.get(r.patternsFrom);
      const from = byId.get(r.patternsFrom);
      if (!src || !from) throw new RuleError(`${r.pack}/${r.id}: patternsFrom "${r.patternsFrom}" has no patterns`);
      if (!compiled.has(r.id)) compiled.set(r.id, src.map((re) => new RegExp(re.source, re.flags)));
      r.anyOf ??= from.anyOf;
      r.notAfter ??= from.notAfter;
    }
    if (r.notAfter) {
      try {
        notAfter.set(r.id, new RegExp(`(?:${r.notAfter})$`, r.caseSensitive ? "u" : "iu"));
      } catch (e) {
        throw new RuleError(`${r.pack}/${r.id}: invalid notAfter regex: ${(e as Error).message}`);
      }
    }
    if (r.detector === "combo") for (const dep of r.all!) if (!byId.has(dep)) throw new RuleError(`${r.pack}/${r.id}: combo uses unknown rule "${dep}"`);
    if (r.detector === "unicode") for (const c of r.classes ?? []) if (!classes.has(c)) throw new RuleError(`${r.pack}/${r.id}: unknown class "${c}"`);
    if (r.hostList && !hostLists[r.hostList]) throw new RuleError(`${r.pack}/${r.id}: unknown hostList "${r.hostList}"`);
  }

  const ranges: Array<[number, number, string]> = [];
  for (const [cls, list] of classes) for (const [lo, hi] of list) ranges.push([lo, hi, cls]);
  ranges.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < ranges.length; i++) {
    if (ranges[i]![0] <= ranges[i - 1]![1]) throw new RuleError(`unicode classes overlap at U+${ranges[i]![0].toString(16).toUpperCase()}`);
  }

  return {
    rules,
    byId,
    compiled,
    notAfter,
    unicode: { ranges, joiningScripts, rtlScripts, confusables },
    exfil: {
      allowHosts: hostLists.allowHosts ?? [],
      installerHosts: hostLists.installerHosts ?? [],
      placeholders,
      sensitiveWords,
      linkSensitiveWords,
    },
    html: { hideCss, ignoreComments },
    hostLists,
  };
}

let defaultReg: Registry | undefined;
export function defaultRegistry(): Registry {
  return (defaultReg ??= buildRegistry());
}

/** Parse a user rule pack file: JSON always, YAML when running under Bun or the standalone binary. */
export function parsePackText(text: string, fileName: string): unknown {
  if (/\.json$/i.test(fileName)) return JSON.parse(text);
  const bunYaml = (globalThis as { Bun?: { YAML?: { parse(s: string): unknown } } }).Bun?.YAML;
  if (bunYaml) return bunYaml.parse(text);
  throw new RuleError(`${fileName}: YAML rule packs need the prompt-fence binary or Bun; with Node, write the pack as JSON`);
}
