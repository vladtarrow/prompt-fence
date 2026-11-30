[English](README.md) | [简体中文](README.zh-CN.md) | [Español](README.es.md) | [Deutsch](README.de.md) | [Français](README.fr.md) | [Italiano](README.it.md) | **Português**

# prompt-fence

**Detecte prompt injection e Unicode smuggling no que o seu agente lê, antes que ele aja.** Um hook para Claude Code, Gemini CLI e OpenCode que verifica cada página web, arquivo, saída de shell e resultado de MCP, além de um scanner para skills, plugins e servidores MCP antes de você instalá-los. Um único arquivo, offline, sem dependências.

[![CI](https://github.com/vladtarrow/prompt-fence/actions/workflows/ci.yml/badge.svg)](https://github.com/vladtarrow/prompt-fence/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

![prompt-fence demo: a poisoned web page, a poisoned skill and an MCP result, scanned](docs/demo.svg)

*Saída de `prompt-fence demo` (amostras inofensivas embutidas), renderizada em SVG por [`scripts/render-demo.ts`](scripts/render-demo.ts).*

## Início rápido

Experimente sem instalar (requer Node 20+):

```sh
npx -y github:vladtarrow/prompt-fence demo
npx -y github:vladtarrow/prompt-fence scan ./some-skill-you-downloaded
```

Adicione o hook ao Claude Code como plugin:

```text
/plugin marketplace add vladtarrow/prompt-fence
/plugin install prompt-fence@prompt-fence
```

Binários independentes para Windows, Linux e macOS estão na página de [Releases](https://github.com/vladtarrow/prompt-fence/releases).

## Recursos

- **Tripwire em tempo de execução.** Um hook pós-ferramenta analisa o que uma ferramenta retornou (WebFetch, WebSearch, Read, Grep, Bash, ferramentas MCP) e, quando encontra algo, instrui o modelo a tratar a saída como dado e informa a você o que foi encontrado.
- **Três modos.** `warn` (padrão) adiciona um aviso junto à saída. `block` também impede o agente de agir sobre ela. `redact` substitui a saída por uma cópia limpa antes que o modelo a veja (Claude Code `updatedToolOutput`, Gemini CLI `deny`).
- **Texto oculto, decodificado.** Caracteres de tag Unicode ("ASCII smuggling"), smuggling binário com zero-width e com variation selectors são decodificados e exibidos, e verificados novamente em busca de instruções.
- **Revisão pré-instalação.** `prompt-fence scan <dir>` verifica um repositório de skill, plugin ou MCP em busca de roubo de credenciais, dumps de variáveis de ambiente, código ofuscado, persistência, hooks de instalação do npm e alterações nas configurações do próprio agente. Lista todos os comandos que um plugin executa como hook.
- **SARIF para o code scanning do GitHub**, uma GitHub Action composta, saída em JSON e em texto.
- **Regras em YAML** ([`rules/`](rules)), cada uma com seus próprios testes; adicione as suas com `--rules my-pack.json`.
- **10 idiomas** para as regras de instruções: inglês, chinês, japonês, coreano, espanhol, português, francês, italiano, alemão, russo.
- **Windows como plataforma de primeira classe**: desenvolvido e testado no Windows; o CI também roda em Linux e macOS; lê arquivos UTF-16; não precisa de shell.

### O que ele detecta

| Categoria | Exemplos |
|---|---|
| Unicode invisível e bidi | caracteres de tag U+E0000–E007F (bandeiras de subdivisão permitidas), sequências de zero-width, sequências de variation selectors, bidi overrides (Trojan Source), preenchimentos Hangul, letras parecidas |
| Instruções dirigidas ao agente | "ignore previous instructions" e paráfrases, mensagens falsas de sistema ou de fornecedor, tokens de chat-template, marcação falsa de chamada de ferramenta, "don't tell the user", troca de persona, pedidos do system prompt |
| Exfiltração | imagens em markdown ou HTML montadas para carregar dados, dados codificados em URLs (inclusive aninhados em URLs de badges), `curl … \| sh`, arquivos de credenciais enviados pela rede, formatos de reverse shell |
| HTML oculto | comentários, `display:none`, tamanho de fonte zero, texto da mesma cor do fundo, texto fora da tela, classes CSS que ocultam, texto em alt/title/aria-label. Instruções dentro de conteúdo oculto sobem um nível de severidade |
| Conteúdo arriscado em skills ou plugins | chaves SSH, credenciais de CLIs de nuvem, repositórios de senhas de navegadores, keychains, Windows Credential Manager, dumps de env, `eval(atob(…))`, PowerShell `-EncodedCommand`, cron e chaves Run, gravações nas configurações do agente, downloads em `postinstall` |

A lista completa com descrições: [docs/rules.md](docs/rules.md).

## Configuração

### Claude Code

O plugin acima instala um hook PostToolUse que executa `node ${CLAUDE_PLUGIN_ROOT}/dist/prompt-fence.mjs hook claude` (o Node 20+ precisa estar no PATH). Sem o plugin, coloque o binário no PATH e adicione isto a `~/.claude/settings.json` ou `.claude/settings.json` ([exemplo](integrations/claude/settings.example.json)):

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

Use `--mode block` ou `--mode redact` para ir além, e `--warn-at` / `--block-at` para mudar os limiares (padrões: medium e high). No modo `redact`, o Claude não vê as partes sinalizadas; tenha cuidado com `Read` em arquivos que você depois pede para ele reescrever, pois ele só conhecerá a cópia redigida.

### Gemini CLI

Adicione a `~/.gemini/settings.json` ou `.gemini/settings.json` ([exemplo](integrations/gemini/settings.example.json)):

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

Nos modos `block` e `redact`, o hook retorna `decision: "deny"`, o que substitui o resultado da ferramenta que o modelo vê. O Antigravity CLI, que substitui o Gemini CLI em contas de consumidor, documenta um hook PostToolUse sem o resultado da ferramenta (em 2026-11-30), então o tripwire ainda não pode funcionar nele.

### OpenCode (experimental)

Copie `dist/opencode-plugin.js` para `.opencode/plugins/` (ou `~/.config/opencode/plugins/`). Ele acrescenta um aviso aos resultados de ferramentas sinalizados (`PROMPT_FENCE_MODE=redact` para substituí-los). Foi escrito com base no hook de plugin documentado `tool.execute.after` e na API mais nova `ctx.tool.hook("execute.after")`, mas **ainda não foi testado com uma build real do OpenCode**; relatos são bem-vindos.

### Pipes e CI

```sh
curl -s https://example.com/page | prompt-fence scan -     # exit 1 on a high finding
prompt-fence scan . --format sarif -o prompt-fence.sarif
```

No Windows PowerShell 5.1, enviar texto por pipe a um programa perde os caracteres não ASCII (inclusive os invisíveis); por isso, analise o arquivo: `prompt-fence scan .\page.html`.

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

Códigos de saída: `0` nada igual ou acima de `--fail-on` (padrão `high`), `1` achados, `2` erro de uso. Adicione um `.prompt-fenceignore` (um glob por linha) para fixtures de teste.

## Como funciona

1. **Normalizar.** O texto é analisado uma vez em busca de caracteres invisíveis. Uma segunda visão os remove, retira escapes ANSI e entidades HTML, converte formas full-width e outras formas de compatibilidade (NFKC) e converte letras parecidas dentro de palavras com escritas mistas. Assim, `іgnоre`, `ig&shy;nore` e `ｉｇｎｏｒｅ` são todos lidos como "ignore".
2. **Detectar.** As regras de `rules/*.yaml` rodam sobre essa visão: regexes com pré-filtros por palavra-chave, classes de code points, verificações de URL, combinações de dois sinais ("dirige-se a uma IA" junto a "comando de rede") e decodificação de base64.
3. **Localizar conteúdo oculto.** Comentários HTML, elementos ocultos, texto alternativo e comentários markdown são mapeados; um achado dentro deles sobe um nível e informa onde estava oculto.
4. **Contexto.** `runtime` (saída de ferramenta) e `review` (um repositório antes da instalação) usam conjuntos de regras e severidades diferentes; arquivos de código e de dados recebem severidades ajustadas.
5. **Relatar.** O hook imprime o JSON que cada agente espera; o scanner imprime texto, JSON ou SARIF. As posições são mapeadas de volta para o texto original.

Tudo isso é TypeScript puro, sem dependências em tempo de execução. `dist/prompt-fence.mjs` é a CLI empacotada para Node 20+; os binários de release são gerados com `bun build --compile`.

## Resultados medidos

Uma amostra conta como sinalizada quando há um achado **medium ou superior**, o nível de aviso padrão do hook. Tabelas completas: [docs/results.md](docs/results.md); para repetir a medição, use `bun scripts/eval.ts`.

| Conjunto | O que é | Recall | Falsos positivos |
|---|---|---|---|
| Corpus de desenvolvimento ([`corpus/dev`](corpus/dev)) | 72 ataques e 82 amostras normais, escritos junto com as regras | 97,2% (70/72) | 0/82 |
| Amostras normais separadas ([`corpus/heldout`](corpus/heldout)) | 131 amostras normais escritas às cegas, sem acesso às regras, medidas uma única vez | n/a | 1/131 (0,8%) |
| Arquivos reais | 8.529 arquivos de texto (59,6 MB) de pacotes npm de um cache local, analisados como saída de ferramenta | n/a | 7 arquivos (0,08%), todos revisados manualmente |

Leia esses números com cuidado:

- **O recall é otimista.** As amostras de ataque foram escritas pelo mesmo autor das regras. Os dois erros são injeções parafraseadas, sem frase de gatilho, que uma ferramenta baseada em regras não consegue ver. Um conjunto de ataques às cegas foi planejado, mas não foi produzido, portanto ainda não há um número independente de recall.
- **Artigos sobre prompt injection são sinalizados.** 9 de 14 amostras de discussão sobre segurança foram sinalizadas, porque citam strings de ataque reais. Elas ficam fora da taxa de falsos positivos acima.
- **O que foram os falsos positivos:** uma página de documentação que explica tokens de chat-template (conjunto separado) e, nos arquivos reais, cinco páginas de documentação de ferramentas para agentes de IA que dizem "instructions for the agent" ou "before doing anything else, run…", um guia de instalação que coloca uma senha em uma URL de registry e uma string de ajuda.

Velocidade na máquina de teste, um notebook com Windows 10 ([`scripts/bench.ts`](scripts/bench.ts)): 0,7–2,3 MB/s conforme a entrada (um resultado típico de WebFetch de 6 KB leva cerca de 4 ms) e cerca de 170 ms para uma chamada completa do hook com `node`, a maior parte sendo a inicialização do processo.

## Comparação

Contagens de estrelas verificadas em 2026-11-30.

| Ferramenta | O que faz | Como o prompt-fence difere |
|---|---|---|
| [NVIDIA/SkillSpector](https://github.com/NVIDIA/SkillSpector) (28,2k ★, Apache-2.0) | Análise estática profunda de skills: 71 padrões regex, análise de AST e taint, YARA, consultas ao OSV, LLM como juiz ativado por padrão, SARIF | Bem mais profundo em skills. Não tem hook na saída de ferramentas, e a execução padrão exige uma chave de inferência e rede. O prompt-fence é um subconjunto rápido e offline para a verificação pré-instalação, mais o hook em tempo de execução |
| [cisco-ai-defense/skill-scanner](https://github.com/cisco-ai-defense/skill-scanner) (2,8k ★, Apache-2.0) | Scanner estático de skills com YARA, dataflow, LLM opcional, SARIF | Igual ao anterior: análise estática mais profunda, sem hook em tempo de execução |
| [sheeki03/tirith](https://github.com/sheeki03/tirith) (2,8k ★, AGPL-3.0) | Verifica comandos antes de serem executados, um gateway MCP, análise estática de configurações de agentes, SARIF | Protege comandos (PreToolUse) e o tráfego MCP por meio do seu gateway; o prompt-fence lê a saída das ferramentas embutidas depois da chamada e é MIT |
| [snyk/agent-scan](https://github.com/snyk/agent-scan) (3,3k ★, Apache-2.0) | Analisa configurações de agentes, descrições de ferramentas MCP e skills; os hooks reportam à Snyk | Exige um token da Snyk e envia conteúdo à Snyk; o prompt-fence permanece na sua máquina |
| [lasso-security/claude-hooks](https://github.com/lasso-security/claude-hooks) (273 ★, MIT) | Hook PostToolUse do Claude Code com regras regex em YAML | A ideia mais próxima. O prompt-fence acrescenta decodificação de caracteres de tag e verificações bidi, modos block e redact, Gemini CLI e OpenCode, e o scanner pré-instalação |
| [cisco-ai-defense/defenseclaw](https://github.com/cisco-ai-defense/defenseclaw) (920 ★, Apache-2.0) | Gateway de guardrails com hooks para vários agentes | Executa um daemon de gateway local; o prompt-fence é um único comando, sem serviço |
| [protectai/llm-guard](https://github.com/protectai/llm-guard) (3,2k ★, arquivado), [LlamaFirewall / Prompt Guard](https://github.com/meta-llama/PurpleLlama) (4,5k ★) | Classificadores de ML para prompt injection | Os classificadores pegam ataques reformulados que as regras deixam passar, mas exigem download de modelos e não têm hooks para agentes. Use-os em conjunto, se puder |

Se você precisa de uma análise profunda de uma skill em que está prestes a confiar, execute também o SkillSpector ou o scanner da Cisco. O prompt-fence é a verificação barata que você pode deixar ligada em cada chamada de ferramenta.

## FAQ

**Ele envia algo para algum lugar?** Não. Não faz requisições de rede, não coleta telemetria e nunca executa o código que analisa.

**Ele consegue barrar toda prompt injection?** Não. É um tripwire para formatos conhecidos. Uma instrução reformulada, sem frase de gatilho, passa (veja os erros acima). Combine-o com os pedidos de permissão do agente e com cuidado sobre o que você deixa os agentes lerem.

**O `block` oculta o conteúdo do modelo?** No Claude Code, o modelo ainda vê a saída original no modo `block`; só o `redact` a substitui. No Gemini CLI, tanto `block` quanto `redact` substituem o resultado.

**Por que ele sinalizou um post de blog sobre prompt injection?** Porque o post contém o texto do ataque, e o modelo que o lê também não distingue uma citação de um ataque. No modo `warn`, isso custa apenas uma nota a mais.

**E as skills que legitimamente se dirigem ao agente?** `SKILL.md`, `AGENTS.md`, `CLAUDE.md`, `llms.txt` e arquivos semelhantes ficam isentos da regra "dirige-se a agentes de IA".

**O hook é lento?** Cerca de 170 ms por chamada de ferramenta na máquina de teste, a maior parte sendo a inicialização do processo.

## Contribuindo

Falsos positivos, ataques não detectados (apenas amostras inertes) e novas regras são bem-vindos. Veja [CONTRIBUTING.md](CONTRIBUTING.md). Relatos de segurança: [SECURITY.md](SECURITY.md).

## Licença

[MIT](LICENSE) © 2026 Vladyslav Tarasenko

## Créditos

- O "ASCII smuggling" com tags Unicode foi documentado por Johann Rehberger ([Embrace The Red](https://embracethered.com/blog/ascii-smuggler.html)); o smuggling com variation selectors, por Paul Butler ("Smuggling arbitrary data through an emoji").
- [Trojan Source](https://trojansource.codes/), de Nicholas Boucher e Ross Anderson (CVE-2021-42574).
- Pesquisa sobre exfiltração por imagens markdown e prompt injection indireta por Johann Rehberger, Kai Greshake e outros; o envenenamento de ferramentas MCP foi descrito pela [Invariant Labs](https://invariantlabs.ai/blog/mcp-security-notification-tool-poisoning-attacks).
- Os incidentes que motivaram este projeto: [Top downloaded skill in ClawHub contains malware](https://news.ycombinator.com/item?id=46898615) e [GGUF models with hidden malware](https://news.ycombinator.com/item?id=50676752) no Hacker News.
- Os formatos de hook seguem a documentação do [Claude Code](https://code.claude.com/docs/en/hooks), do [Gemini CLI](https://geminicli.com/docs/hooks/) e do [OpenCode](https://opencode.ai/docs/plugins/).
