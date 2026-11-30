import { redactValue } from "../engine/sanitize.ts";
import { analyseToolOutput, blockText, clamp, collectStrings, type HookOptions, inputPath, shouldBlock, shouldWarn, userSummary, warningText } from "./core.ts";
import type { HookResult } from "./claude.ts";

/**
 * Gemini CLI AfterTool hook.
 * - warn:   hookSpecificOutput.additionalContext, appended to the tool result for the model.
 * - block:  decision "deny"; the reason replaces the tool result the model sees.
 * - redact: decision "deny" with a reason that carries a redacted copy of the result.
 */
export function geminiHook(input: unknown, opts: HookOptions): HookResult {
  if (!input || typeof input !== "object") return { exitCode: 0, stderr: "prompt-fence: hook input is not a JSON object" };
  const ev = input as Record<string, unknown>;
  if (ev.hook_event_name !== undefined && ev.hook_event_name !== "AfterTool") return { exitCode: 0 };
  const tool = typeof ev.tool_name === "string" ? ev.tool_name : "unknown";
  const response = ev.tool_response as Record<string, unknown> | undefined;
  // The model reads llmContent; returnDisplay is what the terminal shows.
  const forModel = response && typeof response === "object" && "llmContent" in response ? { llmContent: response.llmContent } : response;
  const a = analyseToolOutput(tool, ev.tool_input, forModel, opts);
  if (!shouldWarn(a, opts)) return { exitCode: 0 };
  if (!shouldBlock(a, opts)) {
    return {
      exitCode: 0,
      stdout: JSON.stringify({
        systemMessage: userSummary(a, opts, "warned"),
        hookSpecificOutput: { hookEventName: "AfterTool", additionalContext: warningText(a, opts) },
      }),
    };
  }
  const redact = opts.mode === "redact";
  let reason = blockText(a, opts, redact);
  if (redact) {
    const cleaned = collectStrings(redactValue(forModel, { context: "runtime", min: opts.blockAt, path: inputPath(ev.tool_input), disabled: opts.disabled }))
      .map((p) => p.text)
      .join("\n");
    reason = clamp(`${reason}\n\n--- redacted tool output ---\n${cleaned}`, 60_000);
  }
  return {
    exitCode: 0,
    stdout: JSON.stringify({ decision: "deny", reason, systemMessage: userSummary(a, opts, redact ? "redacted" : "blocked") }),
  };
}
