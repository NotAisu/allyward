/**
 * Runs the Check over every ground-truth set and fails when precision or recall of any
 * WCAG criterion drops below the stored baseline of its language.
 *   npm run test:gate                 compare with baseline/<languageId>.json
 *   npm run test:gate -- --update     store the current scores and per-case judgements as the new baselines
 *   npm run test:gate -- --save <file>   also write the measured source scores and proof status to <file>
 *   npm run test:gate -- --bundle <dir>  measure the analysis bundle in <dir>/dist instead of the source
 *   npm run test:gate -- --mcp <cli.mjs> [--against <file>]  measure every case through `allyward mcp` of that
 *                                         command line, with the check tool's `code`, and fail when any score differs
 *                                         from the source's (or from <file> written by --save)
 *
 * It also computes which rules are Proven rules from the evidence sets and fails when that differs from the
 * committed proof status (src/core/proof-status.json), which --update rewrites with the baselines.
 *
 * Per evidence case it keeps the matches judged correct and wrong and the labelled failures missed, stored in
 * baseline/cases/<languageId>.json, and prints every case whose judgement changed against it, so an engine
 * update or a filter shows exactly what it newly solved or broke. A stale per-case state fails like a stale
 * proof status.
 *
 * Evidence sets are labelled independently of the engines: the W3C ACT Rules test cases (act), real pages and
 * component files labelled per Finding (field), and real files with one inserted failure (injection,
 * generate-injection.ts). The other sets are engine-wiring sets imported from each engine's own rule tests: they
 * catch bundling and mapping regressions, but an engine passes its own tests, so they never count as evidence.
 */
import '../esm-only-packages';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { AnalysisWorker } from '../../src/analysis-worker';
import * as source from '../../src/core/analysis';
import type { Finding, NeedsReview, TextRange } from '../../src/core/analysis';
import type { Location } from '../../src/core/checked-file';
import type { CheckOutput } from '../../src/cli/output';
import { buildTheme, type StyleSheet } from '../../src/core/theme';
import { GroundTruthSet, Tally, addTallies, precision, recall, scoreCase } from './ground-truth';
import { CaseJudgements, Judged, MIN_FIELD_FILES, ProofStatus, addJudged, caseChanges, judgeCase, judgeMatches, lineAt, proofChanges, proofStatus, repeatedEvidence, ruleMatches } from './proof';

const SETS = ['act', 'jsx-a11y', 'vuejs-accessibility', 'own', 'svelte', 'astro', 'angular-eslint', 'field', 'injection']
    .filter(name => fs.existsSync(path.join(__dirname, name, 'expectations.json')));
// Independently labelled real code. The engine-wiring sets (imported from the engines' own rule tests) and own
// cases never count as evidence that a rule is right (#78).
const EVIDENCE = new Set(['act', 'field', 'injection']);
const PROOF_STATUS = path.join(__dirname, '..', '..', 'src', 'core', 'proof-status.json');
// One file per language, so work on different languages never touches the same baseline
const BASELINES = path.join(__dirname, 'baseline');
const CASE_BASELINES = path.join(BASELINES, 'cases');

type Scores = Record<string, { precision: number | null; recall: number | null } & Tally>;

// What the gate reads of a result: where each Finding and Needs Review entry is, its rule and its criteria
// `theme`: the project stylesheet of a case that renders with one
type Analyse = (document: { languageId: string; text: string }, theme?: StyleSheet) => Promise<{
    findings: Pick<Finding, 'ruleId' | 'range' | 'criteria'>[];
    needsReview: NeedsReview[];
}>;

interface Measured {
    scoresByLanguage: Map<string, Scores>;
    proof: ProofStatus;
    cases: CaseJudgements;
    fieldFiles: Map<string, number>;
}

