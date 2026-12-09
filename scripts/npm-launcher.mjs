#!/usr/bin/env node
// The npm package's entry point (#192). It checks the Node version before the bundled CLI loads. The manifest
// therefore declares no engines, which would make npx fall back to the bin-less 0.0.0 placeholder on older Node.
// Node 22.22 stays the lowest supported runtime (esbuild.js), so older Node gets a clear message and exit code 2.
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 22)) {
    process.stderr.write(`Allyward needs Node 22.22 or newer; this is Node ${process.versions.node}. https://nodejs.org\n`);
    process.exit(2);
}
await import('./main.mjs');
