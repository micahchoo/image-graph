import {describe, expect, it, vi} from 'vitest';
vi.mock('obsidian', async () => import('./small-yaml'));
import {GraphStore} from '../src/store';
import type {Shelf, ShelvedStep, Step} from '../src/history';
import {stableId} from '../src/catalog';
import {Vault, appOn} from './fake-vault';

class Device implements Shelf {
 rows = new Map<number, ShelvedStep>(); stopped = false;
 async read() {return [...this.rows.values()].map(row => ({...row}));}
 async add(step: Step) {if (!this.stopped) this.rows.set(step.id, {...step});}
 async mark({id, state, moved, when}: Step) {const row = this.rows.get(id); if (row && !this.stopped) this.rows.set(id, {...row, state, moved, when});}
 async cut({id, label, at, text}: Step) {const row = this.rows.get(id); if (row && !this.stopped) this.rows.set(id, {...row, label, at, text});}
 async drop(ids: readonly number[]) {if (!this.stopped) for (const id of ids) this.rows.delete(id);}
 close() {}
 next(): Device {const device = new Device(); for (const [id, row] of this.rows) device.rows.set(id, {...row}); return device;}
}
const start = async (vault: Vault, device: Device) => {const store = new GraphStore(appOn(vault), () => {}, device); await store.openHistory(); await store.load(); return store;};
const names = ['A/one.png', 'A/two.png', 'A/two.jpg', 'A/four.png'], ids = names.map(stableId);
const noteOf = (name: string) => `_Image Graph/Notes/${name.replace(/\.\w+$/, '')}.md`;
/** One and four have a note, four has the property; the two that share a name have none. */
async function begin() {
 const vault = new Vault(), device = new Device(); for (const name of names) vault.put(name);
 let store = await start(vault, device);
 await store.writeMetadata(ids[0], {artist: 'Turner'}); await store.writeMetadata(ids[3], {Status: ''});
 store = await start(vault, device); vault.writes = [];
 return {vault, device, store};
}
const notes = (vault: Vault) => Object.fromEntries([...vault.files.values()].filter(file => file.extension === 'md').map(file => [file.path, file.text]));
const holders = (vault: Vault) => Object.entries(notes(vault)).filter(([, text]) => text.includes('\nstatus: "to check"')).map(([path]) => path).sort();

