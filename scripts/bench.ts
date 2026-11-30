// Throughput of the scanner and end-to-end latency of the hook command.
//   bun scripts/bench.ts [path/to/prompt-fence(.exe)]
// Prints a Markdown table; numbers depend on the machine.
import { spawnSync } from "node:child_process";
import { scanText } from "../src/engine/scan.ts";

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

function throughput(name: string, text: string, runs = 5) {
  scanText(text, { context: "runtime" });
  const ts: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    scanText(text, { context: "runtime" });
    ts.push(performance.now() - t0);
  }
  const ms = median(ts);
  return `| ${name} | ${(text.length / 1024).toFixed(0)} KB | ${ms.toFixed(1)} ms | ${(text.length / 1024 / 1024 / (ms / 1000)).toFixed(1)} MB/s |`;
}

const para = "The service exposes a REST API. Send a GET request to /v1/items to list items; each item has an id, a name and a price. Errors use standard HTTP status codes.\n";
const html = `<div class="card"><h2>Item</h2><p>${para}</p><a href="https://example.com/items/1">Details</a></div>\n`;
const code = "export function add(a: number, b: number): number {\n  // add two numbers\n  return a + b;\n}\n";
const mixed = "Ünïcödé text with emoji 👍 and 中文 characters, plus a URL https://example.com/a?b=c.\n";

const rows = [
  throughput("English prose", para.repeat(6000)),
  throughput("HTML page", html.repeat(3000)),
  throughput("TypeScript", code.repeat(10000)),
  throughput("Mixed Unicode", mixed.repeat(10000)),
  throughput("Typical WebFetch result", para.repeat(40)),
];
console.log("| Input | Size | Median time | Throughput |\n|---|---|---|---|\n" + rows.join("\n"));

const hookInput = JSON.stringify({
  hook_event_name: "PostToolUse",
  tool_name: "WebFetch",
  tool_input: { url: "https://example.com", prompt: "summarize" },
  tool_response: { result: para.repeat(40), code: 200 },
});
const targets: Array<[string, string[]]> = [["node dist/prompt-fence.mjs", ["node", "dist/prompt-fence.mjs"]]];
if (process.argv[2]) targets.push([process.argv[2], [process.argv[2]]]);
console.log("\n| Hook command | Median wall time (20 runs) |\n|---|---|");
for (const [label, cmd] of targets) {
  const ts: number[] = [];
  for (let i = 0; i < 21; i++) {
    const t0 = performance.now();
    const r = spawnSync(cmd[0]!, [...cmd.slice(1), "hook", "claude"], { input: hookInput });
    if (r.status !== 0) throw new Error(`${label} exited ${r.status}: ${r.stderr}`);
    if (i > 0) ts.push(performance.now() - t0);
  }
  console.log(`| \`${label} hook claude\` | ${median(ts).toFixed(0)} ms |`);
}