async function measure(analyse: Analyse, silent: Set<string>): Promise<Measured> {
    const totals = new Map<string, Map<string, Tally>>();
    const judged = new Map<string, Map<string, Judged>>();
    const fieldFiles = new Map<string, number>();
    const cases: CaseJudgements = {};
    const failingCaseFindings = new Map<string, number>();
    const repeated = repeatedEvidence();
    const repeats: string[] = [];
    for (const name of SETS) {
        const dir = path.join(__dirname, name);
        const set = JSON.parse(fs.readFileSync(path.join(dir, 'expectations.json'), 'utf-8')) as GroundTruthSet;
        for (const testCase of set.cases) {
            const text = fs.readFileSync(path.join(dir, testCase.file), 'utf-8');
            const theme = testCase.theme === undefined ? undefined : { file: testCase.theme, text: fs.readFileSync(path.join(dir, testCase.theme), 'utf-8') };
            const { findings, needsReview } = await analyse({ languageId: testCase.languageId, text }, theme);
            // A likely failure points at its element, so it is judged like a Finding
            const located = needsReview.flatMap(entry => entry.range ? [{ range: entry.range, criteria: [entry.criterion] }] : []);
            const reported = [...findings, ...located].map(f => ({ line: lineAt(text, f.range.start), criteria: f.criteria }));
            const matches = ruleMatches(text, { findings, needsReview });
            if (testCase.expect.some(e => !('present' in e) || e.present)) {
                failingCaseFindings.set(testCase.languageId, (failingCaseFindings.get(testCase.languageId) ?? 0) + matches.length);
            }
            if (!totals.has(testCase.languageId)) totals.set(testCase.languageId, new Map());
            addTallies(totals.get(testCase.languageId)!, scoreCase(testCase.expect, reported));
            if (EVIDENCE.has(name)) {
                const earlier = repeated(testCase.languageId, `${name}/${testCase.file}`, text, testCase.expect);
                if (earlier) repeats.push(`${name}/${testCase.file} repeats ${earlier}`);
                else {
                    if (name === 'field') fieldFiles.set(testCase.languageId, (fieldFiles.get(testCase.languageId) ?? 0) + 1);
                    if (!judged.has(testCase.languageId)) judged.set(testCase.languageId, new Map());
                    addJudged(judged.get(testCase.languageId)!, judgeMatches(testCase, matches));
                    const judgement = judgeCase(testCase, matches);
                    if (Object.keys(judgement).length > 0) (cases[testCase.languageId] ??= {})[`${name}/${testCase.file}`] = judgement;
                }
            }
        }
    }
    if (repeats.length > 0) console.log(`Counted once for the proof (same text and language):\n  ${repeats.join('\n  ')}`);
    // An engine that loads badly often reports nothing at all rather than failing
    for (const [languageId, count] of failingCaseFindings) if (count === 0) silent.add(languageId);
    const scoresByLanguage = new Map<string, Scores>();
    for (const [languageId, tallies] of totals) {
        const scores: Scores = {};
        for (const criterion of [...tallies.keys()].sort(byCriterion)) {
            const t = tallies.get(criterion)!;
            scores[criterion] = { precision: round(precision(t)), recall: round(recall(t)), ...t };
        }
        scoresByLanguage.set(languageId, scores);
    }
    return { scoresByLanguage, proof: proofStatus(judged, fieldFiles), cases, fieldFiles };
}

function round(value: number | null): number | null {
    return value === null ? null : Math.round(value * 1000) / 1000;
}

function byCriterion(a: string, b: string): number {
    const pa = a.split('.').map(Number);
    const pb = b.split('.').map(Number);
    return pa[0] - pb[0] || pa[1] - pb[1] || pa[2] - pb[2];
}

function format(value: number | null): string {
    return value === null ? '   –' : value.toFixed(2);
}

function regressions(scores: Scores, baseline: Scores): string[] {
    const problems: string[] = [];
    for (const [criterion, base] of Object.entries(baseline)) {
        const now = scores[criterion];
        if (!now) {
            problems.push(`${criterion}: no longer measured`);
            continue;
        }
        for (const metric of ['precision', 'recall'] as const) {
            const was = base[metric];
            const is = now[metric];
            // Without a baseline value (nothing reported yet), any false positive is a regression
            const dropped = was === null ? metric === 'precision' && is !== null && is < 1 : is === null || is < was;
            if (dropped) {
                problems.push(`${criterion}: ${metric} ${format(is)} < baseline ${format(was)}`);
            }
        }
    }
    return problems;
}

