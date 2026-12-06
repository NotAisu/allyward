/** Character offset of each line start, so ESLint's 1-based line/column positions map to text offsets. */
export function lineOffsets(text: string): number[] {
    // The line breaks ESLint counts, so its line numbers index this array
    return [0, ...[...text.matchAll(/\r\n|[\r\n\u2028\u2029]/g)].map(m => m.index + m[0].length)];
}

/**
 * The 0-based line and character of each offset into `text`, as the editor counts lines: only `\r\n`, `\r` and `\n`
 * break one. ESLint also breaks on U+2028 and U+2029 (`lineOffsets` maps its positions); VS Code does not.
 */
export function positionsOf(text: string): (offset: number) => { line: number; character: number } {
    const starts = [0, ...[...text.matchAll(/\r\n|\r|\n/g)].map(m => m.index + m[0].length)];
    return offset => {
        let low = 0;
        let high = starts.length - 1;
        while (low < high) {
            const middle = (low + high + 1) >> 1;
            if (starts[middle] <= offset) low = middle;
            else high = middle - 1;
        }
        return { line: low, character: offset - starts[low] };
    };
}
