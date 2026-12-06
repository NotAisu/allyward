import * as assert from 'assert';
import type { Finding, Layer } from '../../src/core/analysis';
import { FileFindings, findingsBadge, FindingsStore, findingsTree, statusSummary, TreeNode } from '../../src/findings-view';

function finding(criterion: string, message: string, layer: Layer = 'check'): Finding {
    return {
        range: { start: 0, end: 1 },
        criteria: [criterion],
        ruleId: 'rule',
        layer,
        severity: layer === 'check' ? 'warning' : 'information',
        message,
        explanation: '',
        helpUrl: 'https://example.org'
    };
}

const file = (overrides: Partial<FileFindings> = {}): FileFindings => ({
    uri: 'file:///app/page.html',
    name: 'page.html',
    findings: [],
    needsReview: [],
    ...overrides
});

const ALL = new Set(['check', 'ai-review', 'needs-review'] as const);

// Label tree as nested arrays: [label, children?]
function labels(nodes: TreeNode[]): unknown[] {
    return nodes.map(node => node.children ? [node.label, labels(node.children)] : node.label);
}

describe('Findings tree', () => {
    it('groups Findings by file and WCAG criterion, in criterion order', () => {
        const tree = findingsTree([file({
            findings: [
                { finding: finding('4.1.2', 'Button has no name'), line: 9 },
                { finding: finding('1.1.1', 'Image has no alt'), line: 3 },
                { finding: finding('1.1.1', 'Alt text is vague', 'ai-review'), line: 5 }
            ]
        })], ALL);

        assert.deepStrictEqual(labels(tree), [
            ['page.html', [
                ['1.1.1 Non-text Content', ['Image has no alt', 'Alt text is vague']],
                ['4.1.2 Name, Role, Value', ['Button has no name']]
            ]]
        ]);
    });

    it('lists Needs Review last and collapsed, one entry per criterion with its reason', () => {
        const tree = findingsTree([file({
            findings: [{ finding: finding('1.1.1', 'Image has no alt'), line: 3 }],
            needsReview: [{ criterion: '1.4.3', reason: 'Text contrast depends on rendered colors.' }]
        })], ALL);

        const children = tree[0].children!;
        const needsReview = children[children.length - 1];
        assert.strictEqual(needsReview.kind, 'needs-review');
        assert.strictEqual(needsReview.collapsed, true);
        assert.deepStrictEqual(labels([needsReview]), [['Needs Review', ['1.4.3 Contrast (Minimum)']]]);
        assert.strictEqual(needsReview.children![0].description, 'Text contrast depends on rendered colors.');
    });

    it('points a likely failure at its line', () => {
        const reason = 'Likely failure: <button> declares a 16×16 CSS px target, below 24×24.';
        const tree = findingsTree([file({
            needsReview: [
                { criterion: '2.5.8', reason: 'Target size depends on rendered layout.' },
                { criterion: '2.5.8', reason, range: { start: 40, end: 60 }, line: 4 }
            ]
        })], ALL);

        const [, located] = tree[0].children![0].children!;
        assert.deepStrictEqual(located.kind === 'needs-review-entry' && [located.uri, located.line], ['file:///app/page.html', 4]);
        assert.strictEqual(located.description, `Line 4 · ${reason}`);
        assert.match(located.accessibilityLabel, /line 4$/);
    });

    it('counts Needs Review by criterion, not by entry', () => {
        const needsReview = [
            { criterion: '2.5.8', reason: 'Target size depends on rendered layout.' },
            { criterion: '2.5.8', reason: 'Likely failure.', range: { start: 40, end: 60 }, line: 4 }
        ];
        const tree = findingsTree([file({ needsReview })], ALL);

        assert.strictEqual(tree[0].children![0].accessibilityLabel, 'Needs Review, 1 criterion the Check cannot decide');
        assert.match(statusSummary(file({ needsReview })).accessibilityLabel, / 1 criterion Needs Review\.$/);
    });

    it('shows only the layers the filters keep, and hides files left empty', () => {
        const files = [
            file({
                findings: [
                    { finding: finding('1.1.1', 'Image has no alt'), line: 3 },
                    { finding: finding('1.1.1', 'Alt text is vague', 'ai-review'), line: 5 }
                ],
                needsReview: [{ criterion: '1.4.3', reason: 'Contrast.' }]
            }),
            file({ uri: 'file:///app/clean.html', name: 'clean.html', needsReview: [{ criterion: '1.4.3', reason: 'Contrast.' }] })
        ];

        assert.deepStrictEqual(labels(findingsTree(files, new Set(['ai-review']))), [
            ['page.html', [['1.1.1 Non-text Content', ['Alt text is vague']]]]
        ]);
        assert.deepStrictEqual(labels(findingsTree(files, new Set(['check', 'needs-review']))), [
            ['page.html', [['1.1.1 Non-text Content', ['Image has no alt']], ['Needs Review', ['1.4.3 Contrast (Minimum)']]]],
            ['clean.html', [['Needs Review', ['1.4.3 Contrast (Minimum)']]]]
        ]);
    });

    it('shows a paused Check with its reason first, whatever the filters, and keeps the last Findings', () => {
        const tree = findingsTree([file({
            findings: [{ finding: finding('1.1.1', 'Image has no alt'), line: 3 }],
            pausedReason: 'Parse error at 2:5: Unexpected token'
        })], new Set(['needs-review']));

        assert.deepStrictEqual(tree[0].children!.map(node => [node.kind, node.label, node.description]), [
            ['paused', 'Check paused', 'Parse error at 2:5: Unexpected token']
        ]);
        assert.deepStrictEqual(labels(findingsTree([file({
            findings: [{ finding: finding('1.1.1', 'Image has no alt'), line: 3 }],
            pausedReason: 'Timed out'
        })], ALL)), [['page.html', ['Check paused', ['1.1.1 Non-text Content', ['Image has no alt']]]]]);
    });

    it('shows a large file as checked on save, not as a paused Check', () => {
        const tree = findingsTree([file({
            findings: [{ finding: finding('1.1.1', 'Image has no alt'), line: 3 }],
            checkedOnSaveReason: 'The Check took longer than 1000 ms'
        })], ALL);

        assert.deepStrictEqual(tree[0].children![0], {
            kind: 'checked-on-save',
            label: 'Checked on save',
            description: 'The Check took longer than 1000 ms',
            accessibilityLabel: 'Checked on save: The Check took longer than 1000 ms, so this large file is checked when you save. The last Findings stay.'
        });
        assert.strictEqual(tree[0].accessibilityLabel, 'page.html, 1 Finding, checked on save');
    });

    it('describes each Finding by line and layer, and gives every node a screen reader label', () => {
        const tree = findingsTree([file({
            findings: [
                { finding: finding('1.1.1', 'Image has no alt'), line: 3 },
                { finding: finding('1.1.1', 'Alt text is vague', 'ai-review'), line: 5 }
            ],
            needsReview: [{ criterion: '1.4.3', reason: 'Contrast.' }]
        })], ALL);

        const [criterion, needsReview] = tree[0].children!;
        assert.deepStrictEqual(criterion.children!.map(node => node.description), ['Line 3', 'Line 5 · AI']);
        assert.deepStrictEqual(
            [tree[0], criterion, ...criterion.children!, needsReview, ...needsReview.children!].map(node => node.accessibilityLabel),
            [
                'page.html, 2 Findings, 1 Needs Review',
                'WCAG 1.1.1 Non-text Content, 2 Findings',
                'Check Finding: Image has no alt, line 3',
                'AI Review Finding: Alt text is vague, line 5',
                'Needs Review, 1 criterion the Check cannot decide',
                'Needs Review: WCAG 1.4.3 Contrast (Minimum). Contrast.'
            ]
        );
    });
});

