import {describe, expect, it, vi} from 'vitest';
vi.mock('obsidian', () => ({parseYaml: (text: string) => Object.fromEntries(text.split('\n').filter(Boolean).map(line => {const at = line.indexOf(':'); return [line.slice(0, at).trim(), JSON.parse(line.slice(at + 1))];}))}));
import {GraphStore} from '../src/store';
import type {Shelf, ShelvedStep, Step} from '../src/history';
import {shardIndex, shardPath, type Kind} from '../src/shards';
import {stableId} from '../src/catalog';
import {Vault, appOn, type File} from './fake-vault';

/** The device's database. `stopped` is an app that has been closed: nothing arrives any more. */
class Device implements Shelf {
 rows = new Map<number, ShelvedStep>(); stopped = false;
 async read() {return [...this.rows.values()].map(row => ({...row}));}
 async add(step: Step) {if (!this.stopped) this.rows.set(step.id, {...step});}
 async mark({id, state, moved, when}: Step) {const row = this.rows.get(id); if (row && !this.stopped) this.rows.set(id, {...row, state, moved, when});}
 async drop(ids: readonly number[]) {if (!this.stopped) for (const id of ids) this.rows.delete(id);}
 close() {}
 /** A new app reads what the old one left. */
 next(): Device {const device = new Device(); for (const [id, row] of this.rows) device.rows.set(id, {...row}); return device;}
}
const start = async (vault: Vault, device: Device, now?: () => number) => {const store = new GraphStore(appOn(vault), () => {}, device, undefined, now); await store.openHistory(); await store.load(); return store;};
const box = {type: 'rect' as const, x: .1, y: .1, width: .3, height: .3};
const region = (id: string, imageId: string, label = id) => ({id, imageId, label, shape: box, properties: {}});
const edge = (id: string, a: string, b: string, regionId?: string) => ({id, source: {imageId: a, ...(regionId ? {regionId} : {})}, target: {imageId: b}, direction: 'forward' as const, properties: {relation: 'resembles'}});
const fileOf = (vault: Vault, kind: Kind, id: string) => vault.files.get(shardPath(kind, shardIndex(id)))!;
const rewrite = (file: File, change: (records: Array<Record<string, unknown>>) => void) => {const value = JSON.parse(file.text); change(value.records); file.text = JSON.stringify(value, null, 2);};
const names = ['A/one.png', 'A/two.png', 'A/three.png'], [one, two, three] = names.map(stableId);
const picture = (store: GraphStore, id: string) => store.getSnapshot().images.find(image => image.id === id)!;
const put = (store: GraphStore, id: string, x: number) => store.upsertImages([{...picture(store, id), x, y: 0, pinned: true}]);
/** What the person sees and owns, without the places the grid derives. */
const seen = (store: GraphStore) => {const {images, regions, edges} = store.getSnapshot(), by = (a: {id: string}, b: {id: string}) => a.id < b.id ? -1 : 1;
 return {images: images.sort(by).map(({id, path, x, y, pinned}) => pinned ? {id, path, x, y} : {id, path}), regions: regions.sort(by), edges: edges.sort(by)};};
async function begin() {const vault = new Vault(), device = new Device(); for (const name of names) vault.put(name); return {vault, device, store: await start(vault, device)};}
/** One of every kind of change, and the graph as it was before each. */
const changes: Array<[string, (store: GraphStore) => Promise<unknown>]> = [
 ['change 2 images', store => store.upsertImages([one, two].map((id, n) => ({...picture(store, id), x: 4000 + n * 400, y: 80, pinned: true})))],
 ['return images to the grid', store => store.unpinImages([two])],
 ['draw a region', store => store.upsertRegion(region('r', one))],
 ['edit a region', store => store.upsertRegion(region('r', one, 'renamed'))],
 ['make a connection', store => store.upsertEdge(edge('e', one, two, 'r'))],
 ['edit a connection', store => store.upsertEdge({...edge('e', one, two, 'r'), direction: 'both'} as never)],
 ['make a connection', store => store.upsertEdge(edge('f', two, three))],
 ['delete a connection', store => store.removeEdge('f')],
 ['delete a region', store => store.removeRegion('r')],
];

