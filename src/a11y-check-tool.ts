import * as path from 'path';
import * as vscode from 'vscode';
import type { CheckOutcome } from './analysis-worker';
import { checkLanguageId, type AnalysisDocument } from './core/analysis';
import { CheckToolInput, resolveCheckFilePath, runCheckTool } from './review/check-tool';

/** The Language Model Tool `a11y_check`: the Check for agents, on files or proposed code. */
export class A11yCheckTool implements vscode.LanguageModelTool<CheckToolInput> {
    constructor(
        private readonly languages: string[],
        private readonly check: (document: AnalysisDocument, scope: vscode.Uri | undefined) => Promise<CheckOutcome>
    ) {}

    prepareInvocation(options: vscode.LanguageModelToolInvocationPrepareOptions<CheckToolInput>): vscode.PreparedToolInvocation {
        const { filePath, code } = options.input;
        const target = code === undefined ? filePath : filePath === undefined ? 'proposed code' : `proposed code for ${filePath}`;
        return { invocationMessage: `Checking ${target ?? 'code'} for WCAG 2.2 problems` };
    }

    async invoke(options: vscode.LanguageModelToolInvocationOptions<CheckToolInput>): Promise<vscode.LanguageModelToolResult> {
        const uri = options.input.filePath === undefined ? undefined : await resolve(options.input.filePath);
        const output = await runCheckTool(options.input, {
            languages: this.languages,
            read: async () => {
                const document = await vscode.workspace.openTextDocument(uri!);
                return { languageId: checkLanguageId(document.languageId, document.fileName), text: document.getText() };
            },
            // The file's workspace folder settings and Theme apply, also to proposed code for it
            check: document => this.check(document, uri)
        });
        return new vscode.LanguageModelToolResult([new vscode.LanguageModelTextPart(output)]);
    }
}

// Agents pass workspace-relative paths; open documents include unsaved changes
async function resolve(filePath: string): Promise<vscode.Uri> {
    const folders = vscode.workspace.workspaceFolders ?? [];
    const resolved = await resolveCheckFilePath(
        filePath,
        folders.map(folder => ({ name: folder.name, path: folder.uri.fsPath })),
        candidatePath => fileExists(toUri(candidatePath, folders))
    );
    return toUri(resolved, folders);
}

function toUri(filePath: string, folders: readonly vscode.WorkspaceFolder[]): vscode.Uri {
    for (const folder of folders) {
        if (folder.uri.scheme === 'file') continue;
        const relative = path.relative(folder.uri.fsPath, filePath);
        if (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)) {
            const segments = relative.split(/[\\/]/).filter(Boolean);
            return segments.length === 0 ? folder.uri : vscode.Uri.joinPath(folder.uri, ...segments);
        }
    }
    return vscode.Uri.file(filePath);
}

async function fileExists(uri: vscode.Uri): Promise<boolean> {
    try {
        const stat = await vscode.workspace.fs.stat(uri);
        return (stat.type & vscode.FileType.Directory) === 0;
    } catch {
        return false;
    }
}
