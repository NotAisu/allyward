import * as vscode from 'vscode';
import { baselinedIn, repositoryRootOf, type Baseline } from './core/baseline';
import type { AnalysisResult, Finding } from './core/analysis';
import { logText } from './core/log-text';
import { BASELINE_FILES, projectBaseline } from './core/project';

/**
 * The editor's view of the committed baseline (#39): which Findings the `.allyward-baseline.json` that
 * `allyward baseline` wrote covers, matched as `allyward check` matches them. Like the command line it sits at the
 * repository root, so a workspace folder inside a monorepo finds it too. The file is data, read only, and re-read
 * when it changes.
 */
export class EditorBaseline implements vscode.Disposable {
    // The repository root of each workspace folder, and the baseline at each root, read once until it changes
    private readonly roots = new Map<string, Promise<vscode.Uri>>();
    private readonly baselines = new Map<string, Promise<Baseline | undefined>>();
    // One watcher per repository root, which may lie outside the workspace folder
    private readonly watchers = new Map<string, vscode.Disposable>();
    private readonly changes = new vscode.EventEmitter<void>();
    /** The baseline file or the setting that hides baselined Findings changed. */
    readonly onDidChange = this.changes.event;
    private readonly disposables: vscode.Disposable[];

    constructor(private readonly log: vscode.LogOutputChannel) {
        this.disposables = [
            this.changes,
            vscode.workspace.onDidChangeWorkspaceFolders(() => {
                this.roots.clear();
                this.reread();
            }),
            vscode.workspace.onDidChangeConfiguration(event => {
                if (event.affectsConfiguration('allyward.hideBaselinedFindings')) this.changes.fire();
            })
        ];
    }

    /** Which of the file's Findings, in `text`, the baseline covers, whatever the setting says; for the report. */
    async covered(uri: vscode.Uri, text: string, findings: Pick<Finding, 'ruleId' | 'range'>[]): Promise<boolean[]> {
        const folder = vscode.workspace.getWorkspaceFolder(uri);
        if (!folder) return baselinedIn(undefined, '', text, findings);
        const root = await cached(this.roots, folder.uri.toString(), () => this.rootOf(folder.uri));
        const baseline = await cached(this.baselines, root.toString(), () => this.load(root));
        return baselinedIn(baseline, uri.path.slice(root.path.replace(/\/$/, '').length + 1), text, findings);
    }

    /** The result without the Findings the baseline covers, unless `allyward.hideBaselinedFindings` is off. */
    async shown(uri: vscode.Uri, text: string, result: AnalysisResult): Promise<AnalysisResult> {
        if (!vscode.workspace.getConfiguration('allyward', uri).get<boolean>('hideBaselinedFindings', true)) return result;
        const covered = await this.covered(uri, text, result.findings);
        return covered.includes(true) ? { ...result, findings: result.findings.filter((_, i) => !covered[i]) } : result;
    }

    private reread(): void {
        this.baselines.clear();
        this.changes.fire();
    }

    // The folder the baseline's paths start from: the repository root, as on the command line
    private async rootOf(folder: vscode.Uri): Promise<vscode.Uri> {
        const root = folder.with({ path: await repositoryRootOf(folder.path, dir => exists(folder.with({ path: `${dir.replace(/\/$/, '')}/.git` }))) });
        this.watch(root);
        return root;
    }

    private async load(root: vscode.Uri): Promise<Baseline | undefined> {
        try {
            return await projectBaseline({ readConfig: file => readConfig(vscode.Uri.joinPath(root, file)) });
        } catch (error) {
            const message = `Allyward hides no Findings. ${logText(error instanceof Error ? error.message : String(error))}`;
            this.log.warn(message);
            void vscode.window.showWarningMessage(message);
            return undefined;
        }
    }

    private watch(root: vscode.Uri): void {
        if (this.watchers.has(root.toString())) return;
        const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(root, `{${BASELINE_FILES.join(',')}}`));
        const reread = () => this.reread();
        this.watchers.set(root.toString(), vscode.Disposable.from(watcher, watcher.onDidCreate(reread), watcher.onDidChange(reread), watcher.onDidDelete(reread)));
    }

    dispose(): void {
        for (const disposable of [...this.disposables, ...this.watchers.values()]) disposable.dispose();
        this.watchers.clear();
        this.roots.clear();
        this.baselines.clear();
    }
}

async function readConfig(uri: vscode.Uri): Promise<string | undefined> {
    let stat: vscode.FileStat;
    try {
        stat = await vscode.workspace.fs.stat(uri);
    } catch (error) {
        if (error instanceof vscode.FileSystemError && error.code === 'FileNotFound') return undefined;
        throw error;
    }
    if (!(stat.type & vscode.FileType.File)) throw new Error('not a regular file');
    return new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
}

function cached<T>(cache: Map<string, Promise<T>>, key: string, load: () => Promise<T>): Promise<T> {
    let value = cache.get(key);
    if (!value) {
        value = load();
        cache.set(key, value);
    }
    return value;
}

async function exists(uri: vscode.Uri): Promise<boolean> {
    try {
        await vscode.workspace.fs.stat(uri);
        return true;
    } catch {
        return false;
    }
}

/**
 * "Toggle Baselined Findings": flips `allyward.hideBaselinedFindings` for the active file's folder, where the value
 * that applies there is set: the folder's settings, the workspace's, else the user settings.
 */
export async function toggleBaselinedFindings(): Promise<void> {
    const scope = vscode.window.activeTextEditor?.document.uri ?? vscode.workspace.workspaceFolders?.[0]?.uri;
    const settings = vscode.workspace.getConfiguration('allyward', scope);
    const setting = settings.inspect<boolean>('hideBaselinedFindings');
    const target = setting?.workspaceFolderValue !== undefined && (vscode.workspace.workspaceFolders?.length ?? 0) > 1 ? vscode.ConfigurationTarget.WorkspaceFolder
        : setting?.workspaceValue !== undefined || setting?.workspaceFolderValue !== undefined ? vscode.ConfigurationTarget.Workspace
            : vscode.ConfigurationTarget.Global;
    const hide = !settings.get<boolean>('hideBaselinedFindings', true);
    await settings.update('hideBaselinedFindings', hide, target);
    void vscode.window.showInformationMessage(hide ? 'Allyward hides the Findings in the baseline.' : 'Allyward shows the Findings in the baseline.');
}