describe('undo after a restart', () => {
 it('takes back every kind of change, to what it was, and does it again', async () => {
  let {vault, device, store} = await begin(); const before = [];
  for (const [, change] of changes) {before.push(seen(store)); await change(store);}
  const after = seen(store);
  for (const [n, [label]] of [...changes.entries()].reverse()) {
   await store.flush(); device = device.next(); store = await start(vault, device);
   expect(await store.undo()).toBe(label); expect(seen(store)).toEqual(before[n]);
  }
  expect(await store.undo()).toBeNull();
  for (const [label] of changes) {await store.flush(); device = device.next(); store = await start(vault, device); expect(await store.redo()).toBe(label);}
  expect(seen(store)).toEqual(after);
  expect(seen(await start(vault, new Device()))).toEqual(after);
 });

 it('shows what the next undo is and when it was made, and asks when it is from before the start', async () => {
  const {vault, device, store} = await begin(); await store.upsertEdge(edge('e', one, two));
  expect(store.nextStep('undo')).toMatchObject({label: 'make a connection', what: 'one — resembles · two', when: 'just now', asks: false});
  const again = await start(vault, device.next(), () => Date.now() + 5 * 60_000);
  expect(again.nextStep('undo')).toMatchObject({label: 'make a connection', when: '5 minutes ago', asks: true});
 });

 it('does not take another step than the one that was shown', async () => {
  const {store} = await begin(); await put(store, one, 4000); const {id} = store.nextStep('undo')!; await put(store, two, 8000);
  await expect(store.undo(id)).rejects.toThrow('nothing was changed'); expect(picture(store, two).x).toBe(8000);
 });

 it('keeps nothing in the vault', async () => {
  const {vault, store} = await begin(); await put(store, one, 4000); await store.undo();
  expect([...vault.files.keys()].filter(path => !path.startsWith('A/'))).toEqual([shardPath('images', shardIndex(one))]);
 });
});

