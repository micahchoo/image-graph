import type {EdgeRecord, GraphSnapshot} from './types';
import {NO_WORDS} from './board';
import {companionPath} from './links';
import {relationOf} from './properties';
import type {NotePlaces} from './suggestions';
import type {Facts} from './facts';

/** What some images share, and nobody drew a line for. */
export type Clue = {readonly images: readonly string[]} & ({kind: 'note'; note: string; heading: string | null} | {kind: 'property'; name: string; value: string});
/** From one image to the next: by lines, or with no line and only `clues`. */
export interface Step {from: string; to: string; lines: readonly EdgeRecord[]; clues: readonly Clue[]}
export interface Way {steps: Step[]}
type Refused = (a: string, b: string) => boolean;

/** Ways that stand beside each other. More are a list and no answer. */
const MOST = 3;
/** With more guesses than this, two images of any vault can be joined. */
const GUESSES = 3;
/** A value that more images have says little about two of them. */
export const SHARED = 40;

/** How a line lies when a person goes over it from this image. */
export function bearing({source, direction}: EdgeRecord, from: string): 'along' | 'against' | 'both' | 'none' {
 return direction === 'none' || direction === 'both' ? direction : (direction === 'forward') === (source.imageId === from) ? 'along' : 'against';
}
/** How many steps have only lines whose arrows point back. */
export const wayAgainst = ({steps}: Way): number => steps.filter(({from, lines}) => lines.length && lines.every(line => bearing(line, from) === 'against')).length;
const hasWords = (line: EdgeRecord): boolean => (relationOf(line.properties) ?? NO_WORDS) !== NO_WORDS;

/** The smallest first. Two numbers decide, and then the number of the image, so one graph gives one answer. */
class Heap {
 private readonly items: Array<readonly [far: number, dull: number, at: number, before: number]> = [];
 private less(a: number, b: number): boolean { const x = this.items[a], y = this.items[b]; for (let n = 0; n < 4; n++) if (x[n] !== y[n]) return x[n] < y[n]; return false; }
 private swap(a: number, b: number): void { const held = this.items[a]; this.items[a] = this.items[b]; this.items[b] = held; }
 push(far: number, dull: number, at: number, before: number): void { this.items.push([far, dull, at, before]); for (let n = this.items.length - 1; n; ) { const up = (n - 1) >> 1; if (!this.less(n, up)) break; this.swap(n, up); n = up; } }
 pop(): readonly [number, number, number, number] | undefined {
  const top = this.items[0], last = this.items.pop(); if (!top || !this.items.length) return top;
  this.items[0] = last!;
  for (let n = 0; ;) { let least = n; for (const child of [2 * n + 1, 2 * n + 2]) if (child < this.items.length && this.less(child, least)) least = child; if (least === n) return top; this.swap(n, least); n = least; }
 }
}
/** One guess weighs more than all the steps that a way can have, and one line without words more than all lines of a vault. */
const GUESS = 1e7, WORDLESS = 1e8;

/**
 * The images and lines of the graph at one moment, for the question how two images belong together.
 *
 * The first way has the fewest steps. Of two with the same number, it is the one whose lines have
 * words, and then the one past images with few lines: an image that is joined with everything says
 * nothing. Each other way goes past none of the images between the two that were shown before, so it
 * is another reason and not the same one with a detour.
 */
export class Net {
 /** How many lines were read. */
 readonly size: number;
 private readonly ids: string[];
 private readonly at: Map<string, number>;
 private readonly near: Array<Map<number, EdgeRecord[]>>;
 private readonly gone: Set<number>;
 constructor({images, edges}: Pick<GraphSnapshot, 'images' | 'edges'>) {
  this.ids = images.map(({id}) => id).sort(); this.at = new Map(this.ids.map((id, n) => [id, n])); this.near = this.ids.map(() => new Map<number, EdgeRecord[]>()); this.size = edges.length;
  this.gone = new Set(images.flatMap(({id, missing}) => missing ? [this.at.get(id)!] : []));
  for (const edge of edges) {
   const a = this.at.get(edge.source.imageId), b = this.at.get(edge.target.imageId); if (a === undefined || b === undefined || a === b) continue;
   const held = this.near[a].get(b); if (held) held.push(edge); else { const lines = [edge]; this.near[a].set(b, lines); this.near[b].set(a, lines); }
  }
 }

 /** Up to `most` ways by lines, and whether there are others that go past none of their images. */
 ways(from: string, to: string, most = MOST): {ways: Way[]; more: boolean} { const ways = this.search(from, to, most + 1); return {ways: ways.slice(0, most), more: ways.length > most}; }
 /** Ways that need a guess, those with the fewest guesses first. `refused` is what a person said does not belong together. */
 guesses(from: string, to: string, clues: readonly Clue[], refused: Refused, most = MOST): Way[] { return this.search(from, to, most, clues, refused); }
 /** What these two images share, the rarest first. */
 shared(a: string, b: string, clues: readonly Clue[], refused: Refused): Clue[] { return refused(a, b) ? [] : clues.filter(({images}) => images.includes(a) && images.includes(b)).sort((x, y) => x.images.length - y.images.length); }
 /** How many other images the lines lead to from this one. */
 reach(from: string): number {
  const start = this.at.get(from); if (start === undefined) return 0;
  const seen = new Set([start]); for (const at of seen) for (const next of this.near[at].keys()) seen.add(next); return seen.size - 1;
 }

