import * as vscode from 'vscode';
import { AnalysisWorker, CheckOutcome, EngineUsage, WorkerLog } from './analysis-worker';
import { CheckSchedule } from './check-schedule';
import { AnalysisDocument, AnalysisOptions, AnalysisResult, checkLanguageId, Finding, RuleSetting } from './core/analysis';
import { CHECK_SETTINGS } from './core/project';
import type { EditorBaseline } from './editor-baseline';
import type { FindingsTree } from './findings-tree';
import { diagnosticMessage, HOVER_COMMANDS, learnMarkdown } from './learn-hover';
import { positionAtIn } from './text-positions';
import type { WorkspaceThemes } from './workspace-themes';

export const CHECK_SOURCE = 'Allyward';

const SEVERITY: Record<Finding['severity'], vscode.DiagnosticSeverity> = {
    error: vscode.DiagnosticSeverity.Error,
    warning: vscode.DiagnosticSeverity.Warning,
    information: vscode.DiagnosticSeverity.Information
};

export interface Reported {
    range: vscode.Range;
    finding: Finding;
}

/** Shows Check Findings as diagnostics and teaches them on hover; a paused Check keeps the last ones. */
export class CheckDiagnostics implements vscode.HoverProvider, vscode.Disposable {
    readonly collection = vscode.languages.createDiagnosticCollection('allyward');
    private readonly reported = new Map<string, { version: number; text: string; findings: Reported[] }>();
    // Each file's last Check before the baseline hides anything, filtered again when the baseline changes; replaced by
    // every newer Check or showing, so only the latest one lands
    private readonly checkResults = new Map<string, { document: vscode.TextDocument; version: number; text: string; result: AnalysisResult }>();
    // The files whose Check this class shows, paused or not
    private readonly shownFiles = new Set<string>();
    private worker: AnalysisWorker | undefined;
    private readonly schedule = new CheckSchedule();
    private agentRequests = 0;

    constructor(
        private readonly tree: FindingsTree,
        private readonly aiAvailable: () => boolean,
        private readonly baseline: EditorBaseline,
        private readonly themes?: WorkspaceThemes
    ) {}

    // The settings of the file's folder and the Theme of its workspace folder's stylesheets
    private options(scope?: vscode.TextDocument | vscode.Uri): AnalysisOptions {
        const theme = this.themes?.of(scope instanceof vscode.Uri ? scope : scope?.uri);
        return theme ? { ...options(scope), theme } : options(scope);
    }

    /** Starts the analysis worker from its bundled script; the worker thread spawns on the first Check. */
    start(workerScript: string, log: WorkerLog): void {
        this.worker = new AnalysisWorker(workerScript, { log });
    }

    /** The engines run in this session and those paused, for an issue report. */
    engines(): EngineUsage {
        return this.worker?.engines() ?? { used: [], paused: [] };
    }

    async update(document: vscode.TextDocument): Promise<void> {
        const uri = document.uri.toString();
        if (!this.worker || !this.schedule.mayCheck(uri, { unsaved: document.isDirty })) return;
        const version = document.version;
        const text = document.getText();
        // A file checked on save only gets the longer background deadline
        const background = this.schedule.saveOnlyReason(uri) !== undefined;
        const outcome = await this.worker.check(uri, { languageId: checkLanguageId(document.languageId, document.fileName), text }, this.options(document), { background });
        if (outcome.status === 'dropped' || document.isClosed) return;
        // The schedule can change even when this version's Findings are already stale.
        const previousReason = this.schedule.saveOnlyReason(uri);
        const saveOnlyReason = this.schedule.measured(uri, outcome);
        if (previousReason !== saveOnlyReason) this.tree.setCheckedOnSave(document.uri, saveOnlyReason);
        if (document.version !== version) return;
        this.schedule.checked(uri, version);
        this.shownFiles.add(uri);
        if (outcome.status === 'paused') {
            // A paused Check keeps its state; a baseline change has nothing to filter again
            this.checkResults.delete(uri);
            this.tree.setPaused(document.uri, outcome.deadlineExceeded ? undefined : outcome.reason);
            return;
        }
        this.checkResults.set(uri, { document, version, text, result: outcome.result });
        await this.show(uri);
    }

