import {describe, expect, it, vi} from 'vitest';
vi.mock('obsidian', () => ({parseYaml: (text: string) => Object.fromEntries(text.split('\n').filter(Boolean).map(line => {const at = line.indexOf(':'); return [line.slice(0, at).trim(), JSON.parse(line.slice(at + 1))];}))}));
import {GraphStore} from '../src/store';
import {Damage, lostConnections, readLink} from '../src/damage';
import {shardIndex, shardPath, type Kind} from '../src/shards';
import {stableId} from '../src/catalog';

type File = {path: string; extension: string; stat: object; text: string; bytes?: Uint8Array<ArrayBuffer>};
/** A vault that keeps bytes as well as text, and refuses what Obsidian refuses. */
class Vault {
 files = new Map<string, File>(); folders = new Set<string>(); writes: string[] = [];
 getFiles() {return [...this.files.values()];}
 getAbstractFileByPath(path: string) {return this.files.get(path) ?? (this.folders.has(path) ? {path} : null);}
 async read(file: File) {return file.text;}
 async readBinary(file: File) {return (file.bytes ?? new TextEncoder().encode(file.text)).buffer;}
 async createFolder(path: string) {if (this.folders.has(path)) throw new Error('exists'); this.folders.add(path);}
 async create(path: string, text: string) {if (this.files.has(path)) throw new Error('exists'); this.writes.push(path); return this.put(path, text);}
 async createBinary(path: string, bytes: ArrayBuffer) {const file = await this.create(path, new TextDecoder().decode(bytes)); file.bytes = new Uint8Array(bytes); return file;}
 async process(file: File, change: (text: string) => string) {const next = change(file.text); this.writes.push(file.path); file.text = next; file.bytes = undefined;}
 /** What a program outside Obsidian writes: any bytes, read as text the way Obsidian does. */
 putBytes(file: File, bytes: Uint8Array<ArrayBuffer>) {file.bytes = bytes; file.text = new TextDecoder().decode(bytes);}
 put(path: string, text = '') {const file: File = {path, extension: path.split('.').pop()!, stat: {}, text}; this.files.set(path, file); return file;}
 rename(from: string, to: string) {const file = this.files.get(from)!; this.files.delete(from); file.path = to; this.files.set(to, file);}
}
const frontmatter = (text: string): Record<string, unknown> => Object.fromEntries((text.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? '').split('\n').filter(Boolean).map(line => {const at = line.indexOf(':'); return [line.slice(0, at), JSON.parse(line.slice(at + 1))];}));
const appOn = (vault: Vault) => ({vault, metadataCache: {getFileCache: (file: File) => ({frontmatter: frontmatter(file.text)})}, fileManager: {
 renameFile: async (file: File, to: string) => {vault.rename(file.path, to);},
 processFrontMatter: async (file: File, change: (value: Record<string, unknown>) => void) => {
  const value = frontmatter(file.text); change(value); vault.writes.push(file.path);
  file.text = `---\n${Object.entries(value).map(([key, item]) => `${key}: ${JSON.stringify(item)}`).join('\n')}\n---\n`;
 },
}}) as never;
const open = async (vault: Vault) => {const store = new GraphStore(appOn(vault), () => {}); await store.load(); return store;};
const box = {type: 'rect' as const, x: .1, y: .1, width: .3, height: .3};
const region = (id: string, imageId: string) => ({id, imageId, label: id, shape: box, properties: {}});
const edge = (id: string, a: string, b: string, regionId?: string) => ({id, source: {imageId: a, ...(regionId ? {regionId} : {})}, target: {imageId: b}, direction: 'forward' as const, properties: {relation: 'resembles'}});
const fileOf = (vault: Vault, kind: Kind, id: string) => vault.files.get(shardPath(kind, shardIndex(id)))!;
/** Ids of one kind that share a data file. */
const together = (prefix: string, n: number) => {const all = Array.from({length: 2000}, (_, i) => `${prefix}-${i}`), at = shardIndex(all[0]); return all.filter(id => shardIndex(id) === at).slice(0, n);};
const apart = (prefix: string, from: string) => Array.from({length: 200}, (_, i) => `${prefix}-${i}`).find(id => shardIndex(id) !== shardIndex(from))!;

