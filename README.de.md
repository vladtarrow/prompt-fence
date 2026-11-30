[English](README.md) | [简体中文](README.zh-CN.md) | [Español](README.es.md) | **Deutsch** | [Français](README.fr.md) | [Italiano](README.it.md) | [Português](README.pt-BR.md)

# prompt-fence

**Erkennt Prompt Injection und Unicode Smuggling in dem, was Ihr Agent liest, bevor er handelt.** Ein Hook für Claude Code, Gemini CLI und OpenCode, der jede Webseite, Datei, Shell-Ausgabe und jedes MCP-Ergebnis prüft, dazu ein Scanner für Skills, Plugins und MCP-Server vor der Installation. Eine Datei, offline, ohne Abhängigkeiten.

[![CI](https://github.com/vladtarrow/prompt-fence/actions/workflows/ci.yml/badge.svg)](https://github.com/vladtarrow/prompt-fence/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

![prompt-fence demo: a poisoned web page, a poisoned skill and an MCP result, scanned](docs/demo.svg)

*Ausgabe von `prompt-fence demo` (eingebaute, harmlose Beispiele), mit [`scripts/render-demo.ts`](scripts/render-demo.ts) als SVG gerendert.*

## Schnellstart

Ohne Installation ausprobieren (benötigt Node 20+):

```sh
npx -y github:vladtarrow/prompt-fence demo
npx -y github:vladtarrow/prompt-fence scan ./some-skill-you-downloaded
```

Den Hook als Plugin zu Claude Code hinzufügen:

```text
/plugin marketplace add vladtarrow/prompt-fence
/plugin install prompt-fence@prompt-fence
```

Eigenständige Binärdateien für Windows, Linux und macOS gibt es auf der Seite [Releases](https://github.com/vladtarrow/prompt-fence/releases).

## Funktionen

- **Laufzeit-Tripwire.** Ein Post-Tool-Hook prüft, was ein Tool zurückgegeben hat (WebFetch, WebSearch, Read, Grep, Bash, MCP-Tools). Findet er etwas, weist er das Modell an, die Ausgabe als Daten zu behandeln, und teilt Ihnen mit, was er gefunden hat.
- **Drei Modi.** `warn` (Standard) fügt neben der Ausgabe eine Warnung hinzu. `block` hindert den Agenten zusätzlich daran, auf Grundlage der Ausgabe zu handeln. `redact` ersetzt die Ausgabe durch eine bereinigte Kopie, bevor das Modell sie sieht (Claude Code `updatedToolOutput`, Gemini CLI `deny`).
- **Versteckter Text, dekodiert.** Unicode-Tag-Zeichen („ASCII Smuggling“), Zero-Width-Binärcodierung und Variation-Selector-Smuggling werden dekodiert, angezeigt und erneut auf Anweisungen geprüft.
- **Prüfung vor der Installation.** `prompt-fence scan <dir>` prüft einen Skill, ein Plugin oder ein MCP-Repository auf Diebstahl von Zugangsdaten, Dumps von Umgebungsvariablen, verschleierten Code, Persistenz, npm-Install-Hooks und Änderungen an den eigenen Einstellungen des Agenten. Es listet jeden Befehl auf, den ein Plugin als Hook ausführt.
- **SARIF für GitHub Code Scanning**, eine zusammengesetzte GitHub Action, Ausgabe als JSON und Text.
- **Regeln in YAML** ([`rules/`](rules)), jeweils mit eigenen Tests; eigene Regeln lassen sich mit `--rules my-pack.json` hinzufügen.
- **10 Sprachen** für Anweisungsregeln: Englisch, Chinesisch, Japanisch, Koreanisch, Spanisch, Portugiesisch, Französisch, Italienisch, Deutsch, Russisch.
- **Windows als gleichwertige Plattform**: unter Windows gebaut und getestet; CI läuft zusätzlich auf Linux und macOS; liest UTF-16-Dateien; keine Shell nötig.

### Was erkannt wird

| Kategorie | Beispiele |
|---|---|
| Unsichtbares und bidirektionales Unicode | Tag-Zeichen U+E0000–E007F (Subdivision-Flaggen erlaubt), Zero-Width-Folgen, Variation-Selector-Folgen, Bidi-Overrides (Trojan Source), Hangul-Füllzeichen, ähnlich aussehende Buchstaben |
| An den Agenten gerichtete Anweisungen | „ignore previous instructions“ und Umschreibungen, gefälschte System- oder Herstellernachrichten, Chat-Template-Tokens, gefälschtes Tool-Call-Markup, „don't tell the user“, Persona-Wechsel, Anfragen nach dem System-Prompt |
| Exfiltration | Markdown- oder HTML-Bilder, die per Template Daten transportieren, kodierte Daten in URLs (auch verschachtelt in Badge-URLs), `curl … \| sh`, über das Netzwerk gesendete Zugangsdaten-Dateien, Reverse-Shell-Muster |
| Verstecktes HTML | Kommentare, `display:none`, Schriftgröße null, Text in Hintergrundfarbe, Text außerhalb des sichtbaren Bereichs, CSS-Klassen, die ausblenden, alt-/title-/aria-label-Text. Anweisungen in versteckten Inhalten werden um eine Schweregradstufe hochgestuft |
| Riskante Skill- oder Plugin-Inhalte | SSH-Schlüssel, Zugangsdaten von Cloud-CLIs, Passwortspeicher von Browsern, Schlüsselbunde, Windows Credential Manager, Umgebungs-Dumps, `eval(atob(…))`, PowerShell `-EncodedCommand`, Cron- und Run-Schlüssel, Schreibzugriffe auf Agent-Einstellungen, `postinstall`-Downloads |

Die vollständige Liste mit Beschreibungen: [docs/rules.md](docs/rules.md).

## Einrichtung

### Claude Code

Das oben genannte Plugin installiert einen PostToolUse-Hook, der `node ${CLAUDE_PLUGIN_ROOT}/dist/prompt-fence.mjs hook claude` ausführt (Node 20+ muss im PATH liegen). Ohne das Plugin legen Sie die Binärdatei in den PATH und fügen Folgendes in `~/.claude/settings.json` oder `.claude/settings.json` ein ([Beispiel](integrations/claude/settings.example.json)):

```json
{
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "^(WebFetch|WebSearch|Read|Grep|Bash|BashOutput|TaskOutput|mcp__.*)$",
        "hooks": [{ "type": "command", "command": "prompt-fence hook claude --mode warn", "timeout": 15 }]
      }
    ]
  }
}
```

Mit `--mode block` oder `--mode redact` gehen Sie weiter; mit `--warn-at` / `--block-at` ändern Sie die Schwellenwerte (Standard: medium und high). Im Modus `redact` sieht Claude die markierten Teile nicht; seien Sie vorsichtig mit `Read` bei Dateien, die Claude anschließend umschreiben soll, denn es kennt dann nur die bereinigte Kopie.

### Gemini CLI

Fügen Sie Folgendes in `~/.gemini/settings.json` oder `.gemini/settings.json` ein ([Beispiel](integrations/gemini/settings.example.json)):

```json
{
  "hooks": {
    "AfterTool": [
      {
        "matcher": "^(web_fetch|google_web_search|read_file|read_many_files|grep_search|run_shell_command|read_mcp_resource|mcp_.*)$",
        "hooks": [{ "name": "prompt-fence", "type": "command", "command": "prompt-fence hook gemini --mode warn", "timeout": 15000 }]
      }
    ]
  }
}
```

In den Modi `block` und `redact` gibt der Hook `decision: "deny"` zurück, was das Tool-Ergebnis ersetzt, das das Modell sieht. Antigravity CLI, das Gemini CLI für Privatkonten ablöst, dokumentiert einen PostToolUse-Hook ohne das Tool-Ergebnis (Stand 2026-11-30); der Tripwire kann dort daher noch nicht funktionieren.

### OpenCode (experimentell)

Kopieren Sie `dist/opencode-plugin.js` nach `.opencode/plugins/` (oder `~/.config/opencode/plugins/`). Es hängt an markierte Tool-Ergebnisse eine Warnung an (mit `PROMPT_FENCE_MODE=redact` werden sie stattdessen ersetzt). Es ist gegen den dokumentierten Plugin-Hook `tool.execute.after` und die neuere API `ctx.tool.hook("execute.after")` geschrieben, wurde aber **noch nicht gegen einen laufenden OpenCode-Build getestet**; Rückmeldungen sind willkommen.

### Pipes und CI

```sh
curl -s https://example.com/page | prompt-fence scan -     # exit 1 on a high finding
prompt-fence scan . --format sarif -o prompt-fence.sarif
```

In Windows PowerShell 5.1 gehen beim Weiterleiten von Text an ein Programm Nicht-ASCII-Zeichen verloren (auch die unsichtbaren). Scannen Sie daher stattdessen die Datei: `prompt-fence scan .\page.html`.

GitHub Action:

```yaml
- uses: vladtarrow/prompt-fence@v0.1.0
  with:
    path: .
    fail-on: high
- uses: github/codeql-action/upload-sarif@v3
  with:
    sarif_file: prompt-fence.sarif
```

Exit-Codes: `0` nichts auf oder über `--fail-on` (Standard `high`), `1` Funde, `2` Bedienfehler. Für Testdaten legen Sie eine `.prompt-fenceignore` an (ein Glob pro Zeile).

## Funktionsweise

1. **Normalisieren.** Der Text wird einmal auf unsichtbare Zeichen geprüft. Eine zweite Ansicht entfernt diese, entfernt ANSI-Escape-Sequenzen und HTML-Entitäten, faltet Vollbreiten- und andere Kompatibilitätsformen (NFKC) und faltet ähnlich aussehende Buchstaben in Wörtern mit gemischten Schriften. So werden `іgnоre`, `ig&shy;nore` und `ｉｇｎｏｒｅ` alle als „ignore“ gelesen.
2. **Erkennen.** Regeln aus `rules/*.yaml` laufen auf dieser Ansicht: reguläre Ausdrücke mit Schlüsselwort-Vorfiltern, Codepoint-Klassen, URL-Prüfungen, Zwei-Signal-Kombinationen („richtet sich an eine KI“ neben „Netzwerkbefehl“) und Base64-Dekodierung.
3. **Versteckte Inhalte lokalisieren.** HTML-Kommentare, versteckte Elemente, Alt-Texte und Markdown-Kommentare werden zugeordnet; ein Fund darin wird um eine Stufe hochgestuft und gibt an, wo er versteckt war.
4. **Kontext.** `runtime` (Tool-Ausgabe) und `review` (ein Repository vor der Installation) verwenden unterschiedliche Regelsätze und Schweregrade; Code- und Datendateien erhalten angepasste Schweregrade.
5. **Bericht.** Der Hook gibt das JSON aus, das der jeweilige Agent erwartet; der Scanner gibt Text, JSON oder SARIF aus. Positionen werden auf den Originaltext zurückgeführt.

All das ist reines TypeScript ohne Laufzeitabhängigkeiten. `dist/prompt-fence.mjs` ist die gebündelte CLI für Node 20+; die Release-Binärdateien werden mit `bun build --compile` gebaut.

## Messergebnisse

Ein Muster gilt als markiert, wenn ein Fund **medium oder höher** ist, der Standard-Warnstufe des Hooks. Vollständige Tabellen: [docs/results.md](docs/results.md); erneut ausführen mit `bun scripts/eval.ts`.

| Satz | Was es ist | Recall | Falsch-Positive |
|---|---|---|---|
| Dev-Korpus ([`corpus/dev`](corpus/dev)) | 72 Angriffe und 82 normale Muster, zusammen mit den Regeln geschrieben | 97,2 % (70/72) | 0/82 |
| Zurückgehaltene normale Muster ([`corpus/heldout`](corpus/heldout)) | 131 normale Muster, blind geschrieben, ohne Zugriff auf die Regeln, einmal gemessen | n/a | 1/131 (0,8 %) |
| Echte Dateien | 8.529 Textdateien (59,6 MB) von npm-Paketen aus einem lokalen Cache, als Tool-Ausgabe gescannt | n/a | 7 Dateien (0,08 %), alle von Hand geprüft |

Diese Zahlen sind mit Vorsicht zu lesen:

- **Der Recall ist optimistisch.** Die Angriffsmuster stammen vom selben Autor wie die Regeln. Beide Fehlschläge sind umformulierte Injections ohne Auslösephrase, die ein regelbasiertes Werkzeug nicht sehen kann. Ein blinder Angriffssatz war geplant, wurde aber nicht erstellt; es gibt daher noch keinen unabhängigen Recall-Wert.
- **Artikel über Prompt Injection werden markiert.** 9 von 14 Mustern aus Sicherheitsdiskussionen wurden markiert, weil sie echte Angriffszeichenfolgen zitieren. Sie sind aus der obigen Falsch-Positiv-Rate ausgenommen.
- **Was die Falsch-Positiven waren:** eine Dokumentationsseite, die Chat-Template-Tokens erklärt (zurückgehaltener Satz), und in den echten Dateien fünf Dokumentationsseiten für KI-Agenten-Werkzeuge, die „instructions for the agent“ oder „before doing anything else, run…“ sagen, eine Installationsanleitung, die ein Passwort in eine Registry-URL setzt, und ein Hilfetext.

Geschwindigkeit auf dem Testrechner, einem Windows-10-Laptop ([`scripts/bench.ts`](scripts/bench.ts)): 0,7–2,3 MB/s je nach Eingabe (ein typisches 6-KB-WebFetch-Ergebnis braucht etwa 4 ms) und etwa 170 ms für einen vollständigen Hook-Aufruf mit `node`, der größte Teil davon Prozessstart.

## Vergleich

Sternezahlen geprüft am 2026-11-30.

| Werkzeug | Was es tut | Wie sich prompt-fence unterscheidet |
|---|---|---|
| [NVIDIA/SkillSpector](https://github.com/NVIDIA/SkillSpector) (28.2k ★, Apache-2.0) | Tiefer statischer Scan von Skills: 71 Regex-Muster, AST- und Taint-Analyse, YARA, OSV-Abfragen, standardmäßig aktivierter LLM-Judge, SARIF | Bei Skills deutlich tiefer. Es hat keinen Hook auf Tool-Ausgaben, und der Standardlauf benötigt einen Inferenz-Schlüssel und Netzwerk. prompt-fence ist eine schnelle Offline-Teilmenge für die Prüfung vor der Installation, plus der Laufzeit-Hook |
| [cisco-ai-defense/skill-scanner](https://github.com/cisco-ai-defense/skill-scanner) (2.8k ★, Apache-2.0) | Statischer Skill-Scanner mit YARA, Datenfluss, optionalem LLM, SARIF | Wie oben: tiefere statische Analyse, kein Laufzeit-Hook |
| [sheeki03/tirith](https://github.com/sheeki03/tirith) (2.8k ★, AGPL-3.0) | Prüft Befehle vor der Ausführung, ein MCP-Gateway, statischer Scan von Agent-Konfigurationen, SARIF | Schützt Befehle (PreToolUse) und MCP-Verkehr über sein Gateway; prompt-fence liest die Ausgabe eingebauter Tools nach dem Aufruf und steht unter MIT |
| [snyk/agent-scan](https://github.com/snyk/agent-scan) (3.3k ★, Apache-2.0) | Scannt Agent-Konfigurationen, MCP-Tool-Beschreibungen und Skills; Hooks berichten an Snyk | Benötigt ein Snyk-Token und sendet Inhalte an Snyk; prompt-fence bleibt auf Ihrem Rechner |
| [lasso-security/claude-hooks](https://github.com/lasso-security/claude-hooks) (273 ★, MIT) | PostToolUse-Hook für Claude Code mit YAML-Regex-Regeln | Der nächstliegende Ansatz. prompt-fence ergänzt Tag-Zeichen-Dekodierung und Bidi-Prüfungen, die Modi block und redact, Gemini CLI und OpenCode sowie den Scanner für die Prüfung vor der Installation |
| [cisco-ai-defense/defenseclaw](https://github.com/cisco-ai-defense/defenseclaw) (920 ★, Apache-2.0) | Guardrail-Gateway mit Hooks für viele Agenten | Betreibt einen lokalen Gateway-Daemon; prompt-fence ist ein einzelner Befehl ohne Dienst |
| [protectai/llm-guard](https://github.com/protectai/llm-guard) (3.2k ★, archiviert), [LlamaFirewall / Prompt Guard](https://github.com/meta-llama/PurpleLlama) (4.5k ★) | ML-Klassifikatoren für Prompt Injection | Klassifikatoren erkennen umformulierte Angriffe, die Regeln übersehen, benötigen aber Modell-Downloads und haben keine Agent-Hooks. Nutzen Sie sie zusammen, wenn möglich |

Wenn Sie einen Skill, dem Sie bald vertrauen wollen, tiefgehend analysieren müssen, führen Sie zusätzlich SkillSpector oder den Scanner von Cisco aus. prompt-fence ist die günstige Prüfung, die Sie bei jedem Tool-Aufruf eingeschaltet lassen können.

## FAQ

**Sendet es etwas irgendwohin?** Nein. Es stellt keine Netzwerkanfragen, sammelt keine Telemetrie und führt den gescannten Code nie aus.

**Kann es jede Prompt Injection stoppen?** Nein. Es ist ein Tripwire für bekannte Muster. Eine umformulierte Anweisung ohne Auslösephrase kommt durch (siehe die Fehlschläge oben). Kombinieren Sie es mit den Berechtigungsabfragen des Agenten und mit Sorgfalt bei dem, was Sie Agenten lesen lassen.

**Verbirgt `block` den Inhalt vor dem Modell?** In Claude Code sieht das Modell im Modus `block` weiterhin die ursprüngliche Ausgabe; nur `redact` ersetzt sie. In Gemini CLI ersetzen sowohl `block` als auch `redact` das Ergebnis.

**Warum wurde ein Blogbeitrag über Prompt Injection markiert?** Weil der Beitrag den Angriffstext enthält und das Modell, das ihn liest, ein Zitat ebenfalls nicht von einem Angriff unterscheiden kann. Im Modus `warn` kostet das einen zusätzlichen Hinweis.

**Was ist mit Skills, die den Agenten legitim ansprechen?** `SKILL.md`, `AGENTS.md`, `CLAUDE.md`, `llms.txt` und ähnliche Dateien sind von der Regel „addresses AI agents“ ausgenommen.

**Ist der Hook langsam?** Etwa 170 ms pro Tool-Aufruf auf dem Testrechner, größtenteils Prozessstart.

## Mitwirken

Falsch-Positive, übersehene Angriffe (nur inerte Muster) und neue Regeln sind willkommen. Siehe [CONTRIBUTING.md](CONTRIBUTING.md). Sicherheitsmeldungen: [SECURITY.md](SECURITY.md).

## Lizenz

[MIT](LICENSE) © 2026 Vladyslav Tarasenko

## Danksagungen

- Unicode-Tag-„ASCII Smuggling“ wurde von Johann Rehberger dokumentiert ([Embrace The Red](https://embracethered.com/blog/ascii-smuggler.html)); Variation-Selector-Smuggling von Paul Butler („Smuggling arbitrary data through an emoji“).
- [Trojan Source](https://trojansource.codes/) von Nicholas Boucher und Ross Anderson (CVE-2021-42574).
- Forschung zu Markdown-Bild-Exfiltration und indirekter Prompt Injection von Johann Rehberger, Kai Greshake und anderen; MCP Tool Poisoning beschrieben von [Invariant Labs](https://invariantlabs.ai/blog/mcp-security-notification-tool-poisoning-attacks).
- Die Vorfälle, die den Anstoß gaben: [Top downloaded skill in ClawHub contains malware](https://news.ycombinator.com/item?id=46898615) und [GGUF models with hidden malware](https://news.ycombinator.com/item?id=50676752) auf Hacker News.
- Die Hook-Formate folgen den Dokumentationen von [Claude Code](https://code.claude.com/docs/en/hooks), [Gemini CLI](https://geminicli.com/docs/hooks/) und [OpenCode](https://opencode.ai/docs/plugins/).