const sourceAnalyse: Analyse = (document, theme) => source.analyse(document, theme ? { theme: buildTheme([theme]) } : {});

// The bundle is measured through the analysis worker, exactly as the extension runs it
function loadAnalyse(): Analyse {
    const bundle = argValue('--bundle');
    if (!bundle) return sourceAnalyse;
    const script = path.resolve(bundle, 'dist', 'worker.mjs');
    console.log(`Measuring the bundle ${script}`);
    // The gate measures what the Check finds, not how fast; a slow CI machine must not fail it
    const worker = new AnalysisWorker(script, { deadlineMs: 30_000 });
    let request = 0;
    return async (document, theme) => {
        const outcome = await worker.check(String(request++), document, theme ? { theme: buildTheme([theme]) } : {});
        if (outcome.status !== 'done') throw new Error(`The analysis worker did not check a case: ${JSON.stringify(outcome)}`);
        return outcome.result;
    };
}

// The packaged MCP server, run as an MCP client runs it: every case as proposed code, with its language
async function connectServer(cli: string): Promise<{ analyse: Analyse; close: () => Promise<void> }> {
    console.log(`Measuring allyward mcp of ${cli}`);
    // An empty project, so no settings of this repository apply
    const project = fs.mkdtempSync(path.join(os.tmpdir(), 'allyward-gate-'));
    const client = new Client({ name: 'allyward-gate', version: '1.0.0' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli, 'mcp'], cwd: project, stderr: 'inherit' }));
    const range = (location: Location): TextRange => ({ start: location.start.offset, end: location.end.offset });
    const analyse: Analyse = async ({ languageId, text }, theme) => {
        // The project's stylesheet, read by the server as it reads a real project's
        const sheet = path.join(project, 'theme.css');
        if (theme) fs.writeFileSync(sheet, theme.text);
        else fs.rmSync(sheet, { force: true });
        const result = await client.callTool({ name: 'check', arguments: { code: text, languageId } }) as { isError?: boolean; content: { text: string }[] };
        if (result.isError) throw new Error(`allyward mcp did not check a ${languageId} case: ${result.content.map(c => c.text).join('\n')}`);
        const output = JSON.parse(result.content[0].text) as CheckOutput;
        // A file the Check does not analyse (TypeScript without a component) has no entry, like an empty result
        const file = output.files[0] ?? { findings: [], needsReview: [] };
        return {
            findings: file.findings.map(f => ({ ruleId: f.ruleId, criteria: f.criteria, range: range(f.range) })),
            needsReview: file.needsReview.map(e => ({ criterion: e.criterion, reason: e.reason, ...e.ruleId ? { ruleId: e.ruleId } : {}, ...e.range ? { range: range(e.range) } : {} }))
        };
    };
    return {
        analyse,
        close: async () => {
            await client.close();
            fs.rmSync(project, { recursive: true, force: true });
        }
    };
}

function argValue(flag: string): string | undefined {
    const index = process.argv.indexOf(flag);
    if (index === -1) return undefined;
    const value = process.argv[index + 1];
    if (!value || value.startsWith('--')) throw new Error(`Missing value after ${flag}`);
    return value;
}

function writeMeasured(file: string, measured: Measured): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({
        scores: Object.fromEntries(measured.scoresByLanguage),
        proof: measured.proof,
        cases: measured.cases,
        fieldFiles: Object.fromEntries(measured.fieldFiles)
    }) + '\n');
}

function readMeasured(file: string): Measured {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8')) as { scores: Record<string, Scores>; proof: ProofStatus; cases: CaseJudgements; fieldFiles?: Record<string, number> };
    return {
        scoresByLanguage: new Map(Object.entries(parsed.scores)),
        proof: parsed.proof,
        cases: parsed.cases,
        fieldFiles: new Map(Object.entries(parsed.fieldFiles ?? {}))
    };
}