const paths = ['A/one.png', 'A/two.png', 'A/three.png', 'A/four.png'];
const [one, two, three, four] = paths.map(stableId);
/** Four pictures, two regions, three connections, all made through the store. */
async function graph() {
 const vault = new Vault(); for (const path of paths) vault.put(path);
 const store = await open(vault), [e1, e2] = together('edge', 2), e3 = apart('edge', e1);
 await store.upsertRegion(region('r1', one)); await store.upsertRegion(region('r2', two));
 await store.upsertEdge(edge(e1, one, two, 'r1')); await store.upsertEdge(edge(e2, two, three)); await store.upsertEdge(edge(e3, three, one));
 vault.writes = [];
 return {vault, store, e1, e2, e3};
}
const spoil = (file: File, change: (records: Array<Record<string, unknown>>) => void) => {const value = JSON.parse(file.text); change(value.records); file.text = JSON.stringify(value, null, 2);};
const cut = (file: File, at = .5) => {file.text = file.text.slice(0, Math.floor(file.text.length * at));};
const repair = async (store: GraphStore, path: string) => {const {done, failed} = await store.repairFiles([path]); if (failed.length) throw new Error(failed[0].why); return done[0];};
const note = (vault: Vault, name: string) => vault.files.get(`_Image Graph/Notes/A/${name}.md`)!.text;

