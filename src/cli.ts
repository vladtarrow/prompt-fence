#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { DEMO_SAMPLES } from "./demo.ts";
import { buildRegistry, parsePackText, type Registry, RuleError } from "./engine/rules.ts";
import { scanText } from "./engine/scan.ts";
import { type Finding, isSeverity, type ScanContext, type Severity, sevRank } from "./engine/types.ts";
import { scanPaths } from "./fs/files.ts";
import { claudeHook, type HookResult } from "./hooks/claude.ts";
import { DEFAULT_HOOK_OPTIONS, type HookMode, type HookOptions } from "./hooks/core.ts";
import { geminiHook } from "./hooks/gemini.ts";
import { renderJson, renderSarif, renderText, type ReportInput } from "./report/report.ts";
import { VERSION } from "./version.ts";

const HELP = `prompt-fence ${VERSION}
Catch prompt injection and Unicode smuggling in what your agent reads, before it acts.

Usage:
  prompt-fence scan [path ...]        Review files or folders (a skill, plugin or MCP repo) before you install them
  prompt-fence scan -                 Scan text from stdin, e.g. a web page or tool output
  prompt-fence hook claude            Claude Code PostToolUse hook (reads the hook JSON on stdin)
  prompt-fence hook gemini            Gemini CLI AfterTool hook (reads the hook JSON on stdin)
  prompt-fence rules [--format md|json]   List the detection rules
  prompt-fence demo                   Scan built-in, harmless sample attacks

Scan options:
  --format text|json|sarif   Output format (default: text)
  -o, --output <file>        Write the report to a file
  --fail-on <severity|none>  Exit 1 when a finding is at or above this (default: high)
  --min-severity <severity>  Hide findings below this (default: low)
  --context runtime|review   Rule set to apply (default: review for paths, runtime for stdin)
  --rules <file>             Extra rule pack (JSON, or YAML with the binary); repeatable
  --disable <id,...>         Turn rules off
  --exclude <glob>           Skip matching paths; repeatable (also read from .prompt-fenceignore)
  --max-file-size <bytes>    Skip larger files (default: 5000000)
  --all                      Also scan node_modules, .venv and similar folders
  --color / --no-color       Force or disable colour

Hook options:
  --mode warn|block|redact   warn (default) tells the model; block also stops the turn;
                             redact replaces the flagged output before the model sees it
  --warn-at <severity>       Lowest severity that triggers a warning (default: medium)
  --block-at <severity>      Lowest severity that blocks or redacts (default: high)

Severities: info, low, medium, high, critical.
Docs: https://github.com/vladtarrow/prompt-fence`;

class UsageError extends Error {}

interface Parsed {
  positional: string[];
  flags: Map<string, string[]>;
}

const VALUE_FLAGS = new Set(["format", "output", "o", "fail-on", "min-severity", "context", "rules", "disable", "exclude", "max-file-size", "mode", "warn-at", "block-at"]);
const BOOL_FLAGS = new Set(["all", "color", "no-color", "help", "h", "version", "v", "quiet"]);

export function parseArgs(argv: string[]): Parsed {
  const positional: string[] = [];
  const flags = new Map<string, string[]>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "-" || !a.startsWith("-")) {
      positional.push(a);
      continue;
    }
    if (a === "--") {
      positional.push(...argv.slice(i + 1));
      break;
    }
    let name = a.replace(/^--?/, "");
    let value: string | undefined;
    const eq = name.indexOf("=");
    if (eq !== -1) {
      value = name.slice(eq + 1);
      name = name.slice(0, eq);
    }
    if (BOOL_FLAGS.has(name)) {
      flags.set(name, ["true"]);
      continue;
    }
    if (!VALUE_FLAGS.has(name)) throw new UsageError(`unknown option --${name}`);
    if (value === undefined) {
      value = argv[++i];
      if (value === undefined) throw new UsageError(`--${name} needs a value`);
    }
    flags.set(name, [...(flags.get(name) ?? []), value]);
  }
  return { positional, flags };
}

const one = (p: Parsed, ...names: string[]) => {
  for (const n of names) {
    const v = p.flags.get(n);
    if (v) return v[v.length - 1];
  }
  return undefined;
};

function severityFlag(p: Parsed, name: string, fallback: Severity): Severity {
  const v = one(p, name);
  if (v === undefined) return fallback;
  if (!isSeverity(v)) throw new UsageError(`--${name} must be one of info, low, medium, high, critical`);
  return v;
}

