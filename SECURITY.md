# Security

## What prompt-fence does with your data

- It reads the files, folders or stdin you give it, and the hook JSON your agent sends it.
- It makes **no network requests** and writes nothing except the report file you ask for with `-o`.
- It never executes the code it scans.

## Limits

prompt-fence is a rule-based tripwire, not a guarantee. Reworded prompt injections can avoid every rule, so treat "no findings" as "nothing known was found". In warn and block mode the model still receives the original tool output. Only redact mode replaces it, and only where the agent supports that (Claude Code `updatedToolOutput`, Gemini CLI `deny`).

## Reporting a vulnerability

Please use GitHub's private vulnerability reporting on this repository (Security tab, "Report a vulnerability"). Rule bypasses are welcome as normal issues, with an inert sample.