describe('a graph with damaged data files', () => {
 it('opens without the one bad record, and writes nothing', async () => {
  const {vault, e1, e2, e3} = await graph();
  spoil(fileOf(vault, 'edges', e1), records => {delete records[0].target;});
  const store = await open(vault);
  expect(store.getSnapshot().edges.map(item => item.id).sort()).toEqual([e2, e3].sort());
  expect(store.damageState().files).toEqual([fileOf(vault, 'edges', e1).path]);
  expect(vault.writes).toEqual([]);
 });

 it('keeps the bad record in the file when its neighbour is saved or deleted, and refuses to save over it', async () => {
  const {vault, e1, e2} = await graph(), file = fileOf(vault, 'edges', e1);
  spoil(file, records => {records[0].direction = 'sideways'; records[0].mine = 'kept';});
  const bad = JSON.parse(file.text).records[0], store = await open(vault);
  await store.upsertEdge({...edge(e2, two, three), direction: 'both'});
  expect(JSON.parse(file.text).records).toContainEqual(bad);
  await store.removeEdge(e2);
  expect(JSON.parse(file.text).records).toEqual([bad]);
  await expect(store.upsertEdge(edge(e1, one, two))).rejects.toThrow(file.path);
  expect(JSON.parse(file.text).records).toEqual([bad]);
 });

 it.each(['images', 'regions', 'edges'] as const)('never writes to a cut %s file, whatever is asked', async kind => {
  const {vault, e1, e2, e3} = await graph();
  const file = kind === 'images' ? fileOf(vault, kind, one) : kind === 'regions' ? fileOf(vault, kind, 'r1') : fileOf(vault, kind, e1);
  cut(file); const text = file.text, store = await open(vault);
  const tries = [() => store.upsertImages(store.getSnapshot().images.map(image => ({...image, x: 80, pinned: true}))), () => store.upsertRegion(region('r1', one)), () => store.removeRegion('r1'),
   () => store.upsertEdge(edge(e1, one, two)), () => store.removeEdge(e2), () => store.removeEdge(e3), () => store.refreshCatalog(), () => store.renamePath('A', 'B'), () => store.unpinImages(), () => store.removeDanglingRegionEdges(), () => store.migrateCompanions(), () => store.syncCompanionLinks(), () => store.undo()];
  for (const attempt of tries) await attempt().catch(() => {});
  expect(file.text).toBe(text);
 });

 it('refuses a change to several images whole, not half', async () => {
  const {vault} = await graph(); cut(fileOf(vault, 'images', one), .3);
  const store = await open(vault); vault.writes = [];
  await expect(store.upsertImages(store.getSnapshot().images.map(image => ({...image, x: 400, pinned: true})))).rejects.toThrow('Not saved');
  expect(vault.writes).toEqual([]);
 });

 it('keeps the identity of a renamed picture whose record is unread, so its regions still belong to it', async () => {
  const {vault, store: first, e1} = await graph();
  vault.rename('A/one.png', 'A/renamed.png'); await first.renamePath('A/one.png', 'A/renamed.png');
  cut(fileOf(vault, 'images', one), .1);
  const store = await open(vault), image = store.getSnapshot().images.find(item => item.path === 'A/renamed.png');
  expect(image?.id).toBe(one);
  expect(store.getSnapshot().images).toHaveLength(4);
  await store.upsertRegion(region('r9', one));
  expect(store.getSnapshot().regions.filter(item => item.imageId === one).map(item => item.id).sort()).toEqual(['r1', 'r9']);
  expect(store.getSnapshot().edges.some(item => item.id === e1)).toBe(true);
 });

 it('will not record a picture as new while its old record may be the unread one', async () => {
  const {vault, store: first} = await graph();
  vault.rename('A/one.png', 'A/renamed.png'); await first.renamePath('A/one.png', 'A/renamed.png');
  // The note, the only other place with the id, is gone too.
  vault.files.delete('_Image Graph/Notes/A/one.md');
  const file = fileOf(vault, 'images', one), whole = file.text; cut(file, .1);
  const store = await open(vault), stranger = store.getSnapshot().images.find(item => item.path === 'A/renamed.png')!;
  await expect(store.upsertRegion(region('r9', stranger.id))).rejects.toThrow('may already have a record');
  file.text = whole; await store.load();
  expect(store.getSnapshot().images.find(item => item.path === 'A/renamed.png')?.id).toBe(one);
 });

 it('lets a picture that never had a record be used while another image file is damaged', async () => {
  const {vault} = await graph(); cut(fileOf(vault, 'images', one), .1);
  const store = await open(vault);
  expect(shardIndex(four)).not.toBe(shardIndex(one));
  await store.upsertRegion(region('r9', four));
  expect(store.getSnapshot().regions.some(item => item.id === 'r9')).toBe(true);
 });

 it('applies a rename made during the damage when the file is restored after a restart', async () => {
  const {vault} = await graph(), file = fileOf(vault, 'images', one), whole = file.text; cut(file, .1);
  const store = await open(vault);
  vault.rename('A/one.png', 'A/later.png'); await store.renamePath('A/one.png', 'A/later.png');
  file.text = whole;
  const again = await open(vault), image = again.getSnapshot().images.find(item => item.id === one);
  expect(image).toMatchObject({path: 'A/later.png', missing: false});
  await again.finishRenames();
  expect(file.text).toContain('A/later.png');
  expect(JSON.parse(vault.files.get('_Image Graph/Data/renames-to-apply.json')!.text)).toEqual([]);
 });

 it('leaves links it cannot explain in the notes, and still follows the change that was made', async () => {
  const {vault, e1, e2, e3} = await graph(); spoil(fileOf(vault, 'edges', e1), records => {records.find(item => item.id === e1)!.target = 'gone';});
  const store = await open(vault); await store.syncCompanionLinks();
  expect(note(vault, 'one')).toContain('resembles · two');
  await store.removeEdge(e3);
  expect(note(vault, 'one')).not.toContain('three');
  expect(note(vault, 'one')).toContain('resembles · two');
  await store.upsertEdge({...edge(e2, two, three), properties: {relation: 'echoes'}});
  expect(note(vault, 'three')).toContain('echoes · two');
  expect(note(vault, 'three')).not.toContain('resembles · two');
 });

 it('does not take an unread region for a deleted one', async () => {
  const {vault} = await graph(); cut(fileOf(vault, 'regions', 'r1'), .1);
  const store = await open(vault);
  await expect(store.removeDanglingRegionEdges()).rejects.toThrow('damaged');
  expect(store.getSnapshot().edges).toHaveLength(3);
 });

 it('does not delete a region that an unread connection may end at', async () => {
  const {vault, e1} = await graph(); cut(fileOf(vault, 'edges', e1), .1);
  const store = await open(vault);
  await expect(store.removeRegion('r1')).rejects.toThrow('may end at this region');
  expect(store.getSnapshot().regions).toHaveLength(2);
 });

 it('keeps an undo that is refused, and takes it when the file is back', async () => {
  const {vault, store, e3} = await graph(), file = fileOf(vault, 'edges', e3), whole = file.text;
  cut(file); await store.load();
  await expect(store.undo()).rejects.toThrow(file.path);
  expect(store.historyLabels().undo).toBe('make a connection');
  file.text = whole; await store.load();
  expect(await store.undo()).toBe('make a connection');
  expect(store.getSnapshot().edges.some(item => item.id === e3)).toBe(false);
 });

 it('refuses a save into a file damaged since the last load, and before it writes the notes', async () => {
  const {vault, store, e3} = await graph(); cut(fileOf(vault, 'edges', e3)); vault.writes = [];
  await expect(store.upsertEdge(edge(e3, four, one))).rejects.toThrow('Not saved');
  expect(vault.writes).toEqual([]);
 });

 it('gives new regions an id whose file can be written', async () => {
  const {vault} = await graph(); cut(fileOf(vault, 'regions', 'r1'), .1);
  const store = await open(vault), closed = shardIndex('r1');
  for (let n = 0; n < 500; n++) expect(shardIndex(store.freshId('regions'))).not.toBe(closed);
 });

 it('names what the notes know and the graph cannot read', async () => {
  const {vault, e1} = await graph(); cut(fileOf(vault, 'edges', e1), .1);
  const report = await (await open(vault)).damageReport();
  expect(report.lostConnections).toEqual(['one → resembles · two', 'three ← resembles · two']);
  expect(report.files[0].problem).toContain('stops in the middle');
 });
});

