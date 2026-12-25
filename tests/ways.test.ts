import {describe, expect, it} from 'vitest';
import {Net, bearing, wayAgainst, type Clue, type Way} from '../src/ways';
import type {Direction, EdgeRecord, GraphSnapshot, ImageRecord} from '../src/types';

const image = (id: string, missing = false): ImageRecord => ({id, path: `${id}.png`, x: 0, y: 0, width: 1, height: 1, missing});
let n = 0;
const line = (a: string, b: string, relation = 'near', direction: Direction = 'none', id = `e${n++}`): EdgeRecord => ({id, source: {imageId: a}, target: {imageId: b}, direction, properties: relation ? {relation} : {}});
const snap = (ids: string, edges: EdgeRecord[]): GraphSnapshot => ({images: [...ids].map(id => image(id)), regions: [], edges});
const walk = (way: Way): string => [way.steps[0].from, ...way.steps.map(step => step.to)].join('');
const walks = (graph: GraphSnapshot, a: string, b: string, most?: number) => new Net(graph).ways(a, b, most).ways.map(walk);

describe('the ways by lines', () => {
 it('gives the shortest way first, and then ways that use other images', () => {
  const graph = snap('abcdefg', [line('a', 'b'), line('b', 'c'), line('a', 'd'), line('d', 'e'), line('e', 'c'), line('a', 'f'), line('f', 'b')]);
  expect(walks(graph, 'a', 'c')).toEqual(['abc', 'adec']);
  expect(new Net(graph).ways('a', 'c').more).toBe(false);
 });
 it('has a line between the two as a way of its own, and the way round as another', () => {
  expect(walks(snap('abc', [line('a', 'c'), line('a', 'b'), line('b', 'c')]), 'a', 'c')).toEqual(['ac', 'abc']);
 });
 it('goes against an arrow and says so', () => {
  const way = new Net(snap('abc', [line('b', 'a', 'copied from', 'forward'), line('b', 'c', 'holds', 'forward')])).ways('a', 'c').ways[0];
  expect(way.steps.map(({from, lines}) => bearing(lines[0], from))).toEqual(['against', 'along']); expect(wayAgainst(way)).toBe(1);
  expect(bearing(line('a', 'b', 'x', 'reverse'), 'b')).toBe('along'); expect(bearing(line('a', 'b', 'x', 'both'), 'b')).toBe('both');
 });
 it('says the same way from the other end', () => {
  const graph = snap('abcd', [line('a', 'b'), line('b', 'd'), line('a', 'c'), line('c', 'd')]);
  expect(walks(graph, 'd', 'a')).toEqual(walks(graph, 'a', 'd').map(way => [...way].reverse().join('')));
 });
 it('of two ways of one length takes the one whose lines have words, and then the one past the image with fewer lines', () => {
  expect(walks(snap('abcd', [line('a', 'b', 'related to'), line('b', 'd'), line('a', 'c'), line('c', 'd')]), 'a', 'd')[0]).toBe('acd');
  expect(walks(snap('abcdxy', [line('a', 'b'), line('b', 'd'), line('b', 'x'), line('b', 'y'), line('a', 'c'), line('c', 'd')]), 'a', 'd')[0]).toBe('acd');
 });
 it('has every line of a step, those with words first', () => {
  const way = new Net(snap('ab', [line('a', 'b', '', 'none', 'x'), line('b', 'a', 'sees', 'none', 'y')])).ways('a', 'b').ways[0];
  expect(way.steps[0].lines.map(({id}) => id)).toEqual(['y', 'x']);
 });
 it('says when there are more ways than it shows', () => {
  const graph = snap('abcdeZ', ['b', 'c', 'd', 'e'].flatMap(x => [line('a', x), line(x, 'Z')]));
  const {ways, more} = new Net(graph).ways('a', 'Z'); expect([ways.length, more]).toEqual([3, true]);
 });
 it('gives nothing for one image, an unknown image, or two that no line joins', () => {
  const net = new Net(snap('abcd', [line('a', 'b'), line('c', 'c')])); expect([net.ways('a', 'a'), net.ways('a', 'q'), net.ways('a', 'c')].every(({ways}) => !ways.length)).toBe(true);
  expect([net.reach('a'), net.reach('c'), net.size]).toEqual([1, 0, 2]);
 });
});

