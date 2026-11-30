// Renders docs/demo.svg from a real run of `prompt-fence demo` (ANSI colours -> SVG).
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const r = spawnSync("bun", ["src/cli.ts", "demo", "--color"], { encoding: "utf8", env: { ...process.env, FORCE_COLOR: "1" } });
if (r.status !== 0) throw new Error(r.stderr);
const lines = r.stdout.replace(/\r/g, "").trimEnd().split("\n");
lines.unshift("\x1b[1;32m$\x1b[0m prompt-fence demo");

const PALETTE: Record<string, string> = { "31": "#ff6b6b", "32": "#6bdc8b", "33": "#f5c542", "36": "#5ad1e6", "97": "#ffffff" };
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const W = 8.4;
const H = 19;
let maxCols = 0;
const body: string[] = [];
lines.forEach((line, i) => {
  let x = 0;
  let style = { fg: "#d8dee9", bold: false, dim: false, bg: "" };
  const parts = line.split(/(\x1b\[[0-9;]*m)/);
  const spans: string[] = [];
  for (const p of parts) {
    const m = /^\x1b\[([0-9;]*)m$/.exec(p);
    if (m) {
      for (const code of (m[1] || "0").split(";")) {
        if (code === "0") style = { fg: "#d8dee9", bold: false, dim: false, bg: "" };
        else if (code === "1") style.bold = true;
        else if (code === "2") style.dim = true;
        else if (code === "41") style.bg = "#c0392b";
        else if (PALETTE[code]) style.fg = PALETTE[code]!;
      }
      continue;
    }
    if (!p) continue;
    const chars = [...p].length;
    const y = 40 + i * H;
    if (style.bg) body.push(`<rect x="${(16 + x * W).toFixed(1)}" y="${y - 14}" width="${(chars * W).toFixed(1)}" height="${H}" fill="${style.bg}"/>`);
    spans.push(`<tspan x="${(16 + x * W).toFixed(1)}" fill="${style.fg}"${style.bold ? ' font-weight="bold"' : ""}${style.dim ? ' opacity="0.6"' : ""}>${esc(p)}</tspan>`);
    x += chars;
  }
  maxCols = Math.max(maxCols, x);
  body.push(`<text y="${40 + i * H}" xml:space="preserve">${spans.join("")}</text>`);
});
const width = Math.ceil(32 + maxCols * W);
const height = 40 + lines.length * H + 10;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="ui-monospace, SFMono-Regular, Menlo, Consolas, monospace" font-size="14">
<rect width="100%" height="100%" rx="8" fill="#1e222a"/>
<circle cx="20" cy="16" r="5" fill="#ff5f56"/><circle cx="38" cy="16" r="5" fill="#ffbd2e"/><circle cx="56" cy="16" r="5" fill="#27c93f"/>
${body.join("\n")}
</svg>
`;
writeFileSync("docs/demo.svg", svg);
console.log(`wrote docs/demo.svg (${lines.length} lines, ${width}x${height}) from a real run`);
