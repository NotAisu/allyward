import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { diskProject } from '../../src/cli/check';
import { BaselineError, projectBaseline, projectTheme, type ProjectFiles } from '../../src/core/project';
import { MAX_STYLESHEET_BYTES, MAX_STYLESHEETS } from '../../src/core/theme';

// A project in memory; `read` records which files the Theme read
function memoryProject(files: Record<string, string>, reads: string[] = []): Pick<ProjectFiles, 'list' | 'read'> {
    return {
        list: () => Promise.resolve(Object.keys(files)),
        read: (file, maxBytes) => {
            reads.push(file);
            const text = files[file];
            return Promise.resolve(text !== undefined && text.length <= maxBytes ? text : undefined);
        }
    };
}

describe('Project', () => {
    function baselineInMemory(files: Record<string, string | Error>) {
        return projectBaseline({
            readConfig: file => {
                const content = files[file];
                return content instanceof Error ? Promise.reject(content) : Promise.resolve(content);
            }
        });
    }

    const emptyBaseline = { version: 1, findings: [] };

    it('reports an unreadable new Baseline even when the old Baseline is valid', async () => {
        await assert.rejects(() => baselineInMemory({
            '.allyward-baseline.json': new Error('permission denied'),
            '.allyproof-baseline.json': JSON.stringify(emptyBaseline)
        }), /\.allyward-baseline\.json.*permission denied/);
    });

    it('has no Baseline when both names are absent', async () => {
        assert.strictEqual(await baselineInMemory({}), undefined);
    });

    it('uses the old Baseline when the new name is absent', async () => {
        assert.deepStrictEqual(await baselineInMemory({ '.allyproof-baseline.json': JSON.stringify(emptyBaseline) }), emptyBaseline);
    });

    it('uses a valid new Baseline without reading the old name', async () => {
        assert.deepStrictEqual(await baselineInMemory({
            '.allyward-baseline.json': JSON.stringify(emptyBaseline),
            '.allyproof-baseline.json': new Error('permission denied')
        }), emptyBaseline);
    });

    it('reports an invalid new Baseline even when the old Baseline is valid', async () => {
        await assert.rejects(() => baselineInMemory({
            '.allyward-baseline.json': '{"version":1,"findings":[null]}',
            '.allyproof-baseline.json': JSON.stringify(emptyBaseline)
        }), /\.allyward-baseline\.json.*not an Allyward baseline/);
    });

    it('reports an explicit missing Baseline cleanly', async () => {
        await assert.rejects(
            () => projectBaseline({ readConfig: () => Promise.resolve(undefined) }, 'missing.json'),
            (error: unknown) => error instanceof BaselineError && /missing\.json.*file does not exist/.test(error.message)
        );
    });

    it('treats an absent Baseline on disk as missing, and rejects a non-regular new Baseline without falling back', async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'allyward-project-'));
        try {
            assert.strictEqual(await projectBaseline(diskProject(dir)), undefined);
            fs.writeFileSync(path.join(dir, '.allyproof-baseline.json'), JSON.stringify(emptyBaseline));
            assert.deepStrictEqual(await projectBaseline(diskProject(dir)), emptyBaseline);
            fs.mkdirSync(path.join(dir, '.allyward-baseline.json'));
            await assert.rejects(
                () => projectBaseline(diskProject(dir)),
                (error: unknown) => error instanceof BaselineError && /\.allyward-baseline\.json.*not a regular file/.test(error.message)
            );
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    it('has no Theme without stylesheets', async () => {
        assert.strictEqual(await projectTheme(memoryProject({ 'index.html': '<p>a</p>' })), undefined);
    });

    it('builds the Theme from the project\'s own stylesheets, never node_modules or dot folders', async () => {
        const reads: string[] = [];
        const theme = await projectTheme(memoryProject({
            'src/app.css': ':root { --ink: #111; }',
            'node_modules/lib/lib.css': ':root { --ink: #fff; }',
            '.storybook/preview.css': ':root { --ink: #fff; }',
            'packages/ui/.cache/x.scss': ':root { --ink: #fff; }',
            'src/app.ts': ''
        }, reads));

        assert.ok(theme);
        assert.deepStrictEqual(reads, ['src/app.css']);
    });

    it('reads the first stylesheets by path up to the limit, whatever order the project lists them in', async () => {
        const files: Record<string, string> = {};
        for (let i = MAX_STYLESHEETS; i >= 0; i--) files[`s/${String(i).padStart(4, '0')}.css`] = 'a { color: red; }';
        const reads: string[] = [];
        await projectTheme(memoryProject(files, reads));

        assert.strictEqual(reads.length, MAX_STYLESHEETS);
        assert.strictEqual(reads[0], 's/0000.css');
        assert.ok(!reads.includes(`s/${MAX_STYLESHEETS}.css`));
    });

    it('leaves out a stylesheet the project cannot read as a regular file of at most MAX_STYLESHEET_BYTES', async () => {
        const theme = await projectTheme(memoryProject({ 'big.css': ' '.repeat(MAX_STYLESHEET_BYTES + 1) }));
        assert.strictEqual(theme, undefined);
    });
});
