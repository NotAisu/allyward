import { buildTheme, isStylesheet, MAX_STYLESHEET_BYTES, MAX_STYLESHEETS, type Theme } from './theme';

// The project's inputs to the Check as the command line and the editor both read them (#203), so the two cannot
// drift apart (ADR 0006): which stylesheets make the Theme, where the baseline sits and which settings apply. Every
// file is data, never executed (ADR 0002)

/** The files of one project: the command line reads them from disk and Git, the editor from its workspace folder. */
export interface ProjectFiles {
    /** Project-relative paths with forward slashes, without the files `.gitignore` ignores. */
    list(): Promise<string[]>;
    /** The text of a regular file of at most `maxBytes`; undefined for a symlink, a larger file or one that cannot be read. */
    read(file: string, maxBytes: number): Promise<string | undefined>;
}

/** The baseline files at the repository root (#79), in the order they are read: the old name only when the new one is absent (#155). */
export const BASELINE_FILES = ['.allyward-baseline.json', '.allyproof-baseline.json'];

/** The settings of the Check, in `.vscode/settings.json` and the editor's settings alike. */
export const CHECK_SETTINGS = { rules: 'allyward.rules', components: 'allyward.components', polymorphicPropName: 'allyward.polymorphicPropName' } as const;

// Installed dependencies and dot folders hold no stylesheet of the project's own
const OUTSIDE_THEME = /(^|\/)(node_modules|\.[^/]*)\//;

/**
 * The Theme of the project's stylesheets (#38), none without any: the first `MAX_STYLESHEETS` by path outside
 * node_modules and dot folders, each a regular file of at most `MAX_STYLESHEET_BYTES`.
 */
export async function projectTheme(project: ProjectFiles): Promise<Theme | undefined> {
    const files = (await project.list()).filter(file => isStylesheet(file) && !OUTSIDE_THEME.test(file)).sort().slice(0, MAX_STYLESHEETS);
    const sheets: { file: string; text: string }[] = [];
    for (const file of files) {
        const text = await project.read(file, MAX_STYLESHEET_BYTES);
        if (text !== undefined) sheets.push({ file, text });
    }
    return sheets.length > 0 ? buildTheme(sheets) : undefined;
}
