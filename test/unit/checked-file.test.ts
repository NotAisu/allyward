import * as assert from 'assert';
import { analyse } from '../../src/core/analysis';
import { checkedFile } from '../../src/core/checked-file';
import { positionsOf } from '../../src/core/offsets';

describe('Checked file', () => {
    it('maps offsets to the lines VS Code counts', () => {
        const at = positionsOf('a\r\nbc\nd\re f');

        assert.deepStrictEqual([0, 3, 4, 6, 8, 10].map(at), [
            { line: 0, character: 0 },
            { line: 1, character: 0 },
            { line: 1, character: 1 },
            { line: 2, character: 0 },
            { line: 3, character: 0 },
            { line: 3, character: 2 }
        ]);
    });

    it('never breaks a line at U+2028 or U+2029, as VS Code does not (#202)', async () => {
        const text = '<p>a b c</p>\n<img src="chart.png">\n';

        const output = await checkedFile('a.html', 'html', text, async document => ({ status: 'done', result: await analyse(document) }));

        const image = output?.findings.find(f => f.criteria.includes('1.1.1'));
        assert.ok(image, JSON.stringify(output));
        assert.deepStrictEqual(image.range.start, { line: 2, column: 1, offset: text.indexOf('<img') });
    });

    it('reports a paused Check as a failed file, never as one without Findings', async () => {
        const output = await checkedFile('a.html', 'html', '<p>a</p>', () => Promise.resolve({ status: 'paused', reason: 'Parse error' }));

        assert.deepStrictEqual(output, { file: 'a.html', languageId: 'html', status: 'failed', error: 'Parse error', findings: [], needsReview: [], ignored: 0 });
    });
});
