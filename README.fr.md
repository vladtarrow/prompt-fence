[English](README.md) | [简体中文](README.zh-CN.md) | [Español](README.es.md) | [Deutsch](README.de.md) | **Français** | [Italiano](README.it.md) | [Português](README.pt-BR.md)

# prompt-fence

**Détectez l'injection de prompt et le Unicode de contrebande dans ce que lit votre agent, avant qu'il n'agisse.** Un hook pour Claude Code, Gemini CLI et OpenCode qui vérifie chaque page web, fichier, sortie de shell et résultat MCP, ainsi qu'un scanner pour les skills, plugins et serveurs MCP avant de les installer. Un seul fichier, hors ligne, sans dépendances.

[![CI](https://github.com/vladtarrow/prompt-fence/actions/workflows/ci.yml/badge.svg)](https://github.com/vladtarrow/prompt-fence/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

![démo de prompt-fence : une page web empoisonnée, un skill empoisonné et un résultat MCP, analysés](docs/demo.svg)

*Sortie de `prompt-fence demo` (échantillons intégrés et inoffensifs), rendue en SVG par [`scripts/render-demo.ts`](scripts/render-demo.ts).*

## Démarrage rapide

Essayez sans installer (nécessite Node 20+) :

```sh
npx -y github:vladtarrow/prompt-fence demo
npx -y github:vladtarrow/prompt-fence scan ./some-skill-you-downloaded
```

Ajoutez le hook à Claude Code sous forme de plugin :

```text
/plugin marketplace add vladtarrow/prompt-fence
/plugin install prompt-fence@prompt-fence
```

Des binaires autonomes pour Windows, Linux et macOS sont disponibles sur la page [Releases](https://github.com/vladtarrow/prompt-fence/releases).

## Fonctionnalités

- **Détecteur à l'exécution.** Un hook post-outil analyse ce qu'un outil a renvoyé (WebFetch, WebSearch, Read, Grep, Bash, outils MCP) et, s'il trouve quelque chose, demande au modèle de traiter la sortie comme des données et vous indique ce qui a été trouvé.
- **Trois modes.** `warn` (par défaut) ajoute un avertissement à côté de la sortie. `block` empêche en plus l'agent d'agir dessus. `redact` remplace la sortie par une copie nettoyée avant que le modèle ne la voie (`updatedToolOutput` dans Claude Code, `deny` dans Gemini CLI).
- **Texte caché, décodé.** Les caractères de balise Unicode (« ASCII smuggling »), la contrebande binaire en caractères de largeur nulle et par sélecteurs de variation sont décodés et affichés, puis revérifiés à la recherche d'instructions.
- **Revue avant installation.** `prompt-fence scan <dir>` examine un dépôt de skill, de plugin ou de MCP à la recherche de vol d'identifiants, de dumps d'environnement, de code obfusqué, de persistance, de hooks d'installation npm et de modifications des propres réglages de l'agent. Il liste chaque commande qu'un plugin exécute comme hook.
- **SARIF pour le code scanning de GitHub**, une GitHub Action composite, sorties JSON et texte.
- **Règles en YAML** ([`rules/`](rules)), chacune avec ses propres tests ; ajoutez les vôtres avec `--rules my-pack.json`.
- **10 langues** pour les règles d'instructions : anglais, chinois, japonais, coréen, espagnol, portugais, français, italien, allemand, russe.
- **Windows en priorité** : conçu et testé sous Windows ; la CI tourne aussi sous Linux et macOS ; lit les fichiers UTF-16 ; aucun shell nécessaire.

### Ce qu'il détecte

| Catégorie | Exemples |
|---|---|
| Unicode invisible et bidirectionnel | caractères de balise U+E0000–E007F (drapeaux de subdivision autorisés), séquences de caractères de largeur nulle, séquences de sélecteurs de variation, remplacements bidi (Trojan Source), caractères de remplissage Hangul, lettres homoglyphes |
| Instructions destinées à l'agent | "ignore previous instructions" et ses paraphrases, faux messages système ou de fournisseur, jetons de modèle de conversation, faux balisage d'appel d'outil, "don't tell the user", changements de persona, demandes du prompt système |
| Exfiltration | images markdown ou HTML conçues pour transporter des données, données encodées dans des URL (y compris imbriquées dans des URL de badges), `curl … \| sh`, fichiers d'identifiants envoyés sur le réseau, formes de reverse shell |
| HTML caché | commentaires, `display:none`, taille de police nulle, texte de la même couleur que le fond, texte hors écran, classes CSS qui masquent, texte alt/title/aria-label. Les instructions placées dans un contenu caché voient leur gravité relevée d'un niveau |
| Contenu risqué de skill ou de plugin | clés SSH, identifiants de CLI cloud, magasins de mots de passe de navigateur, trousseaux, Windows Credential Manager, dumps d'environnement, `eval(atob(…))`, PowerShell `-EncodedCommand`, cron et clés Run, écritures dans les réglages de l'agent, téléchargements via `postinstall` |

La liste complète avec descriptions : [docs/rules.md](docs/rules.md).

## Mise en place

### Claude Code

Le plugin ci-dessus installe un hook PostToolUse qui exécute `node ${CLAUDE_PLUGIN_ROOT}/dist/prompt-fence.mjs hook claude` (Node 20+ doit être dans le PATH). Sans le plugin, placez le binaire dans le PATH et ajoutez ceci à `~/.claude/settings.json` ou `.claude/settings.json` ([exemple](integrations/claude/settings.example.json)) :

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

Utilisez `--mode block` ou `--mode redact` pour aller plus loin, et `--warn-at` / `--block-at` pour modifier les seuils (par défaut : medium et high). En mode `redact`, Claude ne voit pas les parties signalées ; soyez prudent avec `Read` sur des fichiers que vous lui demandez ensuite de réécrire, car il ne connaîtra que la copie expurgée.

### Gemini CLI

Ajoutez à `~/.gemini/settings.json` ou `.gemini/settings.json` ([exemple](integrations/gemini/settings.example.json)) :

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

En mode `block` et `redact`, le hook renvoie `decision: "deny"`, ce qui remplace le résultat d'outil que voit le modèle. Antigravity CLI, qui remplace Gemini CLI pour les comptes grand public, documente un hook PostToolUse sans le résultat de l'outil (au 2026-11-30) ; le détecteur ne peut donc pas encore y fonctionner.

### OpenCode (expérimental)

Copiez `dist/opencode-plugin.js` dans `.opencode/plugins/` (ou `~/.config/opencode/plugins/`). Il ajoute un avertissement aux résultats d'outils signalés (`PROMPT_FENCE_MODE=redact` pour les remplacer). Il est écrit pour le hook de plugin documenté `tool.execute.after` et pour l'API plus récente `ctx.tool.hook("execute.after")`, mais il **n'a pas encore été testé avec une version réelle d'OpenCode** ; les retours sont bienvenus.

### Pipes et CI

```sh
curl -s https://example.com/page | prompt-fence scan -     # exit 1 on a high finding
prompt-fence scan . --format sarif -o prompt-fence.sarif
```

Sous Windows PowerShell 5.1, envoyer du texte dans un programme par un pipe fait perdre les caractères non ASCII (y compris les invisibles) ; analysez donc le fichier à la place : `prompt-fence scan .\page.html`.

GitHub Action :

```yaml
- uses: vladtarrow/prompt-fence@v0.1.0
  with:
    path: .
    fail-on: high
- uses: github/codeql-action/upload-sarif@v3
  with:
    sarif_file: prompt-fence.sarif
```

Codes de sortie : `0` rien au niveau de `--fail-on` ou au-dessus (par défaut `high`), `1` résultats, `2` erreur d'utilisation. Ajoutez un `.prompt-fenceignore` (un glob par ligne) pour les fichiers de test.

## Fonctionnement

1. **Normaliser.** Le texte est analysé une première fois pour repérer les caractères invisibles. Une seconde vue les supprime, retire les séquences d'échappement ANSI et les entités HTML, replie les formes pleine chasse et autres formes de compatibilité (NFKC), et replie les lettres homoglyphes dans les mots à écritures mixtes. Ainsi `іgnоre`, `ig&shy;nore` et `ｉｇｎｏｒｅ` se lisent tous « ignore ».
2. **Détecter.** Les règles de `rules/*.yaml` s'exécutent sur cette vue : expressions régulières avec préfiltres par mots-clés, classes de points de code, vérifications d'URL, combinaisons de deux signaux (« s'adresse à une IA » près de « commande réseau ») et décodage base64.
3. **Localiser le contenu caché.** Les commentaires HTML, les éléments cachés, les textes alt et les commentaires markdown sont cartographiés ; un résultat à l'intérieur voit sa gravité relevée d'un niveau et indique où il était caché.
4. **Contexte.** `runtime` (sortie d'outil) et `review` (un dépôt avant installation) utilisent des jeux de règles et des gravités différents ; les fichiers de code et de données ont des gravités ajustées.
5. **Rapport.** Le hook affiche le JSON attendu par chaque agent ; le scanner affiche du texte, du JSON ou du SARIF. Les positions sont rapportées au texte d'origine.

Tout cela est du TypeScript simple, sans dépendances d'exécution. `dist/prompt-fence.mjs` est le CLI empaqueté pour Node 20+ ; les binaires de release sont construits avec `bun build --compile`.

## Résultats mesurés

Un échantillon est compté comme signalé lorsqu'un résultat est de gravité **medium ou supérieure**, le niveau d'avertissement par défaut du hook. Tableaux complets : [docs/results.md](docs/results.md) ; pour relancer : `bun scripts/eval.ts`.

| Jeu | Description | Rappel | Faux positifs |
|---|---|---|---|
| Corpus de développement ([`corpus/dev`](corpus/dev)) | 72 attaques et 82 échantillons normaux, écrits en même temps que les règles | 97,2 % (70/72) | 0/82 |
| Échantillons normaux de validation ([`corpus/heldout`](corpus/heldout)) | 131 échantillons normaux écrits à l'aveugle, sans accès aux règles, mesurés une seule fois | n/a | 1/131 (0,8 %) |
| Fichiers réels | 8 529 fichiers texte (59,6 Mo) de paquets npm issus d'un cache local, analysés comme sortie d'outil | n/a | 7 fichiers (0,08 %), tous revus à la main |

Lisez ces chiffres avec prudence :

- **Le rappel est optimiste.** Les échantillons d'attaque ont été écrits par le même auteur que les règles. Les deux ratés sont des injections paraphrasées sans phrase déclencheuse, qu'un outil à base de règles ne peut pas voir. Un jeu d'attaques à l'aveugle était prévu mais n'a pas été produit ; il n'y a donc pas encore de chiffre de rappel indépendant.
- **Les articles sur l'injection de prompt sont signalés.** 9 des 14 échantillons de discussion sur la sécurité ont été signalés, car ils citent de vraies chaînes d'attaque. Ils sont exclus du taux de faux positifs ci-dessus.
- **Ce qu'étaient les faux positifs :** une page de documentation expliquant les jetons de modèle de conversation (jeu de validation) et, dans les fichiers réels, cinq pages de documentation d'outils pour agents IA qui disent "instructions for the agent" ou "before doing anything else, run…", un guide d'installation qui met un mot de passe dans une URL de registre, et une chaîne d'aide.

Vitesse sur la machine de test, un portable Windows 10 ([`scripts/bench.ts`](scripts/bench.ts)) : 0,7–2,3 Mo/s selon l'entrée (un résultat WebFetch typique de 6 Ko prend environ 4 ms), et environ 170 ms pour un appel complet du hook avec `node`, dont l'essentiel est le démarrage du processus.

## Comparaison

Nombre d'étoiles vérifié le 2026-11-30.

| Outil | Ce qu'il fait | Différence avec prompt-fence |
|---|---|---|
| [NVIDIA/SkillSpector](https://github.com/NVIDIA/SkillSpector) (28,2k ★, Apache-2.0) | Analyse statique approfondie des skills : 71 motifs regex, analyse AST et de teinte (taint), YARA, recherches OSV, juge LLM activé par défaut, SARIF | Beaucoup plus approfondi sur les skills. Il n'a pas de hook sur la sortie des outils, et son exécution par défaut nécessite une clé d'inférence et le réseau. prompt-fence est un sous-ensemble rapide et hors ligne pour la vérification avant installation, plus le hook d'exécution |
| [cisco-ai-defense/skill-scanner](https://github.com/cisco-ai-defense/skill-scanner) (2,8k ★, Apache-2.0) | Scanner statique de skills avec YARA, flux de données, LLM optionnel, SARIF | Comme ci-dessus : analyse statique plus approfondie, pas de hook d'exécution |
| [sheeki03/tirith](https://github.com/sheeki03/tirith) (2,8k ★, AGPL-3.0) | Vérifie les commandes avant leur exécution, une passerelle MCP, analyse statique des configurations d'agents, SARIF | Protège les commandes (PreToolUse) et le trafic MCP via sa passerelle ; prompt-fence lit la sortie des outils intégrés après l'appel et est sous licence MIT |
| [snyk/agent-scan](https://github.com/snyk/agent-scan) (3,3k ★, Apache-2.0) | Analyse les configurations d'agents, les descriptions d'outils MCP et les skills ; les hooks font des rapports à Snyk | Nécessite un jeton Snyk et envoie du contenu à Snyk ; prompt-fence reste sur votre machine |
| [lasso-security/claude-hooks](https://github.com/lasso-security/claude-hooks) (273 ★, MIT) | Hook PostToolUse pour Claude Code avec des règles regex en YAML | L'idée la plus proche. prompt-fence ajoute le décodage des caractères de balise et les vérifications bidi, les modes block et redact, Gemini CLI et OpenCode, et le scanner avant installation |
| [cisco-ai-defense/defenseclaw](https://github.com/cisco-ai-defense/defenseclaw) (920 ★, Apache-2.0) | Passerelle de garde-fous avec hooks pour de nombreux agents | Exécute un démon de passerelle local ; prompt-fence est une commande unique sans service |
| [protectai/llm-guard](https://github.com/protectai/llm-guard) (3,2k ★, archivé), [LlamaFirewall / Prompt Guard](https://github.com/meta-llama/PurpleLlama) (4,5k ★) | Classifieurs ML pour l'injection de prompt | Les classifieurs détectent des attaques reformulées que les règles manquent, mais nécessitent des téléchargements de modèles et n'ont pas de hooks pour agents. Utilisez-les ensemble si possible |

Si vous avez besoin d'une analyse approfondie d'un skill auquel vous êtes sur le point de faire confiance, lancez aussi SkillSpector ou le scanner de Cisco. prompt-fence est la vérification peu coûteuse que vous pouvez laisser active à chaque appel d'outil.

## FAQ

**Envoie-t-il quelque chose quelque part ?** Non. Il n'effectue aucune requête réseau, ne collecte aucune télémétrie et n'exécute jamais le code qu'il analyse.

**Peut-il arrêter toutes les injections de prompt ?** Non. C'est un détecteur de formes connues. Une instruction reformulée sans phrase déclencheuse passe (voir les ratés plus haut). Combinez-le avec les demandes de permission de l'agent et avec de la prudence sur ce que vous laissez lire aux agents.

**`block` cache-t-il le contenu au modèle ?** Dans Claude Code, le modèle voit toujours la sortie d'origine en mode `block` ; seul `redact` la remplace. Dans Gemini CLI, `block` et `redact` remplacent tous deux le résultat.

**Pourquoi a-t-il signalé un article de blog sur l'injection de prompt ?** Parce que l'article contient le texte de l'attaque, et que le modèle qui le lit ne peut pas non plus distinguer une citation d'une attaque. En mode `warn`, cela coûte une note supplémentaire.

**Et les skills qui s'adressent légitimement à l'agent ?** `SKILL.md`, `AGENTS.md`, `CLAUDE.md`, `llms.txt` et les fichiers similaires sont exemptés de la règle « s'adresse aux agents IA ».

**Le hook est-il lent ?** Environ 170 ms par appel d'outil sur la machine de test, principalement le démarrage du processus.

## Contribuer

Les faux positifs, les attaques manquées (échantillons inertes uniquement) et les nouvelles règles sont les bienvenus. Voir [CONTRIBUTING.md](CONTRIBUTING.md). Signalements de sécurité : [SECURITY.md](SECURITY.md).

## Licence

[MIT](LICENSE) © 2026 Vladyslav Tarasenko

## Crédits

- Les « ASCII smuggling » par caractères de balise Unicode ont été documentés par Johann Rehberger ([Embrace The Red](https://embracethered.com/blog/ascii-smuggler.html)) ; la contrebande par sélecteurs de variation par Paul Butler ("Smuggling arbitrary data through an emoji").
- [Trojan Source](https://trojansource.codes/) par Nicholas Boucher et Ross Anderson (CVE-2021-42574).
- Les recherches sur l'exfiltration par images markdown et sur l'injection de prompt indirecte par Johann Rehberger, Kai Greshake et d'autres ; l'empoisonnement d'outils MCP décrit par [Invariant Labs](https://invariantlabs.ai/blog/mcp-security-notification-tool-poisoning-attacks).
- Les incidents à l'origine du projet : [Top downloaded skill in ClawHub contains malware](https://news.ycombinator.com/item?id=46898615) et [GGUF models with hidden malware](https://news.ycombinator.com/item?id=50676752) sur Hacker News.
- Les formats de hooks suivent les documentations de [Claude Code](https://code.claude.com/docs/en/hooks), [Gemini CLI](https://geminicli.com/docs/hooks/) et [OpenCode](https://opencode.ai/docs/plugins/).