describe('what nobody drew', () => {
 const note = (images: string, name = images): Clue => ({kind: 'note', note: `${name}.md`, heading: null, images: [...images]});
 it('closes a gap with as few guesses as it can, and a longer way by lines is better than a second guess', () => {
  const net = new Net(snap('abcdef', [line('a', 'b'), line('b', 'c'), line('d', 'f')]));
  const ways = net.guesses('a', 'f', [note('cd'), note('ae'), note('ef')], () => false); expect(ways.map(walk)).toEqual(['abcdf', 'aef']);
  expect(ways[0].steps.map(({lines, clues}) => [lines.length, clues.length])).toEqual([[1, 0], [1, 0], [0, 1], [1, 0]]);
 });
 it('leaves out what a person refused', () => {
  expect(new Net(snap('ab', [])).guesses('a', 'b', [note('ab')], (a, b) => a + b === 'ab' || a + b === 'ba')).toEqual([]);
 });
 it('names every reason that two images share, the rarest first', () => {
  const net = new Net(snap('abcd', [])), clues: Clue[] = [{kind: 'property', name: 'artist', value: 'Ide', images: ['a', 'b', 'c', 'd']}, note('ab')];
  expect(net.guesses('a', 'b', clues, () => false)[0].steps[0].clues).toEqual([clues[1], clues[0]]); expect(net.shared('a', 'b', clues, () => false)).toEqual([clues[1], clues[0]]);
 });
 it('makes no way of more than three guesses', () => {
  const chain = ['ab', 'bc', 'cd', 'de'].map(x => note(x)); const net = new Net(snap('abcde', []));
  expect(net.guesses('a', 'd', chain, () => false).map(walk)).toEqual(['abcd']); expect(net.guesses('a', 'e', chain, () => false)).toEqual([]);
 });
});

/** Every way without an image twice, one after the other. Slow, and plain enough to be right. */
function every(edges: ReadonlyArray<readonly [string, string]>, a: string, b: string): string[] {
 const out: string[] = [], go = (at: string, so: string): void => { if (at === b) { out.push(so); return; } for (const next of new Set(edges.flatMap(([x, y]) => x === at ? [y] : y === at ? [x] : []))) if (!so.includes(next)) go(next, so + next); };
 go(a, a); return out;
}
const inner = (way: string): string => way.slice(1, -1);
const apart = (way: string, shown: readonly string[]): boolean => shown.every(old => old.length === 2 ? way !== old : ![...inner(old)].some(id => inner(way).includes(id)));
/** A small generator, so that a red run can be repeated. */
const dice = (seed: number) => () => (seed = seed * 48271 % 2147483647) / 2147483647;

