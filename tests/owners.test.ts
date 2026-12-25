import {describe, expect, it, vi} from 'vitest';
vi.mock('obsidian', async () => import('./small-yaml'));
import {GraphStore} from '../src/store';
import {stableId} from '../src/catalog';
import * as names from '../src/links';
import {Vault, appOn} from './fake-vault';

/** Which picture owns which words and connections, whatever is renamed, deleted, copied or started again. */
const noteOf = (name: string) => `_Image Graph/Notes/${name}.md`, png = (name: string) => `${name}.png`;
const start = async (vault: Vault) => { const store = new GraphStore(appOn(vault), () => {}); await store.load(); return store; };
const live = (store: GraphStore, path: string) => store.getSnapshot().images.filter(image => image.path === path && !image.missing);
const idAt = (store: GraphStore, path: string) => live(store, path)[0]?.id;
const line = (id: string, a: string, b: string) => ({id, source: {imageId: a}, target: {imageId: b}, direction: 'none' as const, properties: {relation: id}});
const linesOf = (store: GraphStore, id: string) => store.getSnapshot().edges.filter(edge => edge.source.imageId === id || edge.target.imageId === id).map(edge => edge.id).sort();
const moodOf = (store: GraphStore, id: string) => { const note = store.noteFront(id); return note.state === 'read' ? note.front.mood as string | undefined : undefined; };
/** As “Describe” writes: it names the value that is on the screen. */
const say = (store: GraphStore, id: string, mood: string, before = moodOf(store, id)) =>
 store.changeProperty('describe', [{id, key: 'mood', ...(before === undefined ? {} : {before}), after: mood}]);
/** What the plugin does when Obsidian says that a picture has another name. */
const rename = async (vault: Vault, store: GraphStore, from: string, to: string) => { vault.rename(from, to); await store.renamePath(from, to); await store.refreshCatalog(); await store.flush(); await store.load(); };
const world = async () => {
 const vault = new Vault(); for (const name of 'abcd') vault.put(png(name));
 const store = await start(vault); for (const name of 'abcd') await say(store, stableId(png(name)), name);
 await store.upsertEdge(line('ab', stableId('a.png'), stableId('b.png'))); await store.upsertEdge(line('cd', stableId('c.png'), stableId('d.png'))); await store.flush();
 return {vault, store};
};
const A = stableId('a.png'), B = stableId('b.png'), C = stableId('c.png'), NOTE = noteOf('a'), COPY = noteOf('a (conflict)');
const text = (vault: Vault, path: string) => vault.files.get(path)?.text ?? '';

