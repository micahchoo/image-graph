import {describe, expect, it, vi} from 'vitest';
vi.mock('obsidian', async () => import('./small-yaml'));
import {GraphStore} from '../src/store';
import {stableId} from '../src/catalog';
import {Vault, appOn} from './fake-vault';

const start = async (vault: Vault) => { const store = new GraphStore(appOn(vault), () => {}); await store.load(); return store; };
const world = async () => { const vault = new Vault(); for (const name of 'abcd') vault.put(`${name}.png`); return {vault, store: await start(vault)}; };
const [A, B, C, D] = [...'abcd'].map(name => stableId(`${name}.png`)), WORDS = {relation: 'same note', note: '[[Diary/1]]'};
const wish = (a: string, b: string, properties = WORDS) => ({pair: [a, b] as const, properties});
const text = (vault: Vault, name: string) => vault.files.get(`_Image Graph/Notes/${name}.md`)?.text ?? '';

describe('lines for the places that a person accepted', () => {
 it('are one step, with a link in each note', async () => {
  const {vault, store} = await world(); expect(await store.connectPairs([wish(A, B), wish(B, C), wish(A, C)])).toEqual({made: 3, had: 0, gone: 0});
  expect(store.getSnapshot().edges.map(edge => edge.properties)).toEqual([WORDS, WORDS, WORDS]); expect(text(vault, 'a').match(/same note/g)).toHaveLength(2);
  expect((await start(vault)).getSnapshot().edges).toHaveLength(3); expect(store.nextStep('undo')?.label).toBe('make 3 connections');
  await store.undo(); expect(store.getSnapshot().edges).toEqual([]); expect(text(vault, 'a')).not.toContain('same note'); expect(store.nextStep('undo')).toBeNull();
  await store.redo(); expect(store.getSnapshot().edges).toHaveLength(3); expect(text(vault, 'c').match(/same note/g)).toHaveLength(2);
 });
 it('leave a line that is there meanwhile, and an image that is gone', async () => {
  const {vault, store} = await world(); await store.upsertEdge({id: 'mine', source: {imageId: B}, target: {imageId: A}, direction: 'forward', properties: {relation: 'mine'}}); vault.files.delete('d.png'); await store.refreshCatalog();
  expect(await store.connectPairs([wish(A, B), wish(A, C), wish(C, D)])).toEqual({made: 1, had: 1, gone: 1}); expect(store.getSnapshot().edges).toHaveLength(2);
  const before = vault.writes.length; expect(await store.connectPairs([wish(A, B)])).toEqual({made: 0, had: 1, gone: 0}); expect(vault.writes).toHaveLength(before);
 });
 it('are the same records on two devices that accept the same place', async () => {
  const ids = async (a: string, b: string) => { const {store} = await world(); await store.connectPairs([wish(a, b)]); return store.getSnapshot().edges.map(edge => edge.id); }; const one = await ids(A, B); expect(one).toHaveLength(1); expect(await ids(B, A)).toEqual(one);
 });
 it('have an arrow when one image is a part of the other, and stay for the next start', async () => {
  const {vault, store} = await world(); await store.connectPairs([{...wish(A, B, {relation: 'part of', note: ''}), direction: 'reverse'}, wish(A, C)]); expect((await start(vault)).getSnapshot().edges.map(({source, direction}) => [source.imageId, direction]).sort()).toEqual([[A, 'none'], [A, 'reverse']]);
 });
 it('can be made again after they were deleted', async () => { const {store} = await world(); await store.connectPairs([wish(A, B)]); await store.removeEdge(store.getSnapshot().edges[0].id); expect((await store.connectPairs([wish(A, B)])).made).toBe(1); });
 it('are refused whole when a note is away beside a copy', async () => {
  const {vault, store} = await world(); await store.ensureCompanion(A); const path = '_Image Graph/Notes/a.md', was = text(vault, 'a'); vault.put('_Image Graph/Notes/a (conflict).md', was); vault.files.delete(path); await store.followMovedNotes();
  const before = vault.writes.length; await expect(store.connectPairs([wish(B, C), wish(A, B)])).rejects.toThrow('looks like a copy'); expect(store.getSnapshot().edges).toEqual([]); expect(vault.writes).toHaveLength(before);
 });
});

describe('a note that was renamed outside Obsidian, beside a copy of itself', () => {
 it('is found by its name, and gets no second note', async () => {
  const {vault, store} = await world(); await store.connectPairs([wish(A, B)]); const was = text(vault, 'a').replace('---\n', '---\nmood: calm\n');
  vault.files.delete('_Image Graph/Notes/a.md'); vault.put('_Image Graph/Notes/harbour.md', was); vault.put('_Image Graph/Notes/harbour (conflict 2026-12-23).md', was);
  const again = await start(vault); await again.connectPairs([wish(A, C)]); expect(again.notePlace(A)).toBe('_Image Graph/Notes/harbour.md'); expect(text(vault, 'harbour')).toContain('mood: calm'); expect(vault.files.has('_Image Graph/Notes/a.md')).toBe(false);
 });
 it('is not guessed between two names that say nothing', async () => {
  const {vault, store} = await world(); await store.connectPairs([wish(A, B)]); const was = text(vault, 'a'); vault.files.delete('_Image Graph/Notes/a.md'); vault.put('_Image Graph/Notes/harbour.md', was); vault.put('_Image Graph/Notes/mill.md', was);
  expect((await start(vault)).notePlace(A)).toBe('_Image Graph/Notes/a.md');
 });
 it.each([['a blank after the dashes', (was: string) => was.replace('---\n', '--- \n')], ['properties that cannot be read', (was: string) => was.replace('---\n', '---\nmood calm\n')]])('is found with %s, and gets no second note', async (_, spoil) => {
  const {vault, store} = await world(); await store.connectPairs([wish(A, B)]); const was = `${spoil(text(vault, 'a'))}My words.`;
  vault.files.delete('_Image Graph/Notes/a.md'); vault.put('_Image Graph/Notes/harbour.md', was);
  const again = await start(vault); expect(again.notePlace(A)).toBe('_Image Graph/Notes/harbour.md'); await again.connectPairs([wish(A, C)]).catch(() => undefined); await again.followMovedNotes();
  expect(vault.files.has('_Image Graph/Notes/a.md')).toBe(false); expect(text(vault, 'harbour')).toBe(was); expect(again.notePlace(A)).toBe('_Image Graph/Notes/harbour.md');
 });
});
