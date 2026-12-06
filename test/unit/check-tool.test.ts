import * as assert from 'assert';
import * as path from 'path';
import { analyse } from '../../src/core/analysis';
import { CheckToolInput, CheckToolOutput, CheckToolPorts, resolveCheckFilePath, runCheckTool, WorkspaceFolderRoot } from '../../src/review/check-tool';

const ports: CheckToolPorts = {
    languages: ['html', 'javascriptreact', 'typescriptreact'],
    read: filePath => Promise.reject(new Error(`File not found: ${filePath}`)),
    check: async document => ({ status: 'done', result: await analyse(document), durationMs: 0, firstLoad: false })
};

async function run(input: CheckToolInput, withPorts = ports): Promise<CheckToolOutput> {
    return JSON.parse(await runCheckTool(input, withPorts)) as CheckToolOutput;
}

const proposed = '<main>\n  <img src="chart.png">\n</main>';

describe('a11y_check tool', () => {
    it('checks proposed code and reports each Finding on its 1-based line', async () => {
        const output = await run({ code: proposed, languageId: 'html' });

        const image = output.findings.find(f => f.criteria.includes('1.1.1'));
        assert.ok(image, JSON.stringify(output.findings));
        assert.strictEqual(image.line, 2);
        assert.ok(['error', 'warning', 'information'].includes(image.severity));
        assert.ok(image.message);
        assert.ok(image.helpUrl);
        assert.ok(Array.isArray(output.needsReview));
    });

    it('counts lines as the editor does, across every line break', async () => {
        for (const lineBreak of ['\r\n', '\r', '\u2028']) {
            const code = ['<main>', '  <p>Sales</p>', '  <img src="chart.png">', '</main>'].join(lineBreak);

            const output = await run({ code, languageId: 'html' });

            // VS Code does not break lines at U+2028 (#202)
            assert.deepStrictEqual(output.findings.filter(f => f.criteria.includes('1.1.1')).map(f => f.line), [lineBreak === '\u2028' ? 1 : 3], JSON.stringify(lineBreak));
        }
    });
});

describe('a11y_check tool on files', () => {
    const files: Record<string, string> = { 'src/App.tsx': 'export const App = () => (\n  <video src="clip.mp4" />\n);' };
    const withFiles: CheckToolPorts = {
        ...ports,
        read: filePath => filePath in files
            ? Promise.resolve({ languageId: 'typescriptreact', text: files[filePath] })
            : Promise.reject(new Error(`File not found: ${filePath}`))
    };

    it('checks the file when only filePath is given, an Unproven rule\'s match as Needs Review on its line', async () => {
        const output = await run({ filePath: 'src/App.tsx' }, withFiles);

        assert.strictEqual(output.languageId, 'typescriptreact');
        assert.deepStrictEqual(output.findings, []);
        assert.deepStrictEqual(output.needsReview.filter(e => e.ruleId).map(e => [e.ruleId, e.criterion, e.line]), [['jsx-a11y-x/media-has-caption', '1.2.2', 2]]);
    });

    it('checks proposed code in the language of the file it is meant for', async () => {
        const fixed = 'export const App = () => (\n  <img src="a.png" alt="Sales by month" />\n);';

        const output = await run({ filePath: 'src/App.tsx', code: fixed }, withFiles);

        assert.strictEqual(output.languageId, 'typescriptreact');
        assert.deepStrictEqual(output.findings, []);
    });
});

describe('a11y_check tool errors', () => {
    it('asks for a file or code when given neither', async () => {
        await assert.rejects(runCheckTool({}, ports), /Pass filePath .* code/);
    });

    it('names the supported languages for code in another language', async () => {
        await assert.rejects(runCheckTool({ code: 'x', languageId: 'python' }, ports), /python.*html, javascriptreact, typescriptreact/);
    });

    it('says why when the Check is paused, so the agent does not read it as no Findings', async () => {
        const paused: CheckToolPorts = {
            ...ports,
            check: () => Promise.resolve({ status: 'paused', reason: 'The Check took longer than 1000 ms', deadlineExceeded: true })
        };

        await assert.rejects(runCheckTool({ code: proposed, languageId: 'html' }, paused), /paused: The Check took longer than 1000 ms/);
    });
});

