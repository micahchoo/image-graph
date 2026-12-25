import type {EdgeRecord} from './types';
import type {Twin} from './twins';
import {pairKey, type Pair} from './suggestions';

/** What the second image of two is to the first one. */
export type Bond = 'same' | /** It is cut out of the first one. */ 'part' | /** The first one is cut out of it. */ 'whole' | /** It only looks alike. */ 'alike';
/** Two images that were compared with each other. A line and its word come from here and from nowhere else. */
export interface Link {a: string; b: string; bond: Bond}
/** One question. `copies` look the same, the one with the most pixels first. `parts` are an image and what is cut out of it: two parts of one sheet are nothing to each other. `one` is one image beside the one that was asked about. */
export interface TwinGroup {key: string; kind: 'copies' | 'parts' | 'one'; images: string[]; links: Link[]; /** Lines that are there between its images. */ lines: Pair[]}
type Say = (a: string, b: string) => boolean;

const linkFrom = ({a, b, verdict}: Twin, first: string): Link => ({a: first, b: first === a ? b : a, bond: verdict.kind === 'same' ? 'same' : (verdict.inner === 'a') === (a === first) ? 'whole' : 'part'});

/** Which images a chain of links joins. */
class Joined {
 private readonly up = new Map<string, string>();
 private top(id: string): string { let at = id; for (let next = this.up.get(at); next !== undefined; next = this.up.get(at)) at = next; return at; }
 /** False when they were joined already. */
 join(a: string, b: string): boolean { const p = this.top(a), q = this.top(b); if (p === q) return false; this.up.set(p, q); return true; }
}
/** The lines that a yes makes when these images are taken out: as few as join the copies, and one for each part. */
export function linesOf({kind, links, lines}: TwinGroup, out: ReadonlySet<string> = new Set()): Link[] {
 const stays = (a: string, b: string) => !out.has(a) && !out.has(b), there = lines.filter(([a, b]) => stays(a, b)), left = links.filter(({a, b}) => stays(a, b));
 if (kind !== 'copies') { const had = new Set(there.map(([a, b]) => pairKey(a, b))); return left.filter(({a, b}) => !had.has(pairKey(a, b))); }
 // A chain of lines inside the group already says that these belong together.
 const joined = new Joined(); for (const [a, b] of there) joined.join(a, b);
 return left.filter(({a, b}) => joined.join(a, b));
}
/** What a no says when these images are taken out. A copy that is not one of them is like none of them. */
export function refusalsOf({kind, images, links}: TwinGroup, out: ReadonlySet<string>): Pair[] {
 const pairs: Pair[] = kind === 'copies' ? images.flatMap((a, n) => images.slice(n + 1).map(b => [a, b] as const)) : links.map(({a, b}) => [a, b] as const);
 return pairs.filter(([a, b]) => out.has(a) || out.has(b));
}

/**
 * Put pairs together, so that a picture that is there five times is one question and not ten. An
 * image that somebody refused beside one of the others, or that was compared with it and is not like
 * it, is asked about in a row of its own with the one that it is like.
 */
export function groupTwins(twins: readonly Twin[], pixels: (id: string) => number, edges: readonly EdgeRecord[], refused: Say, unlike: Say): TwinGroup[] {
 const open = twins.filter(({a, b}) => !refused(a, b)), size = new Map(open.flatMap(({a, b}) => [a, b]).map(id => [id, pixels(id)])), larger = (a: string, b: string) => size.get(b)! - size.get(a)! || (a < b ? -1 : 1), order = [...size.keys()].sort(larger);
 const lines = new Map<string, string[]>(); for (const {source: {imageId: a}, target: {imageId: b}} of edges) { lines.set(a, [...lines.get(a) ?? [], b]); lines.set(b, [...lines.get(b) ?? [], a]); }
 const linesIn = (images: readonly string[]): Pair[] => images.flatMap((a, n) => (lines.get(a) ?? []).filter(b => images.indexOf(b) > n).map(b => [a, b] as const));
 const next = new Map<string, Map<string, Twin>>(), put = (from: string, to: string, twin: Twin) => { const held = next.get(from); if (held) held.set(to, twin); else next.set(from, new Map([[to, twin]])); }, parts = new Map<string, Twin[]>(), out: TwinGroup[] = [];
 for (const twin of open) if (twin.verdict.kind === 'same') { put(twin.a, twin.b, twin); put(twin.b, twin.a, twin); } else { const whole = twin.verdict.inner === 'a' ? twin.b : twin.a; parts.set(whole, [...parts.get(whole) ?? [], twin]); }
 const add = (kind: 'copies' | 'parts', images: string[], links: Link[]) => { const group: TwinGroup = {key: `${kind} ${images.join(' ')}`, kind, images, links, lines: linesIn(images)}; if (linesOf(group).length) out.push(group); };
 const told = new Set<string>(), untold = (id: string) => [...next.get(id)?.keys() ?? []].filter(other => !told.has(pairKey(id, other))).sort(larger);
 for (const first of order) {
  while (untold(first).length) {
   const images = [first]; for (const at of images) for (const id of untold(at)) if (!images.includes(id) && images.every(other => !refused(other, id) && !unlike(other, id))) images.push(id);
   // The links to the largest one come first, and lines are made of them when they can be.
   const links = images.flatMap((a, n) => images.slice(n + 1).flatMap(b => { const twin = next.get(a)?.get(b); return twin ? [linkFrom(twin, a)] : []; }));
   for (const {a, b} of links) told.add(pairKey(a, b));
   add('copies', images, links);
  }
 }
 for (const whole of order) { const links = (parts.get(whole) ?? []).map(twin => linkFrom(twin, whole)).sort((p, q) => larger(p.b, q.b)); if (links.length) add('parts', [whole, ...links.map(({b}) => b)], links); }
 return out;
}

/** What is asked about one image: each twin alone, then what only looks alike. */
export function twinsOf(id: string, twins: readonly Twin[], alike: readonly string[], edges: readonly EdgeRecord[], refused: Say): {rows: TwinGroup[]; /** Twins with a line to it already. */ connected: string[]} {
 const lines = new Set(edges.map(({source, target}) => pairKey(source.imageId, target.imageId))), connected: string[] = [], rows: TwinGroup[] = [], place: Record<Bond, number> = {same: 0, part: 1, whole: 1, alike: 2};
 const found: Link[] = [...twins.filter(({a, b}) => a === id || b === id).map(twin => linkFrom(twin, id)), ...alike.map(b => ({a: id, b, bond: 'alike' as const}))];
 for (const link of found.sort((p, q) => place[p.bond] - place[q.bond])) {
  if (refused(id, link.b)) continue;
  if (lines.has(pairKey(id, link.b))) { if (link.bond !== 'alike') connected.push(link.b); continue; }
  rows.push({key: `${id} ${link.b}`, kind: 'one', images: [id, link.b], links: [link], lines: []});
 }
 return {rows, connected};
}
/** The word on a line, when nobody writes a better one, and the end that the arrow goes to. It says no more than the window does: the pixels look the same, and nobody knows whether it is the same picture. */
export const WORDS: Record<Bond, {relation: string; direction: EdgeRecord['direction']}> = {same: {relation: 'looks the same as', direction: 'none'}, part: {relation: 'part of', direction: 'reverse'}, whole: {relation: 'part of', direction: 'forward'}, alike: {relation: 'resembles', direction: 'none'}};
