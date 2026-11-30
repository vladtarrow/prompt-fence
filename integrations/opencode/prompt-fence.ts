/**
 * prompt-fence plugin for OpenCode (experimental).
 *
 * Copy dist/opencode-plugin.js into .opencode/plugins/ (project) or
 * ~/.config/opencode/plugins/ (global). It has no imports, so no install step.
 *
 * It appends a warning to a tool result that looks like prompt injection, or
 * with PROMPT_FENCE_MODE=redact replaces the flagged parts. It supports the
 * classic plugin API (a function returning { "tool.execute.after" }) and,
 * on a best-effort basis, the newer ctx.tool.hook("execute.after") API. Neither
 * has been tested against a live OpenCode build yet; see the README.
 */
import { redact } from "../../src/engine/sanitize.ts";
import { scanText } from "../../src/engine/scan.ts";
import { analyseToolOutput, DEFAULT_HOOK_OPTIONS, type HookOptions, shouldWarn, warningText } from "../../src/hooks/core.ts";

const mode = process.env.PROMPT_FENCE_MODE === "redact" ? "redact" : "warn";
const opts: HookOptions = { ...DEFAULT_HOOK_OPTIONS, mode };

function review(tool: string, args: unknown, text: string): string | undefined {
  try {
    const a = analyseToolOutput(tool, args, text, opts);
    if (!shouldWarn(a, opts)) return undefined;
    const note = `[prompt-fence] ${warningText(a, opts)}`;
    if (mode === "redact") {
      const { findings } = scanText(text, { context: "runtime" });
      return `${redact(text, findings, opts.blockAt)}\n\n${note}`;
    }
    return `${text}\n\n${note}`;
  } catch {
    return undefined; // never break the session
  }
}

type ClassicInput = { tool?: string; args?: unknown };
type ClassicOutput = { title?: string; output?: unknown; metadata?: unknown };
type V2Event = { tool?: string; input?: unknown; status?: string; result?: { output?: unknown; content?: unknown; metadata?: unknown } };
type V2Context = { tool?: { hook?: (name: string, cb: (e: V2Event) => void | Promise<void>) => Promise<unknown> } };

async function PromptFence(_ctx?: unknown) {
  return {
    "tool.execute.after": async (input: ClassicInput, output: ClassicOutput) => {
      if (!output || typeof output.output !== "string") return;
      const next = review(input?.tool ?? "tool", input?.args, output.output);
      if (next !== undefined) output.output = next;
    },
  };
}

Object.assign(PromptFence, {
  id: "prompt-fence",
  async setup(ctx: V2Context) {
    await ctx?.tool?.hook?.("execute.after", (event: V2Event) => {
      if (event?.status !== "completed" || !event.result) return;
      const r = event.result;
      if (typeof r.content === "string") {
        const next = review(event.tool ?? "tool", event.input, r.content);
        if (next !== undefined) event.result = { ...r, content: next };
      } else if (Array.isArray(r.content)) {
        const text = r.content.map((c: { type?: string; text?: string }) => (c?.type === "text" ? (c.text ?? "") : "")).join("\n");
        const next = review(event.tool ?? "tool", event.input, text);
        if (next !== undefined) event.result = { ...r, content: [{ type: "text", text: next }] };
      }
    });
  },
});

export default PromptFence;
