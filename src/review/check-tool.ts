import * as path from 'path';
import type { CheckOutcome } from '../analysis-worker';
import type { AnalysisDocument, Finding, NeedsReview } from '../core/analysis';
import { positionsOf } from '../core/offsets';

/** A workspace folder root used to resolve relative `filePath` inputs. */
export interface WorkspaceFolderRoot {
    name: string;
    path: string;
}

/**
 * Resolves a relative `filePath` against every workspace folder (and, when prefixed with a folder's
 * name, against that folder). Throws if more than one candidate exists; falls back to the first
 * folder if none does so the caller keeps its normal not-found behaviour.
 */
export async function resolveCheckFilePath(
    filePath: string,
    folders: readonly WorkspaceFolderRoot[],
    exists: (candidatePath: string) => Promise<boolean> | boolean
): Promise<string> {
    if (path.isAbsolute(filePath) || folders.length === 0) return filePath;

    const candidates: string[] = [];
    const seen = new Set<string>();
    const add = (candidate: string) => {
        if (!seen.has(candidate)) {
            seen.add(candidate);
            candidates.push(candidate);
        }
    };

    for (const folder of folders) add(path.join(folder.path, filePath));

    const normalized = filePath.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
    const slash = normalized.indexOf('/');
    if (slash > 0) {
        const prefix = normalized.slice(0, slash);
        const rest = normalized.slice(slash + 1);
        if (rest.length > 0) {
            for (const folder of folders) {
                if (folder.name === prefix) add(path.join(folder.path, rest));
            }
        }
    }

    const found = await Promise.all(candidates.map(async candidate => (await exists(candidate)) ? candidate : undefined));
    const matches = found.filter((candidate): candidate is string => candidate !== undefined);
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) {
        throw new Error(
            `"${filePath}" matches multiple workspace files: ${matches.join(', ')}. ` +
            'Pass an absolute path or prefix it with the workspace folder name.'
        );
    }
    return path.join(folders[0].path, filePath);
}

/** What an agent passes to `a11y_check`: a file, proposed code, or proposed code for a file. */
export interface CheckToolInput {
    filePath?: string;
    code?: string;
    languageId?: string;
}

/** The JSON `a11y_check` answers with. */
export interface CheckToolOutput {
    languageId: string;
    findings: (Pick<Finding, 'criteria' | 'ruleId' | 'severity' | 'message' | 'explanation' | 'helpUrl'> & { line: number })[];
    /** A likely failure of an Unproven rule points at its element's line. */
    needsReview: (NeedsReview & { line?: number })[];
}

export interface CheckToolPorts {
    /** Language ids the Check supports. */
    languages: string[];
    /** The file's current text, unsaved changes included, and its language id. */
    read(filePath: string): Promise<AnalysisDocument>;
    check(document: AnalysisDocument): Promise<CheckOutcome>;
}

/** Runs the Check for an agent and answers with JSON the agent can act on. */
export async function runCheckTool(input: CheckToolInput, ports: CheckToolPorts): Promise<string> {
    if (input.filePath === undefined && input.code === undefined) {
        throw new Error('Pass filePath to check a file, code (with languageId) to check proposed code, or both to check proposed code for that file.');
    }
    const file = input.filePath === undefined ? undefined : await ports.read(input.filePath);
    const document = { languageId: input.languageId ?? file?.languageId ?? '', text: input.code ?? file?.text ?? '' };
    if (!ports.languages.includes(document.languageId)) {
        throw new Error(`The Check does not support the language "${document.languageId}". Supported language ids: ${ports.languages.join(', ')}.`);
    }
    const outcome = await ports.check(document);
    if (outcome.status === 'paused') throw new Error(`The Check is paused: ${outcome.reason}. Its result is unknown, not empty.`);
    if (outcome.status === 'dropped') throw new Error('The Check was superseded by a newer request. Call a11y_check again.');
    // The line breaks the editor counts, so lines agree with its diagnostics
    const at = positionsOf(document.text);
    const lineOf = (offset: number) => at(offset).line + 1;
    const output: CheckToolOutput = {
        languageId: document.languageId,
        findings: outcome.result.findings.map(f => ({
            line: lineOf(f.range.start),
            criteria: f.criteria,
            ruleId: f.ruleId,
            severity: f.severity,
            message: f.message,
            explanation: f.explanation,
            helpUrl: f.helpUrl
        })),
        needsReview: outcome.result.needsReview.map(entry => entry.range ? { ...entry, line: lineOf(entry.range.start) } : entry)
    };
    return JSON.stringify(output);
}
