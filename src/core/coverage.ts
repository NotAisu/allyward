import bestPracticeRules from './best-practice-rules.json';
import proofStatus from './proof-status.json';
import { ruleDoc } from './rule-docs';
import { TARGET_CRITERIA, criterionName, criterionUrl } from './wcag';
import wcagCoverage from './wcag-coverage.json';

// The Coverage map: every WCAG 2.2 A and AA criterion with its primary Layer and, for the Check, its Proven and
// Best-practice rules per language, from wcag-coverage.json, proof-status.json and best-practice-rules.json

export const COVERAGE_LAYERS = ['Check', 'AI Review', 'Browser audit', 'Person'] as const;
export type CoverageLayer = (typeof COVERAGE_LAYERS)[number];
export type WcagLevel = 'A' | 'AA';

export interface ProvenRuleCoverage {
    languageId: string;
    languageLabel: string;
    ruleId: string;
    correct: number;
    wrong: number;
    lowerBound: number;
}

export interface BestPracticeRuleCoverage {
    languageId: string;
    languageLabel: string;
    ruleId: string;
}

export interface CoverageRow {
    criterion: string;
    name: string;
    url: string;
    level: WcagLevel;
    layer: CoverageLayer;
    provenRules: ProvenRuleCoverage[];
    bestPracticeRules: BestPracticeRuleCoverage[];
}

interface RuleProofEntry {
    correct: number;
    wrong: number;
    lowerBound: number;
    proven: boolean;
}

export const LANGUAGE_LABELS: Record<string, string> = {
    html: 'HTML',
    javascriptreact: 'JSX',
    typescriptreact: 'TSX',
    vue: 'Vue',
    svelte: 'Svelte',
    angular: 'Angular',
    typescript: 'Angular (TS)',
    astro: 'Astro'
};

export function languageLabel(languageId: string): string {
    return LANGUAGE_LABELS[languageId] ?? languageId;
}

export function buildCoverageMap(): CoverageRow[] {
    const assignments = wcagCoverage as Record<string, { level: WcagLevel; layer: CoverageLayer }>;
    const proof = proofStatus.rules as Record<string, Record<string, RuleProofEntry | undefined> | undefined>;
    const bestPractice = bestPracticeRules as Record<string, string[] | undefined>;

    const bestPracticeSet = new Set<string>();
    const bestPracticeByCriterion = new Map<string, BestPracticeRuleCoverage[]>();
    for (const [languageId, rules] of Object.entries(bestPractice)) {
        for (const ruleId of rules ?? []) {
            bestPracticeSet.add(`${languageId}:${ruleId}`);
            const doc = ruleDoc(ruleId);
            if (!doc) continue;
            for (const item of doc.wcag) {
                const list = bestPracticeByCriterion.get(item.criterion) ?? [];
                list.push({ languageId, languageLabel: languageLabel(languageId), ruleId });
                bestPracticeByCriterion.set(item.criterion, list);
            }
        }
    }

    const provenByCriterion = new Map<string, ProvenRuleCoverage[]>();
    for (const [ruleId, langs] of Object.entries(proof)) {
        const doc = ruleDoc(ruleId);
        if (!doc || !langs) continue;
        for (const [languageId, stats] of Object.entries(langs)) {
            if (!stats?.proven || bestPracticeSet.has(`${languageId}:${ruleId}`)) continue;
            for (const item of doc.wcag) {
                const list = provenByCriterion.get(item.criterion) ?? [];
                list.push({
                    languageId,
                    languageLabel: languageLabel(languageId),
                    ruleId,
                    correct: stats.correct,
                    wrong: stats.wrong,
                    lowerBound: stats.lowerBound
                });
                provenByCriterion.set(item.criterion, list);
            }
        }
    }

    const sortByLanguageAndRule = <T extends { languageLabel: string; ruleId: string }>(items: T[]): T[] =>
        [...items].sort((a, b) => a.languageLabel.localeCompare(b.languageLabel) || a.ruleId.localeCompare(b.ruleId));

    return TARGET_CRITERIA.map(criterion => {
        const assigned = assignments[criterion];
        if (!assigned) throw new Error(`Missing coverage assignment for WCAG ${criterion}`);
        const isCheck = assigned.layer === 'Check';
        return {
            criterion,
            name: criterionName(criterion),
            url: criterionUrl(criterion),
            level: assigned.level,
            layer: assigned.layer,
            provenRules: sortByLanguageAndRule(provenByCriterion.get(criterion) ?? []),
            bestPracticeRules: isCheck ? sortByLanguageAndRule(bestPracticeByCriterion.get(criterion) ?? []) : []
        };
    });
}