describe('Findings status bar summary', () => {
    it('counts the current file\'s Findings by layer and its Needs Review', () => {
        const summary = statusSummary(file({
            findings: [
                { finding: finding('1.1.1', 'Image has no alt'), line: 3 },
                { finding: finding('4.1.2', 'Button has no name'), line: 4 },
                { finding: finding('1.1.1', 'Alt text is vague', 'ai-review'), line: 5 }
            ],
            needsReview: [{ criterion: '1.4.3', reason: 'Contrast.' }, { criterion: '2.5.8', reason: 'Size.' }]
        }));

        assert.deepStrictEqual(summary, {
            text: '$(warning) 3 Findings',
            tooltip: '2 Check, 1 AI Review. 2 criteria Need Review. Click to show the Findings.',
            accessibilityLabel: 'Accessibility: 3 Findings, 2 Check, 1 AI Review. 2 criteria Need Review.'
        });
    });

    it('says when the current file has no Findings', () => {
        assert.deepStrictEqual(statusSummary(file()), {
            text: '$(pass) No Findings',
            tooltip: 'No Findings. Click to show the Findings.',
            accessibilityLabel: 'Accessibility: No Findings.'
        });
    });

    it('shows a paused Check with its reason instead of a count, linking to the log', () => {
        const summary = statusSummary(file({ findings: [{ finding: finding('1.1.1', 'Image has no alt'), line: 3 }], pausedReason: 'Timed out' }));

        assert.deepStrictEqual(summary, {
            text: '$(debug-pause) Check paused',
            tooltip: 'Timed out. The last Findings stay. Click to show the log.',
            accessibilityLabel: 'Accessibility: Check paused: Timed out. The last Findings stay. Activate to show the log.',
            showsLog: true
        });
    });
    it('shows a large file as checked on save with its last Findings, linking to the Findings', () => {
        const summary = statusSummary(file({
            findings: [{ finding: finding('1.1.1', 'Image has no alt'), line: 3 }],
            checkedOnSaveReason: 'The Check took longer than 1000 ms'
        }));

        assert.deepStrictEqual(summary, {
            text: '$(save) Checked on save',
            tooltip: 'The Check took longer than 1000 ms, so this large file is checked when you save. The last Findings stay. Click to show the Findings.',
            accessibilityLabel: 'Accessibility: Checked on save: The Check took longer than 1000 ms, so this large file is checked when you save. The last Findings stay.'
        });
    });

    it('keeps Checked on save visible when a save Check pauses', () => {
        const page = file({
            pausedReason: 'Parse error at 2:5',
            checkedOnSaveReason: 'The Check took longer than the 150 ms typing budget'
        });

        assert.deepStrictEqual(labels(findingsTree([page], ALL)), [['page.html', ['Checked on save', 'Check paused']]]);
        const summary = statusSummary(page);
        assert.strictEqual(summary.text, '$(debug-pause) Check paused · Checked on save');
        assert.strictEqual(summary.showsLog, true);
    });
});

