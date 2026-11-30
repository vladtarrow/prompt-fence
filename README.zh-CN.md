[English](README.md) | **简体中文** | [Español](README.es.md) | [Deutsch](README.de.md) | [Français](README.fr.md) | [Italiano](README.it.md) | [Português](README.pt-BR.md)

# prompt-fence

**在智能体行动之前，检测它所读取内容中的提示词注入和 Unicode 走私。** 这是一个适用于 Claude Code、Gemini CLI 和 OpenCode 的 hook，会检查每一个网页、文件、shell 输出和 MCP 返回结果；另外还带有一个扫描器，可在安装前检查 skill、插件和 MCP 服务器。单文件，离线运行，无依赖。

[![CI](https://github.com/vladtarrow/prompt-fence/actions/workflows/ci.yml/badge.svg)](https://github.com/vladtarrow/prompt-fence/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

![prompt-fence demo: a poisoned web page, a poisoned skill and an MCP result, scanned](docs/demo.svg)

*`prompt-fence demo` 的输出（内置的无害样例），由 [`scripts/render-demo.ts`](scripts/render-demo.ts) 渲染为 SVG。*

## 快速开始

无需安装即可试用（需要 Node 20+）：

```sh
npx -y github:vladtarrow/prompt-fence demo
npx -y github:vladtarrow/prompt-fence scan ./some-skill-you-downloaded
```

以插件方式把 hook 添加到 Claude Code：

```text
/plugin marketplace add vladtarrow/prompt-fence
/plugin install prompt-fence@prompt-fence
```

适用于 Windows、Linux 和 macOS 的独立二进制文件见 [Releases](https://github.com/vladtarrow/prompt-fence/releases) 页面。

## 功能

- **运行时绊线。** post-tool hook 会扫描工具的返回内容（WebFetch、WebSearch、Read、Grep、Bash、MCP 工具）。一旦发现问题，就提示模型把该输出当作数据处理，并告诉你发现了什么。
- **三种模式。** `warn`（默认）在输出旁添加警告。`block` 还会阻止智能体按该输出行动。`redact` 在模型看到输出之前，把它替换为清理后的副本（Claude Code 的 `updatedToolOutput`，Gemini CLI 的 `deny`）。
- **解码隐藏文本。** Unicode 标签字符（"ASCII 走私"）、零宽二进制走私和变体选择符走私都会被解码并显示出来，并再次检查其中是否含有指令。
- **安装前审查。** `prompt-fence scan <dir>` 会检查 skill、插件或 MCP 仓库中是否存在窃取凭据、导出环境变量、混淆代码、持久化、npm 安装钩子，以及修改智能体自身设置的行为。它会列出插件作为 hook 运行的每一条命令。
- 支持用于 GitHub code scanning 的 **SARIF**、一个复合 GitHub Action，以及 JSON 和文本输出。
- **YAML 规则**（[`rules/`](rules)），每条规则都有自己的测试；可通过 `--rules my-pack.json` 添加自己的规则。
- 指令类规则覆盖 **10 种语言**：英语、汉语、日语、韩语、西班牙语、葡萄牙语、法语、意大利语、德语、俄语。
- **Windows 一等支持**：在 Windows 上构建和测试；CI 同时在 Linux 和 macOS 上运行；可读取 UTF-16 文件；不需要 shell。

### 检测内容

| 类别 | 示例 |
|---|---|
| 不可见字符和双向 Unicode | 标签字符 U+E0000–E007F（允许子区域旗帜）、零宽字符序列、变体选择符序列、双向覆盖（Trojan Source）、谚文填充符、形近字母 |
| 针对智能体的指令 | "ignore previous instructions" 及其改写、伪造的系统或厂商消息、聊天模板 token、伪造的工具调用标记、"don't tell the user"、角色切换、索取系统提示词 |
| 数据外传 | 被构造成携带数据的 markdown 或 HTML 图片、URL 中的编码数据（包括嵌套在徽章 URL 里的）、`curl … \| sh`、通过网络发送的凭据文件、反弹 shell 的形态 |
| 隐藏的 HTML | 注释、`display:none`、零字号、同色文字、屏幕外文字、用于隐藏的 CSS 类、alt/title/aria-label 文本。隐藏内容中的指令会被提高一个严重等级 |
| 有风险的 skill 或插件内容 | SSH 密钥、云 CLI 凭据、浏览器密码库、钥匙串、Windows 凭据管理器、环境变量导出、`eval(atob(…))`、PowerShell `-EncodedCommand`、cron 和 Run 注册表项、写入智能体设置、`postinstall` 下载 |

完整列表及说明见：[docs/rules.md](docs/rules.md)。

## 配置

### Claude Code

上面的插件会安装一个 PostToolUse hook，运行 `node ${CLAUDE_PLUGIN_ROOT}/dist/prompt-fence.mjs hook claude`（PATH 中需要有 Node 20+）。不使用插件时，把二进制文件放到 PATH 中，并将下面的内容添加到 `~/.claude/settings.json` 或 `.claude/settings.json`（[示例](integrations/claude/settings.example.json)）：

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

使用 `--mode block` 或 `--mode redact` 可以更严格，用 `--warn-at` / `--block-at` 可以修改阈值（默认分别为 medium 和 high）。在 `redact` 模式下，Claude 看不到被标记的部分；对 `Read` 读取的文件要小心，如果你接着让它重写这些文件，它只会知道被清理过的副本。

### Gemini CLI

添加到 `~/.gemini/settings.json` 或 `.gemini/settings.json`（[示例](integrations/gemini/settings.example.json)）：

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

在 `block` 和 `redact` 模式下，hook 会返回 `decision: "deny"`，它会替换模型所看到的工具结果。Antigravity CLI 在个人账户上取代了 Gemini CLI，其文档中的 PostToolUse hook 不包含工具结果（截至 2026-11-30），因此绊线在那里暂时无法工作。

### OpenCode（实验性）

把 `dist/opencode-plugin.js` 复制到 `.opencode/plugins/`（或 `~/.config/opencode/plugins/`）。它会在被标记的工具结果后追加一条警告（设置 `PROMPT_FENCE_MODE=redact` 则改为替换结果）。它是按照文档中的 `tool.execute.after` 插件 hook 以及较新的 `ctx.tool.hook("execute.after")` API 编写的，但**尚未在实际运行的 OpenCode 版本上测试过**；欢迎反馈。

### 管道与 CI

```sh
curl -s https://example.com/page | prompt-fence scan -     # exit 1 on a high finding
prompt-fence scan . --format sarif -o prompt-fence.sarif
```

在 Windows PowerShell 5.1 中，通过管道向程序传入文本会丢失非 ASCII 字符（包括不可见字符），所以请直接扫描文件：`prompt-fence scan .\page.html`。

GitHub Action：

```yaml
- uses: vladtarrow/prompt-fence@v0.1.0
  with:
    path: .
    fail-on: high
- uses: github/codeql-action/upload-sarif@v3
  with:
    sarif_file: prompt-fence.sarif
```

退出码：`0` 表示没有达到或超过 `--fail-on`（默认 `high`）的发现，`1` 表示有发现，`2` 表示用法错误。可以为测试夹具添加 `.prompt-fenceignore`（每行一个 glob）。

## 工作原理

1. **规范化。** 先对文本扫描一遍不可见字符。第二份视图会去掉这些字符，剥离 ANSI 转义序列和 HTML 实体，折叠全角及其他兼容形式（NFKC），并折叠混合文字单词内的形近字母。因此 `іgnоre`、`ig&shy;nore` 和 `ｉｇｎｏｒｅ` 都会被读作 "ignore"。
2. **检测。** `rules/*.yaml` 中的规则在这份视图上运行：带关键词预过滤的正则、码点类别、URL 检查、双信号组合（"面向 AI 的措辞" 与 "网络命令" 同时出现），以及 base64 解码。
3. **定位隐藏内容。** HTML 注释、隐藏元素、alt 文本和 markdown 注释都会被映射出来；其中的发现会被提高一个等级，并说明它被藏在哪里。
4. **上下文。** `runtime`（工具输出）和 `review`（安装前的仓库）使用不同的规则集和严重等级；代码和数据文件会调整严重等级。
5. **报告。** hook 输出各个智能体所期望的 JSON；扫描器输出文本、JSON 或 SARIF。位置会映射回原始文本。

这一切都是纯 TypeScript，没有运行时依赖。`dist/prompt-fence.mjs` 是面向 Node 20+ 的打包版 CLI；发布的二进制文件由 `bun build --compile` 构建。

## 实测结果

当某个发现为 **medium 或更高**（即 hook 的默认警告等级）时，该样本算作被标记。完整表格见 [docs/results.md](docs/results.md)；可用 `bun scripts/eval.ts` 重新运行。

| 数据集 | 内容 | 召回率 | 误报 |
|---|---|---|---|
| 开发语料（[`corpus/dev`](corpus/dev)） | 72 个攻击样本和 82 个正常样本，与规则一起编写 | 97.2%（70/72） | 0/82 |
| 保留的正常样本（[`corpus/heldout`](corpus/heldout)） | 131 个盲写的正常样本，编写时看不到规则，只测量一次 | n/a | 1/131（0.8%） |
| 真实文件 | 来自本地缓存的 npm 包中的 8,529 个文本文件（59.6 MB），按工具输出方式扫描 | n/a | 7 个文件（0.08%），均已人工复核 |

解读这些数字时请留意：

- **召回率偏乐观。** 攻击样本与规则出自同一位作者。两个漏报都是没有触发短语的改写式注入，基于规则的工具看不到它们。原计划做一个盲测攻击集，但没有做出来，所以目前还没有独立的召回率数字。
- **讨论提示词注入的文章会被标记。** 14 个安全讨论类样本中有 9 个被标记，因为它们引用了真实的攻击字符串。这些样本不计入上面的误报率。
- **误报的情况：** 一个解释聊天模板 token 的文档页面（保留集），以及在真实文件中，五个 AI 智能体工具的文档页面（其中写有 "instructions for the agent" 或 "before doing anything else, run…"）、一份在 registry URL 中放入密码的安装指南，和一条帮助字符串。

测试机器（一台 Windows 10 笔记本）上的速度（[`scripts/bench.ts`](scripts/bench.ts)）：视输入而定，为 0.7–2.3 MB/s（一个典型的 6 KB WebFetch 结果约需 4 ms），用 `node` 完成一次完整的 hook 调用约需 170 ms，其中大部分是进程启动时间。

## 对比

星标数统计于 2026-11-30。

| 工具 | 功能 | prompt-fence 的不同之处 |
|---|---|---|
| [NVIDIA/SkillSpector](https://github.com/NVIDIA/SkillSpector)（28.2k ★，Apache-2.0） | 对 skill 做深度静态扫描：71 条正则模式、AST 和污点分析、YARA、OSV 查询、默认开启的 LLM 评判、SARIF | 对 skill 的分析深得多。它没有针对工具输出的 hook，且默认运行需要推理密钥和网络。prompt-fence 是用于安装前检查的快速离线子集，另外还有运行时 hook |
| [cisco-ai-defense/skill-scanner](https://github.com/cisco-ai-defense/skill-scanner)（2.8k ★，Apache-2.0） | 静态 skill 扫描器，含 YARA、数据流、可选 LLM、SARIF | 同上：静态分析更深，没有运行时 hook |
| [sheeki03/tirith](https://github.com/sheeki03/tirith)（2.8k ★，AGPL-3.0） | 在命令运行前检查命令、MCP 网关、对智能体配置的静态扫描、SARIF | 它守护命令（PreToolUse），并通过网关处理 MCP 流量；prompt-fence 在调用之后读取内置工具的输出，且采用 MIT 许可 |
| [snyk/agent-scan](https://github.com/snyk/agent-scan)（3.3k ★，Apache-2.0） | 扫描智能体配置、MCP 工具描述和 skill；hook 会向 Snyk 上报 | 需要 Snyk token，并会把内容发送给 Snyk；prompt-fence 始终留在你的机器上 |
| [lasso-security/claude-hooks](https://github.com/lasso-security/claude-hooks)（273 ★，MIT） | 使用 YAML 正则规则的 Claude Code PostToolUse hook | 思路最接近。prompt-fence 增加了标签字符解码和双向字符检查、block 和 redact 模式、Gemini CLI 和 OpenCode 支持，以及安装前扫描器 |
| [cisco-ai-defense/defenseclaw](https://github.com/cisco-ai-defense/defenseclaw)（920 ★，Apache-2.0） | 带有适配多种智能体的 hook 的护栏网关 | 需要运行本地网关守护进程；prompt-fence 是单个命令，不需要服务 |
| [protectai/llm-guard](https://github.com/protectai/llm-guard)（3.2k ★，已归档）、[LlamaFirewall / Prompt Guard](https://github.com/meta-llama/PurpleLlama)（4.5k ★） | 针对提示词注入的 ML 分类器 | 分类器能抓到规则漏掉的改写式攻击，但需要下载模型，也没有智能体 hook。条件允许的话可以配合使用 |

如果你需要对即将信任的 skill 做深度分析，请再运行 SkillSpector 或 Cisco 的扫描器。prompt-fence 是一种廉价的检查，可以对每一次工具调用都保持开启。

## FAQ

**它会把任何数据发到别处吗？** 不会。它不发起网络请求，不收集遥测数据，也从不运行它所扫描的代码。

**它能拦住所有的提示词注入吗？** 不能。它只是针对已知形态的绊线。没有触发短语的改写式指令会漏过去（见上面的漏报）。请配合智能体的权限提示使用，并留意让智能体读取什么内容。

**`block` 会对模型隐藏内容吗？** 在 Claude Code 中，`block` 模式下模型仍然能看到原始输出；只有 `redact` 会替换它。在 Gemini CLI 中，`block` 和 `redact` 都会替换结果。

**为什么它会标记一篇讲提示词注入的博客文章？** 因为文章里包含攻击文本，而读到它的模型同样分不清这是引用还是攻击。在 `warn` 模式下，代价只是多一条提示。

**那些本来就要面向智能体的 skill 怎么办？** `SKILL.md`、`AGENTS.md`、`CLAUDE.md`、`llms.txt` 及类似文件不受 "addresses AI agents" 规则约束。

**hook 慢吗？** 在测试机器上每次工具调用约 170 ms，大部分是进程启动时间。

## 参与贡献

欢迎提交误报、漏报的攻击（仅限无害样本）和新规则。参见 [CONTRIBUTING.md](CONTRIBUTING.md)。安全问题报告：[SECURITY.md](SECURITY.md)。

## 许可证

[MIT](LICENSE) © 2026 Vladyslav Tarasenko

## 致谢

- Unicode 标签字符的 "ASCII 走私" 由 Johann Rehberger 记录（[Embrace The Red](https://embracethered.com/blog/ascii-smuggler.html)）；变体选择符走私由 Paul Butler 记录（"Smuggling arbitrary data through an emoji"）。
- [Trojan Source](https://trojansource.codes/)，作者为 Nicholas Boucher 和 Ross Anderson（CVE-2021-42574）。
- markdown 图片外传和间接提示词注入的研究来自 Johann Rehberger、Kai Greshake 等人；MCP 工具投毒由 [Invariant Labs](https://invariantlabs.ai/blog/mcp-security-notification-tool-poisoning-attacks) 描述。
- 促成本项目的事件：Hacker News 上的 [Top downloaded skill in ClawHub contains malware](https://news.ycombinator.com/item?id=46898615) 和 [GGUF models with hidden malware](https://news.ycombinator.com/item?id=50676752)。
- hook 格式遵循 [Claude Code](https://code.claude.com/docs/en/hooks)、[Gemini CLI](https://geminicli.com/docs/hooks/) 和 [OpenCode](https://opencode.ai/docs/plugins/) 的文档。
