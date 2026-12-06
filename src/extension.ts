import * as os from 'os';
import * as vscode from 'vscode';
import { isChecked } from './core/analysis';
import { CHECK_LANGUAGES, EDITOR_LANGUAGES } from './core/languages';
import { CHECK_SETTINGS } from './core/project';
import { logText } from './core/log-text';
import { CheckDiagnostics } from './check-diagnostics';
import { WorkspaceThemes } from './workspace-themes';
import { AIReview } from './ai-review-ui';
import { FindingsTree } from './findings-tree';
import { A11yCheckTool } from './a11y-check-tool';
import { disableRule, IgnoreActions, ignoreFinding } from './ignore-actions';
import { CheckFixes } from './check-fixes';
import { AIFixes, FixWithAIArgument } from './ai-fixes';
import { issueUrl } from './report-issue';
import { addSkillToRepository } from './add-skill-command';
import { setUpCommitCheck } from './commit-check-command';
import type { IgnoreFindingArgument } from './learn-hover';
import { WorkspaceCheckCommand } from './workspace-check-ui';
import { EditorBaseline, toggleBaselinedFindings } from './editor-baseline';

const REPOSITORY = 'https://github.com/NotAisu/allyward';

/** What the extension-host smoke tests observe; only returned when VS Code runs extension tests. */
export interface TestingApi {
    findings: Pick<FindingsTree, 'getChildren' | 'getTreeItem'>;
    findingsStatus: vscode.StatusBarItem;
    aiReviewStatus: vscode.StatusBarItem;
}

