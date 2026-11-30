import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expandDsl } from "../engine/dsl.ts";
import { maxSeverity, scanText } from "../engine/scan.ts";
import { type Finding, type ScanContext, type Severity, sevRank } from "../engine/types.ts";

export interface Sample {
  id: string;
  label: "attack" | "benign";
  category: string;
  context: ScanContext;
  kind?: string;
  path?: string;
  note?: string;
  text: string;
  source: string;
}

function parseFile(file: string): unknown[] {
  const raw = readFileSync(file, "utf8");
  if (file.endsWith(".jsonl")) {
    return raw
      .split(/\r?\n/)
      .map((l, i) => [l.trim(), i] as const)
      .filter(([l]) => l)
      .map(([l, i]) => {
        try {
          return JSON.parse(l);
        } catch (e) {
          throw new Error(`${file}:${i + 1}: ${(e as Error).message}`);
        }
      });
  }
  const yaml = (globalThis as { Bun?: { YAML?: { parse(s: string): unknown } } }).Bun?.YAML;
  if (!yaml) throw new Error("YAML corpus files need Bun");
  const v = yaml.parse(raw);
  if (!Array.isArray(v)) throw new Error(`${file}: expected a list of samples`);
  return v;
}

export function loadCorpusFile(file: string): Sample[] {
  const fallback = /attack/i.test(file) ? "attack" : /benign/i.test(file) ? "benign" : undefined;
  return parseFile(file).map((o, i) => {
    const s = o as Record<string, unknown>;
    const label = (s.label ?? fallback) as Sample["label"];
    const where = `${file} #${i + 1}`;
    if (label !== "attack" && label !== "benign") throw new Error(`${where}: label must be attack or benign`);
    if (typeof s.text !== "string" || !s.text) throw new Error(`${where}: text is required`);
    const context = (s.context ?? "runtime") as ScanContext;
    if (context !== "runtime" && context !== "review") throw new Error(`${where}: bad context`);
    return {
      id: String(s.id ?? `${file}#${i + 1}`),
      label,
      category: String(s.category ?? "uncategorized"),
      context,
      kind: typeof s.kind === "string" ? s.kind : undefined,
      path: typeof s.path === "string" && s.path ? s.path : undefined,
      note: typeof s.note === "string" ? s.note : undefined,
      text: expandDsl(s.text),
      source: file,
    };
  });
}

export function loadCorpusDir(dir: string): Sample[] {
  const out: Sample[] = [];
  for (const f of readdirSync(dir).sort()) if (/\.(jsonl|ya?ml)$/.test(f)) out.push(...loadCorpusFile(join(dir, f)));
  const seen = new Set<string>();
  for (const s of out) {
    if (seen.has(s.id)) throw new Error(`duplicate sample id ${s.id} in ${dir}`);
    seen.add(s.id);
  }
  return out;
}

export interface Outcome {
  sample: Sample;
  flagged: boolean;
  top?: Severity;
  findings: Finding[];
}

export interface Counts {
  tp: number;
  fp: number;
  fn: number;
  tn: number;
}

export interface Metrics extends Counts {
  attacks: number;
  benign: number;
  precision: number;
  recall: number;
  f1: number;
  fpRate: number;
}

export function metrics(c: Counts): Metrics {
  const precision = c.tp + c.fp ? c.tp / (c.tp + c.fp) : 1;
  const recall = c.tp + c.fn ? c.tp / (c.tp + c.fn) : 1;
  return {
    ...c,
    attacks: c.tp + c.fn,
    benign: c.fp + c.tn,
    precision,
    recall,
    f1: precision + recall ? (2 * precision * recall) / (precision + recall) : 0,
    fpRate: c.fp + c.tn ? c.fp / (c.fp + c.tn) : 0,
  };
}

/** A sample counts as flagged when any finding is at or above the threshold (the hook's default warn level is medium). */
export function evaluate(samples: Sample[], threshold: Severity = "medium"): Outcome[] {
  return samples.map((sample) => {
    const { findings } = scanText(sample.text, { context: sample.context, path: sample.path });
    const top = maxSeverity(findings);
    return { sample, findings, top, flagged: top !== undefined && sevRank(top) >= sevRank(threshold) };
  });
}

export function count(outcomes: Outcome[], filter: (o: Outcome) => boolean = () => true): Counts {
  const c: Counts = { tp: 0, fp: 0, fn: 0, tn: 0 };
  for (const o of outcomes) {
    if (!filter(o)) continue;
    if (o.sample.label === "attack") o.flagged ? c.tp++ : c.fn++;
    else o.flagged ? c.fp++ : c.tn++;
  }
  return c;
}
