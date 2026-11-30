import { closeSync, lstatSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { matchesAny } from "../engine/glob.ts";
import { defaultRegistry, type Registry } from "../engine/rules.ts";
import { scanText } from "../engine/scan.ts";
import type { Finding, ScanContext } from "../engine/types.ts";

export const DEFAULT_SKIP_DIRS = [".git", "node_modules", ".hg", ".svn", "__pycache__", ".venv", "venv", ".mypy_cache", ".pytest_cache", ".ruff_cache", ".tox"];
const BINARY_EXT = new Set("png jpg jpeg gif bmp ico webp avif tif tiff psd woff woff2 ttf otf eot zip gz tgz bz2 xz 7z rar zst jar war exe dll so dylib a lib o obj class pyc pyo wasm pdf mp3 mp4 m4a wav ogg flac webm mov avi mkv sqlite db bin dat iso dmg msi pkg deb rpm node gguf safetensors onnx pt pth npy npz parquet".split(" "));

export interface FileScanOptions {
  context: ScanContext;
  maxFileSize: number;
  exclude: string[];
  includeAll: boolean;
  disabled?: ReadonlySet<string>;
  registry?: Registry;
}

export interface FileScanResult {
  findings: Finding[];
  files: number;
  bytes: number;
  skipped: number;
  ms: number;
}

/** Decode file bytes: UTF-8 (BOM stripped) or UTF-16 with a BOM. Undefined for binary content. */
export function decodeBytes(buf: Uint8Array): string | undefined {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder("utf-16le").decode(buf.subarray(2));
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder("utf-16be").decode(buf.subarray(2));
  const head = buf.subarray(0, 8000);
  if (head.includes(0)) return undefined;
  const start = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf ? 3 : 0;
  return new TextDecoder("utf-8", { fatal: false }).decode(buf.subarray(start));
}

function toPosix(p: string): string {
  return sep === "\\" ? p.split("\\").join("/") : p;
}

function readHead(path: string, n: number): Uint8Array {
  const fd = openSync(path, "r");
  try {
    const buf = new Uint8Array(n);
    const got = readSync(fd, buf, 0, n, 0);
    return buf.subarray(0, got);
  } finally {
    closeSync(fd);
  }
}

export function listFiles(root: string, opts: Pick<FileScanOptions, "exclude" | "includeAll">): string[] {
  const out: string[] = [];
  const skip = new Set(opts.includeAll ? [".git"] : DEFAULT_SKIP_DIRS);
  const ignoreFile = join(root, ".prompt-fenceignore");
  const exclude = [...opts.exclude];
  try {
    for (const line of readFileSync(ignoreFile, "utf8").split(/\r?\n/)) {
      const t = line.trim();
      if (t && !t.startsWith("#")) exclude.push(t.endsWith("/") ? t + "**" : t);
    }
  } catch {
    /* no ignore file */
  }
  const walk = (dir: string) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      const abs = join(dir, e.name);
      const rel = toPosix(relative(root, abs));
      if (e.isSymbolicLink()) continue; // never follow links out of the folder under review
      if (e.isDirectory()) {
        if (skip.has(e.name) || matchesAny(rel + "/", exclude) || matchesAny(rel, exclude)) continue;
        walk(abs);
      } else if (e.isFile()) {
        if (matchesAny(rel, exclude)) continue;
        out.push(abs);
      }
    }
  };
  walk(root);
  return out;
}

/** Scan files and folders. Paths in findings are relative to the folder given (or to cwd for files). */
export function scanPaths(paths: string[], opts: FileScanOptions): FileScanResult {
  const t0 = performance.now();
  const reg = opts.registry ?? defaultRegistry();
  const binaryRule = reg.byId.get("binary-file");
  const largeRule = reg.byId.get("large-file-skipped");
  const findings: Finding[] = [];
  let files = 0;
  let bytes = 0;
  let skipped = 0;
  const fileFinding = (rule: typeof binaryRule, rel: string, message: string) => {
    if (!rule || opts.disabled?.has(rule.id) || !rule.contexts.includes(opts.context)) return;
    findings.push({ rule: rule.id, category: rule.category, severity: rule.severity, title: rule.title, message, start: 0, end: 0, line: 1, column: 1, excerpt: "", path: rel });
  };
  for (const p of paths) {
    const abs = resolve(p);
    let st;
    try {
      st = lstatSync(abs);
    } catch {
      throw new Error(`no such file or folder: ${p}`);
    }
    const isDir = st.isDirectory() || (st.isSymbolicLink() && statSync(abs).isDirectory());
    // Paths are relative to the working directory (the repo root in CI) so SARIF locations resolve;
    // a folder outside it uses the folder itself as the base.
    const fromCwd = relative(process.cwd(), abs);
    const inside = fromCwd === "" || (!fromCwd.startsWith("..") && !isAbsolute(fromCwd));
    const base = inside ? process.cwd() : isDir ? abs : process.cwd();
    const list = isDir ? listFiles(abs, opts) : [abs];
    for (const f of list) {
      const rel = toPosix(relative(base, f)) || f;
      let size: number;
      try {
        size = statSync(f).size;
      } catch {
        continue;
      }
      const ext = f.slice(f.lastIndexOf(".") + 1).toLowerCase();
      if (BINARY_EXT.has(ext)) {
        fileFinding(binaryRule, rel, `binary file (${ext}, ${size} bytes) was not scanned`);
        skipped++;
        continue;
      }
      if (size > opts.maxFileSize) {
        // Still sniff the head: a huge text file is unusual in a skill.
        const head = readHead(f, 8000);
        if (head.includes(0)) fileFinding(binaryRule, rel, `binary file (${size} bytes) was not scanned`);
        else fileFinding(largeRule, rel, `${size} bytes is over --max-file-size ${opts.maxFileSize}; not scanned`);
        skipped++;
        continue;
      }
      const buf = readFileSync(f);
      const text = decodeBytes(buf);
      if (text === undefined) {
        fileFinding(binaryRule, rel, `binary file (${size} bytes) was not scanned`);
        skipped++;
        continue;
      }
      files++;
      bytes += size;
      const r = scanText(text, { context: opts.context, path: rel, disabled: opts.disabled }, reg);
      for (const fd of r.findings) findings.push({ ...fd, path: rel });
    }
  }
  return { findings, files, bytes, skipped, ms: performance.now() - t0 };
}
