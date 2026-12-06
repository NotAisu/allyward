import { createHash } from 'crypto';
import ignore, { Ignore } from 'ignore';
import type { CheckOutcome } from './analysis-worker';
import { AnalysisDocument, AnalysisOptions, checkLanguageId, Finding, isChecked } from './core/analysis';
import { workspaceLanguageId } from './core/languages';
import type { ReportFile } from './core/report';
import { checkedFile } from './core/checked-file';

// The project-wide Check (#34) as plain logic; workspace-check-ui.ts finds the files and shows the results in VS Code

/** A `.gitignore` file: `dir` is the absolute path of the folder it is in, without a trailing slash. */
export interface Gitignore {
    dir: string;
    content: string;
}

/**
 * Whether git ignores the file at the absolute `path`, by the `.gitignore` files of its folders: a deeper file's
 * rules override a shallower one's, and nothing inside an ignored folder can be re-included. Installed dependencies
 * are never project code, ignored or not.
 */
export function ignoredFiles(gitignores: Gitignore[]): (path: string) => boolean {
    const levels: { dir: string; rules: Ignore }[] = [...gitignores]
        .sort((a, b) => a.dir.length - b.dir.length)
        .map(({ dir, content }) => ({ dir, rules: ignore().add(content) }));
    // Last match wins over all levels above the path; `path` is a folder when it ends in a slash
    const matched = (path: string): boolean => {
        let ignored = false;
        for (const { dir, rules } of levels) {
            // A folder's own .gitignore says nothing about the folder
            if (!path.startsWith(`${dir}/`) || path.length === dir.length + 1) continue;
            const result = rules.test(path.slice(dir.length + 1));
            if (result.ignored) ignored = true;
            else if (result.unignored) ignored = false;
        }
        return ignored;
    };
    return path => {
        if (path.split('/').includes('node_modules')) return true;
        const folders = path.split('/').slice(0, -1);
        for (let depth = 2; depth <= folders.length; depth++) {
            if (matched(`${folders.slice(0, depth).join('/')}/`)) return true;
        }
        return matched(path);
    };
}

/** A file to check; `uri` is its key, `path` its absolute path, which says its language. */
export interface WorkspaceFile {
    uri: string;
    path: string;
}

/** A Check that ran to its end or paused, as the workspace Check shows it. */
export type ShownOutcome = CheckOutcome & { status: 'done' | 'paused' };

export interface WorkspaceCheckHost {
    read(file: WorkspaceFile): Promise<string>;
    options(file: WorkspaceFile): AnalysisOptions;
    check(file: WorkspaceFile, document: AnalysisDocument): Promise<CheckOutcome>;
    /** Shows the outcome of the file's Check, of exactly `text`. */
    report(file: WorkspaceFile, text: string, outcome: ShownOutcome): void | Promise<void>;
    /** Removes the results of a file that is no longer part of the workspace Check. */
    remove(uri: string): void;
}

export interface WorkspaceCheckRun {
    /** Files checked live in an editor, skipped since their Findings are already current. */
    isOpen(uri: string): boolean;
    progress(done: number, total: number): void;
    cancelled(): boolean;
}

export interface WorkspaceCheckSummary {
    files: number;
    checked: number;
    unchanged: number;
    paused: number;
    cancelled: boolean;
}

/**
 * Checks every given file one at a time as background requests, in the background worker with the longer
 * background deadline, so the editor's own Checks never wait for them. Re-running only re-checks files whose text or rule settings changed since their last Check.
 */
export class WorkspaceCheck {
    // The fingerprint of what each file's shown results were checked from
    private readonly checked = new Map<string, string>();

    constructor(private readonly host: WorkspaceCheckHost) {}

    /** Whether the workspace Check shows results for the file. */
    covers(uri: string): boolean {
        return this.checked.has(uri);
    }

    private invalidate(uri: string): void {
        if (this.checked.has(uri)) this.checked.set(uri, '');
    }

    /** Checks the one file again now, keeping the results of every other file. */
    async recheck(file: WorkspaceFile): Promise<void> {
        this.invalidate(file.uri);
        await this.checkFile(file);
    }

