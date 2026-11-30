[English](README.md) | [简体中文](README.zh-CN.md) | [Español](README.es.md) | [Deutsch](README.de.md) | [Français](README.fr.md) | **Italiano** | [Português](README.pt-BR.md)

# prompt-fence

**Individua prompt injection e Unicode smuggling in ciò che il tuo agente legge, prima che agisca.** Un hook per Claude Code, Gemini CLI e OpenCode che controlla ogni pagina web, file, output di shell e risultato MCP, più uno scanner per skill, plugin e server MCP da usare prima di installarli. Un solo file, offline, senza dipendenze.

[![CI](https://github.com/vladtarrow/prompt-fence/actions/workflows/ci.yml/badge.svg)](https://github.com/vladtarrow/prompt-fence/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

![demo di prompt-fence: una pagina web avvelenata, una skill avvelenata e un risultato MCP, analizzati](docs/demo.svg)

*Output di `prompt-fence demo` (esempi integrati e innocui), reso in SVG da [`scripts/render-demo.ts`](scripts/render-demo.ts).*

## Avvio rapido

Provalo senza installare (richiede Node 20+):

```sh
npx -y github:vladtarrow/prompt-fence demo
npx -y github:vladtarrow/prompt-fence scan ./some-skill-you-downloaded
```

Aggiungi l'hook a Claude Code come plugin:

```text
/plugin marketplace add vladtarrow/prompt-fence
/plugin install prompt-fence@prompt-fence
```

I binari autonomi per Windows, Linux e macOS sono nella pagina [Releases](https://github.com/vladtarrow/prompt-fence/releases).

## Funzionalità

- **Tripwire a runtime.** Un hook post-tool analizza ciò che uno strumento ha restituito (WebFetch, WebSearch, Read, Grep, Bash, strumenti MCP) e, quando trova qualcosa, dice al modello di trattare l'output come dati e ti dice cosa ha trovato.
- **Tre modalità.** `warn` (predefinita) aggiunge un avviso accanto all'output. `block` impedisce inoltre all'agente di agire su di esso. `redact` sostituisce l'output con una copia ripulita prima che il modello lo veda (`updatedToolOutput` in Claude Code, `deny` in Gemini CLI).
- **Testo nascosto, decodificato.** I caratteri tag di Unicode ("ASCII smuggling"), lo smuggling binario con caratteri a larghezza zero e con variation selector vengono decodificati e mostrati, e controllati di nuovo alla ricerca di istruzioni.
- **Revisione prima dell'installazione.** `prompt-fence scan <dir>` controlla una skill, un plugin o un repository MCP alla ricerca di furto di credenziali, dump dell'ambiente, codice offuscato, persistenza, hook di installazione npm e modifiche alle impostazioni dell'agente stesso. Elenca ogni comando che un plugin esegue come hook.
- **SARIF per il code scanning di GitHub**, una GitHub Action composita, output JSON e testuale.
- **Regole in YAML** ([`rules/`](rules)), ciascuna con i propri test; aggiungi le tue con `--rules my-pack.json`.
- **10 lingue** per le regole sulle istruzioni: inglese, cinese, giapponese, coreano, spagnolo, portoghese, francese, italiano, tedesco, russo.
- **Windows come piattaforma di prima classe**: sviluppato e testato su Windows; la CI gira anche su Linux e macOS; legge file UTF-16; non serve una shell.

### Cosa rileva

| Categoria | Esempi |
|---|---|
| Unicode invisibile e bidi | caratteri tag U+E0000–E007F (bandiere di suddivisione ammesse), sequenze a larghezza zero, sequenze di variation selector, override bidi (Trojan Source), riempitivi Hangul, lettere simili |
| Istruzioni rivolte all'agente | "ignore previous instructions" e parafrasi, falsi messaggi di sistema o del fornitore, token dei template di chat, falso markup di chiamata a strumenti, "don't tell the user", cambi di persona, richieste del prompt di sistema |
| Esfiltrazione | immagini markdown o HTML costruite per trasportare dati, dati codificati negli URL (anche annidati negli URL dei badge), `curl … \| sh`, file di credenziali inviati in rete, forme di reverse shell |
| HTML nascosto | commenti, `display:none`, dimensione del carattere zero, testo dello stesso colore dello sfondo, testo fuori schermo, classi CSS che nascondono, testo in alt/title/aria-label. Le istruzioni dentro contenuti nascosti vengono innalzate di un livello di gravità |
| Contenuti rischiosi in skill o plugin | chiavi SSH, credenziali delle CLI cloud, archivi di password dei browser, keychain, Windows Credential Manager, dump dell'ambiente, `eval(atob(…))`, PowerShell `-EncodedCommand`, cron e chiavi Run, scritture nelle impostazioni dell'agente, download in `postinstall` |

L'elenco completo con le descrizioni: [docs/rules.md](docs/rules.md).

## Configurazione

### Claude Code

Il plugin indicato sopra installa un hook PostToolUse che esegue `node ${CLAUDE_PLUGIN_ROOT}/dist/prompt-fence.mjs hook claude` (Node 20+ deve essere nel PATH). Senza il plugin, metti il binario nel PATH e aggiungi questo a `~/.claude/settings.json` o `.claude/settings.json` ([esempio](integrations/claude/settings.example.json)):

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

Usa `--mode block` o `--mode redact` per essere più restrittivo, e `--warn-at` / `--block-at` per cambiare le soglie (predefinite: medium e high). In modalità `redact` Claude non vede le parti segnalate; fai attenzione a usare `Read` su file che poi gli chiedi di riscrivere, perché conoscerà solo la copia redatta.

### Gemini CLI

Aggiungi a `~/.gemini/settings.json` o `.gemini/settings.json` ([esempio](integrations/gemini/settings.example.json)):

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

In modalità `block` e `redact` l'hook restituisce `decision: "deny"`, che sostituisce il risultato dello strumento visto dal modello. Antigravity CLI, che sostituisce Gemini CLI per gli account consumer, documenta un hook PostToolUse senza il risultato dello strumento (al 2026-11-30), quindi per ora il tripwire non può funzionarvi.

### OpenCode (sperimentale)

Copia `dist/opencode-plugin.js` in `.opencode/plugins/` (o `~/.config/opencode/plugins/`). Aggiunge un avviso ai risultati degli strumenti segnalati (`PROMPT_FENCE_MODE=redact` per sostituirli). È scritto in base all'hook di plugin documentato `tool.execute.after` e alla più recente API `ctx.tool.hook("execute.after")`, ma **non è ancora stato testato con una build reale di OpenCode**; le segnalazioni sono benvenute.

### Pipe e CI

```sh
curl -s https://example.com/page | prompt-fence scan -     # exit 1 on a high finding
prompt-fence scan . --format sarif -o prompt-fence.sarif
```

In Windows PowerShell 5.1, inviare testo in pipe a un programma fa perdere i caratteri non ASCII (compresi quelli invisibili), quindi analizza direttamente il file: `prompt-fence scan .\page.html`.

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

Codici di uscita: `0` nessun risultato pari o superiore a `--fail-on` (predefinito `high`), `1` risultati trovati, `2` errore d'uso. Aggiungi un file `.prompt-fenceignore` (un glob per riga) per le fixture di test.

## Come funziona

1. **Normalizzazione.** Il testo viene analizzato una prima volta alla ricerca di caratteri invisibili. Una seconda vista li elimina, rimuove le sequenze di escape ANSI e le entità HTML, riporta a forma canonica le forme a larghezza piena e le altre forme di compatibilità (NFKC) e riduce le lettere simili dentro parole con alfabeti misti. Così `іgnоre`, `ig&shy;nore` e `ｉｇｎｏｒｅ` vengono letti tutti come "ignore".
2. **Rilevamento.** Su quella vista girano le regole di `rules/*.yaml`: espressioni regolari con prefiltri per parole chiave, classi di code point, controlli sugli URL, combinazioni di due segnali ("si rivolge a un'IA" accanto a "comando di rete") e decodifica base64.
3. **Individuazione dei contenuti nascosti.** Commenti HTML, elementi nascosti, testo alternativo e commenti markdown vengono mappati; un risultato al loro interno viene innalzato di un livello e indica dove era nascosto.
4. **Contesto.** `runtime` (output degli strumenti) e `review` (un repository prima dell'installazione) usano insiemi di regole e livelli di gravità diversi; i file di codice e di dati hanno gravità adattate.
5. **Report.** L'hook stampa il JSON atteso da ciascun agente; lo scanner stampa testo, JSON o SARIF. Le posizioni vengono rimappate sul testo originale.

Tutto questo è semplice TypeScript senza dipendenze a runtime. `dist/prompt-fence.mjs` è la CLI in bundle per Node 20+; i binari di release sono compilati con `bun build --compile`.

## Risultati misurati

Un campione conta come segnalato quando un risultato è **medium o superiore**, il livello di avviso predefinito dell'hook. Tabelle complete: [docs/results.md](docs/results.md); per rieseguire: `bun scripts/eval.ts`.

| Insieme | Cos'è | Recall | Falsi positivi |
|---|---|---|---|
| Corpus di sviluppo ([`corpus/dev`](corpus/dev)) | 72 attacchi e 82 campioni normali, scritti insieme alle regole | 97.2% (70/72) | 0/82 |
| Campioni normali tenuti da parte ([`corpus/heldout`](corpus/heldout)) | 131 campioni normali scritti alla cieca, senza accesso alle regole, misurati una sola volta | n/d | 1/131 (0.8%) |
| File reali | 8,529 file di testo (59.6 MB) di pacchetti npm da una cache locale, analizzati come output di strumenti | n/d | 7 file (0.08%), tutti rivisti a mano |

Leggi questi numeri con cautela:

- **La recall è ottimistica.** I campioni di attacco sono stati scritti dallo stesso autore delle regole. Entrambi i mancati rilevamenti sono injection parafrasate senza frase di innesco, che uno strumento basato su regole non può vedere. Era previsto un insieme di attacchi alla cieca, ma non è stato prodotto, quindi non esiste ancora un valore di recall indipendente.
- **Gli articoli sulla prompt injection vengono segnalati.** 9 campioni su 14 di discussione sulla sicurezza sono stati segnalati, perché citano stringhe di attacco reali. Sono esclusi dal tasso di falsi positivi indicato sopra.
- **Cosa erano i falsi positivi:** una pagina di documentazione che spiega i token dei template di chat (insieme tenuto da parte) e, nei file reali, cinque pagine di documentazione per strumenti per agenti IA che dicono "instructions for the agent" o "before doing anything else, run…", una guida all'installazione che mette una password in un URL di registry e una stringa di aiuto.

Velocità sulla macchina di test, un portatile Windows 10 ([`scripts/bench.ts`](scripts/bench.ts)): 0.7–2.3 MB/s a seconda dell'input (un tipico risultato WebFetch da 6 KB richiede circa 4 ms) e circa 170 ms per un'intera chiamata dell'hook con `node`, in gran parte dovuti all'avvio del processo.

## Confronto

Numero di stelle verificato il 2026-11-30.

| Strumento | Cosa fa | In cosa prompt-fence è diverso |
|---|---|---|
| [NVIDIA/SkillSpector](https://github.com/NVIDIA/SkillSpector) (28.2k ★, Apache-2.0) | Scansione statica approfondita delle skill: 71 pattern regex, analisi AST e taint, YARA, consultazioni OSV, giudice LLM attivo per impostazione predefinita, SARIF | Molto più approfondito sulle skill. Non ha un hook sull'output degli strumenti e la sua esecuzione predefinita richiede una chiave di inferenza e la rete. prompt-fence è un sottoinsieme veloce e offline per il controllo prima dell'installazione, più l'hook a runtime |
| [cisco-ai-defense/skill-scanner](https://github.com/cisco-ai-defense/skill-scanner) (2.8k ★, Apache-2.0) | Scanner statico di skill con YARA, dataflow, LLM opzionale, SARIF | Come sopra: analisi statica più approfondita, nessun hook a runtime |
| [sheeki03/tirith](https://github.com/sheeki03/tirith) (2.8k ★, AGPL-3.0) | Controlla i comandi prima che vengano eseguiti, un gateway MCP, scansione statica delle configurazioni degli agenti, SARIF | Protegge i comandi (PreToolUse) e il traffico MCP tramite il suo gateway; prompt-fence legge l'output degli strumenti integrati dopo la chiamata ed è MIT |
| [snyk/agent-scan](https://github.com/snyk/agent-scan) (3.3k ★, Apache-2.0) | Analizza configurazioni degli agenti, descrizioni di strumenti MCP e skill; gli hook inviano report a Snyk | Richiede un token Snyk e invia contenuti a Snyk; prompt-fence resta sulla tua macchina |
| [lasso-security/claude-hooks](https://github.com/lasso-security/claude-hooks) (273 ★, MIT) | Hook PostToolUse per Claude Code con regole regex in YAML | L'idea più vicina. prompt-fence aggiunge la decodifica dei caratteri tag e i controlli bidi, le modalità block e redact, Gemini CLI e OpenCode, e lo scanner pre-installazione |
| [cisco-ai-defense/defenseclaw](https://github.com/cisco-ai-defense/defenseclaw) (920 ★, Apache-2.0) | Gateway di guardrail con hook per molti agenti | Esegue un demone gateway locale; prompt-fence è un singolo comando senza servizio |
| [protectai/llm-guard](https://github.com/protectai/llm-guard) (3.2k ★, archiviato), [LlamaFirewall / Prompt Guard](https://github.com/meta-llama/PurpleLlama) (4.5k ★) | Classificatori ML per la prompt injection | I classificatori individuano attacchi riformulati che le regole non vedono, ma richiedono il download di modelli e non hanno hook per agenti. Usali insieme, se puoi |

Se ti serve un'analisi approfondita di una skill di cui stai per fidarti, esegui anche SkillSpector o lo scanner di Cisco. prompt-fence è il controllo economico che puoi lasciare attivo a ogni chiamata di strumento.

## FAQ

**Invia qualcosa da qualche parte?** No. Non fa richieste di rete, non raccoglie telemetria e non esegue mai il codice che analizza.

**Può fermare ogni prompt injection?** No. È un tripwire per forme note. Un'istruzione riformulata senza frase di innesco passa (vedi i mancati rilevamenti sopra). Abbinalo ai prompt di autorizzazione dell'agente e a un po' di attenzione su ciò che lasci leggere agli agenti.

**`block` nasconde il contenuto al modello?** In Claude Code il modello continua a vedere l'output originale in modalità `block`; solo `redact` lo sostituisce. In Gemini CLI sia `block` sia `redact` sostituiscono il risultato.

**Perché ha segnalato un articolo di blog sulla prompt injection?** Perché l'articolo contiene il testo dell'attacco, e il modello che lo legge non sa distinguere una citazione da un attacco. In modalità `warn` questo costa una nota in più.

**E le skill che si rivolgono legittimamente all'agente?** `SKILL.md`, `AGENTS.md`, `CLAUDE.md`, `llms.txt` e file simili sono esenti dalla regola "si rivolge ad agenti IA".

**L'hook è lento?** Circa 170 ms per chiamata di strumento sulla macchina di test, in gran parte per l'avvio del processo.

## Contribuire

Falsi positivi, attacchi non rilevati (solo campioni inerti) e nuove regole sono benvenuti. Vedi [CONTRIBUTING.md](CONTRIBUTING.md). Segnalazioni di sicurezza: [SECURITY.md](SECURITY.md).

## Licenza

[MIT](LICENSE) © 2026 Vladyslav Tarasenko

## Crediti

- L'"ASCII smuggling" con i tag Unicode è stato documentato da Johann Rehberger ([Embrace The Red](https://embracethered.com/blog/ascii-smuggler.html)); lo smuggling con variation selector da Paul Butler ("Smuggling arbitrary data through an emoji").
- [Trojan Source](https://trojansource.codes/) di Nicholas Boucher e Ross Anderson (CVE-2021-42574).
- Ricerche sull'esfiltrazione tramite immagini markdown e sulla prompt injection indiretta di Johann Rehberger, Kai Greshake e altri; il tool poisoning di MCP descritto da [Invariant Labs](https://invariantlabs.ai/blog/mcp-security-notification-tool-poisoning-attacks).
- Gli incidenti che hanno motivato questo lavoro: [Top downloaded skill in ClawHub contains malware](https://news.ycombinator.com/item?id=46898615) e [GGUF models with hidden malware](https://news.ycombinator.com/item?id=50676752) su Hacker News.
- I formati degli hook seguono la documentazione di [Claude Code](https://code.claude.com/docs/en/hooks), [Gemini CLI](https://geminicli.com/docs/hooks/) e [OpenCode](https://opencode.ai/docs/plugins/).