function registryFrom(p: Parsed): Registry {
  const files = p.flags.get("rules") ?? [];
  if (!files.length) return buildRegistry();
  const packs = files.map((f) => {
    try {
      return parsePackText(readFileSync(f, "utf8"), f);
    } catch (e) {
      if (e instanceof RuleError) throw e;
      throw new UsageError(`cannot read rule pack ${f}: ${(e as Error).message}`);
    }
  });
  return buildRegistry(packs);
}

function disabledFrom(p: Parsed): Set<string> {
  return new Set((p.flags.get("disable") ?? []).flatMap((s) => s.split(",")).map((s) => s.trim()).filter(Boolean));
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(typeof c === "string" ? Buffer.from(c) : (c as Buffer));
  const buf = Buffer.concat(chunks);
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder("utf-16le").decode(buf.subarray(2));
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder("utf-16be").decode(buf.subarray(2));
  const start = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf ? 3 : 0;
  return new TextDecoder("utf-8").decode(buf.subarray(start));
}

function useColor(p: Parsed, toFile: boolean): boolean {
  if (p.flags.has("no-color") || process.env.NO_COLOR) return false;
  if (p.flags.has("color") || process.env.FORCE_COLOR) return true;
  return !toFile && !!process.stdout.isTTY;
}

function emitReport(p: Parsed, r: ReportInput, reg: Registry): void {
  const format = one(p, "format") ?? "text";
  const outFile = one(p, "output", "o");
  let text: string;
  if (format === "json") text = renderJson(r);
  else if (format === "sarif") text = renderSarif(r, reg);
  else if (format === "text") text = renderText(r, useColor(p, !!outFile));
  else throw new UsageError("--format must be text, json or sarif");
  if (outFile) {
    writeFileSync(outFile, text);
    if (format !== "text") process.stderr.write(`prompt-fence: wrote ${format} report to ${outFile}\n`);
  } else process.stdout.write(text);
}

function exitFor(findings: Finding[], failOn: Severity | "none"): number {
  if (failOn === "none") return 0;
  return findings.some((f) => sevRank(f.severity) >= sevRank(failOn)) ? 1 : 0;
}

async function cmdScan(p: Parsed): Promise<number> {
  const reg = registryFrom(p);
  const failOnRaw = one(p, "fail-on") ?? "high";
  if (failOnRaw !== "none" && !isSeverity(failOnRaw)) throw new UsageError("--fail-on must be a severity or none");
  const failOn = failOnRaw as Severity | "none";
  const minSeverity = severityFlag(p, "min-severity", "low");
  const ctxFlag = one(p, "context");
  if (ctxFlag && ctxFlag !== "runtime" && ctxFlag !== "review") throw new UsageError("--context must be runtime or review");
  const disabled = disabledFrom(p);
  const targets = p.positional.slice(1);
  if (targets.length === 0) targets.push(".");
  if (targets.includes("-")) {
    if (targets.length > 1) throw new UsageError("use either - (stdin) or paths, not both");
    const text = await readStdin();
    const context = (ctxFlag as ScanContext) ?? "runtime";
    const r = scanText(text, { context, disabled }, reg);
    const findings = r.findings.map((f) => ({ ...f, path: "stdin" }));
    emitReport(p, { findings, ms: r.stats.ms, failOn, minSeverity, source: `stdin (${text.length} chars)` }, reg);
    return exitFor(findings, failOn);
  }
  const maxRaw = one(p, "max-file-size");
  const maxFileSize = maxRaw === undefined ? 5_000_000 : Number(maxRaw);
  if (!Number.isFinite(maxFileSize) || maxFileSize <= 0) throw new UsageError("--max-file-size must be a positive number of bytes");
  const res = scanPaths(targets, {
    context: (ctxFlag as ScanContext) ?? "review",
    maxFileSize,
    exclude: p.flags.get("exclude") ?? [],
    includeAll: p.flags.has("all"),
    disabled,
    registry: reg,
  });
  emitReport(p, { findings: res.findings, files: res.files, bytes: res.bytes, skipped: res.skipped, ms: res.ms, failOn, minSeverity, source: targets.join(" ") }, reg);
  return exitFor(res.findings, failOn);
}

