import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { AnalysisWorker } from '../analysis-worker';
import { checkLanguageId, type AnalysisOptions, type Severity } from '../core/analysis';
import { workspaceLanguageId } from '../core/languages';
import { projectTheme, type ProjectFiles } from '../core/project';
import { baselinedIn, elementOf, matchBaseline, type Baseline } from '../core/baseline';
import { checkedFile, type FileOutput } from '../core/checked-file';
import { SCHEMA_VERSION, type CheckOutput } from './output';
import { optionsFromSettings } from './settings';

// The Check of the command line's front ends (`check` and `mcp`): the same sources, settings and JSON result

export const SEVERITY_RANK: Record<Severity, number> = { information: 1, warning: 2, error: 3 };

export interface Source {
    /** Repository-relative path with forward slashes. */
    file: string;
    read(): string;
    /** The language of text without a file name of its own; otherwise it comes from `file`. */
    languageId?: string;
}

export const posix = (file: string) => file.split(path.sep).join('/');

/** The Check's options from the project's `.vscode/settings.json` and its Theme from its stylesheets, all read as data. */
export async function settingsOf(root: string): Promise<AnalysisOptions> {
    const file = path.join(root, '.vscode', 'settings.json');
    const options = fs.existsSync(file) ? optionsFromSettings(fs.readFileSync(file, 'utf-8'), posix(path.relative(process.cwd(), file)) || file) : {};
    const theme = await projectTheme(diskProject(root));
    return theme ? { ...options, theme } : options;
}

/** The project at `root` on disk. Stylesheets exclude symlinks and the files Git ignores. */
export function diskProject(root: string, authorizeConfig?: (file: string) => void): ProjectFiles {
    return {
        list: () => Promise.resolve(projectFiles(root)),
        read: (file, maxBytes) => {
            const full = path.join(root, file);
            try {
                const stat = fs.lstatSync(full);
                return Promise.resolve(stat.isFile() && stat.size <= maxBytes ? fs.readFileSync(full, 'utf-8') : undefined);
            } catch {
                return Promise.resolve(undefined);
            }
        },
        readConfig: file => readConfig(path.resolve(root, file), authorizeConfig)
    };
}

async function readConfig(file: string, authorize?: (file: string) => void): Promise<string | undefined> {
    let stat: fs.Stats;
    try {
        stat = await fs.promises.lstat(file);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
        throw error;
    }
    const resolved = stat.isSymbolicLink() ? await fs.promises.realpath(file) : file;
    authorize?.(resolved);
    if (resolved !== file) stat = await fs.promises.stat(resolved);
    if (!stat.isFile()) throw new Error('not a regular file');
    return new TextDecoder().decode(await fs.promises.readFile(resolved));
}

export function git(root: string, args: string[]): string {
    return execFileSync('git', ['-C', root, ...args], { encoding: 'utf-8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
}

export const isRepository = (root: string) => fs.existsSync(path.join(root, '.git'));

/**
 * The files the Check analyses under the root-relative `prefixes` ('' is the whole root), sorted: the files Git does
 * not ignore, or every file outside node_modules and dot folders in a folder that is not a repository.
 */
export function treeFiles(root: string, prefixes: string[]): string[] {
    const inside = (file: string) => prefixes.some(prefix => prefix === '' || file === prefix || file.startsWith(`${prefix}/`));
    return projectFiles(root).filter(file => inside(file) && workspaceLanguageId(file) && fs.existsSync(path.join(root, file))).sort();
}

// The files Git does not ignore, or every file outside node_modules and dot folders in a folder that is not a repository
function projectFiles(root: string): string[] {
    return isRepository(root)
        ? git(root, ['ls-files', '--cached', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean)
        : walk(root, '');
}

function walk(root: string, dir: string): string[] {
    return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(entry => {
        const file = dir ? `${dir}/${entry.name}` : entry.name;
        if (entry.name === 'node_modules' || entry.name.startsWith('.')) return [];
        return entry.isDirectory() ? walk(root, file) : [file];
    });
}

// Read lazily and once: a file is read when it is checked
export function diskSource(root: string, file: string): Source {
    let content: string | undefined;
    return { file, read: () => content ??= fs.readFileSync(path.join(root, file), 'utf-8') };
}

/** The analysis worker next to this script; it holds the engines, so a crash or a runaway engine never takes the run with it. */
export function analysisWorker(): AnalysisWorker {
    return new AnalysisWorker(path.join(path.dirname(fs.realpathSync(process.argv[1])), 'worker.mjs'));
}

// Each run's own request keys, so runs sharing a worker never drop each other's requests for the same file
let runs = 0;

/** Checks the sources in `shared`, which stays running, or in a worker of their own. */
export async function checkAll(sources: Source[], options: AnalysisOptions, baseline: Baseline | undefined, failOn: number, shared?: AnalysisWorker): Promise<CheckOutput> {
    const worker = shared ?? analysisWorker();
    const run = runs++;
    const files: FileOutput[] = [];
    try {
        for (const source of sources) {
            const languageId = checkLanguageId(source.languageId ?? workspaceLanguageId(source.file) ?? '', source.file);
            const content = source.read();
            const output = await checkedFile(source.file, languageId, content,
                document => worker.check(`${run}\0${source.file}`, document, options, { background: true }),
                result => baselinedIn(baseline, source.file, content, result.findings));
            if (output) files.push(output);
        }
    } finally {
        if (!shared) worker.dispose();
    }
    const findings = files.flatMap(file => file.findings);
    const elements = files.flatMap(file => file.findings.map(f => ({ ruleId: f.ruleId, file: file.file, element: elementAt(sources, file.file, f.range.start.offset) })));
    return {
        schemaVersion: SCHEMA_VERSION,
        files,
        summary: {
            files: files.length,
            failedFiles: files.filter(file => file.status === 'failed').length,
            findings: findings.length,
            blocking: findings.filter(f => !f.baselined && SEVERITY_RANK[f.severity] >= failOn).length,
            baselined: findings.filter(f => f.baselined).length,
            ignored: files.reduce((sum, file) => sum + file.ignored, 0),
            // A file that could not be checked fixed nothing
            fixedSinceBaseline: baseline ? matchBaseline(baseline, elements, new Set(files.filter(file => file.status !== 'failed').map(file => file.file))).fixed : 0,
            needsReview: files.reduce((sum, file) => sum + file.needsReview.length, 0)
        }
    };
}

export function elementAt(sources: Source[], file: string, offset: number): string {
    const content = sources.find(source => source.file === file)!.read();
    return elementOf(content, { range: { start: offset, end: offset } });
}