export function activate(context: vscode.ExtensionContext): TestingApi | undefined {
    // Editors without the language model API (some VS Code forks) hide the Skill and a11y_check, and the AI Review
    // unless it uses a local model
    const lmAvailable = typeof vscode.lm?.registerTool === 'function';
    const aiAvailable = () => lmAvailable || vscode.workspace.getConfiguration('allyward').get<string>('aiReview.provider') === 'local';
    // Failures, deadlines, respawns and AI errors; never file contents or prompts
    const log = vscode.window.createOutputChannel('Allyward', { log: true });
    const tree = new FindingsTree(aiAvailable());
    const baseline = new EditorBaseline(log);
    const themes = new WorkspaceThemes(log);
    const check = new CheckDiagnostics(tree, aiAvailable, baseline, themes);
    const fixes = new CheckFixes(check);
    const aiReview = new AIReview(context, checked, (document, scope) => check.findingsOf(document, scope), tree, log);
    const workspaceCheck = new WorkspaceCheckCommand(check, tree, log, baseline);
    const aiFixes = new AIFixes({
        aiAvailable,
        reviews: checked,
        checkReport: uri => check.reportOf(uri),
        aiReport: uri => aiReview.reportOf(uri),
        model: signal => aiReview.model(signal),
        skill: () => aiReview.readSkill(),
        verify: (document, scope) => check.verify(document, scope),
        log
    });
    const runDiagnostics = (document: vscode.TextDocument) => checkDocument(check, document, log);
    const forget = (uri: vscode.Uri) => {
        check.delete(uri);
        aiReview.delete(uri);
        // A file the workspace Check covers stays in the Findings tree, as its text on disk
        void workspaceCheck.closed(uri);
    };

    context.subscriptions.push(
        log,
        tree,
        themes,
        themes.onDidChange(() => vscode.workspace.textDocuments.forEach(document => void runDiagnostics(document))),
        check,
        aiReview,
        aiFixes,
        vscode.languages.registerHoverProvider(EDITOR_LANGUAGES, check),
        vscode.languages.registerCodeActionsProvider(EDITOR_LANGUAGES, new IgnoreActions(), IgnoreActions.metadata),
        vscode.languages.registerCodeActionsProvider(EDITOR_LANGUAGES, fixes, CheckFixes.metadata),
        vscode.languages.registerCodeActionsProvider(EDITOR_LANGUAGES, aiFixes, AIFixes.metadata),
        vscode.commands.registerCommand('allyward.fixWithAI', (argument: FixWithAIArgument) => aiFixes.fix(argument)),
        vscode.workspace.onWillSaveTextDocument(event => fixes.fixOnSave(event)),
        vscode.commands.registerCommand('allyward.startAIReview', () => aiReview.start()),
        vscode.commands.registerCommand('allyward.cancelAIReview', () => aiReview.cancel()),
        vscode.commands.registerCommand('allyward.clearAIReviewCache', () => aiReview.clearCache()),
        vscode.commands.registerCommand('allyward.filterFindings', () => tree.filter()),
        vscode.commands.registerCommand('allyward.checkWorkspace', () => workspaceCheck.run()),
        vscode.commands.registerCommand('allyward.toggleBaselinedFindings', toggleBaselinedFindings),
        vscode.commands.registerCommand('allyward.exportReport', () => workspaceCheck.exportReport(String((context.extension.packageJSON as { version: unknown }).version))),
        vscode.commands.registerCommand('allyward.disableRule', disableRule),
        vscode.commands.registerCommand('allyward.ignoreFinding', (argument: IgnoreFindingArgument) => ignoreFinding(check, argument)),
        vscode.commands.registerCommand('allyward.showLog', () => log.show()),
        vscode.commands.registerCommand('allyward.addSkillToRepository', () => addSkillToRepository(context)),
        vscode.commands.registerCommand('allyward.setUpCommitCheck', () => setUpCommitCheck(context)),
        vscode.commands.registerCommand('allyward.reportIssue', () => vscode.env.openExternal(vscode.Uri.parse(issueUrl(REPOSITORY, {
            extension: String((context.extension.packageJSON as { version: unknown }).version),
            editor: `${vscode.env.appName} ${vscode.version}`,
            os: `${os.platform()} ${os.release()} (${os.arch()})`,
            remote: vscode.env.remoteName,
            engines: check.engines()
        })))),
        baseline,
        // The committed baseline or the setting that hides its Findings changed: show every checked file again
        baseline.onDidChange(() => {
            void check.baselineChanged();
            void workspaceCheck.baselineChanged();
        }),
        vscode.workspace.onDidOpenTextDocument(runDiagnostics),
        // A document reopened in a tab while VS Code still holds it is never opened again, but its Findings went with its tab
        vscode.window.onDidChangeVisibleTextEditors(editors => editors.forEach(({ document }) => {
            if (!check.isCurrent(document)) void runDiagnostics(document);
        })),
        vscode.workspace.onDidChangeTextDocument(({ document, contentChanges }) => {
            if (contentChanges.length > 0) check.changed(document, () => void runDiagnostics(document));
        }),
        vscode.workspace.onDidSaveTextDocument(async document => {
            await runDiagnostics(document);
            aiReview.reviewOnSave(document);
        }),
        vscode.workspace.onDidChangeConfiguration(event => {
            if (Object.values(CHECK_SETTINGS).some(setting => event.affectsConfiguration(setting))) vscode.workspace.textDocuments.forEach(document => void runDiagnostics(document));
            if (event.affectsConfiguration('allyward.aiReview')) {
                void vscode.commands.executeCommand('setContext', 'allyward.aiAvailable', aiAvailable());
                void aiReview.showIdle();
            }
        }),
        vscode.workspace.onDidGrantWorkspaceTrust(() => void aiReview.showIdle()),
        vscode.workspace.onDidCloseTextDocument(document => forget(document.uri)),
        // VS Code closes a document some time after its last tab, so its Findings go with the tab
        vscode.window.tabGroups.onDidChangeTabs(({ closed }) => closed.forEach(tab => {
            const uri = tab.input instanceof vscode.TabInputText ? tab.input.uri : undefined;
            if (uri && !shownInTab(uri)) forget(uri);
        }))
    );
    void vscode.commands.executeCommand('setContext', 'allyward.aiAvailable', aiAvailable());
    if (lmAvailable) {
        context.subscriptions.push(
            vscode.lm.onDidChangeChatModels(() => void aiReview.showIdle()),
            vscode.lm.registerTool('a11y_check', new A11yCheckTool([...CHECK_LANGUAGES], (document, scope) => check.checkFor(document, scope)))
        );
    }

    check.start(context.asAbsolutePath('dist/worker.mjs'), log);
    vscode.window.visibleTextEditors.forEach(editor => void runDiagnostics(editor.document));
    // The first Checks go without the stylesheets' Theme; once it is read, the files are checked against it
    void themes.build().then(() => {
        if (themes.any()) vscode.workspace.textDocuments.forEach(document => void runDiagnostics(document));
    });
    if (context.extensionMode === vscode.ExtensionMode.Test) {
        return { findings: tree, findingsStatus: tree.status, aiReviewStatus: aiReview.status };
    }
}

function shownInTab(uri: vscode.Uri): boolean {
    return vscode.window.tabGroups.all.some(group => group.tabs.some(tab =>
        tab.input instanceof vscode.TabInputText && tab.input.uri.toString() === uri.toString()));
}

// Files the user edits; read-only copies (a Source Control diff, an AI fix preview) would list each Finding twice
const EDITABLE_SCHEMES = ['file', 'untitled', 'vscode-remote', 'vscode-vfs'];

// TypeScript files only while they hold an Angular component, as the Check's own gate decides
function checked(document: vscode.TextDocument): boolean {
    return EDITABLE_SCHEMES.includes(document.uri.scheme) && EDITOR_LANGUAGES.includes(document.languageId)
        && isChecked({ languageId: document.languageId, text: document.getText() });
}

async function checkDocument(check: CheckDiagnostics, document: vscode.TextDocument, log: vscode.LogOutputChannel): Promise<void> {
    if (!EDITOR_LANGUAGES.includes(document.languageId)) return;
    // A file that no longer holds a component keeps no Findings
    if (!checked(document)) return check.delete(document.uri);
    try {
        await check.update(document);
    } catch (error) {
        log.error(`Check failed: ${logText(error instanceof Error ? error.message : String(error))}`);
        check.delete(document.uri);
    }
}

export function deactivate(): void {}
