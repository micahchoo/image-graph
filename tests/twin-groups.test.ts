import {describe, expect, it} from 'vitest';
import {WORDS, groupTwins, linesOf, refusalsOf, twinsOf, type TwinGroup} from '../src/twin-groups';
import {pairKey} from '../src/suggestions';
import type {Twin} from '../src/twins';

const same = (a: string, b: string): Twin => ({a, b, verdict: {kind: 'same', turn: 0}}), part = (a: string, b: string, inner: 'a' | 'b'): Twin => ({a, b, verdict: {kind: 'part', inner, frame: {x: 0, y: 0, width: .5, height: .5}}});
const edge = (a: string, b: string) => ({id: `${a}${b}`, source: {imageId: a}, target: {imageId: b}, direction: 'none' as const, properties: {relation: 'near'}});
const nobody = () => false, but = (...pairs: string[]) => (a: string, b: string) => pairs.includes([a, b].sort().join('')), size = (id: string) => ({a: 10, b: 40, c: 20, d: 5}[id] ?? 1);
const texts = (groups: readonly TwinGroup[]) => groups.map(group => `${group.images.join('')}: ${linesOf(group).map(({a, b, bond}) => `${a}${b} ${bond}`).join(', ')}`);
const group = (twins: Twin[], edges: Array<ReturnType<typeof edge>> = [], refused = nobody as (a: string, b: string) => boolean, unlike = nobody as (a: string, b: string) => boolean) => groupTwins(twins, size, edges, refused, unlike);

describe('groups of twins', () => {
 it('are one question for each picture, and a line goes to the largest one that was compared', () => { expect(texts(group([same('a', 'b'), same('a', 'c'), same('c', 'd'), same('x', 'y')]))).toEqual(['bacd: ba same, ac same, cd same', 'xy: xy same']); });
 it('ask in another row about a copy that is not like all of the others', () => {
  for (const no of ['refused', 'unlike']) expect(texts(group([same('a', 'b'), same('a', 'c')], [], no === 'refused' ? but('bc') : nobody, no === 'unlike' ? but('bc') : nobody))).toEqual(['ba: ba same', 'ca: ca same']);
 });
 it('ask only for the lines that are missing, and nothing when a chain is there', () => {
  const twins = [same('a', 'b'), same('b', 'c')]; expect(texts(group(twins, [edge('c', 'b')]))).toEqual(['bca: ba same']); expect(group(twins, [edge('c', 'b'), edge('c', 'a')])).toEqual([]);
 });
 it('never make copies of two pictures that are parts of one sheet', () => {
  expect(texts(group([part('a', 'b', 'a'), part('b', 'c', 'a'), same('a', 'd')]))).toEqual(['ad: ad same', 'ba: ba part', 'cb: cb part']);
  expect(texts(group([part('a', 'b', 'a'), part('b', 'c', 'b')]))).toEqual(['bca: bc part, ba part']);
 });
 it('make no line around an image that is taken out, and refuse only what was compared in a sheet', () => {
  const [copies] = group([same('a', 'b'), same('a', 'c')]); expect(linesOf(copies, new Set(['a']))).toEqual([]); expect(refusalsOf(copies, new Set(['a'])).map(pair => pairKey(...pair)).sort()).toEqual(['a b', 'a c'].map(text => pairKey(...text.split(' ') as [string, string])));
  const [sheet] = group([part('a', 'b', 'a'), part('b', 'c', 'b')]); expect(refusalsOf(sheet, new Set(sheet.images))).toHaveLength(2);
 });
 it('say only what was seen, whatever the pairs are', () => {
  for (let seed = 1; seed <= 600; seed++) {
   let state = seed * 7919; const next = () => (state = (state * 48271) % 2147483647) / 2147483647, ids = [...'abcdefgh'], twins: Twin[] = [], edges: Array<ReturnType<typeof edge>> = [], refused = new Set<string>(), unlike = new Set<string>();
   for (const [n, a] of ids.entries()) for (const b of ids.slice(n + 1)) { const what = next(); if (what < .16) twins.push(next() < .5 ? same(a, b) : same(b, a)); else if (what < .3) twins.push(part(a, b, next() < .5 ? 'a' : 'b')); else if (what < .6) unlike.add(pairKey(a, b)); if (next() < .06) edges.push(edge(a, b)); if (next() < .08) refused.add(pairKey(a, b)); }
   const seen = new Map(twins.map(twin => [pairKey(twin.a, twin.b), twin])), rows = groupTwins(twins, () => 1, edges, (a, b) => refused.has(pairKey(a, b)), (a, b) => unlike.has(pairKey(a, b))), lined = new Set(edges.map(({source, target}) => pairKey(source.imageId, target.imageId)));
   expect(new Set(rows.map(({key}) => key)).size).toBe(rows.length);
   for (const row of rows) for (const out of [new Set<string>(), new Set([row.images[0]]), new Set([row.images[1]])]) {
    const lines = linesOf(row, out), no = refusalsOf(row, out).map(pair => pairKey(...pair)); if (!out.size) expect(lines.length).toBeGreaterThan(0);
    for (const {a, b, bond} of lines) {
     const twin = seen.get(pairKey(a, b)); expect(twin).toBeDefined(); expect(refused.has(pairKey(a, b)) || out.has(a) || out.has(b)).toBe(false); const {verdict} = twin!;
     expect(WORDS[bond].relation).toBe(verdict.kind === 'same' ? 'looks the same as' : 'part of'); if (verdict.kind === 'part') { const inner = verdict.inner === 'a' ? twin!.a : twin!.b; expect(WORDS[bond].direction === 'forward' ? a : b).toBe(inner); }
    }
    for (const {a, b} of row.links) expect(no.includes(pairKey(a, b))).toBe(out.has(a) || out.has(b));
   }
   // Every open pair stands in one row, or a chain of lines joins its row already.
   for (const {a, b} of twins) if (!refused.has(pairKey(a, b)) && !edges.length) expect(rows.some(({images}) => images.includes(a) && images.includes(b))).toBe(true);
   for (const {a, b, verdict} of twins) if (verdict.kind === 'part' && !refused.has(pairKey(a, b)) && !lined.has(pairKey(a, b))) expect(rows.some(({images}) => images.includes(a) && images.includes(b))).toBe(true);
  }
 });
});
it('gives one row for each twin of one image, and tells which are connected already', () => {
 const {rows, connected} = twinsOf('a', [part('b', 'a', 'a'), same('a', 'c'), same('c', 'd'), same('a', 'e'), same('f', 'a')], ['g', 'h'], [edge('e', 'a'), edge('g', 'a')], but('af'));
 expect(texts(rows)).toEqual(['ac: ac same', 'ab: ab part', 'ah: ah alike']); expect(connected).toEqual(['e']);
});