describe('a data file that is not there', () => {
 it('keeps a waiting rename until its record has been read and saved with the new path', async () => {
  const {vault} = await graph(), file = fileOf(vault, 'images', one), whole = file.text; cut(file, .1);
  const store = await open(vault);
  vault.rename('A/one.png', 'A/later.png'); await store.renamePath('A/one.png', 'A/later.png');
  vault.files.delete(file.path); await store.load(); await store.finishRenames();
  expect(store.damageState().files).toEqual([file.path]);
  // The note is the other way to know the image. Take it away, so only the waiting rename is left.
  vault.files.delete('_Image Graph/Notes/A/one.md');
  const back = vault.put(file.path, whole), again = await open(vault);
  expect(again.getSnapshot().images.find(item => item.path === 'A/later.png')?.id).toBe(one);
  await again.finishRenames();
  expect(back.text).toContain('A/later.png');
  expect(JSON.parse(vault.files.get('_Image Graph/Data/renames-to-apply.json')!.text)).toEqual([]);
 });

 it('knows after a restart that a file with a waiting rename is missing', async () => {
  const {vault} = await graph(), file = fileOf(vault, 'images', one); cut(file, .1);
  const store = await open(vault);
  vault.rename('A/one.png', 'A/later.png'); await store.renamePath('A/one.png', 'A/later.png');
  vault.files.delete(file.path);
  const again = await open(vault);
  expect(again.damageState().files).toEqual([file.path]);
  await expect(again.upsertImages([{...again.getSnapshot().images.find(item => item.id === one)!, x: 9, pinned: true}])).rejects.toThrow('Not saved');
  expect(vault.files.has(file.path)).toBe(false);
 });

 it.each(['damaged', 'healthy'])('holds the records and the links of a %s file that goes missing while the graph is open', async was => {
  const {vault, store, e1} = await graph(), file = fileOf(vault, 'edges', e1);
  if (was === 'damaged') {cut(file); await store.load();}
  vault.files.delete(file.path); await store.load(); await store.syncCompanionLinks();
  expect(store.damageState().files).toEqual([file.path]);
  expect(store.getSnapshot().edges).toHaveLength(3);
  expect(note(vault, 'one')).toContain('resembles · two');
  expect((await store.damageReport()).files[0].problem).toContain('not there');
 });

 it('refuses a save into a file that went missing since the last load, instead of starting it again', async () => {
  const {vault, store, e1, e2} = await graph(), path = fileOf(vault, 'edges', e1).path;
  vault.files.delete(path);
  await expect(store.upsertEdge({...edge(e2, two, three), direction: 'both'})).rejects.toThrow('Not saved');
  await expect(store.removeEdge(e2)).rejects.toThrow('Not saved');
  expect(vault.files.has(path)).toBe(false);
 });

 it('writes a missing file again from what the graph shows, when asked', async () => {
  const {vault, store, e1} = await graph(), path = fileOf(vault, 'edges', e1).path;
  vault.files.delete(path); await store.load();
  expect(await repair(store, path)).toMatchObject({kept: 2});
  expect((await open(vault)).getSnapshot().edges).toHaveLength(3);
 });

 it('only adds links on a start, because a file that is absent then can still be on its way', async () => {
  const {vault, e1} = await graph(); vault.files.delete(fileOf(vault, 'edges', e1).path);
  const store = await open(vault); await store.syncCompanionLinks();
  expect(note(vault, 'one')).toContain('resembles · two');
  await store.renamePath('A', 'B');
  expect(note(vault, 'one')).toContain('resembles · two');
 });

 it('does not make a note that can still be on its way', async () => {
  const {vault} = await graph(); vault.files.delete('_Image Graph/Notes/A/one.md');
  const store = await open(vault); await store.syncCompanionLinks();
  expect(vault.files.has('_Image Graph/Notes/A/one.md')).toBe(false);
 });
});

