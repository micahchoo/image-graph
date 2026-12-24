import {describe, expect, it, vi} from 'vitest';
vi.mock('obsidian', async () => import('./small-yaml'));
import {GraphStore} from '../src/store';
import {stableId} from '../src/catalog';
import type {PropertyValue} from '../src/types';
import type {Shelf, Step} from '../src/history';
import {Vault, appOn} from './fake-vault';

const A = stableId('A.png'), B = stableId('B.png'), NOTE = '_Image Graph/Notes/A.md';
const started = async (vault: Vault) => { const store = new GraphStore(appOn(vault), () => {}); await store.load(); return store; };
/** The note of A says `own` besides whose note it is, and B has no note. */
async function begin(own: string, eol = '\n') {
 const vault = new Vault(); for (const name of ['A.png', 'B.png']) vault.put(name);
 await (await started(vault)).writeMetadata(A, {x: 1}); const file = vault.files.get(NOTE)!; file.text = `---\nimage: "[[A.png]]"\nimage_graph_id: ${A}\n${own}---\nBody\n`.replace(/\n/g, eol);
 const store = await started(vault), before = file.text; vault.writes = [];
 return {vault, store, file, before, lines: () => file.text.split(eol).slice(3, -3).join('\n') + '\n', change: (from?: PropertyValue, to?: PropertyValue, key = 'artist') => store.changeProperty('write', [{id: A, key, ...(from === undefined ? {} : {before: from}), ...(to === undefined ? {} : {after: to})}])};
}
describe('a value that a person changes', () => {
 it.each<[string, string, PropertyValue | undefined, PropertyValue | undefined, string]>([
  ['its quotes, its spaces and the remark stay', "artist:   'Turner'   # sure?\nyear: 1\n", 'Turner', "O'Keeffe", "artist:   'O''Keeffe'   # sure?\nyear: 1\n"],
  ['a remark behind nothing stays', 'artist:   # ask Anna\nyear: 1\n', null, 'Turner', 'artist:  "Turner" # ask Anna\nyear: 1\n'],
  ['a new item is written as the others are', "artist:\n- 'a' # first\n- 'b'\nyear: 1\n", ['a', 'b'], ['a', 'b', 'c'], "artist:\n- 'a' # first\n- 'b'\n- 'c'\nyear: 1\n"],
  ['an item goes with its own line only', 'artist:\n  - "a"\n  # why b\n  - "b"\n  - "c"\nyear: 1\n', ['a', 'b', 'c'], ['a', 'c'], 'artist:\n  - "a"\n  # why b\n  - "c"\nyear: 1\n'],
  ['a remark between two items stays when the last one goes', 'artist:\n  - "a"\n  # why b\n  - "b"\nyear: 1\n', ['a', 'b'], ['a'], 'artist:\n  - "a"\n  # why b\nyear: 1\n'],
  ['the lines go when the value is taken out', 'year: 1\nartist: Turner\nset: "x"\n', 'Turner', undefined, 'year: 1\nset: "x"\n'],
 ])('%s, and undo gives the same bytes', async (_name, own, from, to, want) => {
  for (const eol of ['\n', '\r\n']) {
   const {store, file, before, change, lines} = await begin(own, eol); expect(await change(from, to)).toEqual({done: [A], moved: [], cannot: []}); expect(lines()).toBe(want);
   const after = file.text; await store.undo(); expect(file.text).toBe(before); await store.redo(); expect(file.text).toBe(after);
  }
 });
 it('is left when the note says something else than was seen, also when it says nothing or has the name in other capitals', async () => {
  for (const own of ['artist: Klee\n', 'year: 1\n', 'Artist: Turner\n']) { const {vault, store, change} = await begin(own); expect(await change('Turner', 'Monet')).toEqual({done: [], moved: [A], cannot: []}); expect([vault.writes, store.nextStep('undo')]).toEqual([[], null]); }
  const {change} = await begin('artist: Klee\n'); expect(await change(undefined, 'Monet')).toMatchObject({moved: [A]});
 });
 it('is left when a remark would be lost', async () => { const {vault, change} = await begin('artist: Turner # sure?\n'); expect(await change('Turner', undefined)).toEqual({done: [], moved: [], cannot: [A]}); expect(vault.writes).toEqual([]); });
 it('goes back as a value when a person wrote on its line since then, and their remark stays', async () => {
  const {store, file, change, lines} = await begin("artist: 'Turner'\n"); await change('Turner', 'Monet'); file.text = file.text.replace("'Monet'", "'Monet' # yes"); await store.undo(); expect(lines()).toBe("artist: 'Turner' # yes\n");
 });
 it('goes back where it was, also when the note got other lines', async () => {
  const {store, file, change, lines} = await begin('year: 1\nartist: Turner\nset: "x"\n'); await change('Turner', undefined); file.text = file.text.replace('image:', 'first: 1\nimage:'); await store.undo(); expect(lines()).toContain('year: 1\nartist: Turner\nset: "x"\n');
 });
});
it('finds the note that was made just before the app stopped, also after its image got another name', async () => {
 const vault = new Vault(); for (const name of ['A.png', 'B.png']) vault.put(name); vault.put('_Image Graph/Notes/B.md', `---\nimage: "[[B.png]]"\nimage_graph_id: "${B}"\nartist: "Turner"\n---\n`);
 const store = await started(vault); vault.rename('B.png', 'C.png'); await store.renamePath('B.png', 'C.png');
 expect(store.noteFront(B)).toMatchObject({state: 'read', front: {artist: 'Turner'}}); await store.changeProperty('write', [{id: B, key: 'year', after: 3}]); expect([...vault.files.keys()].filter(path => path.endsWith('.md'))).toHaveLength(1);
});