describe('an undo over a change made elsewhere', () => {
 const cases: Array<[string, (vault: Vault, store: GraphStore) => unknown, RegExp]> = [
  ['a hand edit', vault => rewrite(fileOf(vault, 'regions', 'r'), records => {records[0].label = 'theirs';}), /not as this step left it/],
  ['a deletion', vault => rewrite(fileOf(vault, 'regions', 'r'), records => {records.length = 0;}), /not in the graph any more/],
  ['a backup from before the change', vault => rewrite(fileOf(vault, 'regions', 'r'), records => {records[0].label = 'first';}), /not as this step left it/],
 ];
 for (const [name, change, why] of cases) for (const read of [true, false]) it(`is refused after ${name}, ${read ? 'read at the start' : 'not noticed yet'}, and changes nothing`, async () => {
  const {vault, device, store: old} = await begin(); await put(old, two, 4000); await old.upsertRegion(region('r', one, 'first')); await old.upsertRegion(region('r', one, 'second'));
  let store = old;
  if (read) {await change(vault, store); store = await start(vault, device.next());} else await change(vault, store);
  const text = fileOf(vault, 'regions', 'r').text;
  await expect(store.undo()).rejects.toThrow(why);
  expect(fileOf(vault, 'regions', 'r').text).toBe(text);
 });

 it('goes past a refused step once it was explained, and comes back to it when it can be taken', async () => {
  const {vault, device, store: old} = await begin(); await put(old, two, 4000); await old.upsertRegion(region('r', one));
  const file = fileOf(vault, 'regions', 'r'), mine = file.text; rewrite(file, records => {records[0].label = 'theirs';});
  const store = await start(vault, device.next());
  expect(store.nextStep('undo')).toMatchObject({label: 'draw a region', asks: false}); expect(store.nextStep('undo')?.refused).toBeTruthy();
  await expect(store.undo()).rejects.toThrow('Undo again to go past this step');
  expect(await store.undo()).toBe('change an image'); expect(picture(store, two).pinned).toBeUndefined();
  file.text = mine; await store.load();
  expect(await store.undo()).toBe('draw a region'); expect(store.getSnapshot().regions).toEqual([]);
 });

 it('explains the only step again instead of saying that there is nothing', async () => {
  const {vault, store} = await begin(); await store.upsertRegion(region('r', one)); rewrite(fileOf(vault, 'regions', 'r'), records => {records[0].label = 'theirs';}); await store.load();
  for (let n = 0; n < 2; n++) {const error = await store.undo().catch((reason: Error) => reason.message); expect(error).toContain('not as this step left it'); expect(error).not.toContain('Undo again');}
 });

 it('keeps the new name and the note of a picture renamed since', async () => {
  const {vault, device, store} = await begin(); await put(store, one, 4000); await store.ensureCompanion(one);
  vault.rename('A/one.png', 'A/renamed.png'); await store.renamePath('A/one.png', 'A/renamed.png');
  const again = await start(vault, device.next()); expect(again.nextStep('undo')?.what).toBe('renamed');
  await again.undo(); await again.refreshCatalog();
  const image = picture(again, one); expect(image).toMatchObject({path: 'A/renamed.png', missing: false}); expect(image.metadataPath).toBeTruthy(); expect(image.pinned).toBeUndefined();
  expect(again.getSnapshot().images).toHaveLength(3);
 });

 it('waits when a picture it needs was deleted, and works when the picture is back', async () => {
  const {vault, device, store: old} = await begin(); await old.upsertEdge(edge('e', one, two)); await old.removeEdge('e');
  vault.files.delete('A/two.png'); const store = await start(vault, device.next());
  await expect(store.undo()).rejects.toThrow('“two” is not in the vault');
  vault.put('A/two.png'); await store.refreshCatalog();
  expect(await store.undo()).toBe('delete a connection'); expect(store.getSnapshot().edges).toHaveLength(1);
 });

 it('does not take away a region that a newer connection from elsewhere ends at', async () => {
  const {vault, device, store: old} = await begin(); await old.upsertRegion(region('r', one));
  const other = await start(vault, new Device()); await other.upsertEdge(edge('theirs', one, two, 'r'));
  const store = await start(vault, device.next());
  await expect(store.undo()).rejects.toThrow('ends at this region'); expect(store.getSnapshot().regions).toHaveLength(1);
 });

 it('sees a connection that has arrived but was not read yet, and keeps its region', async () => {
  const {vault, store} = await begin(); await store.upsertRegion(region('r', one));
  const other = await start(vault, new Device()); await other.upsertEdge(edge('theirs', one, two, 'r'));
  await expect(store.undo()).rejects.toThrow('ends at this region'); expect(JSON.parse(fileOf(vault, 'regions', 'r').text).records).toHaveLength(1);
 });

 it('does not bring back a connection whose region has just been deleted elsewhere', async () => {
  const {vault, store} = await begin(); await store.upsertRegion(region('r', one)); await store.upsertEdge(edge('e', one, two, 'r')); await store.removeEdge('e');
  rewrite(fileOf(vault, 'regions', 'r'), records => {records.length = 0;});
  await expect(store.undo()).rejects.toThrow('A region at one end'); expect(JSON.parse(fileOf(vault, 'edges', 'e').text).records).toEqual([]);
 });

 it('waits for a data file that Obsidian has not listed, and changes nothing when it never is', async () => {
  vi.stubGlobal('window', {setTimeout: (done: () => void) => setTimeout(done, 0)});
  const {vault, store} = await begin(); await store.upsertRegion(region('r', one));
  const other = await start(vault, new Device()); await other.upsertEdge(edge('theirs', one, two, 'r'));
  const file = fileOf(vault, 'edges', 'theirs'); vault.files.delete(file.path); vault.unlisted = [file.path];
  await expect(store.undo()).rejects.toThrow('just arrived'); expect(store.getSnapshot().regions).toHaveLength(1);
  const waiting = expect(store.undo()).rejects.toThrow('ends at this region');
  setTimeout(() => {vault.files.set(file.path, file); vault.unlisted = [];}, 3); await waiting;
  vi.unstubAllGlobals();
 });

 it('says that a press goes past a step only when one does, and never that nothing is left while a step is', async () => {
  const {vault, store} = await begin(); await put(store, two, 4000); await store.upsertRegion(region('r', one)); rewrite(fileOf(vault, 'regions', 'r'), records => {records[0].label = 'theirs';});
  await expect(store.undo()).rejects.toThrow('Undo again'); expect(await store.undo()).toBe('change an image');
  for (let n = 0; n < 3; n++) {
   expect(store.nextStep('undo')?.refused).toBeTruthy();
   const error = await store.undo().catch((reason: Error) => reason.message); expect(error).toContain('not as this step left it'); expect(error).not.toContain('Undo again');
  }
 });

 it('asks before it takes a step from before the start, also when the clock was ahead then', async () => {
  const {vault, device, store: old} = await begin(); let now = Date.now() + 30 * 60_000;
  const ahead = await start(vault, device.next(), () => now); await put(ahead, one, 4000); await old.flush(); await ahead.flush();
  const shelf = (ahead as unknown as {history: {shelf: Device}}).history.shelf; now -= 30 * 60_000;
  const store = await start(vault, shelf.next(), () => now);
  expect(await store.press('undo')).toMatchObject({taken: false, step: {label: 'change an image', asks: true}}); expect(picture(store, one).x).toBe(4000);
  expect(await store.press('undo', {agreed: true})).toMatchObject({taken: true}); expect(picture(store, one).pinned).toBeUndefined();
 });

 it('goes past a row of the history that says nothing sensible', async () => {
  for (const text of ['[{"kind":"edges","id":"zz","before":{"id":"zz"}}]', '[{"kind":"regions","id":"r","after":{"id":"r"}}]', '[{"kind":"images","id":"i","before":{"id":"i"}}]', '[null]', '{}']) {
   const {vault, device, store: old} = await begin(); await put(old, one, 4000); await old.flush();
   const next = device.next(), id = Date.now() + 1000; next.rows.set(id, {id, label: 'junk', at: id, state: 'done', moved: id, when: id, text});
   const store = await start(vault, next);
   expect(store.nextStep('undo')?.refused).toContain('cannot be read');
   await expect(store.undo()).rejects.toThrow('Undo again'); expect(await store.undo()).toBe('change an image');
  }
 });

 it('sees a step that the plugin was still storing when it was switched off and on', async () => {
  const {vault, device, store: old} = await begin(); await put(old, one, 4000); await old.flush();
  const kept = new Map(device.rows); device.rows.clear();
  const store = await start(vault, device); for (const [id, row] of kept) device.rows.set(id, row);
  expect(await store.undo()).toBe('change an image'); expect(picture(store, one).pinned).toBeUndefined();
 });

 it('writes the grid without taking back a place that has just been given elsewhere', async () => {
  const {vault, device, store: old} = await begin(); await put(old, two, 4000); await old.unpinImages([two]);
  const behind = await start(vault, new Device()); await put(old, two, 8000); await old.flush();
  // The first picture gets wider, which moves the second one along its row.
  await behind.applyPixelSizes(new Map([['A/one.png', {width: 1600, height: 400}]]));
  expect(JSON.parse(fileOf(vault, 'images', two).text).records).toMatchObject([{id: two, x: 8000, pinned: true}]);
  expect(picture(behind, two)).toMatchObject({x: 8000, pinned: true});
  const store = await start(vault, device.next()); expect(await store.undo()).toBe('change an image'); expect(picture(store, two).pinned).toBeUndefined();
 });

 it('does nothing by halves when the second file of a step changes while the first is written', async () => {
  const {vault, store} = await begin(); await store.upsertRegion(region('r', one)); await store.upsertEdge(edge('e', one, two, 'r')); await store.removeRegion('r');
  const regions = fileOf(vault, 'regions', 'r').text, process = vault.process.bind(vault); let written = false;
  vault.process = async (file, change) => {
   await process(file, change);
   if (written || file !== fileOf(vault, 'regions', 'r')) return;
   written = true; rewrite(fileOf(vault, 'edges', 'e'), records => {records.push({...edge('e', one, two), properties: {relation: 'older'}});});
  };
  await expect(store.undo()).rejects.toThrow('not as this step left it'); expect(written).toBe(true);
  expect(JSON.parse(fileOf(vault, 'regions', 'r').text)).toEqual(JSON.parse(regions)); expect(JSON.parse(fileOf(vault, 'edges', 'e').text).records).toMatchObject([{properties: {relation: 'older'}}]);
 });
});

