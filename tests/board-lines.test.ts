import {describe, expect, it, vi} from 'vitest';
vi.mock('obsidian', async () => import('./small-yaml'));
import {Lines, askAbout, readBoard, wishOf, type Answers, type BoardFiles, type Statement} from '../src/board';
import {GraphStore} from '../src/store';
import {stableId} from '../src/catalog';
import type {EdgeRecord} from '../src/types';
import {Vault, appOn} from './fake-vault';

/** Up to six arrows between the same two images. What the button promises is what is made, and what is made is what the arrows say. */
const WORDS = [undefined, '', 'cites', 'Cites', 'CITES', '👍', '👎', '👍🏻', '👍🏿', 'like 😀', 'like 😡', '❤', '⭐', 'يشبه', 'דומה', 'é', 'related to', '  two  words ', '🇮🇳', '🇮🇷'];
const nobody: Answers = {refused: () => false, made: () => false, apart: () => false};
const random = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
const files: BoardFiles = {image: path => /\.png$/.test(path) ? stableId(path) : undefined, leads: () => undefined, there: () => true};
interface Drawn {from: string; to: string; fromEnd?: string; toEnd?: string; label?: string}
function drawing(next: () => number): Drawn[] {
 const pick = <T>(all: readonly T[]) => all[Math.floor(next() * all.length)];
 return Array.from({length: 1 + Math.floor(next() * 6)}, () => { const [from, to] = pick([['a', 'b'], ['b', 'a']]), label = pick(WORDS); return {from, to, ...pick([{}, {}, {fromEnd: 'arrow'}, {toEnd: 'none'}, {fromEnd: 'arrow', toEnd: 'none'}]), ...(label === undefined ? {} : {label})}; });
}
const canvas = (arrows: readonly Drawn[]) => JSON.stringify({nodes: ['a', 'b'].map((id, n) => ({id, type: 'file', file: `${id}.png`, x: n * 300, y: 0, width: 100, height: 100})), edges: arrows.map(({from, to, ...more}, n) => ({id: `e${n}`, fromNode: from, toNode: to, ...more}))});
/** The rule in the guide, written a second time and without the code of the plugin: other words or another direction is another line. */
const seen = (a: string, b: string, start: boolean, end: boolean, words: string) => `${start === end ? `a${start ? '=' : '-'}b` : end ? `${a}>${b}` : `${b}>${a}`} ${words}`;
function wanted(arrows: readonly Drawn[], typed: string): string[] {
 const all = arrows.map(({from, to, fromEnd, toEnd, label}) => { const words = (label ?? '').replace(/\s+/g, ' ').trim(); return {way: seen(from, to, fromEnd === 'arrow', toEnd !== 'none', ''), words}; });
 return [...new Set(all.filter(({way, words}) => words || !all.some(other => other.way === way && other.words)).map(({way, words}) => way + (words || typed || 'related to').toLowerCase()))].sort();
}
const [A] = ['a', 'b'].map(name => stableId(`${name}.png`));
const told = ({source, direction, properties}: EdgeRecord) => { const [a, b] = source.imageId === A ? ['a', 'b'] : ['b', 'a']; return seen(a, b, direction === 'reverse' || direction === 'both', direction === 'forward' || direction === 'both', String(properties.relation).toLowerCase()); };
const wish = (says: Statement, typed: string) => ({pair: [says.a, says.b] as const, direction: says.direction, says, properties: {relation: says.words || typed || 'related to', canvas: '[[B.canvas]]'}});

describe('arrows between the same two images', () => {
 it('are each the line that they say, in one undo, and nothing is asked a second time', async () => {
  const vault = new Vault(); for (const name of 'ab') vault.put(`${name}.png`); const store = new GraphStore(appOn(vault), () => {}); await store.load();
  for (let seed = 1; seed <= 150; seed++) {
   const next = random(seed), arrows = drawing(next), typed = next() < .4 ? 'cites' : '', board = readBoard(canvas(arrows), files), rows = askAbout(board, new Lines(store.getSnapshot().edges), nobody);
   const {made, had} = await store.connectPairs(rows.map(({says: [item]}) => wish(item, typed))), {edges} = store.getSnapshot();
   expect([seed, rows.every(({sure}) => sure), made, had, edges.map(told).sort()]).toEqual([seed, true, rows.length, 0, wanted(arrows, typed)]);
   expect([seed, askAbout(board, new Lines(edges), nobody)]).toEqual([seed, []]); await store.undo(); expect(store.getSnapshot().edges).toEqual([]);
  }
 });
 it('are told the same way in some thousand canvases', () => {
  for (let seed = 1000; seed < 5000; seed++) {
   const next = random(seed), arrows = drawing(next), typed = next() < .4 ? 'cites' : '', board = readBoard(canvas(arrows), files), rows = askAbout(board, new Lines([]), nobody), lines = new Lines([]);
   const made = rows.flatMap(row => row.says.map(item => lines.take(wishOf(row, item, typed, 'B.canvas')))); expect([seed, made.map(line => line && told(line)).sort()]).toEqual([seed, wanted(arrows, typed)]); expect(new Set(made.map(line => line?.id)).size).toBe(made.length);
   expect([seed, askAbout(board, new Lines(made.flatMap(line => line ?? [])), nobody)]).toEqual([seed, []]);
  }
 });
 it('and cards and groups with the same images are counted before as they are made after', async () => {
  const vault = new Vault(); for (const name of 'abc') vault.put(`${name}.png`); const store = new GraphStore(appOn(vault), () => {}); await store.load(); let fewer = 0;
  for (let seed = 1; seed <= 120; seed++) {
   const next = random(seed), some = <T>(all: readonly T[]) => all[Math.floor(next() * all.length)], at = (id: string, x: number, more: object) => ({id, x, y: 0, width: 50, height: 50, ...more});
   const nodes = [...['a', 'b', 'c'].map((id, n) => at(id, n * 100, {type: 'file', file: `${id}.png`})), at('t', 900, {type: 'text', text: some(['cites', '👍', 'near'])}), at('u', 1000, {type: 'text', text: some(['cites', 'near'])}), ...(next() < .6 ? [at('g', -10, {type: 'group', label: 'Noon', width: some([170, 400]), y: -10, height: 90})] : [])], ends = nodes.map(({id}) => id).filter(id => id !== 'c');
   const edges = Array.from({length: 7}, (_, n) => ({id: `e${n}`, fromNode: some(ends), toNode: some(ends), label: some(WORDS) ?? '', ...some([{}, {toEnd: 'none'}])})), text = JSON.stringify({nodes, edges}), typed = some(['', 'cites']);
   const rows = askAbout(readBoard(text, files), new Lines([]), nobody), wishes = rows.flatMap(row => row.says.map(item => wishOf(row, item, typed, 'B.canvas'))), lines = new Lines([]), planned = wishes.filter(item => lines.take(item)); if (planned.length < wishes.length) fewer++;
   expect([seed, await store.connectPairs(planned)]).toEqual([seed, {made: planned.length, had: 0, gone: 0}]); expect([seed, askAbout(readBoard(text, files), new Lines(store.getSnapshot().edges), nobody)]).toEqual([seed, []]); if (planned.length) await store.undo(); expect(store.getSnapshot().edges).toEqual([]);
  }
  expect(fewer).toBeGreaterThan(5);
 });
});
