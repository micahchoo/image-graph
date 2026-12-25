import {beforeEach, describe, expect, it, vi} from 'vitest';
const said: string[] = [];
vi.mock('../src/say', () => ({say: (text: string) => { said.push(text); }}));
import {openNote} from '../src/open-note';
import type {App} from 'obsidian';

const app = (paths: string[]) => { const opened: string[] = []; return {opened, app: {
 vault: {getFileByPath: (path: string) => paths.includes(path) ? {path} : null},
 metadataCache: {getFirstLinkpathDest: (link: string) => { const path = paths.find(path => path === link || path === `${link}.md`); return path ? {path} : null; }},
 workspace: {openLinkText: async (link: string) => { opened.push(link); }, getLeaf: () => ({openFile: async ({path}: {path: string}) => { opened.push(path); }})},
} as unknown as App}; };

describe('a button that opens a note', () => {
 beforeEach(() => { said.length = 0; });
 it('opens a path, a link and a place in a note', async () => {
  const {app: here, opened} = app(['N/Src.md', 'B.canvas', 'N/a # b.md']); for (const link of ['N/Src', 'N/Src.md', 'B.canvas', 'N/Src#Noon', 'N/a # b.md']) expect(await openNote(here, link)).toBe(true);
  expect(opened).toEqual(['N/Src', 'N/Src.md', 'B.canvas', 'N/Src#Noon', 'N/a # b.md']); expect(said).toEqual([]);
 });
 it('never asks Obsidian for one that is gone, because Obsidian makes it, and says so', async () => {
  const {app: here, opened} = app([]); expect(await openNote(here, 'N/Src')).toBe(false); expect(await openNote(here, 'Boards/Trip.canvas')).toBe(false); expect(opened).toEqual([]);
  expect(said).toEqual(['There is no note “N/Src” in the vault any more. It was renamed or deleted.', 'There is no Canvas “Boards/Trip” in the vault any more. It was renamed or deleted.']);
 });
});