describe('an app closed in the middle', () => {
 /** The disk after `n` writes of a change, and the device at that moment. */
 const stopAfter = async (n: number, change: (store: GraphStore) => Promise<unknown>, prepare: (store: GraphStore) => Promise<unknown> = async () => {}) => {
  const {vault, device, store} = await begin(); await prepare(store); await store.flush();
  const before = seen(store); let left = n;
  const {process, create} = {process: vault.process.bind(vault), create: vault.create.bind(vault)};
  const stop = () => {if (left-- <= 0) {device.stopped = true; throw new Error('closed');}};
  vault.process = async (file, next) => {stop(); await process(file, next);}; vault.create = async (path, text) => {stop(); return create(path, text);};
  await change(store).catch(() => undefined); device.stopped = true; vault.process = process; vault.create = create;
  return {vault, before, store: await start(vault, device.next())};
 };
 const both = (store: GraphStore) => store.upsertImages([one, two, three].map((id, n) => ({...picture(store, id), x: 4000 + n * 400, y: 0, pinned: true})));

 it('takes back a save that was half written', async () => {
  const {store, before} = await stopAfter(1, both); expect(seen(store)).not.toEqual(before);
  expect(await store.undo()).toBe('change 3 images'); expect(seen(store)).toEqual(before);
 });
 it('takes back a save that failed half way while the app stays open', async () => {
  const {vault, store} = await begin(), before = seen(store), create = vault.create.bind(vault); let left = 1;
  vault.create = async (path, text) => {if (left-- <= 0) throw new Error('disk full'); return create(path, text);};
  await expect(both(store)).rejects.toThrow('disk full'); vault.create = create;
  await store.upsertRegion(region('r', one)); expect(await store.undo()).toBe('draw a region');
  expect(await store.undo()).toBe('change 3 images'); expect(seen(store)).toEqual(before);
 });
 it('does not offer a change that was never written, and gives the step before it', async () => {
  const {store} = await stopAfter(0, both, store => put(store, one, 900));
  expect(store.nextStep('undo')?.label).toBe('change an image'); expect(await store.undo()).toBe('change an image'); expect(await store.undo()).toBeNull();
 });
 it('finishes an undo that was half written, or does it again', async () => {
  const {store, before} = await stopAfter(1, store => store.undo(), async store => {await both(store);});
  expect(before.images.every(image => 'x' in image)).toBe(true);
  expect(await store.undo()).toBe('change 3 images'); expect(store.getSnapshot().images.some(image => image.pinned)).toBe(false);
  expect(await store.redo()).toBe('change 3 images'); expect(seen(store)).toEqual(before);
 });
});