describe('a note that is away while a copy of it from a sync is there', () => {
 const away = async (copies = [COPY]) => { const all = await world(), was = text(all.vault, NOTE); for (const copy of copies) all.vault.put(copy, was); all.vault.files.delete(NOTE); await all.store.followMovedNotes(); return {...all, was}; };
 for (const copies of [[COPY], [COPY, noteOf('a.sync-conflict-20261224-101112-ABCDEFG')]]) it(`is not taken for the copy, and nothing is written meanwhile: ${copies.length}`, async () => {
  const {vault, store, was} = await away(copies), before = new Map([...vault.files].map(([path, file]) => [path, file.text]));
  for (const now of [store, await start(vault)]) {
   expect(now.noteFront(A)).toMatchObject({state: 'gone', why: expect.stringContaining('looks like a copy')});
   expect(await say(now, A, 'new')).toMatchObject({done: [], cannot: [A]});
   await expect(now.writeMetadata(A, {mood: 'new'})).rejects.toThrow('looks like a copy'); await expect(now.readMetadata(A)).rejects.toThrow('looks like a copy');
   await expect(now.upsertEdge(line('ac', A, C))).rejects.toThrow('looks like a copy'); await expect(now.removeEdge('ab')).rejects.toThrow('looks like a copy');
   await now.syncCompanionLinks(); await now.flush();
  }
  expect(new Map([...vault.files].map(([path, file]) => [path, file.text]))).toEqual(before);
  vault.put(NOTE, was.replace('mood: "a"', 'mood: "newer"')); await store.followMovedNotes(); expect(moodOf(store, A)).toBe('newer');
  expect((await say(store, A, 'later')).done).toEqual([A]); await store.upsertEdge(line('ac', A, C)); await store.flush();
  expect(text(vault, NOTE)).toContain('mood: "later"'); for (const copy of copies) expect(text(vault, copy)).toBe(was); expect(text(vault, noteOf('c'))).toContain('[[_Image Graph/Notes/a|'); expect(store.secondNotes()).toEqual([]);
 });
 it('takes an undo only when the note is back', async () => {
  const {vault, store, was} = await world().then(async all => { await all.store.upsertEdge(line('ac', A, C)); await all.store.flush(); const was = text(all.vault, NOTE); all.vault.put(COPY, was); all.vault.files.delete(NOTE); await all.store.followMovedNotes(); return {...all, was}; });
  await expect(store.undo()).rejects.toThrow('looks like a copy'); expect(linesOf(store, A)).toEqual(['ab', 'ac']);
  vault.put(NOTE, was); await store.undo(); await store.flush(); expect(linesOf(store, A)).toEqual(['ab']); expect(text(vault, NOTE)).not.toContain('ac ·');
 });
 it('says so for the undo of a property too', async () => {
  const {vault, store} = await world(); await say(store, A, 'new'); await store.flush(); const was = text(vault, NOTE); vault.put(COPY, was); vault.files.delete(NOTE); await store.followMovedNotes();
  await expect(store.undo()).rejects.toThrow('looks like a copy'); vault.put(NOTE, was); await store.undo(); expect(moodOf(store, A)).toBe('a'); expect(text(vault, COPY)).toBe(was);
 });
 it('is the copy when a person gives it the name', async () => {
  const {vault, store} = await away(); vault.rename(COPY, NOTE); await store.renamePath(COPY, NOTE); await store.followMovedNotes(); expect((await say(store, A, 'new')).done).toEqual([A]); expect(text(vault, NOTE)).toContain('mood: "new"');
 });
 it('does not hide a note that another program renamed', async () => {
  const {vault, store, was} = await away(); vault.put('Mine.md', was); await store.followMovedNotes(); expect((await say(store, A, 'new')).done).toEqual([A]); expect(text(vault, 'Mine.md')).toContain('mood: "new"'); expect(text(vault, COPY)).toBe(was);
 });
});

describe('the first note of an image that comes back', () => {
 const followed = async () => { const all = await world(), was = text(all.vault, NOTE); all.vault.put('Mine.md', was); all.vault.files.delete(NOTE); await all.store.followMovedNotes(); expect(moodOf(all.store, A)).toBe('a'); return {...all, was}; };
 it('has its image again while no change has filed the other, also without a word from Obsidian, and the other is named', async () => {
  for (const told of [true, false]) {
   const {vault, store, was} = await followed(); vault.put(NOTE, was.replace('mood: "a"', 'mood: "newer"')); if (told) { await store.followMovedNotes(); expect(moodOf(store, A)).toBe('newer'); }
   await store.upsertEdge(line('ac', A, C)); await say(store, A, 'later'); await store.flush();
   expect(text(vault, NOTE)).toContain('mood: "later"'); expect(text(vault, 'Mine.md')).toBe(was); expect(text(vault, noteOf('c'))).toContain('[[_Image Graph/Notes/a|'); expect(text(vault, noteOf('b'))).not.toContain('Mine');
   expect(store.secondNotes()).toEqual([{name: 'a', uses: NOTE, other: 'Mine.md'}]);
  }
 });
 it('gets the undo, also without a word from Obsidian', async () => {
  const {vault, store} = await world(); await say(store, A, 'new'); await store.flush(); const was = text(vault, NOTE); vault.put('Mine.md', was); vault.files.delete(NOTE); await store.followMovedNotes(); vault.put(NOTE, was);
  await store.undo(); expect(text(vault, NOTE)).toContain('mood: "a"'); expect(text(vault, 'Mine.md')).toBe(was);
 });
 it('is named when a change has filed the other, also after a start', async () => {
  const {vault, store, was} = await followed(); await say(store, A, 'later'); await store.flush(); expect(store.secondNotes()).toEqual([]);
  vault.put(NOTE, was); await store.followMovedNotes(); expect(moodOf(store, A)).toBe('later');
  for (const now of [store, await start(vault)]) expect(now.secondNotes()).toEqual([{name: 'a', uses: 'Mine.md', other: NOTE}]);
 });
});

