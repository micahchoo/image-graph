import {describe, expect, it, vi} from 'vitest';
vi.mock('obsidian', async () => import('./small-yaml'));
import {GraphStore} from '../src/store';
import {stableId} from '../src/catalog';
import {Vault, appOn} from './fake-vault';

const A = stableId('A.png'), B = stableId('B.png'), C = stableId('C.png'), NOTE = '_Image Graph/Notes/A.md';
const started = async (vault: Vault, changed = () => {}) => { const store = new GraphStore(appOn(vault), changed); await store.load(); return store; };
const notes = (vault: Vault) => [...vault.files.keys()].filter(path => path.endsWith('.md')).sort();
const line = (id: string, a: string, b: string) => ({id, source: {imageId: a}, target: {imageId: b}, direction: 'none' as const, properties: {relation: 'near'}});

describe('a note that another program renamed', () => {
 /** A and B are connected, and the note of A has words in it. Then its file has another name, and no event said that it is a rename. */
 const moved = async (to = 'My words on A.md') => {
  const vault = new Vault(); for (const name of ['A.png', 'B.png', 'C.png']) vault.put(name);
  const store = await started(vault); await store.upsertEdge(line('edge-1', A, B)); await store.writeMetadata(A, {artist: 'Turner'}); await store.flush();
  const text = vault.files.get(NOTE)!.text; vault.files.delete(NOTE); vault.put(to, text); return {vault, store, to};
 };
 it('is still the note of its image, with its words, and no second one is made', async () => {
  const {vault, store} = await moved();
  await store.followMovedNotes(); expect(store.noteFront(A)).toMatchObject({state: 'read', front: {artist: 'Turner'}});
  await store.upsertEdge(line('edge-2', A, C)); await store.flush();
  expect(notes(vault)).toEqual(['My words on A.md', '_Image Graph/Notes/B.md', '_Image Graph/Notes/C.md']);
  // The other notes lead to it under its new name, once.
  expect(vault.files.get('_Image Graph/Notes/B.md')!.text.match(/near/g)).toHaveLength(1); expect(vault.files.get('_Image Graph/Notes/B.md')!.text).toContain('My words on A');
 });
 it('is found by a change, also when nothing said that it moved', async () => {
  const {vault, store} = await moved(); await store.upsertEdge(line('edge-2', A, C)); await store.flush(); expect(notes(vault)).toHaveLength(3);
 });
 it('is found by the next start, which writes nothing for it', async () => {
  const {vault} = await moved(), before = [...vault.files].map(([path, file]) => [path, file.text]); vault.writes = [];
  const store = await started(vault); await store.syncCompanionLinks(); expect(store.noteFront(A)).toMatchObject({state: 'read', front: {artist: 'Turner'}});
  expect(vault.writes).toEqual([]); expect([...vault.files].map(([path, file]) => [path, file.text])).toEqual(before);
 });
 it('is in no record before a change of its image, so that a later start writes nothing for it either', async () => {
  const {vault, store} = await moved(); await store.followMovedNotes(); vault.put('D.png'); await store.refreshCatalog(); await store.applyPixelSizes(new Map([['A.png', {width: 1600, height: 400}]])); await store.flush();
  const before = vault.files.get('_Image Graph/Notes/B.md')!.text, next = await started(vault); await next.syncCompanionLinks(); await next.flush();
  expect(vault.files.get('_Image Graph/Notes/B.md')!.text).toBe(before); expect(next.noteFront(A)).toMatchObject({state: 'read', front: {artist: 'Turner'}});
 });
 it('is not completed by a start, also when it is an older copy without the last connection', async () => {
  const {vault, to} = await moved(); vault.files.get(to)!.text = vault.files.get(to)!.text.replace(/connections:\n(?: +- .*\n)+/, ''); vault.writes = [];
  const store = await started(vault); await store.syncCompanionLinks(); await store.flush(); expect(vault.writes).toEqual([]);
  await store.upsertEdge(line('edge-2', A, C)); await store.flush(); expect(vault.files.get(to)!.text.match(/near/g)).toHaveLength(2);
 });
 it('is not guessed: not from two notes, not from one about another image, and not while the first one is there', async () => {
  const two = await moved(); two.vault.put('Copy.md', two.vault.files.get(two.to)!.text); expect((await started(two.vault)).noteFront(A).state).toBe('gone');
  const other = await moved(); other.vault.files.get(other.to)!.text = other.vault.files.get(other.to)!.text.replace('[[A.png]]', '[[C.png]]'); expect((await started(other.vault)).noteFront(A).state).toBe('gone');
  const copy = await moved(); copy.vault.put(NOTE, `---\nimage: "[[A.png]]"\nimage_graph_id: "${A}"\nartist: "Monet"\n---\n`); await copy.store.followMovedNotes(); expect(copy.store.noteFront(A)).toMatchObject({front: {artist: 'Monet'}});
 });
});

