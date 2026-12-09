import * as assert from 'assert';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { buildNpmManifest } from '../../scripts/npm-package';

// The npm package declares no engines, so npx never falls back to the bin-less 0.0.0 placeholder; its launcher
// keeps Node 22.22 as the floor instead (#192)
const root = path.join(__dirname, '..', '..');
const launcher = path.join(root, 'scripts', 'npm-launcher.mjs');

function runOn(nodeVersion: string) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'allyward-launcher-'));
    try {
        fs.copyFileSync(launcher, path.join(dir, 'cli.mjs'));
        fs.writeFileSync(path.join(dir, 'main.mjs'), "process.stdout.write('main ran\\n');\n");
        const fake = `data:text/javascript,Object.defineProperty(process.versions, 'node', { value: '${nodeVersion}' })`;
        return spawnSync(process.execPath, ['--import', fake, path.join(dir, 'cli.mjs')], { encoding: 'utf-8' });
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

describe('npm launcher', () => {
    it('declares no engines in the npm manifest', () => {
        const manifest = buildNpmManifest({ name: 'allyward', version: '9.9.9', license: 'MIT' });
        assert.ok(!('engines' in manifest));
        assert.ok(manifest.files.includes('main.mjs'));
    });

    it('stops below the runtime the bundle targets', () => {
        const target = /const TARGET = 'node(\d+)\.(\d+)'/.exec(fs.readFileSync(path.join(root, 'esbuild.js'), 'utf-8'));
        assert.ok(target, 'esbuild.js names its TARGET');
        const [, major, minor] = target;
        const source = fs.readFileSync(launcher, 'utf-8');
        assert.ok(source.includes(`major < ${major} || (major === ${major} && minor < ${minor})`), 'the launcher checks the bundle target');
        assert.ok(source.includes(`needs Node ${major}.${minor} or newer`), 'the message names the bundle target');
    });

    it('runs the CLI on Node 22.22 and newer', () => {
        for (const version of ['22.22.0', '22.23.2', '24.15.0', '26.0.0']) {
            const run = runOn(version);
            assert.strictEqual(run.status, 0, `${version}: ${run.stderr}`);
            assert.strictEqual(run.stdout, 'main ran\n');
        }
    });

    it('stops below Node 22.22 with the version it needs and exit code 2', () => {
        for (const version of ['22.21.1', '20.19.0', '18.0.0']) {
            const run = runOn(version);
            assert.strictEqual(run.status, 2);
            assert.strictEqual(run.stdout, '');
            assert.strictEqual(run.stderr, `Allyward needs Node 22.22 or newer; this is Node ${version}. https://nodejs.org\n`);
        }
    });
});