describe('looksLikeCopy', () => {
 const {looksLikeCopy} = names;
 it('knows the names that a sync gives', () => {
  for (const rest of [' (conflict)', '.sync-conflict-20261224-101112-ABCDEFG', ' (Kay\'s conflicted copy 2026-12-24)', ' (Conflicted copy desk 202612241011)', ' (In Konflikt stehende Kopie von Kay 2026-12-24)', ' 2', ' (1)', ' copy', ' copy 2']) expect([rest, looksLikeCopy(NOTE, noteOf(`a${rest}`))]).toEqual([rest, true]);
  for (const other of [NOTE, noteOf('ab'), noteOf('a harbour'), noteOf('a 1890'), noteOf('a (oil)'), 'Backup/a.md', noteOf('a/conflict')]) expect([other, looksLikeCopy(NOTE, other)]).toEqual([other, false]);
 });
});

describe('a note with the name of a copy, as its picture has it', () => {
 it('is followed to another folder, because a copy has another name than the first', async () => {
  const vault = new Vault(), path = 'a (conflicted copy).png', id = stableId(path); vault.put(path); const store = await start(vault); await say(store, id, 'mine'); await store.flush();
  const place = noteOf('a (conflicted copy)'), was = text(vault, place); vault.files.delete(place); vault.put('Words/a (conflicted copy).md', was); await store.followMovedNotes();
  expect(moodOf(store, id)).toBe('mine'); expect((await say(store, id, 'more')).done).toEqual([id]);
 });
});

describe('a picture that gets the name of another', () => {
 it('keeps its own words when that one was deleted while Obsidian was closed', async () => {
  for (const between of [false, true]) {
   const {vault} = await world(); vault.files.delete('a.png'); let store = await start(vault); if (between) { await say(store, B, 'y'); await store.flush(); }
   await rename(vault, store, 'c.png', 'a.png');
   for (store of [store, await start(vault)]) {
    expect(live(store, 'a.png').map(image => image.id)).toEqual([C]); expect(moodOf(store, C)).toBe('c'); expect(linesOf(store, C)).toEqual(['cd']);
    expect(store.getSnapshot().images.find(image => image.id === A)).toMatchObject({path: 'a.png', missing: true}); expect(linesOf(store, A)).toEqual(['ab']);
   }
  }
 });
 it('keeps its own words when that one had the name of another before it, in both orders of the ids', async () => {
  for (const [first, second] of [['b.png', 'c.png'], ['c.png', 'b.png']]) {
   const {vault, store: old} = await world(); await rename(vault, old, 'a.png', 'x.png'); await rename(vault, old, first, 'a.png'); vault.files.delete('a.png'); let store = await start(vault); await rename(vault, store, second, 'a.png');
   for (store of [store, await start(vault)]) { expect(live(store, 'a.png').map(image => image.id)).toEqual([stableId(second)]); expect(moodOf(store, stableId(second))).toBe(second[0]); }
  }
 });
 it('does not take the gone one along to its next name', async () => {
  const {vault, store} = await world(); vault.files.delete('a.png'); await store.refreshCatalog(); await rename(vault, store, 'c.png', 'a.png'); await rename(vault, store, 'a.png', 'x.png');
  for (const now of [store, await start(vault)]) expect(now.getSnapshot().images.find(image => image.id === A)).toMatchObject({path: 'a.png', missing: true});
  vault.put('a.png'); await store.refreshCatalog(); expect(idAt(store, 'a.png')).toBe(A); expect(moodOf(store, A)).toBe('a'); expect(moodOf(store, idAt(store, 'x.png'))).toBe('c');
 });
 it('keeps its own words when the app stopped before the other was marked', async () => {
  const {vault, store} = await world(); await rename(vault, store, 'c.png', 'x.png'); vault.files.delete('a.png');
  const shard = [...vault.files.values()].find(file => file.path.startsWith('_Image Graph/Data/images') && file.text.includes('"x.png"'))!; shard.text = shard.text.replace('"x.png"', '"a.png"'); vault.rename('x.png', 'a.png');
  const next = await start(vault); expect(live(next, 'a.png').map(image => image.id)).toEqual([C]); expect(next.getSnapshot().images.find(image => image.id === A)?.missing).toBe(true);
 });
 it('keeps its own words when they are in a note that no record knows', async () => {
  const vault = (await world()).vault; vault.put('e.png'); vault.put(noteOf('e'), `---\nimage: "[[e.png]]"\nimage_graph_id: ${stableId('e.png')}\nmood: e\n---\n`); const store = await start(vault);
  vault.files.delete('a.png'); await store.refreshCatalog(); await rename(vault, store, 'e.png', 'a.png'); expect(moodOf(store, idAt(store, 'a.png'))).toBe('e');
 });
});