async function cmdHook(p: Parsed): Promise<number> {
  let result: HookResult;
  try {
    // Option errors also fail open: exit 2 from a PostToolUse hook would put stderr into the model's context.
    const agent = p.positional[1];
    if (agent !== "claude" && agent !== "gemini") throw new UsageError("usage: prompt-fence hook claude|gemini [--mode warn|block|redact]");
    const mode = (one(p, "mode") ?? DEFAULT_HOOK_OPTIONS.mode) as HookMode;
    if (!["warn", "block", "redact"].includes(mode)) throw new UsageError("--mode must be warn, block or redact");
    const opts: HookOptions = {
      mode,
      warnAt: severityFlag(p, "warn-at", DEFAULT_HOOK_OPTIONS.warnAt),
      blockAt: severityFlag(p, "block-at", DEFAULT_HOOK_OPTIONS.blockAt),
      disabled: disabledFrom(p),
    };
    const raw = await readStdin();
    const input = JSON.parse(raw);
    result = agent === "claude" ? claudeHook(input, opts) : geminiHook(input, opts);
  } catch (e) {
    // Fail open: a broken hook must not break the agent session.
    result = { exitCode: 0, stderr: `prompt-fence: could not check this tool result (${(e as Error).message})` };
  }
  if (result.stdout) process.stdout.write(result.stdout + "\n");
  if (result.stderr) process.stderr.write(result.stderr + "\n");
  return result.exitCode;
}

function cmdRules(p: Parsed): number {
  const reg = registryFrom(p);
  const format = one(p, "format") ?? "text";
  const rules = reg.rules.filter((r) => r.report);
  if (format === "json") {
    process.stdout.write(JSON.stringify(rules.map(({ tests: _t, ...r }) => r), null, 2) + "\n");
  } else if (format === "md") {
    const out = ["# Rules", "", `Generated by \`prompt-fence rules --format md\` (${VERSION}). Rules live in [\`rules/\`](../rules).`, ""];
    out.push("| Rule | Category | Severity | Applies to | Title |", "|---|---|---|---|---|");
    for (const r of rules) out.push(`| [\`${r.id}\`](#${r.id}) | ${r.category} | ${r.severity} | ${r.contexts.join(", ")} | ${r.title} |`);
    for (const r of rules) {
      out.push("", `## ${r.id}`, "", `**${r.title}**. Category \`${r.category}\`, severity \`${r.severity}\`${r.cwe ? `, ${r.cwe}` : ""}. Pack: [\`rules/${r.pack}.yaml\`](../rules/${r.pack}.yaml).`, "", r.description);
      if (r.adjust.length) out.push("", "Severity adjustments: " + r.adjust.map((a) => `${[a.context, a.kind && [a.kind].flat().join("/"), a.path, a.rtl ? "right-to-left text" : ""].filter(Boolean).join(" + ")} -> ${a.severity}`).join("; ") + ".");
    }
    process.stdout.write(out.join("\n") + "\n");
  } else {
    for (const r of rules) process.stdout.write(`${r.severity.padEnd(8)} ${r.id.padEnd(30)} ${r.category.padEnd(13)} ${r.title}\n`);
  }
  return 0;
}

function cmdDemo(p: Parsed): number {
  const reg = registryFrom(p);
  const t0 = performance.now();
  const findings: Finding[] = [];
  let bytes = 0;
  for (const s of DEMO_SAMPLES) {
    bytes += Buffer.byteLength(s.text);
    for (const f of scanText(s.text, { context: s.context, path: s.path }, reg).findings) findings.push({ ...f, path: s.path });
  }
  process.stdout.write(
    renderText({ findings, files: DEMO_SAMPLES.length, bytes, ms: performance.now() - t0, failOn: "none", minSeverity: severityFlag(p, "min-severity", "low"), source: "demo" }, useColor(p, false)),
  );
  return 0;
}

export async function main(argv: string[]): Promise<number> {
  try {
    const p = parseArgs(argv);
    if (p.flags.has("version") || p.flags.has("v")) {
      process.stdout.write(VERSION + "\n");
      return 0;
    }
    const cmd = p.positional[0];
    if (!cmd || p.flags.has("help") || p.flags.has("h")) {
      process.stdout.write(HELP + "\n");
      return cmd || p.flags.has("help") || p.flags.has("h") ? 0 : 2;
    }
    if (cmd === "scan") return await cmdScan(p);
    if (cmd === "hook") return await cmdHook(p);
    if (cmd === "rules") return cmdRules(p);
    if (cmd === "demo") return cmdDemo(p);
    throw new UsageError(`unknown command "${cmd}"`);
  } catch (e) {
    if (argv[0] === "hook") {
      // Hooks always exit 0 (see cmdHook).
      process.stderr.write(`prompt-fence: could not check this tool result (${(e as Error).message})\n`);
      return 0;
    }
    if (e instanceof UsageError || e instanceof RuleError) {
      process.stderr.write(`prompt-fence: ${e.message}\nRun "prompt-fence --help" for usage.\n`);
      return 2;
    }
    process.stderr.write(`prompt-fence: ${(e as Error).message}\n`);
    return 2;
  }
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  () => {
    process.exitCode = 2;
  },
);
