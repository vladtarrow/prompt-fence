[English](README.md) | [简体中文](README.zh-CN.md) | **Español** | [Deutsch](README.de.md) | [Français](README.fr.md) | [Italiano](README.it.md) | [Português](README.pt-BR.md)

# prompt-fence

**Detecta prompt injection y Unicode smuggling en lo que lee tu agente, antes de que actúe.** Un hook para Claude Code, Gemini CLI y OpenCode que revisa cada página web, archivo, salida de shell y resultado de MCP, además de un escáner de skills, plugins y servidores MCP antes de instalarlos. Un solo archivo, sin conexión, sin dependencias.

[![CI](https://github.com/vladtarrow/prompt-fence/actions/workflows/ci.yml/badge.svg)](https://github.com/vladtarrow/prompt-fence/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

![demo de prompt-fence: una página web envenenada, una skill envenenada y un resultado de MCP, analizados](docs/demo.svg)

*Salida de `prompt-fence demo` (muestras integradas e inofensivas), renderizada a SVG con [`scripts/render-demo.ts`](scripts/render-demo.ts).*

## Inicio rápido

Pruébalo sin instalar (requiere Node 20+):

```sh
npx -y github:vladtarrow/prompt-fence demo
npx -y github:vladtarrow/prompt-fence scan ./some-skill-you-downloaded
```

Añade el hook a Claude Code como plugin:

```text
/plugin marketplace add vladtarrow/prompt-fence
/plugin install prompt-fence@prompt-fence
```

Los binarios independientes para Windows, Linux y macOS están en la página de [Releases](https://github.com/vladtarrow/prompt-fence/releases).

## Características

- **Tripwire en tiempo de ejecución.** Un hook posterior a la herramienta analiza lo que devolvió una herramienta (WebFetch, WebSearch, Read, Grep, Bash, herramientas MCP) y, cuando encuentra algo, indica al modelo que trate la salida como datos y te informa de lo que encontró.
- **Tres modos.** `warn` (por defecto) añade una advertencia junto a la salida. `block` además impide que el agente actúe en consecuencia. `redact` sustituye la salida por una copia limpia antes de que la vea el modelo (`updatedToolOutput` en Claude Code, `deny` en Gemini CLI).
- **Texto oculto, decodificado.** Los caracteres de etiqueta Unicode ("ASCII smuggling"), el smuggling binario con caracteres de ancho cero y el de selectores de variación se decodifican, se muestran y se vuelven a revisar en busca de instrucciones.
- **Revisión previa a la instalación.** `prompt-fence scan <dir>` revisa una skill, un plugin o un repositorio MCP en busca de robo de credenciales, volcados de variables de entorno, código ofuscado, persistencia, hooks de instalación de npm y modificaciones de la configuración del propio agente. Enumera cada comando que un plugin ejecuta como hook.
- **SARIF para el code scanning de GitHub**, una GitHub Action compuesta, salida en JSON y en texto.
- **Reglas en YAML** ([`rules/`](rules)), cada una con sus propias pruebas; añade las tuyas con `--rules my-pack.json`.
- **10 idiomas** para las reglas de instrucciones: inglés, chino, japonés, coreano, español, portugués, francés, italiano, alemán, ruso.
- **Windows como plataforma de primera clase**: desarrollado y probado en Windows; la CI también se ejecuta en Linux y macOS; lee archivos UTF-16; no necesita shell.

### Qué detecta

| Categoría | Ejemplos |
|---|---|
| Unicode invisible y bidireccional | caracteres de etiqueta U+E0000–E007F (se permiten las banderas de subdivisión), secuencias de ancho cero, secuencias de selectores de variación, anulaciones bidi (Trojan Source), rellenos Hangul, letras similares visualmente |
| Instrucciones dirigidas al agente | "ignore previous instructions" y paráfrasis, mensajes falsos del sistema o del proveedor, tokens de plantillas de chat, marcado falso de llamadas a herramientas, "don't tell the user", cambios de personalidad, solicitudes del prompt del sistema |
| Exfiltración | imágenes en markdown o HTML construidas como plantilla para transportar datos, datos codificados en URL (también anidados dentro de URL de insignias), `curl … \| sh`, archivos de credenciales enviados por la red, formas de reverse shell |
| HTML oculto | comentarios, `display:none`, tamaño de fuente cero, texto del mismo color que el fondo, texto fuera de pantalla, clases CSS que ocultan, texto en alt/title/aria-label. Las instrucciones dentro de contenido oculto suben un nivel de severidad |
| Contenido de skill o plugin de riesgo | claves SSH, credenciales de CLI de nube, almacenes de contraseñas del navegador, llaveros, Windows Credential Manager, volcados de entorno, `eval(atob(…))`, PowerShell `-EncodedCommand`, cron y claves Run, escrituras en la configuración del agente, descargas en `postinstall` |

La lista completa con descripciones: [docs/rules.md](docs/rules.md).

## Configuración

### Claude Code

El plugin anterior instala un hook PostToolUse que ejecuta `node ${CLAUDE_PLUGIN_ROOT}/dist/prompt-fence.mjs hook claude` (Node 20+ debe estar en el PATH). Sin el plugin, pon el binario en el PATH y añade esto a `~/.claude/settings.json` o `.claude/settings.json` ([ejemplo](integrations/claude/settings.example.json)):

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

Usa `--mode block` o `--mode redact` para ir más lejos, y `--warn-at` / `--block-at` para cambiar los umbrales (por defecto: medium y high). En modo `redact`, Claude no ve las partes marcadas; ten cuidado con `Read` sobre archivos que luego le pidas reescribir, porque solo conocerá la copia redactada.

### Gemini CLI

Añade a `~/.gemini/settings.json` o `.gemini/settings.json` ([ejemplo](integrations/gemini/settings.example.json)):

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

En modo `block` y `redact` el hook devuelve `decision: "deny"`, que reemplaza el resultado de la herramienta que ve el modelo. Antigravity CLI, que sustituye a Gemini CLI en las cuentas de consumidor, documenta un hook PostToolUse sin el resultado de la herramienta (a fecha de 2026-11-30), por lo que el tripwire todavía no puede funcionar ahí.

### OpenCode (experimental)

Copia `dist/opencode-plugin.js` en `.opencode/plugins/` (o `~/.config/opencode/plugins/`). Añade una advertencia a los resultados de herramientas marcados (`PROMPT_FENCE_MODE=redact` para reemplazarlos). Está escrito según el hook de plugin documentado `tool.execute.after` y la API más reciente `ctx.tool.hook("execute.after")`, pero **todavía no se ha probado con una versión real de OpenCode**; se agradecen los reportes.

### Pipes y CI

```sh
curl -s https://example.com/page | prompt-fence scan -     # exit 1 on a high finding
prompt-fence scan . --format sarif -o prompt-fence.sarif
```

En Windows PowerShell 5.1, al canalizar texto a un programa se pierden los caracteres no ASCII (incluidos los invisibles), así que analiza el archivo directamente: `prompt-fence scan .\page.html`.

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

Códigos de salida: `0` nada en el nivel de `--fail-on` (por defecto `high`) o por encima, `1` hallazgos, `2` error de uso. Añade un `.prompt-fenceignore` (un glob por línea) para los fixtures de prueba.

## Cómo funciona

1. **Normalizar.** El texto se analiza una vez en busca de caracteres invisibles. Una segunda vista los elimina, quita las secuencias de escape ANSI y las entidades HTML, unifica las formas de ancho completo y otras formas de compatibilidad (NFKC) y unifica las letras similares visualmente dentro de palabras con escrituras mezcladas. Así, `іgnоre`, `ig&shy;nore` y `ｉｇｎｏｒｅ` se leen todos como "ignore".
2. **Detectar.** Las reglas de `rules/*.yaml` se ejecutan sobre esa vista: expresiones regulares con prefiltros de palabras clave, clases de puntos de código, comprobaciones de URL, combinaciones de dos señales ("se dirige a una IA" junto a "comando de red") y decodificación base64.
3. **Localizar el contenido oculto.** Se mapean los comentarios HTML, los elementos ocultos, el texto alt y los comentarios de markdown; un hallazgo dentro de ellos sube un nivel e indica dónde estaba oculto.
4. **Contexto.** `runtime` (salida de herramientas) y `review` (un repositorio antes de instalarlo) usan conjuntos de reglas y severidades distintos; los archivos de código y de datos tienen severidades ajustadas.
5. **Informar.** El hook imprime el JSON que espera cada agente; el escáner imprime texto, JSON o SARIF. Las posiciones se vuelven a asignar al texto original.

Todo esto es TypeScript simple, sin dependencias en tiempo de ejecución. `dist/prompt-fence.mjs` es la CLI empaquetada para Node 20+; los binarios de las releases se generan con `bun build --compile`.

## Resultados medidos

Una muestra cuenta como marcada cuando un hallazgo es **medium o superior**, el nivel de advertencia por defecto del hook. Tablas completas: [docs/results.md](docs/results.md); vuelve a ejecutarlo con `bun scripts/eval.ts`.

| Conjunto | Qué es | Recall | Falsos positivos |
|---|---|---|---|
| Corpus de desarrollo ([`corpus/dev`](corpus/dev)) | 72 ataques y 82 muestras normales, escritos junto con las reglas | 97.2% (70/72) | 0/82 |
| Muestras normales reservadas ([`corpus/heldout`](corpus/heldout)) | 131 muestras normales escritas a ciegas, sin acceso a las reglas, medidas una sola vez | n/a | 1/131 (0.8%) |
| Archivos reales | 8,529 archivos de texto (59.6 MB) de paquetes npm de una caché local, analizados como salida de herramienta | n/a | 7 archivos (0.08%), todos revisados a mano |

Lee estas cifras con cuidado:

- **El recall es optimista.** Las muestras de ataque las escribió el mismo autor que las reglas. Los dos fallos son inyecciones parafraseadas sin frase de activación, que una herramienta basada en reglas no puede ver. Se planeó un conjunto de ataques a ciegas pero no se produjo, así que todavía no hay una cifra de recall independiente.
- **Los artículos sobre prompt injection se marcan.** 9 de 14 muestras de debate sobre seguridad fueron marcadas, porque citan cadenas de ataque reales. Están excluidas de la tasa de falsos positivos anterior.
- **Cuáles fueron los falsos positivos:** una página de documentación que explica los tokens de plantillas de chat (conjunto reservado) y, en los archivos reales, cinco páginas de documentación de herramientas para agentes de IA que dicen "instructions for the agent" o "before doing anything else, run…", una guía de instalación que pone una contraseña en una URL de registro y una cadena de ayuda.

Velocidad en la máquina de pruebas, un portátil con Windows 10 ([`scripts/bench.ts`](scripts/bench.ts)): 0.7–2.3 MB/s según la entrada (un resultado típico de WebFetch de 6 KB tarda unos 4 ms) y unos 170 ms para una llamada completa al hook con `node`, la mayor parte en el arranque del proceso.

## Comparación

Número de estrellas comprobado el 2026-11-30.

| Herramienta | Qué hace | En qué se diferencia prompt-fence |
|---|---|---|
| [NVIDIA/SkillSpector](https://github.com/NVIDIA/SkillSpector) (28.2k ★, Apache-2.0) | Análisis estático profundo de skills: 71 patrones regex, análisis AST y de taint, YARA, consultas a OSV, juez LLM activado por defecto, SARIF | Mucho más profundo en skills. No tiene hook sobre la salida de herramientas, y su ejecución por defecto necesita una clave de inferencia y red. prompt-fence es un subconjunto rápido y sin conexión para la comprobación previa a la instalación, más el hook en tiempo de ejecución |
| [cisco-ai-defense/skill-scanner](https://github.com/cisco-ai-defense/skill-scanner) (2.8k ★, Apache-2.0) | Escáner estático de skills con YARA, flujo de datos, LLM opcional, SARIF | Igual que el anterior: análisis estático más profundo, sin hook en tiempo de ejecución |
| [sheeki03/tirith](https://github.com/sheeki03/tirith) (2.8k ★, AGPL-3.0) | Comprueba los comandos antes de ejecutarlos, un gateway MCP, análisis estático de configuraciones de agentes, SARIF | Protege los comandos (PreToolUse) y el tráfico MCP a través de su gateway; prompt-fence lee la salida de las herramientas integradas después de la llamada y es MIT |
| [snyk/agent-scan](https://github.com/snyk/agent-scan) (3.3k ★, Apache-2.0) | Analiza configuraciones de agentes, descripciones de herramientas MCP y skills; los hooks informan a Snyk | Necesita un token de Snyk y envía contenido a Snyk; prompt-fence se queda en tu máquina |
| [lasso-security/claude-hooks](https://github.com/lasso-security/claude-hooks) (273 ★, MIT) | Hook PostToolUse de Claude Code con reglas regex en YAML | La idea más cercana. prompt-fence añade decodificación de caracteres de etiqueta y comprobaciones bidi, modos block y redact, Gemini CLI y OpenCode, y el escáner previo a la instalación |
| [cisco-ai-defense/defenseclaw](https://github.com/cisco-ai-defense/defenseclaw) (920 ★, Apache-2.0) | Gateway de guardrails con hooks para muchos agentes | Ejecuta un demonio de gateway local; prompt-fence es un único comando sin servicio |
| [protectai/llm-guard](https://github.com/protectai/llm-guard) (3.2k ★, archivado), [LlamaFirewall / Prompt Guard](https://github.com/meta-llama/PurpleLlama) (4.5k ★) | Clasificadores de ML para prompt injection | Los clasificadores detectan ataques reformulados que las reglas no ven, pero necesitan descargar modelos y no tienen hooks para agentes. Úsalos juntos si puedes |

Si necesitas un análisis profundo de una skill en la que estás a punto de confiar, ejecuta también SkillSpector o el escáner de Cisco. prompt-fence es la comprobación barata que puedes dejar activada en cada llamada a una herramienta.

## Preguntas frecuentes

**¿Envía algo a algún sitio?** No. No hace solicitudes de red, no recopila telemetría y nunca ejecuta el código que analiza.

**¿Puede detener toda prompt injection?** No. Es un tripwire para formas conocidas. Una instrucción reformulada sin frase de activación pasa (consulta los fallos anteriores). Combínalo con los avisos de permisos del agente y con cuidado sobre lo que dejas leer a los agentes.

**¿`block` oculta el contenido al modelo?** En Claude Code el modelo sigue viendo la salida original en modo `block`; solo `redact` la reemplaza. En Gemini CLI tanto `block` como `redact` reemplazan el resultado.

**¿Por qué marcó una entrada de blog sobre prompt injection?** Porque la entrada contiene el texto del ataque, y el modelo que la lee tampoco puede distinguir una cita de un ataque. En modo `warn` esto cuesta una nota adicional.

**¿Y las skills que legítimamente se dirigen al agente?** `SKILL.md`, `AGENTS.md`, `CLAUDE.md`, `llms.txt` y archivos similares están exentos de la regla "se dirige a agentes de IA".

**¿Es lento el hook?** Unos 170 ms por llamada a una herramienta en la máquina de pruebas, sobre todo por el arranque del proceso.

## Contribuir

Se agradecen los falsos positivos, los ataques no detectados (solo muestras inertes) y las reglas nuevas. Consulta [CONTRIBUTING.md](CONTRIBUTING.md). Reportes de seguridad: [SECURITY.md](SECURITY.md).

## Licencia

[MIT](LICENSE) © 2026 Vladyslav Tarasenko

## Créditos

- El "ASCII smuggling" con caracteres de etiqueta Unicode fue documentado por Johann Rehberger ([Embrace The Red](https://embracethered.com/blog/ascii-smuggler.html)); el smuggling con selectores de variación, por Paul Butler ("Smuggling arbitrary data through an emoji").
- [Trojan Source](https://trojansource.codes/), de Nicholas Boucher y Ross Anderson (CVE-2021-42574).
- La investigación sobre exfiltración mediante imágenes markdown e indirect prompt injection, de Johann Rehberger, Kai Greshake y otros; el envenenamiento de herramientas MCP, descrito por [Invariant Labs](https://invariantlabs.ai/blog/mcp-security-notification-tool-poisoning-attacks).
- Los incidentes que motivaron esto: [Top downloaded skill in ClawHub contains malware](https://news.ycombinator.com/item?id=46898615) y [GGUF models with hidden malware](https://news.ycombinator.com/item?id=50676752) en Hacker News.
- Los formatos de los hooks siguen la documentación de [Claude Code](https://code.claude.com/docs/en/hooks), [Gemini CLI](https://geminicli.com/docs/hooks/) y [OpenCode](https://opencode.ai/docs/plugins/).