// Every score and the proof status through the server, which must equal the source's exactly
async function mainServer(cli: string, against?: string): Promise<void> {
    const server = await connectServer(path.resolve(cli));
    let viaServer: Measured;
    try {
        viaServer = await measure(server.analyse, new Set());
    } finally {
        await server.close();
    }
    const fromSource = against ? readMeasured(path.resolve(against)) : await measure(sourceAnalyse, new Set());
    const problems: string[] = [];
    const languages = new Set([...fromSource.scoresByLanguage.keys(), ...viaServer.scoresByLanguage.keys()]);
    for (const languageId of [...languages].sort()) {
        const want = fromSource.scoresByLanguage.get(languageId) ?? {};
        const got = viaServer.scoresByLanguage.get(languageId) ?? {};
        for (const criterion of [...new Set([...Object.keys(want), ...Object.keys(got)])].sort(byCriterion)) {
            const [w, g] = [want[criterion], got[criterion]];
            if (JSON.stringify(w) !== JSON.stringify(g)) {
                const show = (s: Scores[string] | undefined) => s ? `precision ${format(s.precision)} recall ${format(s.recall)} tp ${s.tp} fp ${s.fp} fn ${s.fn}` : 'not measured';
                problems.push(`${languageId} ${criterion}: ${show(g)} through the server, ${show(w)} from source`);
            }
        }
    }
    if (JSON.stringify(viaServer.proof) !== JSON.stringify(fromSource.proof)) {
        problems.push(...proofChanges(fromSource.proof, viaServer.proof).map(change => `proof status through the server: ${change}`));
        if (problems.length === 0) problems.push('proof status through the server differs from source');
    }
    problems.push(...caseChanges(fromSource.cases, viaServer.cases).map(change => `through the server: ${change}`));
    if (problems.length > 0) {
        console.error(`\nThe MCP server scores differently from the source:\n  ${problems.join('\n  ')}`);
        process.exit(1);
    }
    console.log(`\nEvery score through allyward mcp equals the source's (${languages.size} languages).`);
}

async function main() {
    const mcp = argValue('--mcp');
    if (mcp) return mainServer(mcp, argValue('--against'));
    const save = argValue('--save');
    const silent = new Set<string>();
    const measured = await measure(loadAnalyse(), silent);
    const { scoresByLanguage, proof, cases, fieldFiles } = measured;
    const update = process.argv.includes('--update');
    const problems = [...silent].map(languageId => `${languageId}: no Findings on the cases that expect one`);
    if (update && problems.length > 0) {
        console.error(`\nNo baseline written:\n  ${problems.join('\n  ')}`);
        process.exit(1);
    }

    for (const [languageId, scores] of scoresByLanguage) {
        console.log(`\n${languageId}\ncriterion  precision  recall    tp   fp   fn`);
        for (const [criterion, s] of Object.entries(scores)) {
            console.log(`${criterion.padEnd(9)}  ${format(s.precision).padStart(9)}  ${format(s.recall).padStart(6)}  ${String(s.tp).padStart(4)} ${String(s.fp).padStart(4)} ${String(s.fn).padStart(4)}`);
        }
        const file = path.join(BASELINES, `${languageId}.json`);
        if (update) {
            fs.mkdirSync(BASELINES, { recursive: true });
            fs.writeFileSync(file, JSON.stringify(scores, null, 2) + '\n');
            console.log(`Baseline written to ${path.relative(process.cwd(), file)}`);
        } else if (!fs.existsSync(file)) {
            problems.push(`${languageId}: no baseline, run npm run test:gate -- --update and commit ${path.relative(process.cwd(), file)}`);
        } else {
            const baseline = JSON.parse(fs.readFileSync(file, 'utf-8')) as Scores;
            problems.push(...regressions(scores, baseline).map(problem => `${languageId} ${problem}`));
        }
    }
    printFieldCounts(scoresByLanguage.keys(), fieldFiles);
    printProof(proof);
    const changes = caseChanges(readCaseBaselines(), cases);
    if (changes.length > 0) console.log(`\nPer-case changes against the baseline:\n  ${changes.join('\n  ')}`);
    else console.log('\nNo per-case change against the baseline.');
    if (update) {
        fs.writeFileSync(PROOF_STATUS, JSON.stringify(proof, null, 2) + '\n');
        console.log(`Proof status written to ${path.relative(process.cwd(), PROOF_STATUS)}`);
        writeCaseBaselines(cases);
        console.log(`Per-case judgements written to ${path.relative(process.cwd(), CASE_BASELINES)}`);
        return;
    }
    if (changes.length > 0) problems.push(`per-case judgements out of date (${changes.length} changes above), run npm run test:gate -- --update and commit ${path.relative(process.cwd(), CASE_BASELINES)}`);
    if (!fs.existsSync(PROOF_STATUS)) {
        problems.push(`no proof status, run npm run test:gate -- --update and commit ${path.relative(process.cwd(), PROOF_STATUS)}`);
    } else {
        problems.push(...proofChanges(JSON.parse(fs.readFileSync(PROOF_STATUS, 'utf-8')) as ProofStatus, proof));
    }

    // A language whose ground truth disappeared must not pass silently
    for (const file of fs.existsSync(BASELINES) ? fs.readdirSync(BASELINES).filter(f => f.endsWith('.json')) : []) {
        const languageId = path.basename(file, '.json');
        if (!scoresByLanguage.has(languageId)) problems.push(`${languageId}: baseline exists but no ground truth was measured`);
    }
    if (problems.length > 0) {
        console.error(`\nCheck quality dropped below the baseline:\n  ${problems.join('\n  ')}`);
        process.exit(1);
    }
    if (save) writeMeasured(path.resolve(save), measured);
    console.log('\nNo criterion below the baseline.');
}

