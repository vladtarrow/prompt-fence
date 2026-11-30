// False-positive check on real files you already have, e.g. an npm or pip cache.
//   bun scripts/wild.ts <folder> [--context runtime|review] [--max N]
// Prints how many text files get a finding at medium or higher, grouped by rule,
// and lists them so you can read each one. Nothing is written or sent anywhere.
import { scanPaths } from "../src/fs/files.ts";
import { sevRank, type ScanContext } from "../src/engine/types.ts";

const args = process.argv.slice(2);
const dir = args.find((a) => !a.startsWith("--"));
if (!dir) {
  console.error("usage: bun scripts/wild.ts <folder> [--context runtime|review]");
  process.exit(2);
}
const ci = args.indexOf("--context");
const context = (ci >= 0 ? args[ci + 1] : "runtime") as ScanContext;
const r = scanPaths([dir], { context, maxFileSize: 2_000_000, exclude: [], includeAll: true });
const flagged = new Map<string, Set<string>>();
for (const f of r.findings) {
  if (sevRank(f.severity) < sevRank("medium")) continue;
  const s = flagged.get(f.rule) ?? new Set<string>();
  s.add(f.path ?? "?");
  flagged.set(f.rule, s);
}
const files = new Set([...flagged.values()].flatMap((s) => [...s]));
console.log(`${context}: ${r.files} text files, ${(r.bytes / 1024 / 1024).toFixed(1)} MB in ${(r.ms / 1000).toFixed(1)} s; ${files.size} files (${((files.size / Math.max(r.files, 1)) * 100).toFixed(2)}%) with a finding at medium or higher`);
for (const [rule, s] of [...flagged.entries()].sort((a, b) => b[1].size - a[1].size)) {
  console.log(`  ${rule}: ${s.size}`);
  for (const p of [...s].slice(0, 8)) console.log(`    ${p}`);
}
