/*
 * SPDX-License-Identifier: MIT
 * Gandi3 Music Editor Plus project files: saved as Gandi JSON files so they travel with
 * the work file instead of living in a browser-only store.
 */
export const PROJECT_PREFIX = 'GME+·'; // @i18n-ignore

export type ProjectFileLike = {kind: string; name: string};

export const projectFileName = (title: string): string =>
    PROJECT_PREFIX + (title.trim() || '未命名工程'); // @i18n-ignore

export const isProjectFile = (file: ProjectFileLike): boolean =>
    file.kind === 'Json' && file.name.startsWith(PROJECT_PREFIX);

export const projectTitleOf = (file: ProjectFileLike): string =>
    file.name.slice(PROJECT_PREFIX.length) || file.name;
