import type { Finding } from './analysis';

/** A committed baseline: the Findings a legacy project accepts for now, so only new ones block. */
export interface Baseline {
    version: 1;
    findings: BaselineEntry[];
}

/** Findings of one rule on equal start tags in one file; the count covers identical elements. */
export interface BaselineEntry {
    ruleId: string;
    file: string;
    element: string;
    count: number;
}

/**
 * The element a Finding points at, as its start tag with whitespace collapsed, so the fingerprint survives edits
 * elsewhere in the file and moved lines.
 */
export function elementOf(text: string, finding: Pick<Finding, 'range'>): string {
    const end = text.indexOf('>', finding.range.start);
    const tag = text.slice(finding.range.start, end === -1 ? finding.range.end : Math.min(end + 1, finding.range.start + 500));
    return tag.replace(/\s+/g, ' ').trim();
}

const keyOf = (entry: Omit<BaselineEntry, 'count'>) => JSON.stringify([entry.ruleId, entry.file, entry.element]);

/** The baseline of these Findings, sorted so that it diffs well. */
export function baselineOf(findings: Omit<BaselineEntry, 'count'>[]): Baseline {
    const counts = new Map<string, BaselineEntry>();
    for (const finding of findings) {
        const key = keyOf(finding);
        const entry = counts.get(key) ?? { ruleId: finding.ruleId, file: finding.file, element: finding.element, count: 0 };
        entry.count++;
        counts.set(key, entry);
    }
    return { version: 1, findings: [...counts.values()].sort((a, b) => a.file.localeCompare(b.file) || a.ruleId.localeCompare(b.ruleId) || a.element.localeCompare(b.element)) };
}

/**
 * Which Findings the baseline covers, in order, and how many of its Findings no longer occur. `checked` limits the
 * fixed count to the files that were checked.
 */
export function matchBaseline(baseline: Baseline, findings: Omit<BaselineEntry, 'count'>[], checked: Set<string>): { baselined: boolean[]; fixed: number } {
    const left = new Map(baseline.findings.map(entry => [keyOf(entry), entry.count]));
    const baselined = findings.map(finding => {
        const count = left.get(keyOf(finding)) ?? 0;
        if (count > 0) left.set(keyOf(finding), count - 1);
        return count > 0;
    });
    const fixed = baseline.findings.filter(entry => checked.has(entry.file)).reduce((sum, entry) => sum + (left.get(keyOf(entry)) ?? 0), 0);
    return { baselined, fixed };
}

/** Which of one file's Findings the baseline covers; none without a baseline. `file` is the path the baseline names it by. */
export function baselinedIn(baseline: Baseline | undefined, file: string, text: string, findings: Pick<Finding, 'ruleId' | 'range'>[]): boolean[] {
    if (!baseline) return findings.map(() => false);
    return matchBaseline(baseline, findings.map(f => ({ ruleId: f.ruleId, file, element: elementOf(text, f) })), new Set()).baselined;
}

/**
 * The folder a baseline names files from, as `git rev-parse --show-toplevel` finds it for the command line: the
 * nearest of `dir` and its parents that holds `.git`, else `dir` itself. Paths are POSIX, as in a URI.
 */
export async function repositoryRootOf(dir: string, hasGit: (dir: string) => Promise<boolean>): Promise<string> {
    for (let candidate = dir; ; candidate = candidate.slice(0, candidate.lastIndexOf('/')) || '/') {
        if (await hasGit(candidate)) return candidate;
        if (candidate === '/' || !candidate.includes('/')) return dir;
    }
}