describe('Findings badge', () => {
    it('counts the Findings of every file, but not Needs Review', () => {
        const files = [
            file({ findings: [{ finding: finding('1.1.1', 'Image has no alt'), line: 3 }, { finding: finding('1.1.1', 'Alt text is vague', 'ai-review'), line: 5 }] }),
            file({ uri: 'file:///app/b.html', name: 'b.html', findings: [{ finding: finding('4.1.2', 'Button has no name'), line: 1 }] })
        ];

        assert.deepStrictEqual(findingsBadge(files), { value: 3, tooltip: '3 Findings' });
    });

    it('shows no badge without Findings', () => {
        assert.strictEqual(findingsBadge([file({ needsReview: [{ criterion: '1.4.3', reason: 'Contrast.' }] })]), undefined);
    });
});

describe('FindingsStore', () => {
    const uri = 'file:///app/page.html';

    it('keeps pausedReason when setCheckedOnSave updates or clears the save-only schedule', () => {
        const store = new FindingsStore();
        store.setPaused(uri, 'page.html', 'Parse error at 2:5');

        assert.strictEqual(store.setCheckedOnSave(uri, 'page.html', 'The Check took longer than 1000 ms'), true);
        assert.strictEqual(store.get(uri)?.pausedReason, 'Parse error at 2:5');
        assert.strictEqual(store.get(uri)?.checkedOnSaveReason, 'The Check took longer than 1000 ms');

        assert.strictEqual(store.setCheckedOnSave(uri, 'page.html', undefined), true);
        assert.strictEqual(store.get(uri)?.pausedReason, 'Parse error at 2:5');
        assert.strictEqual(store.get(uri)?.checkedOnSaveReason, undefined);
    });

    it('preserves checkedOnSaveReason and last Findings when clearing pausedReason', () => {
        const store = new FindingsStore();
        const located = [{ finding: finding('1.1.1', 'Image has no alt'), line: 3 }];
        store.setCheck(uri, 'page.html', located, []);
        store.setCheckedOnSave(uri, 'page.html', 'The Check took longer than 10000 ms');
        store.setPaused(uri, 'page.html', 'Parse error at 2:5');

        assert.strictEqual(store.setPaused(uri, 'page.html', undefined), true);
        assert.strictEqual(store.get(uri)?.pausedReason, undefined);
        assert.strictEqual(store.get(uri)?.checkedOnSaveReason, 'The Check took longer than 10000 ms');
        assert.deepStrictEqual(store.get(uri)?.findings, located);
    });

    it('does not create a file entry when clearing an already unset state', () => {
        const store = new FindingsStore();

        assert.strictEqual(store.setPaused(uri, 'page.html', undefined), false);
        assert.strictEqual(store.setCheckedOnSave(uri, 'page.html', undefined), false);
        assert.strictEqual(store.get(uri), undefined);
    });
});