describe('a new picture under the first name of a renamed one', () => {
 for (const to of ['z.png', '0.png']) it(`is another picture: ${to}`, async () => {
  const {vault, store} = await world(); await rename(vault, store, 'a.png', to); vault.put('a.png'); await store.refreshCatalog(); const fresh = idAt(store, 'a.png'); expect(fresh).not.toBe(A);
  for (const now of [store, await start(vault)]) {
   expect(live(now, 'a.png').map(image => image.id)).toEqual([fresh]); expect(live(now, to).map(image => image.id)).toEqual([A]); expect([moodOf(now, A), moodOf(now, fresh), linesOf(now, A), linesOf(now, fresh)]).toEqual(['a', undefined, ['ab'], []]);
  }
  await say(store, fresh, 'fresh'); await store.upsertRegion({id: 'r', imageId: fresh, label: 'Part', shape: {type: 'rect', x: .1, y: .1, width: .2, height: .2}, properties: {}}); await store.upsertEdge(line('fresh', fresh, B)); await store.flush();
  const next = await start(vault); expect([moodOf(next, A), moodOf(next, fresh), linesOf(next, A), linesOf(next, fresh)]).toEqual(['a', 'fresh', ['ab'], ['fresh']]); expect(idAt(next, 'a.png')).toBe(fresh); expect(text(vault, NOTE)).toContain('mood: "a"');
  expect(next.idAt('a.png')).toBe(fresh);
 });
});

/**
 * A small model: a record owns words and connections, and a picture has one record. It knows nothing
 * of ids, places of notes or data files. SEEDS and STEPS make it longer.
 */
