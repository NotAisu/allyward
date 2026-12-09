// Writes the npm package of the command line (#79) to out/npm from the bundle: the launcher that checks the Node
// version (#192), the CLI, the worker and the engine chunks it loads, the JSON Schema of its output and the notices.
// Every dependency is bundled, so it has none.
//   npm run bundle && npx ts-node scripts/npm-package.ts && npm publish out/npm --provenance
import * as fs from 'fs';
import * as path from 'path';

export interface RootManifest {
    name: string;
    version: string;
    license: string;
    repository?: unknown;
    homepage?: string;
    engines?: { node?: string };
}

export function buildNpmManifest(manifest: RootManifest) {
    return {
        name: manifest.name,
        version: manifest.version,
        mcpName: 'io.github.NotAisu/allyward',
        description: 'Check HTML, React, Vue, Svelte, Angular and Astro code against WCAG 2.2 AA from the command line',
        license: manifest.license,
        homepage: manifest.homepage ?? 'https://github.com/NotAisu/allyward#readme',
        repository: manifest.repository,
        keywords: [
            'accessibility', 'a11y', 'wcag', 'wcag-2-2', 'wcag22',
            'mcp', 'mcp-server', 'agent-skills', 'linter', 'cli',
            'claude-code', 'cursor', 'github-actions', 'aria', 'contrast', 'sarif', 'offline',
            'html', 'react', 'vue', 'svelte', 'angular', 'astro'
        ],
        type: 'module',
        bin: { allyward: 'cli.mjs' },
        exports: { './schema/check-result.v1.json': './schema/check-result.v1.json' },
        // No engines: cli.mjs checks the Node version itself (#192)
        files: ['cli.mjs', 'main.mjs', 'worker.mjs', 'chunks', 'schema', 'LICENSE', 'THIRD-PARTY-NOTICES.txt', 'README.md']
    };
}

function main(): void {
    const root = path.join(__dirname, '..');
    const out = path.join(root, 'out', 'npm');
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf-8')) as RootManifest;

    fs.rmSync(out, { recursive: true, force: true });
    fs.mkdirSync(path.join(out, 'schema'), { recursive: true });
    fs.cpSync(path.join(root, 'dist', 'chunks'), path.join(out, 'chunks'), { recursive: true });
    fs.copyFileSync(path.join(root, 'dist', 'worker.mjs'), path.join(out, 'worker.mjs'));
    fs.copyFileSync(path.join(root, 'dist', 'cli.mjs'), path.join(out, 'main.mjs'));
    fs.copyFileSync(path.join(root, 'scripts', 'npm-launcher.mjs'), path.join(out, 'cli.mjs'));
    fs.chmodSync(path.join(out, 'cli.mjs'), 0o755);
    fs.copyFileSync(path.join(root, 'schema', 'check-result.v1.json'), path.join(out, 'schema', 'check-result.v1.json'));
    for (const file of ['LICENSE', 'dist/THIRD-PARTY-NOTICES.txt']) fs.copyFileSync(path.join(root, file), path.join(out, path.basename(file)));
    fs.writeFileSync(path.join(out, 'README.md'), [
        '# allyward',
        '',
        'Free, offline WCAG 2.2 Level A & AA accessibility checker for **HTML, React (JSX/TSX), Vue, Svelte, Angular and Astro** — CLI, commit hooks, GitHub Action, and local stdio MCP server for AI coding agents.',
        '',
        '- **82 Proven rules** (7,376 of 7,376 judged real-world Findings correct; >= 95 % precision at 95 % confidence) — uncertain checks stay in **Needs Review** instead of causing false-positive spam.',
        '- **100 % local and offline:** no network requests, no AI calls, no telemetry, no account. Your code is parsed as data and never executed.',
        '- **Same Check everywhere:** shares rules, `.vscode/settings.json` overrides, component mappings, and ignore comments with the [VS Code](https://marketplace.visualstudio.com/items?itemName=aisu.allyward) and [Open VSX](https://open-vsx.org/extension/aisu/allyward) extension.',
        '- **Requires Node 22.22+.**',
        '',
        '## CLI usage',
        '',
        '```sh',
        'npx allyward check                  # check the repository',
        'npx allyward check --staged         # check staged Git files (commit hook)',
        'npx allyward check --changed origin/main --format sarif > allyward.sarif',
        'npx allyward check --format markdown > allyward-check-report.md',
        'npx allyward baseline               # accept existing Findings; only new ones block',
        'npx allyward explain image-alt      # rule docs, fix guidance, and proof evidence',
        '```',
        '',
        '## Local MCP server for AI coding agents',
        '',
        'Give Claude Code, Cursor, Codex, VS Code, Windsurf, Cline, Roo Code, Zed or Gemini CLI the deterministic Check so the agent verifies its own accessibility fixes before writing:',
        '',
        '```sh',
        `npx -y allyward@${manifest.version} mcp`,
        '```',
        '',
        'Exposes `check` (files, folders, or proposed `code`), `explain_rule`, `list_rules`, `allyward://rules/<ruleId>` and the `allyward_review` prompt.',
        '',
        '## GitHub Action',
        '',
        '```yaml',
        `- uses: NotAisu/allyward@v${manifest.version}`,
        '```',
        '',
        '## Links',
        '',
        '- Website & WCAG 2.2 Coverage Map: https://notaisu.github.io/allyward/',
        '- GitHub & full documentation: https://github.com/NotAisu/allyward',
        '- VS Code Marketplace: https://marketplace.visualstudio.com/items?itemName=aisu.allyward',
        '- Open VSX (Cursor, Windsurf, VSCodium): https://open-vsx.org/extension/aisu/allyward',
        '- JSON output schema: `schema/check-result.v1.json`',
        ''
    ].join('\n'));
    fs.writeFileSync(path.join(out, 'package.json'), JSON.stringify(buildNpmManifest(manifest), null, 2) + '\n');
    console.log(`Wrote ${path.relative(root, out)} (${manifest.name}@${manifest.version})`);
}

if (require.main === module) {
    main();
}