describe('the links to a note that another program renamed', () => {
 const noteOf = (name: string) => `_Image Graph/Notes/${name}.md`, text = (vault: Vault, path: string) => vault.files.get(path)?.text ?? '';
 const links = (vault: Vault, path: string) => [...text(vault, path).matchAll(/"\[\[(.+?)\|(.+?)\]\]"/g)].map(([, to, words]) => `${to} ${words}`);
 const idIn = (vault: Vault, path: string) => text(vault, path).match(/image_graph_id: "?([\w-]+)/)?.[1];
 const places = (vault: Vault) => Object.fromEntries([...vault.files].filter(([path]) => path.startsWith('_Image Graph/Data/images')).flatMap(([, file]) => [...file.text.matchAll(/"id": ?"([^"]+)"[^}]*?"metadataPath": ?"([^"]+)"/g)].map(([, id, path]) => [id, path])));
 /** A is connected with B and C. Each note has words of its own in it. */
 const world = async (more: string[] = []) => {
  const vault = new Vault(); for (const name of ['A.png', 'B.png', 'C.png', ...more]) vault.put(name);
  const store = await started(vault); await store.upsertEdge(line('edge-1', A, B)); await store.upsertEdge(line('edge-2', A, C));
  for (const [id, artist] of [[A, 'Turner'], [B, 'Monet'], [C, 'Klee']]) await store.writeMetadata(id, {artist}); await store.flush(); return {vault, store};
 };
 const rename = (vault: Vault, from: string, to: string) => { const was = text(vault, from); vault.files.delete(from); vault.put(to, was); };
 const right = (vault: Vault, place: string) => { expect(links(vault, noteOf('B'))).toEqual([`${place} near · A`]); expect(links(vault, noteOf('C'))).toEqual([`${place} near · A`]); expect(places(vault)[A]).toBe(`${place}.md`); };

 it('follow it after a property that Describe writes', async () => {
  const {vault, store} = await world(); rename(vault, NOTE, 'Mine.md'); await store.followMovedNotes();
  expect((await store.changeProperty('describe', [{id: A, key: 'mood', after: 'calm'}])).done).toEqual([A]); await store.flush(); right(vault, 'Mine');
  // One that nobody announced is found by the change itself.
  const quiet = await world(); rename(quiet.vault, NOTE, 'Mine.md'); expect((await quiet.store.changeProperty('describe', [{id: A, key: 'mood', after: 'calm'}])).done).toEqual([A]); right(quiet.vault, 'Mine');
 });
 it('follow it after an undo of a property and of a connection', async () => {
  const {vault, store} = await world(); await store.changeProperty('describe', [{id: A, key: 'mood', after: 'calm'}]); rename(vault, NOTE, 'Mine.md'); await store.followMovedNotes(); await store.undo(); await store.flush(); right(vault, 'Mine'); expect(text(vault, 'Mine.md')).not.toContain('mood');
  const two = await world(['D.png']), D = stableId('D.png'); await two.store.upsertEdge({...line('edge-u', A, D), properties: {relation: 'undone'}}); rename(two.vault, NOTE, 'Mine.md'); await two.store.followMovedNotes(); await two.store.undo(); await two.store.flush();
  right(two.vault, 'Mine'); expect([...two.vault.files].filter(([path, file]) => path.endsWith('.md') && file.text.includes('undone'))).toEqual([]);
 });
 it('follow it when Obsidian renames it once more', async () => {
  const {vault, store} = await world(); rename(vault, NOTE, 'One.md'); await store.followMovedNotes(); vault.rename('One.md', 'Two.md'); await store.renamePath('One.md', 'Two.md'); await store.flush(); right(vault, 'Two');
 });
 it('are never there twice, wherever the app was ended while they were led to it', async () => {
  const {vault, store} = await world(); rename(vault, NOTE, 'Mine.md'); await store.followMovedNotes(); const stages: Array<Map<string, string>> = [];
  const copy = () => { stages.push(new Map([...vault.files].map(([path, file]) => [path, file.text]))); }, process = vault.process.bind(vault), create = vault.create.bind(vault);
  vault.process = async (file, change) => { copy(); await process(file, change); }; vault.create = async (path, words) => { copy(); return create(path, words); };
  await store.writeMetadata(A, {artist: 'Turner', mood: 'calm'}); await store.flush(); copy(); expect(stages.length).toBeGreaterThan(3); right(vault, 'Mine');
  for (const stage of stages) {
   const again = new Vault(); for (const [path, words] of stage) again.put(path, words);
   const next = await started(again); await next.syncCompanionLinks(); for (const name of ['B', 'C']) expect(links(again, noteOf(name))).toHaveLength(1);
   await next.writeMetadata(A, {artist: 'Turner', mood: 'wild'}); await next.flush(); right(again, 'Mine');
  }
 });
 it('lead to a note that Obsidian renames, also when no record knows its place yet', async () => {
  for (const image of ['image: "[[A.png]]"\n', '']) {
   const vault = new Vault(); for (const name of ['A.png', 'B.png']) vault.put(name); vault.put(NOTE, `---\n${image}image_graph_id: ${A}\n---\nWords\n`);
   const store = await started(vault); vault.rename(NOTE, 'Mine.md'); await store.renamePath(NOTE, 'Mine.md'); await store.upsertEdge(line('edge-1', A, B)); await store.flush();
   expect(notes(vault)).toEqual(['Mine.md', noteOf('B')]); expect(links(vault, noteOf('B'))).toEqual(['Mine near · A']);
  }
 });
 it('and the connections of a deleted picture stay its own when another picture takes its name', async () => {
  const {vault, store} = await world(['D.png']), D = stableId('D.png'); await store.upsertEdge(line('edge-own', D, C)); vault.files.delete('B.png');
  // The rename can come before the graph has read that the picture is gone, and after it.
  for (const late of [true, false]) {
   if (!late) { vault.rename('B.png', 'D.png'); await store.renamePath('B.png', 'D.png'); await store.refreshCatalog(); }
   vault.rename('D.png', 'B.png'); await store.renamePath('D.png', 'B.png'); await store.refreshCatalog(); await store.flush();
   for (const now of [store, await started(vault)]) {
    const {images, edges} = now.getSnapshot(); expect(images.filter(image => image.path === 'B.png').map(image => [image.id, !!image.missing])).toEqual([[D, false], [B, true]]); expect(edges.find(edge => edge.id === 'edge-1')!.target.imageId).toBe(B);
   }
  }
 });
 it('and a picture that gets its first name back in Obsidian, after another program renamed it, has its connections again', async () => {
  for (const read of [true, false]) {
   const {vault, store} = await world(); vault.rename('B.png', 'D.png'); await store.refreshCatalog(); expect(store.getSnapshot().images).toHaveLength(4);
   vault.rename('D.png', 'B.png'); if (read) await store.refreshCatalog(); await store.renamePath('D.png', 'B.png'); await store.refreshCatalog(); await store.flush();
   for (const now of [store, await started(vault)]) expect(now.getSnapshot().images.filter(image => image.path === 'B.png').map(image => [image.id, !!image.missing])).toEqual([[B, false]]);
  }
 });
 it('follow it when the image was renamed with it', async () => {
  const {vault, store} = await world(), was = text(vault, NOTE); vault.files.delete(NOTE); vault.files.delete('A.png'); vault.put('New.png'); vault.put('Mine.md', was.replace('[[A.png]]', '[[New.png]]')); await store.refreshCatalog(); await store.followMovedNotes();
  expect((await store.changeProperty('describe', [{id: A, key: 'mood', after: 'calm'}])).done).toEqual([A]); await store.flush();
  for (const name of ['B', 'C']) expect(links(vault, noteOf(name))).toEqual(['Mine near · New']); expect(places(vault)[A]).toBe('Mine.md');
 });
 it('follow two notes that took the names of each other', async () => {
  const {vault, store} = await world(), a = text(vault, noteOf('A')), b = text(vault, noteOf('B')); vault.put(noteOf('A'), b); vault.put(noteOf('B'), a); await store.followMovedNotes();
  expect(store.noteFront(A)).toMatchObject({front: {artist: 'Turner'}}); expect(store.noteFront(B)).toMatchObject({front: {artist: 'Monet'}});
  await store.changeProperty('describe', [{id: A, key: 'mood', after: 'calm'}]); await store.flush(); expect(text(vault, noteOf('B'))).toContain('calm');
  expect(links(vault, noteOf('C'))).toEqual(['_Image Graph/Notes/B near · A']); expect(links(vault, noteOf('A'))).toEqual(['_Image Graph/Notes/B near · A']);
  await store.changeProperty('describe', [{id: B, key: 'mood', after: 'wild'}]); await store.flush(); expect(links(vault, noteOf('B')).sort()).toEqual(['_Image Graph/Notes/A near · B', '_Image Graph/Notes/C near · C']);
 });
 it('follow a note that took the name of another, whose own note is gone, and write nothing of one image in the note of the other', async () => {
  const {vault, store} = await world(); vault.files.delete(noteOf('B')); rename(vault, NOTE, noteOf('B')); await store.followMovedNotes();
  expect(store.noteFront(A)).toMatchObject({front: {artist: 'Turner'}}); expect(store.noteFront(B).state).toBe('gone'); expect(await store.readMetadata(B)).toEqual({});
  expect((await store.changeProperty('describe', [{id: B, key: 'mood', after: 'wild'}])).cannot).toEqual([B]); expect(text(vault, noteOf('B'))).not.toContain('wild');
  // A change that needs a note for B makes one under a free name, and the links to it follow.
  await store.writeMetadata(B, {mood: 'new'}); await store.flush(); const own = [...vault.files.keys()].filter(path => idIn(vault, path) === B); expect(own).toHaveLength(1); expect(text(vault, own[0])).toContain('new'); expect(own[0]).not.toBe(noteOf('B'));
  expect(links(vault, noteOf('B')).sort()).toEqual([`${own[0].slice(0, -3)} near · B`, '_Image Graph/Notes/C near · C'].sort()); expect(places(vault)[B]).toBe(own[0]); expect([...vault.files.keys()].filter(path => idIn(vault, path) === A)).toEqual([noteOf('B')]);
 });
 it('follow it when a note about something else has its old name, and leave that one alone', async () => {
  const {vault, store} = await world(); rename(vault, NOTE, 'Mine.md'); vault.put(NOTE, 'A diary.\n'); await store.followMovedNotes(); expect(store.noteFront(A)).toMatchObject({front: {artist: 'Turner'}});
  await store.changeProperty('describe', [{id: A, key: 'mood', after: 'calm'}]); await store.flush(); right(vault, 'Mine'); expect(text(vault, NOTE)).toBe('A diary.\n');
 });
 it('do not lead to an image with the same first name, whose new note could take the old place', async () => {
  const {vault, store} = await world(['A.webp']), W = stableId('A.webp'); rename(vault, NOTE, 'Mine.md'); await store.followMovedNotes(); await store.writeMetadata(W, {mood: 'other'}); await store.flush(); expect(vault.files.has(NOTE)).toBe(false);
  await store.changeProperty('describe', [{id: A, key: 'mood', after: 'calm'}]); right(vault, 'Mine');
 });
 it('stay with the first note while its properties cannot be read, also when a copy can be', async () => {
  const {vault, store} = await world(), was = text(vault, NOTE); vault.put('Copy.md', was); vault.files.get(NOTE)!.text = was.replace('artist: ', 'half a line\nartist: ');
  await store.followMovedNotes(); expect(store.notePlace(A)).toBe(NOTE);
 });
});

describe('a press while the store works', () => {
 it('does not wait until every note has its links', async () => {
  const vault = new Vault(), ids = Array.from({length: 400}, (_, n) => `p${String(n).padStart(3, '0')}.png`); for (const name of ids) vault.put(name);
  const first = await started(vault); for (let n = 0; n < 400; n += 2) await first.upsertEdge(line(`edge-${n}`, stableId(ids[n]), stableId(ids[n + 1])));
  for (const path of notes(vault)) vault.files.get(path)!.text = vault.files.get(path)!.text.replace(/connections:\n(?: +- .*\n)+/, '');
  const store = await started(vault); vault.writes = []; const all = store.syncCompanionLinks();
  await store.changeProperty('write', [{id: stableId(ids[0]), key: 'artist', after: 'Turner'}]); const waited = vault.writes.length;
  await all; expect(vault.writes.length).toBeGreaterThan(400); expect(waited).toBeLessThan(120);
  expect(notes(vault).every(path => vault.files.get(path)!.text.includes('near'))).toBe(true);
 });
 it('waits for one reading of the picture sizes, not for each', async () => {
  const vault = new Vault(); for (let n = 0; n < 30; n++) vault.put(`p${n}.png`); let told = 0; const store = await started(vault, () => { told++; }); told = 0;
  await Promise.all(Array.from({length: 30}, (_, n) => store.applyPixelSizes(new Map([[`p${n}.png`, {width: 1600, height: 400}]]))));
  expect(store.getSnapshot().images.every(image => image.width > 400)).toBe(true); expect(told).toBeLessThanOrEqual(2);
 });
 it('gives no way to work that nobody asked for: the sizes wait for the notes, and are then laid out once', async () => {
  const vault = new Vault(), ids = Array.from({length: 60}, (_, n) => `p${String(n).padStart(2, '0')}.png`); for (const name of ids) vault.put(name);
  const first = await started(vault); for (let n = 0; n < 60; n += 2) await first.upsertEdge(line(`edge-${n}`, stableId(ids[n]), stableId(ids[n + 1])));
  for (const path of notes(vault)) vault.files.get(path)!.text = vault.files.get(path)!.text.replace(/connections:\n(?: +- .*\n)+/, '');
  let told = 0; const store = await started(vault, () => { told++; }); told = 0; let over = false; const write = vault.process.bind(vault); vault.process = async (file, change) => { await new Promise(done => setTimeout(done, 1)); return write(file, change); }; const all = store.syncCompanionLinks().then(() => { over = true; }), sizes: Promise<void>[] = [];
  for (let n = 0; n < 60 && !over; n++) { sizes.push(store.applyPixelSizes(new Map([[ids[n], {width: 1600, height: 400}]]))); await new Promise(done => setTimeout(done, 0)); }
  await all; await Promise.all(sizes); expect(sizes.length).toBeGreaterThan(1); expect(told).toBeLessThanOrEqual(2);
 });
 it('on Undo for a change that has a later one after it says which one', async () => {
  const vault = new Vault(); for (const name of ['A.png', 'B.png']) vault.put(name); const store = await started(vault);
  await store.changeProperty('write “artist”', [{id: A, key: 'artist', after: 'Turner'}]); const id = store.nextStep('undo')!.id; await store.changeProperty('write “year”', [{id: B, key: 'year', after: 3}]);
  await expect(store.undo(id)).rejects.toThrow('Not undone: write “artist” (A). A later change comes first: write “year” (B), so nothing was changed.');
  await store.undo(); await store.undo(id); expect(vault.files.get(NOTE)!.text).not.toContain('Turner');
 });
});
