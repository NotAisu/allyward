import * as vscode from 'vscode';
import { positionsOf } from './core/offsets';

/** Editor positions of offsets in `text`, for a Check result whose text is not, or no longer, an open document's. */
export function positionAtIn(text: string): (offset: number) => vscode.Position {
    const position = positionsOf(text);
    return offset => {
        const { line, character } = position(offset);
        return new vscode.Position(line, character);
    };
}