    /** Shows every file's last Check again, after the baseline or the setting that hides baselined Findings changed. */
    async baselineChanged(): Promise<void> {
        // A file edited since its Check keeps its shifted diagnostics; its next Check applies the baseline
        await Promise.all([...this.checkResults].filter(([, { document, version }]) => document.version === version).map(([uri]) => this.show(uri)));
    }

    /** Whether this file's own Check shows it in the tree, rather than the workspace Check. */
    shows(uri: vscode.Uri): boolean {
        return this.shownFiles.has(uri.toString());
    }

    // Shows the file's last Check without the Findings the committed baseline covers (#39), in editor and tree, with
    // positions in the text it checked
    private async show(uri: string): Promise<void> {
        const last = this.checkResults.get(uri);
        if (!last) return;
        const checked = { ...last };
        this.checkResults.set(uri, checked);
        const { document, version, text } = checked;
        const result = await this.baseline.shown(document.uri, text, checked.result);
        // A newer Check or showing, or a closed file, replaced it meanwhile
        if (this.checkResults.get(uri) !== checked) return;
        const positionAt = positionAtIn(text);
        this.tree.setCheck({ uri: document.uri, positionAt }, result);
        const reported = result.findings.map(finding => ({
            range: new vscode.Range(positionAt(finding.range.start), positionAt(finding.range.end)),
            finding
        }));
        this.reported.set(uri, { version, text, findings: reported });
        this.collection.set(document.uri, reported.map(({ range, finding }) => toDiagnostic(range, finding)));
    }

    /** Runs `check` once the document stopped changing; a document whose Check is slow waits for its save. */
    changed(document: vscode.TextDocument, check: () => void): void {
        this.schedule.changed(document.uri.toString(), check);
    }

    /** Check Findings of exactly this text of the file at `scope`, for the AI Review; none while the Check is paused. */
    async findingsOf(document: AnalysisDocument, scope: vscode.Uri): Promise<Finding[]> {
        // Its own request key, so it never drops or is dropped by the document's own Check
        const outcome = await this.worker?.check(`ai-review:${document.languageId}`, document, this.options(scope));
        return outcome?.status === 'done' ? outcome.result.findings : [];
    }

    /**
     * The Check of exactly this text for an agent, with the settings and Theme of `scope`'s workspace folder; every call
     * has its own request key, so none drops another.
     */
    async checkFor(document: AnalysisDocument, scope?: vscode.Uri): Promise<CheckOutcome> {
        if (!this.worker) return { status: 'paused', reason: 'The Check has not started yet', deadlineExceeded: false };
        return this.worker.check(`a11y-check:${++this.agentRequests}`, document, this.options(scope));
    }

    /** The Check of a file that is not open, for the workspace Check; never shown as diagnostics. */
    async checkFile(uri: vscode.Uri, document: AnalysisDocument): Promise<CheckOutcome> {
        if (!this.worker) return { status: 'paused', reason: 'The Check has not started yet', deadlineExceeded: false };
        return this.worker.check(`workspace:${uri.toString()}`, document, this.options(uri), { background: true });
    }

    /** The rule settings the file is checked with. */
    optionsFor(uri: vscode.Uri): AnalysisOptions {
        return this.options(uri);
    }

    /** The Check of exactly this text of the file at `scope`, for verifying an AI fix; undefined when it could not run. */
    async verify(document: AnalysisDocument, scope: vscode.Uri): Promise<Finding[] | undefined> {
        if (!this.worker) return undefined;
        const outcome = await this.worker.check(`ai-fix:${++this.agentRequests}`, document, this.options(scope));
        return outcome.status === 'done' ? outcome.result.findings : undefined;
    }

