import { isChecked, type AnalysisDocument, type AnalysisResult, type FixEdit, type Severity, type TextRange } from './analysis';
import { positionsOf } from './offsets';

// A checked file as every front end reports it (#202): the command line, the MCP server, the editor's Check report and
// a11y_check. Positions come from `positionsOf` (offsets.ts), as the editor counts them, so a line means the same line everywhere

export interface Position {
    /** 1-based, counting the line breaks the editor counts. */
    line: number;
    /** 1-based, in UTF-16 code units like the editor. */
    column: number;
    offset: number;
}

export interface Location {
    start: Position;
    end: Position;
}

export interface FindingOutput {
    ruleId: string;
    criteria: string[];
    severity: Severity;
    layer: 'check';
    message: string;
    helpUrl: string;
    /** Only Proven rules report Findings (#78). */
    proof: 'proven';
    range: Location;
    fix?: { range: Location; newText: string }[];
    baselined: boolean;
}

export interface NeedsReviewOutput {
    criterion: string;
    reason: string;
    /** The Unproven rule that matched; such an entry is a likely failure at `range`. */
    ruleId?: string;
    proof?: 'unproven';
    range?: Location;
}

export interface FileOutput {
    file: string;
    languageId: string;
    /** `failed`: the file could not be checked (parse error, engine crash or deadline overrun). */
    status: 'checked' | 'failed';
    error?: string;
    findings: FindingOutput[];
    needsReview: NeedsReviewOutput[];
    /** Findings an ignore comment drops. */
    ignored: number;
}

/** How one file's Check ended; the analysis worker's outcome fits it. */
export type FileCheckOutcome =
    | { status: 'done'; result: AnalysisResult }
    | { status: 'paused'; reason: string }
    | { status: 'dropped' };

/**
 * One file through the Check: undefined for a file the Check does not analyse, a failed file when `check` gives no
 * result. `baselined` says which Findings the baseline covers, none without it.
 */
export async function checkedFile(file: string, languageId: string, text: string, check: (document: AnalysisDocument) => Promise<FileCheckOutcome>, baselined?: (result: AnalysisResult) => boolean[] | Promise<boolean[]>): Promise<FileOutput | undefined> {
    const document = { languageId, text };
    if (!isChecked(document)) return undefined;
    const outcome = await check(document);
    if (outcome.status !== 'done') {
        const error = outcome.status === 'paused' ? outcome.reason : 'The Check was interrupted';
        return { file, languageId, status: 'failed', error, findings: [], needsReview: [], ignored: 0 };
    }
    return fileOutput(file, languageId, text, outcome.result, await baselined?.(outcome.result) ?? outcome.result.findings.map(() => false));
}

/** A checked file's results with editor positions; `baselined` says which Findings the baseline covers. */
export function fileOutput(file: string, languageId: string, text: string, result: AnalysisResult, baselined: boolean[]): FileOutput {
    const at = positionsOf(text);
    const position = (offset: number): Position => {
        const { line, character } = at(offset);
        return { line: line + 1, column: character + 1, offset };
    };
    const location = (range: TextRange): Location => ({ start: position(range.start), end: position(range.end) });
    return {
        file,
        languageId,
        status: 'checked',
        findings: result.findings.map((finding, i) => ({
            ruleId: finding.ruleId,
            criteria: finding.criteria,
            severity: finding.severity,
            layer: 'check',
            message: finding.message,
            helpUrl: finding.helpUrl,
            proof: 'proven',
            range: location(finding.range),
            ...finding.fix ? { fix: finding.fix.map((edit: FixEdit) => ({ range: location(edit.range), newText: edit.newText })) } : {},
            baselined: baselined[i]
        })),
        needsReview: result.needsReview.map(entry => ({
            criterion: entry.criterion,
            reason: entry.reason,
            ...entry.ruleId ? { ruleId: entry.ruleId, proof: 'unproven' as const } : {},
            ...entry.range ? { range: location(entry.range) } : {}
        })),
        ignored: result.ignored ?? 0
    };
}