type Owner = {path: string; gone: boolean; /** The name that it had first, once it was renamed. */ born?: string; /** It has another name than its first, so its record says who it is. With its first name again, it is a new picture like any other. */ own?: boolean; mood?: string; lines: Set<string>};
const {SEEDS = '60', STEPS = '30', FIRST = '1'} = process.env;
const random = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
async function walk(seed: number): Promise<void> {
 const r = random(seed), pick = <T>(list: readonly T[]): T => list[Math.floor(r() * list.length)], log: string[] = [], paths = ['a', 'b', 'c', 'd', 'e', 'f', 'z', '0'].map(png), vault = new Vault();
 let owners: Owner[] = ['a', 'b', 'c', 'd'].map(name => ({path: png(name), gone: false, lines: new Set<string>()})), store: GraphStore, n = 0;
 for (const owner of owners) vault.put(owner.path); store = await start(vault);
 const there = () => owners.filter(owner => !owner.gone), bare = (owner: Owner) => !owner.own && owner.mood === undefined && !owner.lines.size, idOf = (owner: Owner) => idAt(store, owner.path), free = () => paths.filter(path => !vault.files.has(path));
 /** A picture that is gone, and about which nothing was written, is not in the data files. A reading does not know it. */
 const forget = () => { owners = owners.filter(owner => !owner.gone || !bare(owner)); };
 const goneAt = (path: string) => owners.filter(owner => owner.gone && owner.path === path);
 const placeOf = (owner: Owner) => [...vault.files.values()].filter(file => file.extension === 'md' && file.text.includes(`mood: "${owner.mood}"\n`)).map(file => file.path);
 const check = async (when: string) => {
  const told = `seed ${seed}, ${when}: ${log.join('; ')}`, images = store.getSnapshot().images.filter(image => !image.missing);
  expect(images.map(image => image.path).sort(), told).toEqual(there().map(owner => owner.path).sort());
  for (const owner of there()) { const id = idOf(owner); expect([owner.path, moodOf(store, id), linesOf(store, id)], told).toEqual([owner.path, owner.mood, [...owner.lines].sort()]); }
  const known = new Set(store.getSnapshot().images.map(image => image.id)); for (const edge of store.getSnapshot().edges) expect(known.has(edge.source.imageId) && known.has(edge.target.imageId), `${told}: an unknown image`).toBe(true);
  for (const owner of owners) if (owner.mood) expect(placeOf(owner), `${told}: the words of ${owner.path}`).toHaveLength(1);
 };
 const acts: Record<string, () => Promise<boolean | void>> = {
  describe: async () => { const owner = pick(there()); if (!owner) return false; const mood = `m${++n}`; expect((await say(store, idOf(owner), mood)).done, log.join('; ')).toHaveLength(1); owner.mood = mood; },
  connect: async () => { const [a, b] = [pick(there()), pick(there())]; if (!a || a === b) return false; const id = `l${++n}`; await store.upsertEdge(line(id, idOf(a), idOf(b))); a.lines.add(id); b.lines.add(id); for (const owner of [a, b]) if (owner.mood === undefined) { owner.mood = `m${++n}`; await say(store, idOf(owner), owner.mood); } },
  rename: async () => {
   const owner = pick(there()), to = pick(free()); if (!owner || !to || goneAt(to).length > 1) return false; const [gone] = goneAt(to), from = owner.path; log.push(`${from} to ${to}`);
   if (bare(owner) && gone) { owners = owners.filter(other => other !== owner); gone.gone = false; } else { owner.born ??= from; owner.path = to; owner.own = owner.born !== to; }
   await rename(vault, store, from, to); forget();
  },
  delete: async () => { const owner = pick(there()); if (!owner || there().length < 2) return false; log.push(owner.path); vault.files.delete(owner.path); await store.refreshCatalog(); owner.gone = true; },
  'delete while closed': async () => { const owner = pick(there()); if (!owner || there().length < 2) return false; log.push(owner.path); await store.flush(); vault.files.delete(owner.path); store = await start(vault); owner.gone = true; forget(); },
  'a new picture': async () => { const path = pick(free()); if (!path || goneAt(path).length > 1) return false; log.push(path); vault.put(path); await store.refreshCatalog(); const [gone] = goneAt(path); if (gone) gone.gone = false; else owners.push({path, gone: false, lines: new Set()}); },
  'the note is away beside a copy': async () => {
   const owner = pick(there().filter(owner => owner.mood)); if (!owner) return false; await store.flush(); const [place] = placeOf(owner), was = text(vault, place), again = r() < .5, sure = '.sync-conflict-20261224-101112-ABCDEFG.md';
   // At a start nobody knows a name that no change has filed, so there only a name that says it itself is known.
   const copy = place.replace(/\.md$/, again && place.startsWith('Words') ? sure : pick([' (conflict).md', ' 2.md', sure])); if (vault.files.has(copy)) return false;
   log.push(place); vault.files.delete(place); vault.put(copy, was); if (again) { store = await start(vault); forget(); } else await store.followMovedNotes();
   if (r() < .5) { expect((await say(store, idOf(owner), 'lost')).done, `seed ${seed}: ${log.join('; ')}: written in a copy`).toEqual([]); }
   const mood = `m${++n}`; vault.put(place, was.replace(`mood: "${owner.mood}"\n`, `mood: "${mood}"\n`)); owner.mood = mood; if (r() < .5) await store.followMovedNotes();
   if (r() < .5) { const next = `m${++n}`; expect((await say(store, idOf(owner), next, owner.mood)).done, `seed ${seed}: ${log.join('; ')}`).toHaveLength(1); owner.mood = next; await store.flush(); } else await store.followMovedNotes();
   expect(text(vault, copy), `seed ${seed}: ${log.join('; ')}: the copy`).toBe(was); vault.files.delete(copy);
  },
  'the note has another name, and the first comes back': async () => {
   const owner = pick(there().filter(owner => owner.mood)); if (!owner) return false; await store.flush(); let [place] = placeOf(owner);
   // The first note is the one that a change has filed.
   if (place.startsWith('Words')) { const next = `m${++n}`; await say(store, idOf(owner), next); owner.mood = next; await store.flush(); [place] = placeOf(owner); }
   const was = text(vault, place), other = `Words ${++n}.md`; log.push(place);
   vault.rename(place, other); await store.followMovedNotes(); await check('under another name'); if (r() < .5) return;
   const mood = `m${++n}`; vault.files.delete(other); vault.put(place, was.replace(`mood: "${owner.mood}"\n`, `mood: "${mood}"\n`)); if (r() < .5) vault.put(other, was); owner.mood = mood; await store.followMovedNotes(); await check('the first is back'); vault.files.delete(other); await store.followMovedNotes();
  },
  'read again': async () => { await store.flush(); await store.load(); forget(); }, start: async () => { await store.flush(); store = await start(vault); forget(); await store.syncCompanionLinks(); },
 };
 for (let step = 0; step < Number(STEPS); step++) { const act = pick(Object.keys(acts)); log.push(act); if (await acts[act]() === false) { log.pop(); continue; } await store.flush(); await check('now'); if (step % 5 === 4) { store = await start(vault); forget(); await check('after a start'); } }
}
describe('renames that come quicker than the graph can hear of them', () => {
 /** Obsidian tells of a rename in the moment that it knows the new name, and changes the links in the notes a little later. */
 const links = (vault: Vault, from: string, to: string) => { for (const file of vault.files.values()) if (file.path.endsWith('.md')) file.text = file.text.split(`[[${from}]]`).join(`[[${to}]]`); };
 it('leave the words and lines of each picture with it, whatever the graph reads meanwhile', async () => {
  const faults: string[] = [];
  for (let seed = 1; seed <= 150; seed++) {
   const r = random(seed), pick = <T>(all: readonly T[]) => all[Math.floor(r() * all.length)], {vault, store} = await world(), at = new Map([...'abcd'].map(name => [name, png(name)])), log: string[] = [];
   const work: Array<Promise<unknown>> = [], read = () => { const act = pick(['refreshCatalog', 'load', 'followMovedNotes', 'nothing'] as const); log.push(act); if (act !== 'nothing') work.push(store[act]()); };
   for (let n = 0; n < 4; n++) {
    const who = pick([...at.keys()]), from = at.get(who)!, to = pick([...'abcdxyz'].map(png).filter(path => ![...at.values()].includes(path)));
    log.push(`${from} to ${to}`); read(); for (let waits = Math.floor(r() * 8); waits; waits--) await Promise.resolve();
    vault.rename(from, to); at.set(who, to); work.push(store.renamePath(from, to)); if (r() < .5) read(); if (r() < .3) await Promise.resolve();
    links(vault, from, to); work.push(store.refreshCatalog());
   }
   await Promise.all(work); await store.refreshCatalog(); await store.flush();
   for (const [when, now] of [['now', store], ['after a start', await start(vault)]] as const) for (const [who, path] of at) {
    const id = idAt(now, path), mood = id && moodOf(now, id), lines = id ? linesOf(now, id).join() : '';
    if (mood !== who || lines !== ('ab'.includes(who) ? 'ab' : 'cd')) faults.push(`seed ${seed} ${when}: ${path} is ${who}, and has “${mood}” and ${lines}. ${log.join(', ')}`);
   }
  }
  expect(faults.slice(0, 5)).toEqual([]);
 }, 120000);
});

