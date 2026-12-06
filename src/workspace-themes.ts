import * as vscode from 'vscode';
import { projectTheme } from './core/project';
import { STYLESHEET_EXTENSIONS, type Theme } from './core/theme';
import { ignoredFiles, type Gitignore } from './workspace-check';

// The Theme of each workspace folder's stylesheets (#38), chosen by the command line's rules (#203):
// rebuilt when a stylesheet changes, so open files are checked again against the new values

const PATTERN = `**/*{${STYLESHEET_EXTENSIONS.join(',')}}`;
// Installed dependencies and dot folders are not the project's theme; projectTheme leaves them out too, this only saves the search
const EXCLUDE = '{**/node_modules/**,**/.*/**}';
const EXCLUDED = /[\\/](node_modules|\.[^\\/]*)[\\/]/;
const REBUILD_DELAY_MS = 500;

export class WorkspaceThemes implements vscode.Disposable {
    private readonly themes = new Map<string, Theme | undefined>();
    private readonly changed = new vscode.EventEmitter<void>();
    private readonly watcher = vscode.workspace.createFileSystemWatcher(PATTERN);
    private readonly gitignores = vscode.workspace.createFileSystemWatcher('**/.gitignore');
    private readonly folders: vscode.Disposable;
    private timer: ReturnType<typeof setTimeout> | undefined;
    private generation = 0;
    /** Fires once the Themes were rebuilt after a stylesheet changed. */
    readonly onDidChange = this.changed.event;

    constructor(private readonly log: vscode.LogOutputChannel) {
        const rebuild = (uri?: vscode.Uri) => {
            // An install in node_modules changes no stylesheet of the project. Only the path inside the workspace
            // folder counts: a project may itself sit under a dot folder such as ~/.worktrees
            if (uri && EXCLUDED.test(`/${vscode.workspace.asRelativePath(uri, false)}`)) return;
            clearTimeout(this.timer);
            this.timer = setTimeout(() => void this.build().then(() => this.changed.fire()), REBUILD_DELAY_MS);
        };
        this.watcher.onDidChange(rebuild);
        this.watcher.onDidCreate(rebuild);
        this.watcher.onDidDelete(rebuild);
        // A changed .gitignore can add or drop stylesheets
        this.gitignores.onDidChange(rebuild);
        this.gitignores.onDidCreate(rebuild);
        this.gitignores.onDidDelete(rebuild);
        this.folders = vscode.workspace.onDidChangeWorkspaceFolders(() => rebuild());
    }

    /** Reads every workspace folder's stylesheets; checks before it ends go without a Theme. */
    async build(): Promise<void> {
        const generation = ++this.generation;
        const built = new Map<string, Theme | undefined>();
        for (const folder of vscode.workspace.workspaceFolders ?? []) {
            try {
                built.set(folder.uri.toString(), await themeOf(folder));
            } catch (error) {
                this.log.warn(`The stylesheets of a workspace folder could not be read: ${error instanceof Error ? error.name : 'error'}`);
            }
        }
        // A newer build started meanwhile has the newer files
        if (generation !== this.generation) return;
        this.themes.clear();
        for (const [folder, theme] of built) this.themes.set(folder, theme);
    }

    /** Whether any workspace folder has stylesheets. */
    any(): boolean {
        return [...this.themes.values()].some(theme => theme !== undefined);
    }

    /** The Theme of the file's workspace folder; for code without a file, the only folder's. */
    of(uri: vscode.Uri | undefined): Theme | undefined {
        const folders = vscode.workspace.workspaceFolders ?? [];
        const folder = uri ? vscode.workspace.getWorkspaceFolder(uri) : folders.length === 1 ? folders[0] : undefined;
        return folder ? this.themes.get(folder.uri.toString()) : undefined;
    }

    dispose(): void {
        clearTimeout(this.timer);
        this.watcher.dispose();
        this.gitignores.dispose();
        this.folders.dispose();
        this.changed.dispose();
    }
}

// The workspace folder as a project: the files its `.gitignore` files leave. Git on the command line also applies
// `.git/info/exclude`, the global excludes and a `.gitignore` above the folder; the editor reads none of those
function themeOf(folder: vscode.WorkspaceFolder): Promise<Theme | undefined> {
    return projectTheme({
        list: async () => {
            const [uris, gitignoreUris] = await Promise.all([
                vscode.workspace.findFiles(new vscode.RelativePattern(folder, PATTERN), EXCLUDE),
                vscode.workspace.findFiles(new vscode.RelativePattern(folder, '**/.gitignore'), '**/node_modules/**')
            ]);
            const ignored = ignoredFiles(await Promise.all(gitignoreUris.map(async (uri): Promise<Gitignore> => ({
                dir: uri.path.slice(0, -'/.gitignore'.length),
                // Deleted since the search: it ignores nothing
                content: await vscode.workspace.fs.readFile(uri).then(bytes => new TextDecoder().decode(bytes), () => '')
            }))));
            const root = folder.uri.path.replace(/\/$/, '');
            return uris.filter(uri => !ignored(uri.path)).map(uri => uri.path.slice(root.length + 1));
        },
        read: async (file, maxBytes) => {
            const uri = vscode.Uri.joinPath(folder.uri, file);
            try {
                const stat = await vscode.workspace.fs.stat(uri);
                // A symlink may point out of the workspace, so only regular files are read
                if (stat.type !== vscode.FileType.File || stat.size > maxBytes) return undefined;
                return new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
            } catch {
                // Deleted since the search: the other stylesheets still make the Theme
                return undefined;
            }
        }
    });
}