 private search(from: string, to: string, most: number, clues: readonly Clue[] = [], refused: Refused = () => false): Way[] {
  const a = this.at.get(from), b = this.at.get(to), ways: Way[] = []; if (a === undefined || b === undefined || a === b) return ways;
  const hints = clues.map(({images}) => images.flatMap(id => this.at.get(id) ?? [])), of = new Map<number, number[]>();
  for (const [n, members] of hints.entries()) for (const at of members) { const held = of.get(at); if (held) held.push(n); else of.set(at, [n]); }
  // Always from the same end, so that the question from the other end has the same answer.
  const [start, end] = a < b ? [a, b] : [b, a], without = new Set<number>(); let direct = true;
  while (ways.length < most) {
   const found = this.shortest(start, end, without, direct, hints, of, refused); if (!found) break;
   if (start !== a) found.reverse();
   if (found.length === 2) direct = false; else for (const at of found.slice(1, -1)) without.add(at);
   ways.push({steps: found.slice(1).map((at, n) => this.step(found[n], at, clues, refused))});
  }
  return ways;
 }
 private step(a: number, b: number, clues: readonly Clue[], refused: Refused): Step {
  const from = this.ids[a], to = this.ids[b], lines = [...this.near[a].get(b) ?? []].sort((x, y) => Number(hasWords(y)) - Number(hasWords(x)) || (x.id < y.id ? -1 : 1));
  return {from, to, lines, clues: lines.length ? [] : this.shared(from, to, clues, refused)};
 }
 private shortest(start: number, end: number, without: ReadonlySet<number>, direct: boolean, hints: ReadonlyArray<readonly number[]>, of: ReadonlyMap<number, readonly number[]>, refused: Refused): number[] | null {
  const left = [...hints];
  const heap = new Heap(), before = new Map<number, number>(), best = new Map<number, readonly [number, number]>(); heap.push(0, 0, start, -1);
  for (let top = heap.pop(); top; top = heap.pop()) {
   const [far, dull, at, came] = top; if (before.has(at)) continue; before.set(at, came);
   if (at === end) { const way: number[] = []; for (let n = end; n !== -1; n = before.get(n)!) way.unshift(n); return way; }
   const go = (next: number, cost: number, weight: number): void => {
    if (before.has(next) || without.has(next) || !direct && at === start && next === end) return;
    const to = far + cost, so = dull + weight + (next === end ? 0 : this.near[next].size + (this.gone.has(next) ? WORDLESS : 0)), held = best.get(next);
    if (to >= (GUESSES + 1) * GUESS || held && (held[0] < to || held[0] === to && held[1] < so)) return;
    best.set(next, [to, so]); heap.push(to, so, next, at);
   };
   for (const [next, lines] of this.near[at]) go(next, 1, lines.some(hasWords) ? 0 : WORDLESS);
   // The first image of a clue that is reached is the nearest one, so the others are reached from there. Only those it may not lead to wait for the next one.
   for (const n of of.get(at) ?? []) { const wait: number[] = []; for (const next of left[n]) { if (next === at) continue; if (!direct && at === start && next === end || refused(this.ids[at], this.ids[next])) wait.push(next); else go(next, GUESS + 1, hints[n].length); } left[n] = wait; }
  }
  return null;
 }
}

/** What the notes and the properties say that images share: the places where a note shows a few of them together, and a value or a tag that a few have. */
export function cluesOf(places: NotePlaces | null, facts: Facts | null, leftOut: (note: string) => boolean = () => false): Clue[] {
 const clues: Clue[] = (places?.places ?? []).filter(({note}) => !leftOut(note)).map(({note, heading, images}) => ({kind: 'note', note, heading, images}));
 if (!facts) return clues;
 const table = facts.tables.image, out = new Set(facts.images.flatMap((image, row) => leftOut(image.metadataPath ?? companionPath(image)) ? [row] : []));
 for (const [field, column] of table.columns) {
  if (!field.startsWith('image.') && field !== 'image:tag') continue;
  for (const {text, rows: all, shown} of column.values.values()) {
   const rows = all.filter(row => !out.has(row));
   // Yes and no are answers, and nothing that two images have in common.
   if (shown || rows.length < 2 || rows.length > SHARED || /^(true|false)$/i.test(text)) continue;
   clues.push({kind: 'property', name: column.name, value: text, images: [...new Set(rows)].map(row => facts.images[row].id)});
  }
 }
 return clues;
}
