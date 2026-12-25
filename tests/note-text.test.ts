import {describe, expect, it, vi} from 'vitest';
vi.mock('obsidian', async () => import('./small-yaml'));
import {editNote, readNote} from '../src/note-text';
import {GraphStore} from '../src/store';
import {stableId} from '../src/catalog';
import {Vault, appOn, type File} from './fake-vault';

const A = stableId('A.png'), B = stableId('B.png'), NOTE = '_Image Graph/Notes/A.md', LINK = '[[_Image Graph/Notes/B|→ near · B]]';
/** A is connected to B, and its note says `own` besides whose note it is. Then the graph starts. */
async function started(own: string, form: (text: string) => string = text => text, bytes?: (text: string) => Uint8Array<ArrayBuffer>) {
 const vault = new Vault(); for (const name of ['A.png', 'B.png']) vault.put(name);
 const first = new GraphStore(appOn(vault), () => {}); await first.load();
 await first.upsertEdge({id: 'e', source: {imageId: A}, target: {imageId: B}, direction: 'forward', properties: {relation: 'near'}}); await first.flush();
 const file = vault.files.get(NOTE)!, text = form(`---\nimage: "[[A.png]]"\nimage_graph_id: ${A}\n${own}---\nBody\n`); file.text = text; file.bytes = undefined;
 if (bytes) vault.putBytes(file, bytes(text));
 const was = {text: file.text, bytes: file.bytes}; vault.writes = [];
 const store = new GraphStore(appOn(vault), () => {}), named: string[] = []; store.onLeftAlone = names => named.push(...names);
 await store.load(); await store.syncCompanionLinks(); await store.flush();
 return {vault, store, file: file as File, was, named};
}
const own = 'artist: \'Turner\'   # sure?\nyear:   1.10\n# a remark\nlist: "a, b"\n';

