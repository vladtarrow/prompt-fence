import type { DocKind } from "./types.ts";

const CODE = new Set("js mjs cjs ts mts cts tsx jsx py pyw rb go rs java kt kts cs fs c h cc cpp cxx hpp php sh bash zsh fish ps1 psm1 psd1 bat cmd lua pl pm swift scala r dart vue svelte sql gradle groovy tf nix ex exs erl hs ml clj zig nim jl coffee elm sol awk".split(" "));
const DATA = new Set("json jsonc json5 jsonl ndjson yaml yml toml xml csv tsv ini cfg conf lock properties plist ipynb".split(" "));
const MARKDOWN = new Set("md mdx markdown rst adoc asciidoc org".split(" "));
const HTML = new Set("html htm xhtml svg shtml".split(" "));
const CODE_NAMES = new Set(["dockerfile", "makefile", "justfile", "rakefile", "gemfile", "jenkinsfile", "vagrantfile", "procfile"]);

export function kindFromPath(path: string | undefined): DocKind | undefined {
  if (!path) return undefined;
  const base = path.replace(/\\/g, "/").split("/").pop()!.toLowerCase();
  if (CODE_NAMES.has(base) || base.startsWith("dockerfile.")) return "code";
  const dot = base.lastIndexOf(".");
  if (dot <= 0 && !base.startsWith(".")) return undefined;
  const ext = base.slice(dot + 1);
  if (CODE.has(ext)) return "code";
  if (DATA.has(ext)) return "data";
  if (MARKDOWN.has(ext)) return "markdown";
  if (HTML.has(ext)) return "html";
  if (ext === "txt" || ext === "log") return "prose";
  return undefined;
}

export function sniffKind(text: string): DocKind {
  const head = text.slice(0, 2000).trimStart();
  if (/^<(?:!doctype\s+html|html|head|body|svg)\b/i.test(head)) return "html";
  const first = head[0];
  const tail = text.trimEnd().slice(-1);
  if ((first === "{" && tail === "}") || (first === "[" && tail === "]")) return "data";
  if (/^#{1,6}\s|\]\(https?:|^```|^\s*[-*]\s+\[[ x]\]/m.test(head)) return "markdown";
  if ((head.match(/<\/?(?:div|span|p|a|img|table|ul|li)\b/gi)?.length ?? 0) >= 3) return "html";
  return "prose";
}

export function docKind(text: string, path?: string, given?: DocKind): DocKind {
  return given ?? kindFromPath(path) ?? sniffKind(text);
}