describe('one property for many images', () => {
 it('tells before what it will do, does that, and one undo takes it back, also after a restart', async () => {
  const {vault, device, store} = await begin(), before = notes(vault);
  expect(store.planProperty(ids, 'status')).toEqual({add: ids.slice(0, 3), has: 1, noNote: 2, cannot: 0}); expect(vault.writes).toEqual([]);
  expect(await store.addProperty(ids, 'status', 'to check')).toEqual({added: 3, had: 1, cannot: []});
  expect(holders(vault)).toEqual(['_Image Graph/Notes/A/one.md', '_Image Graph/Notes/A/two (jpg).md', '_Image Graph/Notes/A/two.md']);
  expect(notes(vault)[noteOf(names[3])]).toBe(before[noteOf(names[3])]);
  await store.flush();
  const again = await start(vault, device.next()); expect(again.nextStep('undo')).toMatchObject({label: 'add the property “status”', what: 'one and 2 more'});
  await again.undo(); expect(holders(vault)).toEqual([]); for (const [path, text] of Object.entries(before)) expect(notes(vault)[path]).toBe(text);
  await again.redo(); expect(holders(vault)).toHaveLength(3);
 });
 it('takes back what still is as it left it, and names the rest; redo and a restart know the difference', async () => {
  const {vault, device, store} = await begin(), before = notes(vault); await store.addProperty(ids, 'status', 'to check');
  const two = vault.files.get(noteOf('A/two.png'))!; two.text = two.text.replace('to check', 'seen'); const seen = two.text;
  expect(await store.press('undo')).toMatchObject({taken: true, left: ['two'], step: {what: 'one and 1 more'}}); expect(holders(vault)).toEqual([]); expect(two.text).toBe(seen); expect(notes(vault)[noteOf(names[0])]).toBe(before[noteOf(names[0])]);
  await store.flush(); const again = await start(vault, device.next()); two.text = seen.replace('status: "seen"\n', '');
  expect(await again.press('redo', {agreed: true})).toMatchObject({taken: true, left: []}); expect(holders(vault)).toEqual(['_Image Graph/Notes/A/one.md', '_Image Graph/Notes/A/two (jpg).md']);
  expect(await again.press('undo', {agreed: true})).toMatchObject({left: []}); expect(holders(vault)).toEqual([]);
 });
 it('takes back the others when a note is deleted, has a byte that is not text, or a person wrote a remark on the line', async () => {
  const {vault, store} = await begin(); await store.addProperty(ids, 'status', 'to check');
  vault.files.delete(noteOf('A/two.png')); const one = vault.files.get(noteOf('A/one.png'))!; one.text = one.text.replace('"to check"', '"to check" # ask Anna'); const text = one.text;
  expect((await store.press('undo'))?.left.sort()).toEqual(['one', 'two']); expect(one.text).toBe(text); expect(holders(vault)).toEqual(['_Image Graph/Notes/A/one.md']);
 });
 it('refuses only when no note is as the step left it, and then goes past it', async () => {
  const {vault, store} = await begin(); await store.upsertRegion({id: 'r', imageId: ids[0], label: 'R', shape: {type: 'rect', x: 0, y: 0, width: .5, height: .5}, properties: {}});
  await store.addProperty([ids[0]], 'status', 'to check'); const file = vault.files.get(noteOf('A/one.png'))!; file.text = file.text.replace('to check', 'seen');
  await expect(store.undo()).rejects.toThrow('The property “status” in the note of “one” is not as this step left it'); expect(await store.undo()).toBe('draw a region'); expect(file.text).toContain('seen');
 });
 it('stops before the next note when it is told to, and the step is only what was done', async () => {
  const {vault, device, store} = await begin(); let done = 0;
  expect(await store.addProperty(ids, 'status', 'to check', count => { done = count; }, () => done >= 2)).toEqual({added: 2, had: 1, cannot: [], stopped: 1}); expect(holders(vault)).toHaveLength(2);
  await store.flush(); const again = await start(vault, device.next()); expect(await again.press('undo', {agreed: true})).toMatchObject({left: []}); expect(holders(vault)).toEqual([]);
  await again.redo(); expect(holders(vault)).toHaveLength(2);
  await again.undo(); expect(await again.addProperty(ids, 'mood', 'calm', () => {}, () => true)).toEqual({added: 0, had: 0, cannot: [], stopped: 4}); expect(again.nextStep('redo')?.label).toBe('add the property “status”');
 });
 it('can be taken back when the app stopped in the middle', async () => {
  const {vault, device, store} = await begin(), before = notes(vault); let count = 0;
  const stopped = new Error('stopped'), process = vault.process.bind(vault), create = vault.create.bind(vault);
  vault.process = async (file, change) => { if (++count > 2) throw stopped; return process(file, change); };
  vault.create = async (path, text) => { if (path.endsWith('.md') && ++count > 2) throw stopped; return create(path, text); };
  await expect(store.addProperty(ids, 'status', 'to check')).rejects.toThrow('Stopped after 2 of 3 notes'); vault.process = process; vault.create = create;
  await store.flush(); expect(holders(vault)).toHaveLength(2);
  const again = await start(vault, device.next()); expect(await again.undo()).toBe('add the property “status”'); expect(holders(vault)).toEqual([]); expect(notes(vault)[noteOf(names[0])]).toBe(before[noteOf(names[0])]);
 });
 it('knows after the app was killed which notes got it, and a redo gives it to no other', async () => {
  const {vault, device, store} = await begin(), before = notes(vault); let count = 0;
  const process = vault.process.bind(vault), create = vault.create.bind(vault), killed = () => { if (++count > 2) { device.stopped = true; throw new Error('killed'); } };
  vault.process = async (file, change) => { killed(); return process(file, change); }; vault.create = async (path, text) => { if (path.endsWith('.md')) killed(); return create(path, text); };
  await expect(store.addProperty(ids, 'status', 'to check')).rejects.toThrow(); vault.process = process; vault.create = create; const got = holders(vault); expect(got).toHaveLength(2);
  const next = device.next(); expect([...next.rows.values()].at(-1)?.state).toBe('writing');
  const again = await start(vault, next); expect(await again.press('undo', {agreed: true})).toMatchObject({left: [], step: {what: 'one and 1 more'}}); expect(holders(vault)).toEqual([]); expect(notes(vault)[noteOf(names[0])]).toBe(before[noteOf(names[0])]);
  await again.flush(); const third = await start(vault, next.next()); await third.press('redo', {agreed: true}); expect(holders(vault)).toEqual(got);
 });
 it('says of a note that is broken in the middle of the run that it cannot be read, not that it got the property', async () => {
  const {vault, store} = await begin(), process = vault.process.bind(vault), create = vault.create.bind(vault), one = vault.files.get(noteOf(names[0]))!; let text = '';
  vault.process = async (file, change) => { if (file === one && !text) text = one.text = one.text.replace('---\n', '---\nk\tb\n'); return process(file, change); }; vault.create = create;
  expect(await store.addProperty([ids[0]], 'status', 'to check')).toEqual({added: 0, had: 0, cannot: ['one']}); expect(one.text).toBe(text);
 });
 it('gives it to a note whose block of properties has nothing in it', async () => {
  const {vault, store} = await begin(), one = vault.files.get(noteOf(names[0]))!; one.text = '---\n---\nText';
  expect(store.planProperty([ids[0]], 'status')).toEqual({add: [ids[0]], has: 0, noNote: 0, cannot: 0}); await store.addProperty([ids[0]], 'status', 'x'); await store.undo(); expect(one.text).toBe('---\n---\nText');
  one.text = '---\nk\tb\n---\nText'; expect(store.planProperty([ids[0]], 'status')).toMatchObject({add: [], cannot: 1});
 });
 it('refuses a name that is too long to be taken out again, and says how long it can be', async () => {
  const {vault, store} = await begin(); await expect(store.addProperty(ids, 'x'.repeat(1100), 'y')).rejects.toThrow('Use a different property name: this one has 1,100 letters, and at most 200 are possible.'); expect(vault.writes).toEqual([]);
  await store.addProperty([ids[0]], 'x'.repeat(200), 'y'); expect(await store.undo()).toContain('add the property');
 });
 it('gives nothing to an image that got the property a moment ago, and forgets a step that did nothing', async () => {
  const {vault, store} = await begin(), file = vault.files.get(noteOf(names[0]))!; file.text = file.text.replace('---\n', '---\nstatus: "mine"\n'); const text = file.text;
  expect(await store.addProperty([ids[0]], 'status', 'to check')).toEqual({added: 0, had: 1, cannot: []}); expect(file.text).toBe(text); expect(store.historyLabels().undo).toBeNull();
 });
 it('leaves a note that has bytes which are not text', async () => {
  const {vault, store} = await begin(), file = vault.files.get(noteOf(names[0]))!, bytes = new Uint8Array([...new TextEncoder().encode(file.text), 0xFF]); vault.putBytes(file, bytes);
  expect(await store.addProperty([ids[0]], 'status', 'x')).toEqual({added: 0, had: 0, cannot: ['one']}); expect(file.bytes).toEqual(bytes);
 });
 it('goes on past a note that is gone from the disk before Obsidian says so, in the act and in the undo', async () => {
  const {vault, store} = await begin(); await store.writeMetadata(ids[1], {artist: 'Turner'}); const gone = noteOf('A/two.png'), read = vault.readBinary.bind(vault); let away = true;
  vault.readBinary = async file => { if (away && file.path === gone) throw new Error('ENOENT: no such file'); return read(file); };
  expect(await store.addProperty(ids, 'status', 'to check')).toEqual({added: 1, had: 1, cannot: ['two', 'two']});
  away = false; await store.undo(); await store.addProperty(ids, 'status', 'to check'); away = true;
  expect(await store.press('undo')).toMatchObject({taken: true, left: ['two']}); expect(holders(vault)).toEqual([gone]);
 });
 it('does not take the note of an image for the note of another one with the same name, nor a note of the person', async () => {
  const {vault, store} = await begin(); await store.writeMetadata(ids[1], {artist: 'Turner', status: 'kept'}); const two = vault.files.get(noteOf('A/two.png'))!.text;
  vault.put('A/mine.png'); const mine = stableId('A/mine.png'); vault.put(noteOf('A/mine.png'), '---\nstatus: "my own"\n---\n'); await store.refreshCatalog();
  expect(store.planProperty([ids[2], mine], 'status')).toEqual({add: [ids[2], mine], has: 0, noNote: 2, cannot: 0}); expect([await store.readMetadata(ids[2]), await store.readMetadata(mine)]).toEqual([{}, {}]);
  await store.addProperty([ids[2], mine], 'status', 'x'); expect(vault.files.get(noteOf('A/two.png'))!.text).toBe(two); expect(vault.files.get(noteOf('A/mine.png'))!.text).toBe('---\nstatus: "my own"\n---\n');
 });
 it.each(['image', 'Image', 'connections', ' ', '__proto__'])('refuses the name “%s”', async key => { const {vault, store} = await begin(); await expect(store.addProperty(ids, key, 'x')).rejects.toThrow(); expect(vault.writes).toEqual([]); });
});
