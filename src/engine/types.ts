export type Severity = "info" | "low" | "medium" | "high" | "critical";
export const SEVERITIES: readonly Severity[] = ["info", "low", "medium", "high", "critical"];
export const sevRank = (s: Severity): number => SEVERITIES.indexOf(s);
export const isSeverity = (s: unknown): s is Severity => typeof s === "string" && (SEVERITIES as readonly string[]).includes(s);

export type Category = "unicode" | "instructions" | "exfiltration" | "hidden-html" | "skill-risk";
export const CATEGORIES: readonly Category[] = ["unicode", "instructions", "exfiltration", "hidden-html", "skill-risk"];

/** runtime = content a tool returned to an agent; review = a repo scanned before install. */
export type ScanContext = "runtime" | "review";
export type DocKind = "prose" | "markdown" | "html" | "code" | "data";

export interface Adjust {
  kind?: DocKind | DocKind[];
  path?: string;
  context?: ScanContext;
  /** true: only when the text contains right-to-left script. */
  rtl?: boolean;
  severity: Severity;
}

export interface RuleTests {
  match?: string[];
  nomatch?: string[];
  context?: ScanContext;
  path?: string;
}

/** "file" rules are emitted by the directory scanner (binary or oversized files), not by text detectors. */
export type DetectorName = "regex" | "unicode" | "url" | "html" | "combo" | "base64" | "file";

export interface RuleDef {
  id: string;
  pack: string;
  detector: DetectorName;
  category: Category;
  severity: Severity;
  title: string;
  description: string;
  contexts: ScanContext[];
  report: boolean;
  adjust: Adjust[];
  paths?: string[];
  excludePaths?: string[];
  cwe?: string;
  tests?: RuleTests;
  // regex
  patterns?: string[];
  patternsFrom?: string;
  caseSensitive?: boolean;
  /** Lowercase keywords; the rule's regexes only run when one of them occurs in the text. */
  anyOf?: string[];
  /** Regex tested against the ~100 characters before a match; a hit discards the match. */
  notAfter?: string;
  hostList?: string;
  hostListSeverity?: Severity;
  // unicode
  classes?: string[];
  minRun?: number;
  allow?: string[];
  decode?: "tags" | "zw" | "vs";
  // combo
  all?: string[];
  within?: number;
  // url
  sinks?: Array<"image" | "link" | "bare">;
  when?: "sensitive-placeholder" | "placeholder" | "encoded-data";
  // html / base64
  minWords?: number;
  minLength?: number;
}

export interface Finding {
  rule: string;
  category: Category;
  severity: Severity;
  title: string;
  message: string;
  /** UTF-16 offsets into the scanned text. */
  start: number;
  end: number;
  line: number;
  column: number;
  /** Short, sanitized excerpt: invisible characters shown as <U+XXXX>. */
  excerpt: string;
  /** Hidden text revealed by decoding (tag characters, zero-width, base64...). */
  decoded?: string;
  /** Where the text was hidden (html-comment, hidden-element, alt-text...). */
  hiddenBy?: string;
  path?: string;
}

export interface ScanOptions {
  context: ScanContext;
  path?: string;
  kind?: DocKind;
  disabled?: ReadonlySet<string>;
  /** Internal: depth of decoded-text sub-scans. */
  depth?: number;
}

export interface ScanStats {
  chars: number;
  truncated: boolean;
  ms: number;
}

export interface ScanResult {
  findings: Finding[];
  stats: ScanStats;
}
