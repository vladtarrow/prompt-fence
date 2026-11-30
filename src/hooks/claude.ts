import { redactValue } from "../engine/sanitize.ts";
import { analyseToolOutput, blockText, type HookOptions, inputPath, shouldBlock, shouldWarn, userSummary, warningText } from "./core.ts";

export interface HookResult {
  stdout?: string;
  stderr?: string;
  exitCode: number;
}

/**
 * Claude Code PostToolUse hook.
 * - warn:   hookSpecificOutput.additionalContext (next to the tool result) + systemMessage for the user.
 * - block:  decision "block" with a reason Claude sees; the original output stays in context.
 * - redact: block, plus hookSpecificOutput.updatedToolOutput, which replaces what Claude sees.
 * Always exits 0: a scanner failure must never break the session.
 */
export function claudeHook(input: unknown, opts: HookOptions): HookResult {
  if (!input || typeof input !== "object") return { exitCode: 0, stderr: "prompt-fence: hook input is not a JSON object" };
  const ev = input as Record<string, unknown>;
  if (ev.hook_event_name !== undefined && ev.hook_event_name !== "PostToolUse") return { exitCode: 0 };
  const tool = typeof ev.tool_name === "string" ? ev.tool_name : "unknown";
  const a = analyseToolOutput(tool, ev.tool_input, ev.tool_response, opts);
  if (!shouldWarn(a, opts)) return { exitCode: 0 };
  const block = shouldBlock(a, opts);
  if (!block) {
    return {
      exitCode: 0,
      stdout: JSON.stringify({
        systemMessage: userSummary(a, opts, "warned"),
        hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: warningText(a, opts) },
      }),
    };
  }
  const redact = opts.mode === "redact";
  const out: Record<string, unknown> = {
    decision: "block",
    reason: blockText(a, opts, redact),
    systemMessage: userSummary(a, opts, redact ? "redacted" : "blocked"),
  };
  if (redact) {
    out.hookSpecificOutput = {
      hookEventName: "PostToolUse",
      updatedToolOutput: redactValue(ev.tool_response, { context: "runtime", min: opts.blockAt, path: inputPath(ev.tool_input), disabled: opts.disabled }),
    };
  }
  return { exitCode: 0, stdout: JSON.stringify(out) };
}
