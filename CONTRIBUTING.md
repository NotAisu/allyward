# Contributing

Allyward is maintained and feature-complete (see [Status](README.md#status-maintained-feature-complete)): bug fixes, false positives, missed problems on Proven rules and dependency updates are welcome; new rules, languages and features are not planned.

## Report a problem

- A false positive or a missed problem: open an [issue](https://github.com/NotAisu/allyward/issues) with the smallest file that shows it, the language, and the output of `npx allyward check <file> --format json`. **Allyward: Report Issue** in VS Code prefills your environment.
- A vulnerability: report it privately, as [SECURITY.md](SECURITY.md) says, never in a public issue.

## Change the code

1. Use Node 24.15, the lowest supported runtime, and run `npm ci`.
2. Branch from `main` as `fix/<issue>-<slug>` or `chore/<slug>`.
3. Run `npm run verify`. It runs exactly what CI runs: lint, typecheck, unit tests, the bundle and the ground-truth gate. A pull request is ready when it passes.
4. If the change improves the Check on purpose, record the new scores with `npm run test:gate -- --update` and commit the changed files in `test/ground-truth/baseline/` with it. A red gate otherwise means the change made the Check worse.
5. Pin new dependencies exactly (`npm install --save-exact`).
6. Open a pull request whose title says the change in plain words, with the issue number, such as `Stop reporting decorative SVGs as unnamed (#123)`.

`src/core` is the analysis core and imports nothing from `vscode`; the checked file and the workspace's lint config are data and are never executed. The README's [Development](README.md#development) section lists the other scripts.