describe('the history on this device', () => {
 const shelf = () => { const rows = new Map<number, Step>(); let open: () => void = () => {}; const gate = new Promise<void>(done => { open = done; });
  return {rows, open: () => open(), slow: {read: async () => [...rows.values()].map(row => ({...row})), add: async (step: Step) => { const row = {...step}; await gate; rows.set(step.id, row); }, mark: async ({id, state, moved, when}: Step) => { const mark = {state, moved, when}; await gate; rows.set(id, {...rows.get(id)!, ...mark}); }, cut: async (step: Step) => { const row = {...step}; await gate; rows.set(step.id, row); }, drop: async () => { await gate; }, close: () => {}} satisfies Shelf}; };
 const make = async () => { const vault = new Vault(); for (const name of ['A.png', 'B.png']) vault.put(name); const device = shelf(), store = new GraphStore(appOn(vault), () => {}, device.slow); await store.load(); return {vault, device, store}; };
 it('does not hold up the next note when it is slow', async () => {
  const {vault, device, store} = await make(), text = (name: string) => vault.files.get(`_Image Graph/Notes/${name}.md`)?.text ?? '';
  const both = Promise.all([store.changeProperty('write', [{id: A, key: 'artist', after: 'One'}]), store.changeProperty('write', [{id: B, key: 'artist', after: 'Two'}])]);
  await vi.waitFor(() => expect([text('A'), text('B')]).toEqual([expect.stringContaining('One'), expect.stringContaining('Two')]), 500); device.open(); await both; await store.flush();
  await store.undo(); expect([text('A').includes('One'), text('B').includes('Two')]).toEqual([true, false]);
 });
 it('keeps a step that changed a value in words that 0.7.0 refuses whole, and one that only added in words that it knows', async () => {
  const {device, store} = await make(); device.open(); await store.changeProperty('write', [{id: A, key: 'artist', after: 'One'}]); await store.changeProperty('write', [{id: A, key: 'artist', before: 'One', after: 'Two'}, {id: B, key: 'artist', after: 'Two'}]); await store.flush();
  // 0.7.0 takes a step when each entry has one of these kinds, and reads none of it otherwise.
  const known = [...device.rows.values()].map(row => (JSON.parse(row.text) as Array<{kind: string}>).map(({kind}) => ['images', 'regions', 'edges', 'notes'].includes(kind))); expect(known).toEqual([[true], [false, false]]);
  await store.undo(); expect(store.noteFront(A)).toMatchObject({front: {artist: 'One'}});
 });
});
it('names the note that a full disk left empty', async () => {
 const {vault, store, file} = await begin('artist: Turner\n'), write = vault.process.bind(vault); vault.process = async (target: typeof file, change: (text: string) => string) => { change(target.text); target.text = ''; throw new Error('ENOSPC'); };
 await expect(store.changeProperty('write', [{id: A, key: 'artist', before: 'Turner', after: 'Monet'}])).rejects.toThrow(/The note of “A” is empty now/); vault.process = write;
});