describe('the list of waiting renames', () => {
 it('is not written over when it cannot be read, and new renames still wait', async () => {
  const {vault} = await graph(), file = fileOf(vault, 'images', one), whole = file.text; cut(file, .1);
  const list = '_Image Graph/Data/renames-to-apply.json';
  vault.put(list, '[{"file": "_Image Gr');
  const store = await open(vault);
  expect(store.damageState().files.sort()).toEqual([file.path, list].sort());
  vault.rename('A/one.png', 'A/later.png'); await store.renamePath('A/one.png', 'A/later.png');
  expect(vault.files.get(list)!.text).toBe('[{"file": "_Image Gr');
  vault.files.delete('_Image Graph/Notes/A/one.md'); file.text = whole;
  const again = await open(vault); await again.finishRenames();
  expect(again.getSnapshot().images.find(item => item.path === 'A/later.png')?.id).toBe(one);
  expect(vault.files.get(list)!.text).toBe('[{"file": "_Image Gr');
  expect((await repair(again, list)).copy).toContain('Damaged/renames-to-apply');
  await again.load();
  expect(again.damageState().files).toEqual([]);
 });
});

describe('a backup older than a rename', () => {
 const old = async () => {
  const {vault, store} = await graph(), file = fileOf(vault, 'images', one), whole = file.text;
  vault.rename('A/one.png', 'A/later.png'); await store.renamePath('A/one.png', 'A/later.png');
  file.text = whole; return {vault, file};
 };
 it('finds the picture through its note, which carries the id', async () => {
  const {vault} = await old(), store = await open(vault);
  expect(store.getSnapshot().images.find(item => item.path === 'A/later.png')?.id).toBe(one);
  expect(store.getSnapshot().images).toHaveLength(4);
 });
 it('does not guess when two notes carry the id', async () => {
  const {vault} = await old();
  vault.put('Copy.md', `---\nimage: "[[A/four.png]]"\nimage_graph_id: "${one}"\n---\n`);
  expect((await open(vault)).getSnapshot().images.find(item => item.path === 'A/later.png')?.id).not.toBe(one);
 });
 it('does not take a picture that has a record of its own', async () => {
  const {vault} = await old(), store = await open(vault), later = stableId('A/later.png');
  vault.files.get('_Image Graph/Notes/A/one.md')!.text = `---\nimage: "[[A/two.png]]"\nimage_graph_id: "${one}"\n---\n`;
  await store.load();
  const images = store.getSnapshot().images;
  expect(images.find(item => item.path === 'A/two.png')?.id).toBe(two);
  expect(images.find(item => item.path === 'A/later.png')?.id).toBe(later);
 });
});

