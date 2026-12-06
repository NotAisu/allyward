import * as vscode from 'vscode';
import type { AnalysisResult, Finding, Severity } from './core/analysis';
import { Filter, findingsBadge, FindingsStore, findingsTree, LocatedFinding, statusSummary, TreeNode } from './findings-view';

const VIEW_ID = 'allyward.findings';

const ALL_FILTERS: { filter: Filter; label: string }[] = [
    { filter: 'check', label: 'Check' },
    { filter: 'ai-review', label: 'AI' },
    { filter: 'needs-review', label: 'Needs Review' }
];

// The Problems panel's icons, so a Check Finding reads as the diagnostic it mirrors
const SEVERITY_ICONS: Record<Severity, [icon: string, color: string]> = {
    error: ['error', 'problemsErrorIcon.foreground'],
    warning: ['warning', 'problemsWarningIcon.foreground'],
    information: ['info', 'problemsInfoIcon.foreground']
};

type Located = Pick<vscode.TextDocument, 'uri' | 'positionAt'>;

/** The Findings tree and the current file's status bar summary; Needs Review is shown only here. */
export class FindingsTree implements vscode.TreeDataProvider<TreeNode>, vscode.Disposable {
    private readonly store = new FindingsStore();
    private readonly offered: typeof ALL_FILTERS;
    private filters: Set<Filter>;
    private readonly changed = new vscode.EventEmitter<undefined>();
    readonly onDidChangeTreeData = this.changed.event;
    private readonly view = vscode.window.createTreeView(VIEW_ID, { treeDataProvider: this, showCollapseAll: true });
    readonly status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 99);
    private readonly activeEditorChange = vscode.window.onDidChangeActiveTextEditor(() => this.showStatus());

    /** `aiAvailable`: whether the editor supports AI Review; without it the tree offers no AI filter. */
    constructor(aiAvailable: boolean) {
        this.offered = ALL_FILTERS.filter(({ filter }) => aiAvailable || filter !== 'ai-review');
        this.filters = new Set(this.offered.map(({ filter }) => filter));
        this.status.name = 'Allyward Findings';
    }

    /** `document`: an open document, or the text of a file that is not open, by its positions. */
    setCheck(document: Located, result: AnalysisResult): void {
        this.store.setCheck(
            document.uri.toString(),
            vscode.workspace.asRelativePath(document.uri),
            locate(document, result.findings),
            result.needsReview.map(entry => entry.range
                ? { ...entry, line: document.positionAt(entry.range.start).line + 1 }
                : entry)
        );
        this.refresh();
    }

    /** The last Findings stay while the Check is paused. */
    setPaused(uri: vscode.Uri, reason: string | undefined): void {
        if (this.store.setPaused(uri.toString(), vscode.workspace.asRelativePath(uri), reason)) this.refresh();
    }

    /** Updates the schedule shown beside the file's last Check. */
    setCheckedOnSave(uri: vscode.Uri, reason: string | undefined): void {
        if (this.store.setCheckedOnSave(uri.toString(), vscode.workspace.asRelativePath(uri), reason)) this.refresh();
    }

    setAI(document: vscode.TextDocument, findings: Finding[]): void {
        this.store.setAI(document.uri.toString(), vscode.workspace.asRelativePath(document.uri), locate(document, findings));
        this.refresh();
    }

    /** Clears the Check's Findings and Needs Review; the AI Findings follow the AI diagnostics instead. */
    deleteCheck(uri: vscode.Uri): void {
        if (this.store.deleteCheck(uri.toString())) this.refresh();
    }

    /** Clears the AI Findings, whenever the AI diagnostics of the document are cleared. */
    deleteAI(uri: vscode.Uri): void {
        if (this.store.deleteAI(uri.toString())) this.refresh();
    }

    async filter(): Promise<void> {
        const picked = await vscode.window.showQuickPick(
            this.offered.map(({ filter, label }) => ({ label, filter, picked: this.filters.has(filter) })),
            { canPickMany: true, title: 'Show in the Findings tree' }
        );
        if (!picked) return;
        this.filters = new Set(picked.map(item => item.filter));
        const shown = this.offered.filter(({ filter }) => this.filters.has(filter)).map(({ label }) => label);
        this.view.description = shown.length === this.offered.length ? undefined : `Showing: ${shown.join(', ') || 'nothing'}`;
        this.changed.fire(undefined);
    }

    getChildren(node?: TreeNode): TreeNode[] {
        return node ? node.children ?? [] : findingsTree(this.store.all(), this.filters);
    }

    getTreeItem(node: TreeNode): vscode.TreeItem {
        const item = new vscode.TreeItem(node.label, node.children === undefined
            ? vscode.TreeItemCollapsibleState.None
            : node.collapsed ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.Expanded);
        item.description = node.description;
        item.accessibilityInformation = { label: node.accessibilityLabel };
        item.contextValue = node.kind;
        switch (node.kind) {
            case 'file':
                item.resourceUri = vscode.Uri.parse(node.uri);
                item.iconPath = vscode.ThemeIcon.File;
                break;
            case 'criterion':
                item.iconPath = new vscode.ThemeIcon('checklist');
                break;
            case 'finding': {
                const position = new vscode.Position(node.line - 1, 0);
                const [icon, color] = node.finding.layer === 'ai-review'
                    ? ['sparkle', 'list.highlightForeground']
                    : SEVERITY_ICONS[node.finding.severity];
                item.iconPath = new vscode.ThemeIcon(icon, new vscode.ThemeColor(color));
                item.tooltip = node.finding.explanation || node.finding.message;
                item.command = {
                    title: 'Open Finding',
                    command: 'vscode.open',
                    arguments: [vscode.Uri.parse(node.uri), { selection: new vscode.Range(position, position) }]
                };
                break;
            }
            case 'needs-review':
                item.iconPath = new vscode.ThemeIcon('eye');
                break;
            case 'needs-review-entry': {
                item.iconPath = new vscode.ThemeIcon('eye');
                if (node.line === undefined) break;
                const position = new vscode.Position(node.line - 1, 0);
                item.command = {
                    title: 'Open Element',
                    command: 'vscode.open',
                    arguments: [vscode.Uri.parse(node.uri), { selection: new vscode.Range(position, position) }]
                };
                break;
            }
            case 'checked-on-save':
                item.iconPath = new vscode.ThemeIcon('save');
                break;
            case 'paused':
                item.iconPath = new vscode.ThemeIcon('debug-pause', new vscode.ThemeColor('list.warningForeground'));
                item.tooltip = `${node.reason}. Click to show the log.`;
                item.command = { title: 'Show Log', command: 'allyward.showLog' };
                break;
        }
        return item;
    }

    dispose(): void {
        this.activeEditorChange.dispose();
        this.status.dispose();
        this.view.dispose();
        this.changed.dispose();
    }

    private refresh(): void {
        this.changed.fire(undefined);
        this.view.badge = findingsBadge(this.store.all());
        this.showStatus();
    }

    private showStatus(): void {
        const uri = vscode.window.activeTextEditor?.document.uri.toString();
        const file = uri === undefined ? undefined : this.store.get(uri);
        if (!file) return this.status.hide();
        const summary = statusSummary(file);
        this.status.text = summary.text;
        this.status.tooltip = summary.tooltip;
        this.status.accessibilityInformation = { label: summary.accessibilityLabel };
        this.status.command = summary.showsLog ? 'allyward.showLog' : `${VIEW_ID}.focus`;
        this.status.show();
    }
}

function locate(document: Located, findings: Finding[]): LocatedFinding[] {
    return findings.map(finding => ({ finding, line: document.positionAt(finding.range.start).line + 1 }));
}
