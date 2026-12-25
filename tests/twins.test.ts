import {describe, expect, it, vi} from 'vitest';
import {Twins, type TwinSource} from '../src/twins';
import type {ImageRecord} from '../src/types';

// These compare real pixels. They ask whether the answer is right, and a slow computer may take its time.
vi.setConfig({testTimeout: 30_000});

/** Grey at a place, from 0 to 1 each way. */
type Scene = (x: number, y: number) => number;
/** Dark and light spots at places that only the number knows: a picture that is like no other. */
const scene = (seed: number): Scene => {
 let state = seed * 7919 + 13; const next = () => (state = (state * 48271) % 2147483647) / 2147483647;
 const spots = Array.from({length: 26}, () => [next(), next(), .03 + next() * .12, next() * 200 - 100]);
 return (x, y) => spots.reduce((sum, [u, v, r, power]) => sum + (Math.hypot(x - u, y - v) < r ? power : 0), 128 + 40 * Math.sin(seed + x * 3 + y * 2));
};
const colder = (of: Scene): Scene => (x, y) => Math.max(0, Math.min(255, of(x, y))) * .7 + 20, turned = (of: Scene): Scene => (x, y) => of(y, 1 - x), part = (of: Scene, left: number, top: number, side: number): Scene => (x, y) => of(left + x * side, top + y * side), plain: Scene = () => 200;
const drawn = (of: Scene, side: number) => { const data = new Float32Array(side * side); for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) { let sum = 0; for (const [i, j] of [[.25, .25], [.75, .25], [.25, .75], [.75, .75]]) sum += Math.max(0, Math.min(255, of((x + i) / side, (y + j) / side))); data[y * side + x] = sum / 4; } return data; };

function world(pictures: Record<string, Scene>) {
 const at = new Map(Object.entries(pictures).map(([id, of]) => [id, {of, stamp: 1}])), broken = new Set<string>(), decoded: string[] = [], calls: string[] = []; let kept: string | null = null, abort = new AbortController();
 const images = (): ImageRecord[] => [...at.keys()].map(id => ({id, path: `${id}.png`, x: 0, y: 0, width: 1, height: 1})), idOf = (path: string) => path.slice(0, -4);
 const source: TwinSource = {images, stamp: path => { const held = at.get(idOf(path)); return held ? String(held.stamp) : null; }, page: () => 0,
  tiles: async () => { calls.push('tiles'); const data = new Uint8ClampedArray(512 * 512 * 4).fill(255), all = images(); all.forEach(({id}, slot) => drawn(at.get(id)!.of, 32).forEach((grey, n) => { const to = (((slot >> 4) * 32 + (n >> 5)) * 512 + (slot & 15) * 32 + (n & 31)) * 4; data[to] = data[to + 1] = data[to + 2] = grey; })); return {images: all, ready: new Set(all.flatMap(({id}, slot) => broken.has(id) ? [] : [slot])), data, stamps: all.map(({id}) => String(at.get(id)!.stamp))}; },
  grey: async path => { decoded.push(idOf(path)); return {width: 200, height: 200, data: drawn(at.get(idOf(path))!.of, 200)}; },
  load: async () => kept, save: async text => { kept = text; }, now: () => performance.now(), breathe: () => new Promise(done => setTimeout(done, 0)), wait: () => new Promise(done => setTimeout(done, 5)), job: () => ({signal: abort.signal, step: () => undefined, finish: () => undefined})};
 const twins = new Twins(source), ended = () => vi.waitFor(() => { if (!['done', 'stopped', 'failed'].includes(twins.state.step)) throw new Error(twins.state.step); }, {timeout: 20000, interval: 10});
 return {at, twins, source, decoded, calls, broken, ended, kept: () => kept, halt: () => abort.abort(), again: () => { abort = new AbortController(); return new Twins(source); },
  found: (of = twins) => of.twins().map(({a, b, verdict}) => `${[a, b].sort().join('')} ${verdict.kind}`).sort()};
}
const strangers = (n: number) => Object.fromEntries(Array.from({length: n}, (_, i) => [`s${i}`, scene(100 + i)]));