function readCaseBaselines(): CaseJudgements {
    if (!fs.existsSync(CASE_BASELINES)) return {};
    const cases: CaseJudgements = {};
    for (const file of fs.readdirSync(CASE_BASELINES).filter(f => f.endsWith('.json'))) {
        cases[path.basename(file, '.json')] = JSON.parse(fs.readFileSync(path.join(CASE_BASELINES, file), 'utf-8')) as CaseJudgements[string];
    }
    return cases;
}

// One line per case, so a diff of the file reads case by case
function writeCaseBaselines(cases: CaseJudgements): void {
    fs.rmSync(CASE_BASELINES, { recursive: true, force: true });
    fs.mkdirSync(CASE_BASELINES, { recursive: true });
    for (const [languageId, byFile] of Object.entries(cases)) {
        const lines = Object.keys(byFile).sort().map(file => `  ${JSON.stringify(file)}: ${JSON.stringify(byFile[file])}`);
        fs.writeFileSync(path.join(CASE_BASELINES, `${languageId}.json`), `{\n${lines.join(',\n')}\n}\n`);
    }
}

function printFieldCounts(languages: Iterable<string>, fieldFiles: Map<string, number>): void {
    console.log(`\nField set size per language (minimum ${MIN_FIELD_FILES} for Proven rules)`);
    for (const languageId of [...languages].sort()) {
        const count = fieldFiles.get(languageId) ?? 0;
        console.log(`  ${languageId.padEnd(16)} ${String(count).padStart(4)} / ${MIN_FIELD_FILES}${count >= MIN_FIELD_FILES ? '' : '  below minimum'}`);
    }
}

function printProof(proof: ProofStatus): void {
    console.log(`\nProof status (lower bound at ${proof.confidence * 100} %, Proven from ${proof.threshold})\nlanguage         rule                                 correct wrong  bound`);
    for (const [ruleId, languages] of Object.entries(proof.rules)) {
        for (const [languageId, p] of Object.entries(languages)) {
            console.log(`${languageId.padEnd(16)} ${ruleId.padEnd(36)} ${String(p.correct).padStart(7)} ${String(p.wrong).padStart(5)}  ${p.lowerBound.toFixed(3)}${p.proven ? '  Proven' : ''}`);
        }
    }
}

main().catch(error => {
    console.error(error);
    process.exit(1);
});
