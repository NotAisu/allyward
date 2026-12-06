// The languages and files the Check analyses: one list for the editor, the command line and the commit check (#203)

/** The language ids the Check analyses; `angular` comes from an Angular template's file name, never from the editor. */
export const CHECK_LANGUAGES = ['html', 'javascriptreact', 'typescriptreact', 'vue', 'svelte', 'astro', 'angular', 'typescript'] as const;

/** The editor's language ids of the files the Check analyses; TypeScript files hold inline Angular templates. */
export const EDITOR_LANGUAGES: string[] = CHECK_LANGUAGES.filter(id => id !== 'angular');

// The VS Code language id of a file the Check analyses, by its extension, since files that are not open have none
const LANGUAGE_OF_EXTENSION: Record<string, string> = {
    html: 'html',
    htm: 'html',
    vue: 'vue',
    svelte: 'svelte',
    jsx: 'javascriptreact',
    tsx: 'typescriptreact',
    astro: 'astro',
    ts: 'typescript'
};

/** The extensions of the files the Check analyses, without the dot. */
export const CHECKED_EXTENSIONS = Object.keys(LANGUAGE_OF_EXTENSION);

/** The glob of every file the workspace Check may analyse. */
export const WORKSPACE_GLOB = `**/*.{${CHECKED_EXTENSIONS.join(',')}}`;

/** The VS Code language id of the file at `path`, or undefined for a file the Check never analyses. */
export function workspaceLanguageId(path: string): string | undefined {
    const extension = /\.([^./]+)$/.exec(path)?.[1].toLowerCase();
    return extension === undefined ? undefined : LANGUAGE_OF_EXTENSION[extension];
}