describe('damage inside a record', () => {
 it('reports a byte that is not text, and does not write over it', async () => {
  const {vault, store} = await graph(), file = fileOf(vault, 'regions', 'r1');
  await store.upsertRegion({...region('r1', one), label: 'caf#'});
  const bytes = new TextEncoder().encode(file.text); bytes[bytes.indexOf('#'.charCodeAt(0))] = 0xe9;
  vault.putBytes(file, bytes);
  // Before the reload finds it, and after.
  await expect(store.upsertRegion({...region('r1', one), label: 'z'})).rejects.toThrow('Not saved');
  await store.load();
  expect(store.damageState().files).toEqual([file.path]);
  await expect(store.upsertRegion({...region('r1', one), label: 'z'})).rejects.toThrow('Not saved');
  expect(file.bytes).toBe(bytes);
  const {copy} = await repair(store, file.path);
  expect([...vault.files.get(copy!)!.bytes!]).toEqual([...bytes]);
 });
 it('does not take a record for another when the lost byte is in its id', async () => {
  const {vault} = await graph(), file = fileOf(vault, 'images', one), bytes = new TextEncoder().encode(file.text);
  bytes[file.text.indexOf(one) + 6] = 0xff; vault.putBytes(file, bytes);
  const store = await open(vault), images = store.getSnapshot().images;
  expect(images.map(image => image.id).sort()).toEqual([one, two, three, four].sort());
 });
 it('accepts a replacement character that somebody typed', async () => {
  const {vault, store} = await graph();
  await store.upsertRegion({...region('r1', one), label: 'odd \uFFFD'});
  await store.upsertRegion({...region('r1', one), label: 'odder \uFFFD'});
  expect((await open(vault)).damageState().files).toEqual([]);
 });

 it('keeps the image whose record lost its id, with its regions, open or after a restart', async () => {
  const {vault, store} = await graph(), file = fileOf(vault, 'images', one);
  vault.rename('A/one.png', 'A/later.png'); await store.renamePath('A/one.png', 'A/later.png');
  spoil(file, records => {delete records.find(record => record.id === one)!.id;});
  await store.load();
  for (const opened of [store, await open(vault)]) {
   expect(opened.getSnapshot().images.find(item => item.path === 'A/later.png')?.id).toBe(one);
   expect((await opened.damageReport()).files[0].names.join()).toContain('later');
  }
  await repair(store, file.path);
  expect((await open(vault)).getSnapshot().images.find(item => item.path === 'A/later.png')?.id).toBe(one);
 });

 it('reads what 0.3.0 read, and writes it back as it was', async () => {
  const {vault, e1, e2} = await graph(), images = fileOf(vault, 'images', one), edges = fileOf(vault, 'edges', e1);
  spoil(images, records => {records.find(record => record.id === one)!.metadataPath = null;});
  spoil(edges, records => {records.find(record => record.id === e1)!.properties = ['a', 'b'];});
  const store = await open(vault);
  expect(store.damageState().files).toEqual([]);
  await store.upsertEdge({...edge(e2, two, three), direction: 'both'});
  const raw = () => JSON.parse(edges.text).records.find((record: {id: string}) => record.id === e1).properties;
  expect(raw()).toEqual(['a', 'b']);
  await store.upsertEdge({...store.getSnapshot().edges.find(item => item.id === e1)!, direction: 'both'});
  expect(raw()).toEqual(['a', 'b']);
  await store.upsertEdge({...edge(e1, one, two)});
  expect(raw()).toEqual({relation: 'resembles', unnamed: ['a', 'b']});
 });
});