const records = (vault: Vault) => [...vault.files.values()].filter(file => /Data\/images-/.test(file.path)).flatMap(file => (JSON.parse(file.text) as {records: Array<{id: string; path: string}>}).records);
describe('what an earlier release makes of the records', () => {
 /** How 0.8.0 gives an id to a picture that has no record: from the path alone, also when a renamed picture has that id. */
 const idIn08 = (vault: Vault, path: string) => records(vault).find(image => image.path === path)?.id ?? stableId(path);
 it('never gives the id of a renamed picture to the new one that has its first name', async () => {
  const {vault, store} = await world(); await rename(vault, store, 'b.png', 'A1.png'); vault.put('b.png'); await store.refreshCatalog(); await store.fileNamesakes();
  expect(idIn08(vault, 'A1.png')).toBe(B); expect(idIn08(vault, 'b.png')).not.toBe(B); expect(idIn08(vault, 'b.png')).toBe(idAt(store, 'b.png'));
 });
 it('also when the new one came while Obsidian was closed', async () => {
  const {vault, store} = await world(); await rename(vault, store, 'b.png', 'A1.png'); await store.flush(); vault.put('b.png');
  const next = await start(vault); await next.fileNamesakes(); expect(idIn08(vault, 'b.png')).not.toBe(B);
 });
 it('keeps two pictures apart whose names differ only in an emoji, also when the one is gone', async () => {
  for (const [kept, gone] of [['👍.png', '👎.png'], ['👎.png', '👍.png']] as const) {
   const vault = new Vault(); for (const name of ['👍.png', '👎.png', 'x.png']) vault.put(name); const store = await start(vault);
   const ids = [idAt(store, kept), idAt(store, gone)]; expect(new Set(ids).size).toBe(2); expect(ids).toContain(stableId('👍.png')); expect(ids).not.toContain(undefined);
   await store.fileKeptById(new Set([ids[0]!])); vault.files.delete(gone); const next = await start(vault); expect(idAt(next, kept)).toBe(ids[0]);
  }
 });
 it('keeps the id of a picture that a person refused something about, when one with the same first id comes later', async () => {
  for (const [first, later] of [['👍.png', '👎.png'], ['👎.png', '👍.png'], ['👩‍👩‍👧.png', '👩‍👩‍👦.png']] as const) {
   const vault = new Vault(); for (const name of [first, 'x.png']) vault.put(name); const store = await start(vault), id = idAt(store, first)!;
   await store.fileKeptById(new Set([id, idAt(store, 'x.png')!])); expect(records(vault).map(image => image.path)).toEqual([first]);
   vault.put(later); const next = await start(vault); expect(idAt(next, first)).toBe(id); expect(idAt(next, later)).not.toBe(id);
  }
 });
 it('writes nothing at a start for pictures with one first id, because the data can still be on its way', async () => {
  const vault = new Vault(); for (const name of ['👍.png', '👎.png', 'x.png']) vault.put(name); const store = await start(vault); await store.fileNamesakes(); expect(records(vault)).toEqual([]);
 });
 it('gives pictures with one first id the ids that 0.12.0 gave them', async () => {
  const names = ['😀.png', '😁.png', '😂.png'], vault = new Vault(); for (const name of names) vault.put(name); const store = await start(vault);
  expect(names.map(name => idAt(store, name))).toEqual([stableId('😀.png\n3'), stableId('😀.png\n2'), stableId('😀.png')]);
 });
 it('writes no record for any other new picture', async () => {
  const {vault, store} = await world(); vault.put('new.png'); await store.refreshCatalog(); await store.fileNamesakes(); expect(records(vault).some(image => image.path === 'new.png')).toBe(false);
 });
});