vi.setConfig({testTimeout: 30000});
describe('the pictures of a vault', () => {
 it('are found when they are one picture in another light or another turn, and no others', async () => {
  const {twins, found, ended} = world({a: scene(1), b: colder(scene(1)), c: scene(2), d: turned(scene(2)), p: plain, q: plain, ...strangers(12)}), stop = twins.search(null, () => undefined);
  await ended(); expect(found()).toEqual(['ab same', 'cd same']); expect(twins.twins().find(({a}) => a === 'c')?.verdict).toEqual({kind: 'same', turn: 3}); stop();
 });
 it('are decoded once, and after a start not at all', async () => {
  const {twins, found, ended, decoded, again} = world({a: scene(1), b: colder(scene(1)), ...strangers(6)}); const stop = twins.search(null, () => undefined); await ended(); stop(); expect(decoded.sort()).toEqual(['a', 'b']);
  const next = again(); next.search(null, () => undefined); await vi.waitFor(() => { expect(next.state.step).toBe('done'); }); expect(decoded).toHaveLength(2); expect(found(next)).toEqual(['ab same']);
 });
 it('are not even read when nothing is new, also after a start', async () => {
  const {at, twins, found, ended, decoded, calls, again} = world({a: scene(1), b: colder(scene(1)), p: plain, ...strangers(4)}); let stop = twins.search(null, () => undefined); await ended(); stop(); const [read, seen] = [calls.length, decoded.length]; expect(read).toBeGreaterThan(0);
  stop = twins.search(null, () => undefined); await ended(); stop(); const next = again(), done = () => vi.waitFor(() => { expect(next.state.step).toBe('done'); }, {timeout: 20000}); stop = next.search(null, () => undefined); await done(); expect([calls.length, decoded.length, found(next)]).toEqual([read, seen, ['ab same']]);
  // One more is compared with all of them, while the window is open and after it.
  at.set('c', {of: colder(scene(101)), stamp: 1}); next.changed(); await vi.waitFor(() => { expect(found(next)).toEqual(['ab same', 'cs1 same']); }, {timeout: 20000}); await done(); stop();
  Object.assign(at.get('a')!, {of: colder(scene(102)), stamp: 2}); next.search(null, () => undefined); await vi.waitFor(() => { expect(found(next)).toEqual(['as2 same', 'cs1 same']); }, {timeout: 20000}); await done(); expect(decoded.slice(seen).sort()).toEqual(['a', 'c', 's1', 's2']);
 });
 it('are found when a picture could not be read in the last search', async () => {
  const {twins, found, ended, broken, again} = world({a: scene(1), b: colder(scene(1)), ...strangers(4)}); broken.add('b'); const stop = twins.search(null, () => undefined); await ended(); stop(); expect(twins.state.unread).toBe(1); broken.delete('b');
  for (const one of [twins, again()]) { one.search(null, () => undefined); await vi.waitFor(() => { expect(found(one)).toEqual(['ab same']); }, {timeout: 20000}); await vi.waitFor(() => { expect(one.state.step).toBe('done'); }); }
 });
 it('are looked at again when one changed, came or went', async () => {
  const {at, twins, found, ended, decoded} = world({a: scene(1), b: colder(scene(1)), ...strangers(4)}); twins.search(null, () => undefined); await ended(); const before = decoded.length;
  Object.assign(at.get('b')!, {of: scene(3), stamp: 2}); expect(found()).toEqual([]); at.set('e', {of: colder(scene(3)), stamp: 1}); twins.changed(); await vi.waitFor(() => { expect(found()).toEqual(['be same']); }, {timeout: 20000}); await ended(); expect(decoded.slice(before).sort()).toEqual(['b', 'e']);
  at.delete('e'); expect(found()).toEqual([]); twins.changed(); await ended(); expect(found()).toEqual([]);
 });
 it('that cannot be read are counted', async () => { const {twins, broken, ended} = world({a: scene(1), b: scene(1)}); broken.add('b'); twins.search(null, () => undefined); await ended(); expect([twins.state.unread, twins.twins()]).toEqual([1, []]); });
 it('are found also when a file could not be read, or its tile was old, at the first look', async () => {
  for (const trouble of ['file', 'tile', 'old tile']) {
   const {source, found} = world({a: scene(1), b: colder(scene(1)), ...strangers(4)}), {tiles, grey} = source; let times = 0;
   if (trouble === 'file') source.grey = path => path === 'b.png' && !times++ ? Promise.reject(new Error('It is being written')) : grey(path);
   else source.tiles = async (...page) => { const got = (await tiles(...page))!; if (times++) return got; if (trouble === 'tile') return {...got, ready: new Set([0, 2, 3, 4, 5])}; got.data.fill(99, 32 * 4, 64 * 4); return {...got, stamps: got.stamps.map((stamp, slot) => slot === 1 ? 'before' : stamp)}; };
   const twins = new Twins(source); twins.search(null, () => undefined); await vi.waitFor(() => { expect(twins.state.step).toBe('done'); }, {timeout: 20000}); expect([trouble, found(twins), twins.state.unread]).toEqual([trouble, ['ab same'], 0]);
  }
 });
 it('are found also when the vault lost an image for a moment while the answers were written, as in a rename of its folder', async () => {
  for (const asked of [null, 'a']) {
   const {at, twins, source, found, ended} = world({a: scene(1), b: colder(scene(1)), ...strangers(4)}), b = at.get('b')!, {save, job} = source; let times = 0;
   source.job = (...what) => ({...job(...what), step: (done, total) => { if (done === total && found().length && !times++) at.delete('b'); }}); source.save = async text => { await save(text); if (times === 1) { at.set('b', b); twins.changed(); } };
   twins.search(asked, () => undefined); await ended(); expect([times > 0, found()]).toEqual([true, ['ab same']]);
  }
 });
 it('are not looked at any more when the window closes or the person stops it', async () => {
  const {twins, ended, halt, decoded} = world({a: scene(1), b: scene(1)}); let heard = 0; twins.search(null, () => heard++)(); await new Promise(done => setTimeout(done, 60)); expect([heard, decoded.length]).toEqual([0, 0]);
  halt(); twins.search(null, () => undefined); await vi.waitFor(() => { expect(twins.state.step).toBe('stopped'); }); await ended();
 });
 it('are searched again when the kept answers are broken or of another method', async () => {
  for (const text of ['{', '{"version":1,"images":[["a"]],"pairs":[[0,1,0,"same",9],3]}', '{"version":99}']) { const {source, found} = world({a: scene(1), b: colder(scene(1))}); source.load = async () => text; const twins = new Twins(source); twins.search(null, () => undefined); await vi.waitFor(() => { expect(twins.state.step).toBe('done'); }, {timeout: 20000}); expect(found(twins)).toEqual(['ab same']); }
 });
});
describe('one picture', () => {
 it('has its parts, with their place, and what holds it', async () => {
  const {twins, found, ended} = world({a: scene(1), b: part(scene(1), .2, .1, .6), ...strangers(8)}); let stop = twins.search('a', () => undefined); await ended(); expect(found()).toEqual(['ab part']);
  const {verdict} = twins.twins()[0]; expect(verdict).toMatchObject({kind: 'part', inner: 'b'}); if (verdict.kind === 'part') for (const [key, value] of Object.entries({x: .2, y: .1, width: .6, height: .6})) expect(verdict.frame[key as 'x']).toBeCloseTo(value, 1);
  stop(); stop = twins.search('b', () => undefined); await ended(); expect(found()).toEqual(['ab part']); stop();
 });
 it('shows its whole copies before the long look for parts', async () => {
  const {twins, ended} = world({a: scene(1), b: colder(scene(1)), ...strangers(30)}), after = new Set<string>(); twins.search('a', () => { if (twins.twins().length) after.add(twins.state.step); }); await ended();
  expect([...after]).toContain('nearest');
 });
 it('that is one plain surface has no answer', async () => { const {twins, ended} = world({p: plain, q: plain}); twins.search('p', () => undefined); await ended(); expect([twins.state.asked, twins.twins(), twins.alike()]).toEqual(['plain', [], []]); });
 it('shows what is only alike apart from its twins', async () => {
  const mix: Scene = (x, y) => scene(1)(x, y) * .8 + scene(5)(x, y) * .2 + (x > .5 && y > .5 ? 60 * Math.sin(x * 90) : 0), {twins, found, ended} = world({a: scene(1), b: colder(scene(1)), c: mix, ...strangers(5)}); twins.search('a', () => undefined); await ended();
  expect(found()).toEqual(['ab same']); expect(twins.alike()).toEqual(['c']);
 });
});