describe('continuing without the damaged part', () => {
 it('saves an exact copy first, keeps what can be shown, and lists the connections it lost', async () => {
  const {vault, e1, e2} = await graph(), file = fileOf(vault, 'edges', e1); cut(file, .7);
  const damaged = file.text, store = await open(vault), {copy, kept} = await repair(store, file.path);
  expect(vault.files.get(copy!)!.text).toBe(damaged);
  expect(kept).toBe(1);
  await store.load();
  const list = await store.dropLostLinks();
  expect(vault.files.get(list!)!.text).toContain('three ← resembles · two');
  expect(note(vault, 'three')).not.toContain('two');
  expect(store.damageState().files).toEqual([]);
  expect(store.getSnapshot().edges.some(item => item.id === e1)).toBe(true);
  expect(store.getSnapshot().edges.some(item => item.id === e2)).toBe(false);
 });

 it('lists the lost connections although a regions file is still damaged', async () => {
  const {vault, e1} = await graph(), file = fileOf(vault, 'edges', e1); file.text = ''; fileOf(vault, 'regions', 'r1').text = '';
  const store = await open(vault); await repair(store, file.path); await store.load();
  expect((await store.damageReport()).lostConnections).toHaveLength(2);
  expect(vault.files.get((await store.dropLostLinks())!)!.text).toContain('resembles · two');
 });

 it('puts back what an earlier reading held', async () => {
  const {vault, store, e1} = await graph(), file = fileOf(vault, 'edges', e1); file.text = '';
  await store.load();
  expect(store.getSnapshot().edges).toHaveLength(3);
  expect(await repair(store, file.path)).toMatchObject({kept: 2});
  expect((await open(vault)).getSnapshot().edges).toHaveLength(3);
 });

 it('keeps the ids of images it rebuilt from their notes', async () => {
  const {vault, store: first} = await graph();
  vault.rename('A/one.png', 'A/renamed.png'); await first.renamePath('A/one.png', 'A/renamed.png');
  const file = fileOf(vault, 'images', one); file.text = '';
  const store = await open(vault); await repair(store, file.path);
  const again = await open(vault);
  expect(again.damageState().files).toEqual([]);
  expect(again.getSnapshot().images.find(item => item.path === 'A/renamed.png')?.id).toBe(one);
 });

 it('does not touch the file when the copy cannot be verified', async () => {
  const {vault, e1} = await graph(), file = fileOf(vault, 'edges', e1); cut(file);
  const text = file.text, store = await open(vault);
  vault.createBinary = async path => vault.put(path, 'short');
  await expect(repair(store, file.path)).rejects.toThrow('could not be verified');
  expect(file.text).toBe(text);
 });

 it('does not repair a file a newer version wrote', async () => {
  const {vault, e1} = await graph(), file = fileOf(vault, 'edges', e1);
  file.text = file.text.replace('"version": 1', '"version": 2');
  const text = file.text, store = await open(vault);
  expect((await store.damageReport()).files[0].repairable).toBe(false);
  await expect(repair(store, file.path)).rejects.toThrow();
  expect(file.text).toBe(text);
 });
});

describe('Damage', () => {
 it('changes its signature with the damage and not with a reload', () => {
  const file = {path: 'p', kind: 'edges' as const, index: 1, problem: 'cut' as const, read: 2, unread: []};
  expect(new Damage([file]).signature).toBe(new Damage([{...file}]).signature);
  expect(new Damage([file]).signature).not.toBe(new Damage([{...file, read: 1}]).signature);
 });
 it('names a connection once although both its notes carry it', () => {
  expect(lostConnections([{id: 'a', name: 'a', links: [{to: 'b', arrow: '→', relation: 'like', text: 'like · b'}], explained: new Set()}, {id: 'b', name: 'b', links: [{to: 'a', arrow: '←', relation: 'like', text: 'like · a'}], explained: new Set()}])).toEqual(['a → like · b']);
 });
 it('is not misled by an extracted image, whose name has the separator in it', () => {
  const of = (target: string) => ({n1: 'a', n2: 'b'})[target];
  const links = (link: string) => [readLink(link, of)!];
  expect(lostConnections([{id: 'a', name: 'Eye · Fern', links: links('[[n2|→ derived from · Fern]]'), explained: new Set()}, {id: 'b', name: 'Fern', links: links('[[n1|← derived from · Eye · Fern]]'), explained: new Set()}])).toHaveLength(1);
 });
 it('tells one direction from the other', () => {
  expect(lostConnections([{id: 'a', name: 'a', links: [{to: 'b', arrow: '→', relation: 'like', text: 'like · b'}, {to: 'b', arrow: '←', relation: 'like', text: 'like · b'}], explained: new Set()}])).toHaveLength(2);
 });
});