describe('against a search that is slow and plain', () => {
 it('800 small graphs: shortest, apart, dull ones last, and nothing left out', () => {
  const roll = dice(Number(process.env.SEED ?? 13)); let none = 0, several = 0;
  for (let round = 0; round < 800; round++) {
   const ids = 'abcdefgh'.slice(0, 3 + Math.floor(roll() * 6)), pick = () => ids[Math.floor(roll() * ids.length)], edges = Array.from({length: Math.floor(roll() * 13)}, () => line(pick(), pick(), roll() < .3 ? 'related to' : 'near', (['none', 'forward', 'reverse', 'both'] as const)[Math.floor(roll() * 4)]));
   const pairs = edges.map(({source, target}) => [source.imageId, target.imageId] as const), a = ids[0], b = ids[1], net = new Net(snap(ids, edges)), {ways, more} = net.ways(a, b), all = every(pairs, a, b), shown: string[] = [];
   const dull = (way: string) => { let words = 0, load = 0; for (let i = 1; i < way.length; i++) { const here = edges.filter(({source: s, target: t}) => [s.imageId + t.imageId, t.imageId + s.imageId].includes(way[i - 1] + way[i])); if (here.every(({properties}) => properties.relation === 'related to')) words++; if (i < way.length - 1) load += new Set(pairs.flatMap(([x, y]) => x === way[i] && y !== x ? [y] : y === way[i] && y !== x ? [x] : [])).size; } return words * 1000 + load; };
   for (const way of ways) { const free = all.filter(other => apart(other, shown)), short = Math.min(...free.map(other => other.length)), text = walk(way); expect(free).toContain(text); expect(text.length).toBe(short); expect(dull(text)).toBe(Math.min(...free.filter(other => other.length === short).map(dull))); shown.push(text); }
   expect(all.some(other => apart(other, shown))).toBe(more); if (ways.length < 3) expect(more).toBe(false);
   expect(net.ways(b, a).ways.map(way => [...walk(way)].reverse().join(''))).toEqual(shown);
   for (const id of [a, b]) expect(net.reach(id)).toBe([...ids].filter(other => other !== id && every(pairs, id, other).length).length);
   for (const {steps} of ways) for (const {from, to, lines} of steps) expect(lines.map(({id}) => id).sort()).toEqual(edges.filter(({source: s, target: t}) => s.imageId === from && t.imageId === to || s.imageId === to && t.imageId === from).map(({id}) => id).sort());
   if (!ways.length) none++; if (ways.length > 1) several++;
  }
  expect(none).toBeGreaterThan(50); expect(several).toBeGreaterThan(50);
 });
 it('400 small graphs with notes: the fewest guesses, and then the fewest steps', () => {
  const roll = dice(Number(process.env.SEED ?? 7)); let found = 0, empty = 0;
  for (let round = 0; round < 400; round++) {
   const ids = 'abcdefg', pick = () => ids[Math.floor(roll() * ids.length)], edges = Array.from({length: Math.floor(roll() * 5)}, () => line(pick(), pick())), clues = Array.from({length: Math.floor(roll() * 5)}, (_, i): Clue => ({kind: 'note', note: `${i}.md`, heading: null, images: [...new Set([pick(), pick(), pick()])]}));
   const no = new Set([pick() + pick(), pick() + pick()]), refused = (x: string, y: string) => no.has(x + y) || no.has(y + x), net = new Net(snap(ids, edges)); if (net.ways('a', 'b').ways.length) continue;
   const lines = edges.map(({source, target}) => [source.imageId, target.imageId] as const), drawn = (x: string, y: string) => lines.some(([s, t]) => s === x && t === y || s === y && t === x), hints = clues.flatMap(({images}) => images.flatMap(x => images.flatMap(y => x < y && !refused(x, y) ? [[x, y] as const] : [])));
   const cost = (way: string) => { let guesses = 0; for (let i = 1; i < way.length; i++) if (!drawn(way[i - 1], way[i])) guesses++; return guesses * 100 + way.length; }, all = every([...lines, ...hints], 'a', 'b').filter(way => cost(way) < 400), shown: string[] = [];
   for (const way of net.guesses('a', 'b', clues, refused)) { const free = all.filter(other => apart(other, shown)); expect(free).toContain(walk(way)); expect(cost(walk(way))).toBe(Math.min(...free.map(cost))); shown.push(walk(way));
    for (const step of way.steps) expect(step.lines.length > 0).toBe(drawn(step.from, step.to)); }
   if (!shown.length) { expect(all).toEqual([]); empty++; } else found++;
  }
  expect(found).toBeGreaterThan(50); expect(empty).toBeGreaterThan(50);
 });
});