    async run(files: WorkspaceFile[], run: WorkspaceCheckRun): Promise<WorkspaceCheckSummary> {
        const summary: WorkspaceCheckSummary = { files: files.length, checked: 0, unchanged: 0, paused: 0, cancelled: false };
        const listed = new Set(files.map(file => file.uri));
        for (const uri of [...this.checked.keys()].filter(uri => !listed.has(uri))) {
            this.checked.delete(uri);
            if (!run.isOpen(uri)) this.host.remove(uri);
        }
        for (const [done, file] of files.entries()) {
            if (run.cancelled()) {
                summary.cancelled = true;
                break;
            }
            run.progress(done, files.length);
            if (run.isOpen(file.uri)) {
                // Its editor's Check shows it now; once the editor closes, its text on disk is checked
                if (!this.checked.has(file.uri)) this.checked.set(file.uri, '');
                continue;
            }
            const outcome = await this.checkFile(file);
            if (outcome === 'unchanged') summary.unchanged++;
            else if (outcome === 'checked') summary.checked++;
            else if (outcome === 'paused') summary.paused++;
        }
        if (!summary.cancelled) run.progress(files.length, files.length);
        return summary;
    }

    private async checkFile(file: WorkspaceFile): Promise<'checked' | 'unchanged' | 'paused' | 'skipped'> {
        let text: string;
        try {
            text = await this.host.read(file);
        } catch {
            // Deleted or unreadable since it was listed
            return this.forget(file.uri);
        }
        const languageId = workspaceLanguageId(file.path);
        const document = languageId === undefined ? undefined : { languageId: checkLanguageId(languageId, file.path), text };
        // A TypeScript file without an Angular component holds nothing the Check analyses
        if (!document || !isChecked({ languageId: languageId!, text })) return this.forget(file.uri);
        const options = this.host.options(file);
        const fingerprint = createHash('sha256').update(JSON.stringify([document.languageId, options])).update(text).digest('hex');
        if (this.checked.get(file.uri) === fingerprint) return 'unchanged';
        const outcome = await this.host.check(file, document);
        if (outcome.status === 'dropped') return 'skipped';
        await this.host.report(file, text, outcome);
        // A paused file is checked again on the next run, unless its own size made it overrun the deadline
        this.checked.set(file.uri, outcome.status === 'done' || outcome.deadlineExceeded ? fingerprint : '');
        return outcome.status === 'done' ? 'checked' : 'paused';
    }

    private forget(uri: string): 'skipped' {
        if (this.checked.delete(uri)) this.host.remove(uri);
        return 'skipped';
    }
}

export interface ReportCheckHost {
    /** The file's text: an open editor's, unsaved changes and all, or else the text on disk. */
    read(file: WorkspaceFile): Promise<string>;
    check(file: WorkspaceFile, document: AnalysisDocument): Promise<CheckOutcome>;
    /** The path the report names the file by. */
    relative(file: WorkspaceFile): string;
    /** Which of the file's Findings, in `text`, its baseline covers; none without it. */
    baselined?(file: WorkspaceFile, text: string, findings: Finding[]): boolean[] | Promise<boolean[]>;
}

/**
 * Checks every given file for the Markdown report (#40), open or not and changed or not, so the report covers the
 * whole workspace as it is now; undefined once cancelled.
 */
export async function checkForReport(files: WorkspaceFile[], host: ReportCheckHost, run: Omit<WorkspaceCheckRun, 'isOpen'>): Promise<ReportFile[] | undefined> {
    const report: ReportFile[] = [];
    for (const [done, file] of files.entries()) {
        if (run.cancelled()) return undefined;
        run.progress(done, files.length);
        let text: string;
        try {
            text = await host.read(file);
        } catch {
            // Deleted or unreadable since it was listed
            continue;
        }
        const languageId = workspaceLanguageId(file.path);
        if (languageId === undefined) continue;
        const output = await checkedFile(host.relative(file), checkLanguageId(languageId, file.path), text, document => host.check(file, document),
            host.baselined && (result => host.baselined!(file, text, result.findings)));
        if (output) report.push(output);
    }
    run.progress(files.length, files.length);
    return report;
}