    /** The text the last Check of the file read and its Findings, for AI fixes. */
    reportOf(uri: vscode.Uri): { text: string; findings: Finding[] } | undefined {
        const reported = this.reported.get(uri.toString());
        return reported && { text: reported.text, findings: reported.findings.map(({ finding }) => finding) };
    }

    /** Whether the document's current text was checked: its Findings, paused or checked-on-save state are shown. */
    isCurrent(document: vscode.TextDocument): boolean {
        return this.schedule.isCurrent(document.uri.toString(), document.version);
    }

    /** Findings with a fix, only while their offsets still match the document's text. */
    fixable(document: vscode.TextDocument): Reported[] {
        const reported = this.reported.get(document.uri.toString());
        if (!reported || reported.version !== document.version) return [];
        return reported.findings.filter(({ finding }) => finding.fix);
    }

    delete(uri: vscode.Uri): void {
        this.checkResults.delete(uri.toString());
        this.shownFiles.delete(uri.toString());
        this.reported.delete(uri.toString());
        this.schedule.delete(uri.toString());
        this.collection.delete(uri);
        this.tree.deleteCheck(uri);
    }

    provideHover(document: vscode.TextDocument, position: vscode.Position): vscode.Hover | undefined {
        const reported = this.reported.get(document.uri.toString());
        const hits = (reported?.findings ?? []).filter(r => r.range.contains(position));
        if (!reported || hits.length === 0) return undefined;
        const languageId = checkLanguageId(document.languageId, document.fileName);
        const target = { uri: document.uri.toString(), version: reported.version, aiReviewAvailable: this.aiAvailable() };
        return new vscode.Hover(hits.map(({ finding }) => {
            const markdown = new vscode.MarkdownString(learnMarkdown(finding, languageId, target));
            // Command links run only for these commands; never `true`
            markdown.isTrusted = { enabledCommands: [...HOVER_COMMANDS] };
            return markdown;
        }), hits[0].range);
    }

    dispose(): void {
        this.schedule.dispose();
        this.worker?.dispose();
        this.collection.dispose();
        this.reported.clear();
        this.checkResults.clear();
        this.shownFiles.clear();
    }
}

/** The rule id of a Check diagnostic. */
export function codeOf(diagnostic: vscode.Diagnostic): string | number | undefined {
    return typeof diagnostic.code === 'object' ? diagnostic.code.value : diagnostic.code;
}

// The settings of the checked file's folder: `allyward.rules` turns rules off or changes their severity,
// `allyward.components` and `allyward.polymorphicPropName` are the Component Mapping. The mapping is only ever
// read from settings, never from project files. Copied, since VS Code returns settings as proxies the worker's
// structured clone rejects
function options(scope?: vscode.ConfigurationScope): AnalysisOptions {
    const polymorphicPropName = vscode.workspace.getConfiguration(undefined, scope).get<string>(CHECK_SETTINGS.polymorphicPropName, '');
    return {
        rules: { ...vscode.workspace.getConfiguration(undefined, scope).get<Record<string, RuleSetting>>(CHECK_SETTINGS.rules, {}) },
        components: {
            components: { ...vscode.workspace.getConfiguration(undefined, scope).get<Record<string, string>>(CHECK_SETTINGS.components, {}) },
            ...polymorphicPropName ? { polymorphicPropName } : {}
        }
    };
}

function toDiagnostic(range: vscode.Range, finding: Finding): vscode.Diagnostic {
    const diagnostic = new vscode.Diagnostic(range, diagnosticMessage(finding), SEVERITY[finding.severity]);
    diagnostic.source = CHECK_SOURCE;
    diagnostic.code = { value: finding.ruleId, target: vscode.Uri.parse(finding.helpUrl) };
    return diagnostic;
}
