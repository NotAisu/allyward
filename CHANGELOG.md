# Changelog

Pre-releases use odd minor versions, stable releases even ones.

## Unreleased

- The bundled `axe-core` is updated to 4.14.1. HTML now finds two more `meta-viewport` cases that block zoom (WCAG 1.4.4).

## 1.4.4

- The editor checks open files again when a stylesheet or `.gitignore` changes in a project that sits inside a dot folder, such as `~/.worktrees/app`. Before, it skipped every change there as if it were in a dot folder of the project.
- `allyward check` and the MCP `check` tool no longer count the baselined Findings of a file that could not be checked as fixed in `fixedSinceBaseline`.
- The privacy FAQ and `llms.txt` say that AI Review also runs on save once `allyward.aiReview.auto` is turned on in the user settings.
- The editor matches `.gitignore` files as Git does in two more cases: `***` path segments and a byte order mark on a line other than the first. The bundled `ignore` is updated to 7.0.17.
- A correction to 1.4.3: the editor and the command line use the same stylesheets for the Theme in a Git repository, except that Git also counts a tracked stylesheet that `.gitignore` lists, and the command line ignores `.gitignore` in a folder that is not a Git repository.

## 1.4.3

- The command line, the MCP server and `a11y_check` count lines as the editor does: U+2028 and U+2029 no longer start a new line in their results (#202).
- The editor and the command line build the Theme from the same stylesheets: the first 2000 by path outside `node_modules` and dot folders that `.gitignore` leaves. Before, the command line also read dot folders and the editor ignored `.gitignore`. The editor reads only the workspace folder's own `.gitignore` files, not `.git/info/exclude` or Git's global excludes (#203).
- The editor, command line and MCP server share the same Baseline lookup and error handling: Findings covered by `.allyward-baseline.json` are `baselined` and not `blocking`, an unreadable or invalid `.allyward-baseline.json` reports an error instead of falling back silently to `.allyproof-baseline.json`, and the MCP `check` tool applies the repository Baseline to subfolders when the client authorizes the repository root (#203, #212).
- `a11y_check` applies the settings and Theme of the checked file's workspace folder in a multi-root workspace and resolves relative `filePath` values across every workspace folder, accepting folder-prefixed paths such as `web/src/App.vue` and returning candidate absolute paths when a relative path is ambiguous (#203, #212).
- The Check worker shares its engine failure limit and first-load deadline across languages handled by the same engine, such as JSX and TSX (#213).
- When a warm Check exceeds the typing budget, the Findings tree and status bar show **Checked on save** instead of leaving the switch silent (#214).
- The bundled `eslint-plugin-astro` is updated to 3.2.3.

## 1.4.2

- AI Review shows its privacy notice again for each provider, and for a local model for each endpoint, before code goes there for the first time. Before, one notice covered every provider and endpoint (#198).
- `allyward.aiReview.auto` is now a user setting only: a workspace's `.vscode/settings.json` can no longer turn on automatic AI Review (#198).
- The bundled `minimatch` and `glob` are updated for their open advisories.

## 1.4.1

- `npx allyward` on Node older than 24.15 now says which Node it needs and exits 2. Before, npm fell back to the empty `0.0.0` placeholder and failed with "could not determine executable to run". The npm package no longer declares `engines`; its `cli.mjs` checks the Node version before the CLI loads (#192). Node 24.15 stays the lowest supported runtime.

## 1.4.0

### Contrast from the project's theme

- Static contrast resolves `var(--x)`, Tailwind v4 theme colors (`text-muted`, `bg-primary`), `text-(--x)` and `bg-[var(--x)]` from the CSS custom properties and `@theme` tokens of the project's stylesheets and the file's own `<style>` blocks. The stylesheets are read as data, in the editor, `allyward check` and `allyward mcp` alike, and the editor checks open files again when a stylesheet changes.
- Every theme variant is checked on its own: a `.dark` or `[data-theme]` rule, `prefers-color-scheme: dark`, and Tailwind's `dark:` classes in the variant `@custom-variant dark` names. A Finding says which variant fails, such as "Text contrast is 2.33:1 in the theme variant .dark".
- A variable with different values in two stylesheets, one a component rule overrides, or one only a theme variant sets, stays Needs Review with the reason. A Tailwind v3 JavaScript config is not read.
- `allyward/text-contrast` is a Proven rule in HTML, JSX, TSX and Vue, so its Findings now show as warnings there.
- In Vue, text inside a `<template>` with a directive (`#header`, `v-if`, `v-for`) is checked for contrast; it was skipped as unrendered.

### Label in Name and Text Spacing in the Check

- New rule `allyward/label-in-name` (2.5.3) in every language: a link, button or other widget whose `aria-label` or `aria-labelledby` name leaves out its visible text, as in ACT rule 2ee8b8, such as `<button aria-label="Submit form">Send</button>`. Only text that is literal in the source counts; text from expressions, slots, child components or blocks is never guessed.
- New rule `allyward/text-spacing` (1.4.12) in HTML, Vue, Svelte, Astro and Angular: text whose own `style` attribute holds `letter-spacing`, `word-spacing` or `line-height` below the minimum with `!important`, as in ACT rules 24afc2, 9e45ec and 78fd32. JSX and TSX are left out, because React drops `!important` from style objects.

### Zoom, time limits and moving content in the Check

- `meta-viewport` (1.4.4) and `meta-refresh` (2.2.1) are now Proven in HTML: a viewport `<meta>` that blocks zooming with `user-scalable=no` or a low `maximum-scale`, and a `<meta http-equiv="refresh">` that reloads or redirects the page after a delay. Both stay HTML only: the Astro and Angular engines do not check `<meta>`, so their cases are misses, and Vue and Svelte components almost never hold a `<meta>`.
- `meta-refresh` judges only the first `<meta http-equiv="refresh">` with a valid `content`, the one a browser follows, as in ACT rule bc659a. A later refresh no longer gives a Finding.
- The rules against moving `<marquee>` text (2.2.2) are now Proven in every language: `marquee` in HTML, `no-distracting-elements` in JSX, TSX, Astro, Vue and Angular, and `a11y_distracting_elements` in Svelte.

## 1.2.0

### Baseline in the editor

- The editor reads the `.allyward-baseline.json` (or the old `.allyproof-baseline.json`) that `npx allyward baseline` writes at the repository root, also when you open a folder inside the repository, and hides the Findings it covers in the Problems panel, the editor and the Findings tree, matched as `allyward check` matches them. Changes to the file apply at once; a file that cannot be read shows a warning and hides nothing.
- New setting `allyward.hideBaselinedFindings` (on by default) and command **Allyward: Toggle Baselined Findings**, also in the Findings view's menu, to show them again.
- **Export Check Report** marks baselined Findings as the command line's Markdown report does: they are listed, marked baselined, and do not block.

## 1.0.0

### Renamed from Allyproof

Allyproof is now Allyward. Every name moves with it: extension `aisu.allyward`, npm package and CLI `allyward`, MCP server `allyward` (`io.github.NotAisu/allyward`), repository `NotAisu/allyward`, site `notaisu.github.io/allyward`. Settings and commands have no alias, so move them over:

| Old | New |
| --- | --- |
| Extension `aisu.allyproof` | `aisu.allyward` |
| `npx allyproof`, CLI `allyproof` | `npx allyward`, CLI `allyward` |
| MCP server `allyproof` (`npx -y allyproof@0.4.0 mcp`) | `allyward` (`npx -y allyward@1.0.0 mcp`) |
| MCP Registry `io.github.NotAisu/allyproof` | `io.github.NotAisu/allyward` |
| MCP tool `allyproof_review`, resource `allyproof://rules/<ruleId>` | `allyward_review`, `allyward://rules/<ruleId>` |
| Settings `allyproof.rules`, `allyproof.components`, `allyproof.polymorphicPropName`, `allyproof.check.fixOnSave` | `allyward.rules`, `allyward.components`, `allyward.polymorphicPropName`, `allyward.check.fixOnSave` |
| Settings `allyproof.aiReview.auto`, `allyproof.aiReview.provider`, `allyproof.aiReview.localEndpoint`, `allyproof.aiReview.localModel` | `allyward.aiReview.auto`, `allyward.aiReview.provider`, `allyward.aiReview.localEndpoint`, `allyward.aiReview.localModel` |
| Commands `allyproof.*` (Start AI Review, Check Workspace, Ignore Finding, …) | `allyward.*` |
| Rule ids `allyproof/<rule>` | `allyward/<rule>` |
| Ignore comment `allyproof-ignore <rule>` | `allyward-ignore <rule>` |
| Default baseline file `.allyproof-baseline.json` | `.allyward-baseline.json` |
| GitHub Action `NotAisu/Accessibility_Extension` | `NotAisu/allyward` |
| Skills `skills/allyproof`, `skills/allyproof-browser-audit`; Cursor rule `.cursor/rules/allyproof.mdc` | `skills/allyward`, `skills/allyward-browser-audit`; `.cursor/rules/allyward.mdc` |
| Claude Code and Cursor plugin `allyproof` | `allyward` |
| Env vars `ALLYPROOF_CLI`, `ALLYPROOF_TRUST` | `ALLYWARD_CLI`, `ALLYWARD_TRUST` |

Existing `allyproof-ignore` comments and `allyproof/…` rule ids in ignore comments, baseline files and the `allyward.rules` setting keep working; everything new is written as `allyward`. The settings keys themselves have no alias: rename `allyproof.*` to `allyward.*`. `allyward check` reads a baseline at the old default path `.allyproof-baseline.json` when `.allyward-baseline.json` is absent; `allyward baseline` writes `.allyward-baseline.json`, so rename the old file when you next record one.

### Markdown report

`allyward check --format markdown` and the editor command **Allyward: Export Check Report** (a new untitled document) write a deterministic Allyward Check report: project, date, version and files checked; summary counts; the Findings grouped by WCAG criterion with `file:line`, rule and message; Needs Review in its own section; the count of ignored Findings; and every WCAG 2.2 A and AA criterion with its Layer and, for the Check, its proof status per language. Its opening statement says how many criteria are checked in code (those with a Proven rule in at least one language), how many more give Needs Review only, and that it does not establish WCAG conformance or legal compliance. It holds no AI Review results. The JSON output counts ignored Findings per file and in the summary (`ignored`).

## 0.4.0

Honest proof and WCAG 2.2 A/AA Coverage map (phase 1).

### Field ground truth and Proven rules

Every supported language now has at least 100 independently double-labelled real-world field files (798 field files total, up from 284), and the proof gate enforces the 100-file minimum per language (ADR 0005). Rules that did not hold ≥ 95 % precision at 95 % confidence on real code, or that are Best-practice rules, now stay under Needs Review instead of reporting blocking Findings:

| Language | Field files (0.2.1 → 0.4.0) | Proven rules (0.2.1 → 0.4.0) |
| --- | --- | --- |
| HTML | 153 → 159 | 12 → 10 |
| JSX | 1 → 105 | 13 → 10 |
| TSX | 12 → 118 | 12 → 8 |
| Vue | 52 → 100 | 10 → 8 |
| Svelte | 4 → 112 | 9 → 8 |
| Astro | 15 → 102 | 11 → 9 |
| Angular | 47 → 102 | 6 → 4 |
| **Total** | **284 → 798** | **73 → 57** |

### Precision and evidence infrastructure

- **Open elements**: Elements with JSX/TSX/Astro spread props (`{...props}`), Vue object `v-bind` (`v-bind="props"`), or Svelte spread attributes (`{...props}`, `{...$$restProps}`) now demote attribute-dependent rule matches to Needs Review instead of reporting false Findings.
- **Best-practice rules**: Positive `tabindex`, ambiguous link text, and redundant `alt` text (`src/core/best-practice-rules.json`) are always reported as Needs Review conventions and never promoted to Proven rules.
- **Engine filters**: Filtered upstream false positives for Svelte valueless `aria-hidden`, axe `combobox` ARIA 1.2 requirements, and Astro `<script aria-hidden>`.
- **Per-case gate diffs & two-labeller workflow**: `npm run test:gate` stores and prints per-case diffs (`test/ground-truth/baseline/cases/<language>.json`) and field counts against the 100-file minimum; `npm run label:field` drives independent two-labeller blind annotation.

### WCAG 2.2 A/AA Coverage map

- Added `src/core/wcag-coverage.json` and `npm run generate:coverage` assigning all 55 WCAG 2.2 Level A and AA criteria (excluding obsolete 4.1.1 Parsing) to their primary verification layer, rendered in `site/index.html`, `site/llms.txt`, and linked from `README.md`.

## 0.2.1

- Fixed Official MCP Registry namespace casing (`io.github.NotAisu/allyproof`) for GitHub OIDC publishing.
- Added ASCII crest banner to `allyproof --help` and TTY-aware framing/color to `allyproof check` (preserving ANSI-free output for CI, pipes, `--format json`/`sarif`, and `NO_COLOR`).
- Redesigned the static GitHub Pages documentation site (`site/index.html`).

## 0.2.0

First stable release of Allyproof – WCAG 2.2 Accessibility Checker.

### Expanded Proven rules coverage

- Expanded Proven rules from 23 to **73** across HTML, JSX, TSX, Vue, Svelte, Angular and Astro (6,092/6,092 = 100% measured precision, >= 95% Wilson lower bound at 95% confidence per ADR 0005).
- Fixed Astro `<label><slot /></label>` false positive.
- Added automatic API key redaction in ground-truth injection generation (`test/ground-truth/generate-injection.ts`).

### Agent ecosystem and discoverability

- Added Official MCP Registry descriptor (`server.json`, `io.github.notaisu/allyproof`), npm `mcpName` ownership metadata, and automated GitHub OIDC publishing in the release workflow.
- Added Cursor plugin bundle (`.cursor-plugin/plugin.json` and `.cursor/rules/allyproof.mdc`), one-click VS Code & Cursor MCP install badges, and local stdio MCP setup docs for Claude Code, Codex, Cursor, Windsurf, Cline, Roo Code, Zed, VS Code and Gemini CLI.
- Added optional rendered browser WCAG 2.2 AA audit Skill (`skills/allyproof-browser-audit/SKILL.md`) for agents with Playwright, DevTools or preview tools, and sharpened the core Skill trigger description in `skills/allyproof/SKILL.md`.
- Added static zero-JS, zero-tracker GitHub Pages documentation (`site/index.html`), machine-readable `site/llms.txt`, and `.github/workflows/pages.yml`.
- Added npm discovery metadata (`homepage`, `keywords`) and strict zero-leak packaging contract tests for VSIX and npm tarballs.

### Local AI Review reliability

- Added local model tool-calling fallback (`src/review/local-model.ts`) for OpenAI-compatible servers (LM Studio / Ollama) that do not support tool calls, plus stratified benchmark sampling.

## 0.1.3 (pre-release)

### MCP server and agent plugin

- `allyproof mcp` starts a local, read-only stdio MCP server for coding agents: `check` (files, folders with per-file/rule/criterion summary and `limit`, or proposed `code`), `explain_rule`, `list_rules`, every rule's docs as `allyproof://rules/<ruleId>`, and the Allyproof Skill as the `allyproof_review` prompt.
- Paths stay inside the client's MCP roots (with `roots/list_changed` support) or the project root when none are declared; symlinks leaving a root are rejected, including `.vscode/settings.json`.
- Claude Code plugin (`.claude-plugin/plugin.json`, `.mcp.json` and `skills/allyproof/SKILL.md`), updated Skill for the verified check → fix → re-check loop, and README setup for Claude Code, Codex, Cursor, Zed and VS Code MCP.

### Command line, GitHub Action and reliability

- `allyproof --version` prints the package version; pre-releases publish the command line to npm under the `next` tag and attach the CLI tarball to the GitHub release.
- The GitHub Action installs the command line from npm instead of building from source.
- Security dependency update (`minimatch` 11.0.8 override) and stricter ground-truth gate validation against conflicting duplicate evidence labels.

## 0.1.1 (pre-release)

First pre-release of Allyproof – WCAG 2.2 Accessibility Checker. (0.1.0 was tagged but never published.)

### Proven rules

- A rule reports Findings only when it is a Proven rule in that language: at least 95 % precision at 95 % confidence on the W3C ACT Rules and on labelled real code from open-source projects. Every other match is listed as Needs Review and never blocks. The README lists the Proven rules; each Finding's hover shows its evidence.

### Command line and commit check

- `allyproof check`, `baseline`, `explain` and `rules`, with text, JSON and SARIF output, `--staged`, `--changed` and a baseline that only blocks new Findings.
- Set Up Commit Check adds the check to lefthook, Husky, lint-staged, the pre-commit framework or a plain Git hook, and optionally a GitHub workflow.
- A GitHub Action that uploads the results to code scanning.

### Check

- Checks HTML, JSX, TSX, Vue, Svelte, Astro and Angular templates (external and inline) against WCAG 2.2 A/AA while you type, each with its own static accessibility linter. Files are parsed, never executed; the workspace's lint config is never loaded.
- Own rules for WCAG 2.2 gaps: valid `autocomplete` (Vue, Angular), password fields with `autocomplete="off"`, and static text and non-text contrast from literal colors.
- Needs Review lists, per file, what the Check cannot decide from source (contrast, target size), with statically declared targets below 24×24 CSS px as likely failures.
- Learn hover with explanation, framework examples and WCAG links; deterministic quick fixes and opt-in fix on save.
- Ignore comments, per-rule severity and disable settings, and Component Mapping for your own components.
- Runs in a separate analysis worker with a deadline, so a slow or broken engine never freezes the editor; large files are checked on save.
- Check Workspace for the whole project.

### AI Review

- Optional review of the current file or selection with GitHub Copilot (including your own keys added to Copilot) or a local model through LM Studio or Ollama.
- Relevance Gate: only changed regions with markup are sent; unchanged regions come from a cache.
- Fix with AI: fixes are re-checked and shown as a diff before you apply them.

### Skill

- The Allyproof Skill and the `a11y_check` tool for Copilot chat and agent mode, and Add Skill to Repository for Copilot code review and other agents.

### UI and trust

- Findings tree with filters, status bar summary, walkthrough, log and Report Issue.
- No telemetry, no account. In untrusted workspaces AI Review uses only Copilot.