describe('a record that a sync brought before the pictures and the notes', () => {
 it('keeps its path, and the picture has its words when all has come', async () => {
  const one = await world(), files = () => new Map([...one.vault.files].map(([path, file]) => [path, file.text]));
  const other = new Vault(); for (const [path, words] of files()) other.put(path, words); const store = await start(other);
  await rename(one.vault, one.store, 'b.png', 'n1.png'); await rename(one.vault, one.store, 'c.png', 'b.png'); await one.store.flush(); const after = files();
  const shard = (id: string) => [...after.keys()].find(path => /Data\/images-/.test(path) && after.get(path)!.includes(id))!;
  const bring = async (path: string) => { other.put(path, after.get(path)); if (path.includes('/Data/')) await store.load(); else if (path.endsWith('.png')) await store.refreshCatalog(); else await store.followMovedNotes(); await store.flush(); };
  // A picture that nobody asked about moves the rows, and with them the place of each picture is written.
  await bring(shard(B)); other.files.delete('c.png'); other.put('0.png'); await store.refreshCatalog(); await store.flush();
  expect(records(other).find(image => image.id === B)?.path).toBe('n1.png');
  for (const path of [shard(C), ...[...after.keys()].filter(path => ![shard(B), shard(C), 'n1.png'].includes(path) && after.get(path) !== text(other, path)), 'n1.png']) await bring(path);
  for (const now of [store, await start(other)]) { expect(moodOf(now, idAt(now, 'n1.png'))).toBe('b'); expect(moodOf(now, idAt(now, 'b.png'))).toBe('c'); }
 });
});

describe('random work', () => { it(`leaves the words of each picture with it, seeds from ${FIRST}`, async () => { for (let seed = Number(FIRST); seed < Number(FIRST) + Number(SEEDS); seed++) await walk(seed); }, 600000); });