describe('a11y_check file path resolution', () => {
    const web: WorkspaceFolderRoot = { name: 'web', path: path.resolve('/ws/web') };
    const admin: WorkspaceFolderRoot = { name: 'admin', path: path.resolve('/ws/admin') };
    const of = (...existing: string[]) => {
        const files = new Set(existing);
        return (candidate: string) => files.has(candidate);
    };

    it('returns an absolute path without checking workspace folders', async () => {
        const absolute = path.resolve('/other/App.vue');
        let checked = false;
        const resolved = await resolveCheckFilePath(absolute, [web, admin], () => {
            checked = true;
            return false;
        });

        assert.strictEqual(resolved, absolute);
        assert.strictEqual(checked, false);
    });

    it('returns a relative path unchanged when there are no workspace folders', async () => {
        const resolved = await resolveCheckFilePath('src/App.vue', [], () => false);
        assert.strictEqual(resolved, 'src/App.vue');
    });

    it('resolves a relative path in a single-root workspace', async () => {
        const target = path.join(web.path, 'src/App.vue');
        const resolved = await resolveCheckFilePath('src/App.vue', [web], of(target));
        assert.strictEqual(resolved, target);
    });

    it('resolves a unique relative path in a multi-root workspace, even outside the first folder', async () => {
        const target = path.join(admin.path, 'src/AdminOnly.vue');
        const resolved = await resolveCheckFilePath('src/AdminOnly.vue', [web, admin], of(target));
        assert.strictEqual(resolved, target);
    });

    it('accepts a workspace-folder-prefixed path in a multi-root workspace', async () => {
        const webApp = path.join(web.path, 'src/App.vue');
        const adminApp = path.join(admin.path, 'src/App.vue');
        const exists = of(webApp, adminApp);

        assert.strictEqual(await resolveCheckFilePath('web/src/App.vue', [web, admin], exists), webApp);
        assert.strictEqual(await resolveCheckFilePath('admin/src/App.vue', [web, admin], exists), adminApp);
        assert.strictEqual(await resolveCheckFilePath('./admin/src/App.vue', [web, admin], exists), adminApp);
        assert.strictEqual(await resolveCheckFilePath('web\\src\\App.vue', [web, admin], exists), webApp);
    });

    it('fails with candidate absolute paths when a relative path matches multiple folders', async () => {
        const webApp = path.join(web.path, 'src/App.vue');
        const adminApp = path.join(admin.path, 'src/App.vue');

        await assert.rejects(
            resolveCheckFilePath('src/App.vue', [web, admin], of(webApp, adminApp)),
            (error: unknown) => {
                assert.ok(error instanceof Error);
                assert.ok(error.message.includes(webApp), error.message);
                assert.ok(error.message.includes(adminApp), error.message);
                assert.match(error.message, /absolute path/i);
                assert.match(error.message, /folder name/i);
                return true;
            }
        );
    });

    it('fails with candidate absolute paths when two folders share the same name', async () => {
        const first: WorkspaceFolderRoot = { name: 'app', path: path.resolve('/a/app') };
        const second: WorkspaceFolderRoot = { name: 'app', path: path.resolve('/b/app') };
        const firstFile = path.join(first.path, 'src/App.vue');
        const secondFile = path.join(second.path, 'src/App.vue');

        await assert.rejects(
            resolveCheckFilePath('app/src/App.vue', [first, second], of(firstFile, secondFile)),
            (error: unknown) => {
                assert.ok(error instanceof Error);
                assert.ok(error.message.includes(firstFile), error.message);
                assert.ok(error.message.includes(secondFile), error.message);
                return true;
            }
        );
    });

    it('fails with candidate absolute paths when a folder-prefixed path also matches a subfolder in another root', async () => {
        const webSubfolder = path.join(web.path, 'admin/src/App.vue');
        const adminApp = path.join(admin.path, 'src/App.vue');

        await assert.rejects(
            resolveCheckFilePath('admin/src/App.vue', [web, admin], of(webSubfolder, adminApp)),
            (error: unknown) => {
                assert.ok(error instanceof Error);
                assert.ok(error.message.includes(webSubfolder), error.message);
                assert.ok(error.message.includes(adminApp), error.message);
                return true;
            }
        );
    });

    it('falls back to the first folder when no folder has the file, keeping the not-found behaviour', async () => {
        assert.strictEqual(
            await resolveCheckFilePath('src/Missing.vue', [web], of()),
            path.join(web.path, 'src/Missing.vue')
        );
        assert.strictEqual(
            await resolveCheckFilePath('src/Missing.vue', [web, admin], of()),
            path.join(web.path, 'src/Missing.vue')
        );
    });
});
