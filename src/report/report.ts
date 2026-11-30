import type { Registry } from "../engine/rules.ts";
import { type Finding, type Severity, SEVERITIES, sevRank } from "../engine/types.ts";
import { VERSION } from "../version.ts";

export interface ReportInput {
  findings: Finding[];
  files?: number;
  bytes?: number;
  skipped?: number;
  ms: number;
  failOn: Severity | "none";
  minSeverity: Severity;
  source: string;
}

const COLORS: Record<Severity, string> = { critical: "\x1b[1;97;41m", high: "\x1b[1;31m", medium: "\x1b[33m", low: "\x1b[36m", info: "\x1b[2m" };
const RESET = "\x1b[0m";
const DIM = "\x1b[2m";
const BOLD = "\x1b[1m";

export function sortFindings(fs: Finding[]): Finding[] {
  return [...fs].sort((a, b) => (a.path ?? "").localeCompare(b.path ?? "") || a.line - b.line || a.column - b.column || sevRank(b.severity) - sevRank(a.severity));
}

export function summaryCounts(fs: readonly Finding[]): string {
  const parts: string[] = [];
  for (const s of [...SEVERITIES].reverse()) {
    const n = fs.filter((f) => f.severity === s).length;
    if (n) parts.push(`${n} ${s}`);
  }
  return parts.join(", ") || "none";
}

export function renderText(r: ReportInput, color: boolean): string {
  const c = (code: string, s: string) => (color ? code + s + RESET : s);
  const shown = sortFindings(r.findings.filter((f) => sevRank(f.severity) >= sevRank(r.minSeverity)));
  const lines: string[] = [];
  const scanned = r.files !== undefined ? `${r.files} file${r.files === 1 ? "" : "s"}, ${formatBytes(r.bytes ?? 0)}` : r.source;
  lines.push(c(DIM, `prompt-fence ${VERSION}  scanned ${scanned} in ${Math.round(r.ms)} ms`));
  let lastPath: string | undefined = "\0";
  for (const f of shown) {
    if (f.path !== lastPath && f.path) {
      lines.push("");
      lines.push(c(BOLD, f.path));
      lastPath = f.path;
    } else if (lastPath === "\0") {
      lines.push("");
      lastPath = f.path;
    }
    const sev = f.severity.toUpperCase().padEnd(8);
    lines.push(`  ${c(COLORS[f.severity], sev)} ${f.rule.padEnd(26)} ${c(DIM, `${f.line}:${f.column}`)}`);
    lines.push(`           ${f.message}`);
    if (f.excerpt) lines.push(c(DIM, `           ${f.excerpt}`));
  }
  lines.push("");
  const hidden = r.findings.length - shown.length;
  const fail = r.failOn !== "none" && r.findings.some((f) => sevRank(f.severity) >= sevRank(r.failOn as Severity));
  lines.push(
    `${shown.length ? c(BOLD, `${shown.length} finding${shown.length === 1 ? "" : "s"}`) : c(BOLD, "No findings")}${shown.length ? ` (${summaryCounts(shown)})` : ""}` +
      (hidden ? c(DIM, `, ${hidden} below --min-severity ${r.minSeverity}`) : "") +
      (r.skipped ? c(DIM, `, ${r.skipped} file${r.skipped === 1 ? "" : "s"} not scanned`) : "") +
      (fail ? `  ${c(COLORS.high, `exit 1 (--fail-on ${r.failOn})`)}` : ""),
  );
  return lines.join("\n") + "\n";
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function renderJson(r: ReportInput): string {
  const findings = sortFindings(r.findings.filter((f) => sevRank(f.severity) >= sevRank(r.minSeverity)));
  return (
    JSON.stringify(
      {
        tool: "prompt-fence",
        version: VERSION,
        scanned: { files: r.files, bytes: r.bytes, skipped: r.skipped, ms: Math.round(r.ms) },
        summary: Object.fromEntries(SEVERITIES.map((s) => [s, findings.filter((f) => f.severity === s).length])),
        findings: findings.map(({ start, end, ...rest }) => ({ ...rest, offset: start, length: end - start })),
      },
      null,
      2,
    ) + "\n"
  );
}

const SARIF_LEVEL: Record<Severity, "error" | "warning" | "note"> = { critical: "error", high: "error", medium: "warning", low: "note", info: "note" };
const SECURITY_SEVERITY: Record<Severity, string> = { critical: "9.5", high: "8.0", medium: "5.5", low: "3.0", info: "1.0" };

export function renderSarif(r: ReportInput, reg: Registry): string {
  const findings = sortFindings(r.findings.filter((f) => sevRank(f.severity) >= sevRank(r.minSeverity)));
  const used = [...new Set(findings.map((f) => f.rule))];
  const rules = reg.rules.filter((x) => x.report);
  const index = new Map(rules.map((x, i) => [x.id, i]));
  const sarif = {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "prompt-fence",
            semanticVersion: VERSION,
            informationUri: "https://github.com/vladtarrow/prompt-fence",
            rules: rules.map((x) => ({
              id: x.id,
              name: x.id
                .split("-")
                .map((w) => w[0]!.toUpperCase() + w.slice(1))
                .join(""),
              shortDescription: { text: x.title },
              fullDescription: { text: x.description },
              helpUri: `https://github.com/vladtarrow/prompt-fence/blob/main/docs/rules.md#${x.id}`,
              help: { text: x.description, markdown: `**${x.title}**\n\n${x.description}` },
              defaultConfiguration: { level: SARIF_LEVEL[x.severity] },
              properties: {
                tags: ["security", "prompt-injection", x.category, ...(x.cwe ? [`external/cwe/${x.cwe.toLowerCase()}`] : [])],
                "security-severity": SECURITY_SEVERITY[x.severity],
                precision: x.severity === "info" ? "low" : "medium",
              },
            })),
          },
        },
        results: findings
          .filter((f) => index.has(f.rule))
          .map((f) => ({
            ruleId: f.rule,
            ruleIndex: index.get(f.rule),
            level: SARIF_LEVEL[f.severity],
            message: { text: `${f.message}${f.excerpt ? `\nExcerpt: ${f.excerpt}` : ""}` },
            locations: [
              {
                physicalLocation: {
                  artifactLocation: { uri: (f.path ?? "stdin").replace(/\\/g, "/").split("/").map(encodeURIComponent).join("/"), uriBaseId: "%SRCROOT%" },
                  region: { startLine: f.line, startColumn: f.column },
                },
              },
            ],
            properties: { severity: f.severity, "security-severity": SECURITY_SEVERITY[f.severity], ...(f.hiddenBy ? { hiddenBy: f.hiddenBy } : {}) },
          })),
        columnKind: "utf16CodeUnits",
        properties: { rulesUsed: used },
      },
    ],
  };
  return JSON.stringify(sarif, null, 2) + "\n";
}