describe('the start of the graph in a note of a person', () => {
 it.each([['as it is', (text: string) => text], ['with Windows line ends', (text: string) => text.replace(/\n/g, '\r\n')], ['with a byte order mark', (text: string) => `\uFEFF${text}`]])('adds only the lines of the missing link: %s', async (_name, form) => {
  const {file, was} = await started(own, form), eol = was.text.includes('\r\n') ? '\r\n' : '\n';
  expect(file.text).toBe(was.text.replace(`${eol}---${eol}Body`, `${eol}connections:${eol}  - "${LINK}"${eol}---${eol}Body`));
 });
 it('adds to a list and leaves the person’s own items, their order and their remarks', async () => {
  const {file, was} = await started('connections:\n- "[[Zebra]]" # mine\n# why\n- "[[Ape]]"\nlast: 1\n');
  expect(file.text).toBe(was.text.replace('- "[[Ape]]"\n', `- "[[Ape]]"\n- "${LINK}"\n`));
 });
 it('writes nothing when the link is there, in whatever order and words', async () => {
  for (const lines of [`connections:\n  - "${LINK}"\n  - "[[Ape]]"\n`, `connections:\n  - "[[Zebra]]"\n  - "${LINK.replace('· B', '· its old name')}"\n`]) expect((await started(lines)).vault.writes).toEqual([]);
 });
 it('leaves a note with a byte that is not text, and names it', async () => {
  const {vault, file, was, named} = await started('artist: T\n', undefined, text => Uint8Array.from([...new TextEncoder().encode(text), 0xe9]));
  expect([vault.writes, file.bytes, named]).toEqual([[], was.bytes, ['A']]);
 });
 it('leaves a note whose properties cannot be read, or where the name holds something else', async () => {
  for (const lines of ['a: 1\na: 2\n', 'connections: my own words\n']) { const {vault, file, was, named} = await started(lines); expect([vault.writes, file.text, named]).toEqual([[], was.text, ['A']]); }
 });
});
describe('a change that a person makes in the graph', () => {
 it('takes out only the link of a connection that is deleted', async () => {
  const {store, file, was} = await started(`${own}connections:\n  - "[[Ape]]" # mine\n  - "${LINK}"\n`);
  await store.removeEdge('e'); expect(file.text).toBe(was.text.replace(`  - "${LINK}"\n`, ''));
 });
 it('changes only the property that was changed in the panel', async () => {
  const {store, file, was} = await started(`${own}connections:\n  - "${LINK}"\n`);
  await store.writeMetadata(A, {...await store.readMetadata(A), artist: 'Monet'}); expect(file.text).toBe(was.text.replace("'Turner'", "'Monet'"));
  const {list: _gone, ...rest} = await store.readMetadata(A); await store.writeMetadata(A, rest); expect(file.text).toBe(was.text.replace("'Turner'", "'Monet'").replace('list: "a, b"\n', ''));
 });
 it('leaves what changed in the note while the panel was open, and writes only what the person changed there', async () => {
  const {store, file} = await started('mood: a\nartist: Turner\nplace: Rome\n'), shown = await store.readMetadata(A);
  file.text = file.text.replace('mood: a\n', 'mood: calm\n').replace('place: Rome\n', 'year: 1842\n');
  await store.writeMetadata(A, {...shown, artist: 'Monet', said: 'yes'}, shown);
  expect(readNote(file.text)?.front).toMatchObject({mood: 'calm', year: 1842, artist: 'Monet', said: 'yes'}); expect(readNote(file.text)?.front).not.toHaveProperty('place');
 });
 it('takes out what the person took out of the panel, and nothing that the panel never showed', async () => {
  const {store, file} = await started('mood: a\nartist: Turner\n'); await store.writeMetadata(A, {mood: 'a'}, {mood: 'a', artist: 'Turner'});
  expect(readNote(file.text)?.front).not.toHaveProperty('artist');
  await store.writeMetadata(A, {said: 'yes'}, {}); expect(readNote(file.text)?.front).toMatchObject({mood: 'a', said: 'yes'});
 });
 it('changes only the name of the image when the image is renamed', async () => {
  const {vault, store, file, was} = await started(`${own}connections:\n  - "${LINK}"\n`);
  vault.rename('A.png', 'C.png'); await store.renamePath('A.png', 'C.png'); expect(file.text).toBe(was.text.replace('[[A.png]]', '[[C.png]]'));
 });
 it('says so when a note cannot be changed for certain', async () => {
  const {store, file, was} = await started('artist: T\n', undefined, text => Uint8Array.from([...new TextEncoder().encode(text), 0xe9]));
  await expect(store.writeMetadata(A, {artist: 'Monet'})).rejects.toThrow('cannot be read for certain'); expect(file.bytes).toBe(was.bytes);
 });
});
describe('lines of a property', () => {
 const note = (lines: string) => `---\n${lines}---\nText`, drop = (...items: string[]) => (item: unknown) => items.includes(item as string);
 it('knows properties only where Obsidian does', () => { expect(readNote('--- \na: 1\n---\n')).toBeNull(); expect(readNote('---\na: 1\n--- \n')?.front).toEqual({a: 1}); expect(readNote('---\n\ntext')?.front).toBeNull(); });
 it('keeps a remark when the list around it goes', () => {
  expect(editNote(note('c: # why\n  - "a"\n  # and this\n  - "b"\nd: 1\n'), [{key: 'c', drop: drop('a', 'b'), add: []}])).toBe(note('c: # why\n  # and this\nd: 1\n'));
  expect(editNote(note('c:\n  - "a"\nd: 1\n'), [{key: 'c', drop: drop('a'), add: []}])).toBe(note('d: 1\n'));
 });
 it('puts one item in the place of another and leaves the others', () => { expect(editNote(note('c:\n- "a"\n- "b"\n\n# below\nd: 1\n'), [{key: 'c', drop: drop('a'), add: ['z']}])).toBe(note('c:\n- "b"\n- "z"\n\n# below\nd: 1\n')); });
 it('keeps the remark behind a value', () => { expect(editNote(note('a:  "x" # y\n'), [{key: 'a', value: 'z'}])).toBe(note('a:  "z" # y\n')); });
 it('gives the same text for what is there already', () => { const text = note('a: 1.0 # x\nc:\n- "a"\n'); expect(editNote(text, [{key: 'a', value: 1}, {key: 'c', drop: drop(), add: ['a']}, {key: 'q', remove: true}])).toBe(text); });
});
describe('a note that does not say it is of this image', () => {
 it('is not given our properties when the image is renamed', async () => {
  const {vault, store, file} = await started(''); file.text = '---\n\nmy text\n'; vault.writes = [];
  vault.rename('A.png', 'C.png'); await store.renamePath('A.png', 'C.png'); expect([file.text, vault.writes.includes(NOTE)]).toEqual(['---\n\nmy text\n', false]);
 });
 it('refuses a new connection by the name of the note when its properties cannot be read, and saves no half of it', async () => {
  const {store, file} = await started(`connections:\n  - "${LINK}"\n`); file.text = file.text.replace('---\nBody', 'a: 1\na: 2\n---\nBody'); const text = file.text;
  await expect(store.upsertEdge({id: 'n', source: {imageId: B}, target: {imageId: A}, direction: 'forward', properties: {relation: 'new'}})).rejects.toThrow(NOTE);
  expect([file.text, store.getSnapshot().edges.map(edge => edge.id)]).toEqual([text, ['e']]);
 });
});
