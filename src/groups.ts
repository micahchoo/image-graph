// A large exploration as groups of images in rows. A web of lines answers “which belong together”
// up to some forty images; above that the lines cover each other and the images are a few pixels
// wide. Here the place of an image says what the lines said. A group is only what the connections
// say: images that a chain of connections joins, or images with the same reason. Nothing is guessed.

import type {EdgeRecord, ImageRecord, Point, Rect} from './types';
import {relationOf} from './properties';
import {gridSize} from './layout';
import type {Neighborhood} from './traversal';

/** Why images stand together. `by` is the label, when the connections of one label are all that is shown: the images can then have others. Empty when that label has another name now. */
type Reason =
 /** The one image that the exploration started from. `ties` is how many images it is connected with. */
 | {kind: 'start'; ties: number}
 /** A chain of connections joins every one of them, and none joins them to another group. `most` is the one with the most neighbours, when there is one. */
 | {kind: 'joined'; most?: {id: string; ties: number}; by?: string}
 | {kind: 'pairs'; by?: string}
 | {kind: 'alone'; by?: string}
 /** They lead back by connections with these labels, `hop` steps from the start. */
 | {kind: 'why'; hop: number; relations: string[]};
export interface Group {images: string[]; reason: Reason; /** The title and the images. */ box: Rect}
/** `strip` is the height of a title. It grows with the sheet, so that a title can be read when all of it is in view. */
export interface Sheet {groups: Group[]; positions: Map<string, Rect>; strip: number}

/** Between two rows of images: the room for their names. */
export const ROW_GAP = 56;
const GAP_X = 32, PAD = 36, BETWEEN = 90;
/** The narrowest group, in heights of a title: room for its number, and for the word that says that a number counts pairs. */
const LEAST = 1.8, LEAST_PAIRS = 5;
/** The two of a pair stand closer than two pairs. */
const PAIR_GAP = 10, PAIRS_GAP = 110;
/** Width to height of the whole sheet, and of one group in it. */
const SHEET_SHAPE = 1.7, GROUP_SHAPE = 1.9, STRIP = .034;
const NO_LABEL = 'no label';
const labelOf = (edge: EdgeRecord): string => relationOf(edge.properties) ?? NO_LABEL;
const collator = new Intl.Collator(undefined, {numeric: true});

type Sorted = Omit<Group, 'box'>;
/** Neighbours of each image. An image that is connected with itself has no neighbour by that. */
function neighbours(graph: Pick<Neighborhood, 'ids' | 'edges'>): Map<string, Set<string>> {
 const map = new Map(graph.ids.map(id => [id, new Set<string>()]));
 for (const {source: {imageId: a}, target: {imageId: b}} of graph.edges) if (a !== b) { map.get(a)?.add(b); map.get(b)?.add(a); }
 return map;
}

/** What a chain of connections joins. The image with the most neighbours comes first, then what it is connected with, then the next step. */
function byChain(ids: readonly string[], near: ReadonlyMap<string, ReadonlySet<string>>, rank: ReadonlyMap<string, number>, label: string | null): Sorted[] {
 const by = label === null ? {} : {by: label};
 const joined: Sorted[] = [], pairs: string[] = [], alone: string[] = [], seen = new Set<string>();
 const ties = (id: string) => near.get(id)?.size ?? 0, inOrder = (list: Iterable<string>) => [...list].sort((a, b) => rank.get(a)! - rank.get(b)!);
 for (const start of [...ids].sort((a, b) => ties(b) - ties(a) || rank.get(a)! - rank.get(b)!)) {
  if (seen.has(start)) continue;
  seen.add(start);
  const images = [start]; let next = 0;
  for (let at = 0; at < images.length; at++) {
   for (const id of inOrder(near.get(images[at]) ?? [])) if (!seen.has(id)) { seen.add(id); images.push(id); }
   if (at) next = Math.max(next, ties(images[at]));
  }
  if (images.length === 1) alone.push(start);
  else if (images.length === 2) pairs.push(...images);
  // With two at the top, to name one of them would say too much.
  else joined.push({images, reason: {kind: 'joined', ...by, ...(ties(start) > next ? {most: {id: start, ties: ties(start)}} : {})}});
 }
 joined.sort((a, b) => b.images.length - a.images.length);
 return [...joined, ...(pairs.length ? [{images: pairs, reason: {kind: 'pairs' as const, ...by}}] : []), ...(alone.length ? [{images: inOrder(alone), reason: {kind: 'alone' as const, ...by}}] : [])];
}

/** Around one image: by the labels of the connections that lead one step back to it. An image with two labels is in the group of both, so it stands once. */
function byReason(graph: Neighborhood, start: string, ties: number, rank: ReadonlyMap<string, number>): Sorted[] {
 const labels = new Map<string, Set<string>>(), hop = (id: string) => graph.distances.get(id) ?? 0;
 for (const edge of graph.edges) {
  const a = edge.source.imageId, b = edge.target.imageId, far = hop(a) > hop(b) ? a : hop(b) > hop(a) ? b : null;
  if (far) labels.set(far, (labels.get(far) ?? new Set()).add(labelOf(edge)));
 }
 const groups = new Map<string, Sorted & {reason: Extract<Reason, {kind: 'why'}>}>();
 for (const id of [...graph.ids].sort((a, b) => rank.get(a)! - rank.get(b)!)) {
  if (id === start) continue;
  const relations = [...labels.get(id) ?? []].sort(collator.compare.bind(collator)), key = JSON.stringify([hop(id), relations]), held = groups.get(key);
  if (held) held.images.push(id); else groups.set(key, {images: [id], reason: {kind: 'why', hop: hop(id), relations}});
 }
 return [{images: [start], reason: {kind: 'start', ties}}, ...[...groups.values()].sort((a, b) => a.reason.hop - b.reason.hop || b.images.length - a.images.length || collator.compare(a.reason.relations.join(), b.reason.relations.join()))];
}

/** The groups of an exploration and a place for each of their images. `label` is given when the connections of that label are the exploration. The same graph gives the same sheet on every device. */
export function sheetOf(images: readonly ImageRecord[], graph: Neighborhood, start: string | null, label: string | null = null): Sheet {
 const byId = new Map(images.map(image => [image.id, image])), paths = [...graph.ids].sort((a, b) => collator.compare(byId.get(a)?.path ?? a, byId.get(b)?.path ?? b));
 const rank = new Map(paths.map((id, at) => [id, at])), near = neighbours(graph);
 const sorted = start !== null && rank.has(start) ? byReason(graph, start, near.get(start)?.size ?? 0, rank) : byChain(graph.ids, near, rank, label);
 return place(sorted, id => { const size = gridSize(byId.get(id)); return start === id ? {width: size.width * 2, height: size.height * 2} : size; });
}

type Size = {width: number; height: number};
/** The images of one group in rows, from its own corner on. */
function rowsOf({images, reason}: Sorted, sizeOf: (id: string) => Size): Size & {places: Map<string, Rect>} {
 const area = images.reduce((sum, id) => sum + (sizeOf(id).width + GAP_X) * (sizeOf(id).height + ROW_GAP), 0), wide = Math.sqrt(area * GROUP_SHAPE), places = new Map<string, Rect>(), step = reason.kind === 'pairs' ? 2 : 1;
 let x = 0, y = 0, tall = 0, width = 0;
 for (let at = 0; at < images.length; at += step) {
  const unit = images.slice(at, at + step).map(id => ({id, ...sizeOf(id)})), need = unit.reduce((sum, cell) => sum + cell.width + PAIR_GAP, -PAIR_GAP);
  if (x && x + need > wide) { y += tall + ROW_GAP; x = 0; tall = 0; }
  for (const {id, width: w, height} of unit) { places.set(id, {x, y, width: w, height}); x += w + PAIR_GAP; tall = Math.max(tall, height); }
  width = Math.max(width, x - PAIR_GAP); x += (step === 2 ? PAIRS_GAP : GAP_X) - PAIR_GAP;
 }
 return {places, width, height: y + tall};
}

/** Groups beside each other, the first at the top left. Low ones stand in a column beside a high one, so that little of the sheet is empty. */
function place(sorted: readonly Sorted[], sizeOf: (id: string) => Size): Sheet {
 const blocks = sorted.map(group => ({group, ...rowsOf(group, sizeOf)}));
 const area = blocks.reduce((sum, block) => sum + (block.width + PAD * 2 + BETWEEN) * (block.height + PAD + ROW_GAP + BETWEEN), 0);
 const width = Math.max(Math.sqrt(area * SHEET_SHAPE), ...blocks.map(block => block.width + PAD * 2)), strip = Math.max(64, Math.round(width * STRIP));
 const sheet: Sheet = {groups: [], positions: new Map(), strip};
 let top = 0, shelf = 0, left = 0, column = 0, y = 0;
 for (const {group, places, ...size} of blocks) {
  const w = Math.max(size.width + PAD * 2, strip * (group.reason.kind === 'pairs' ? LEAST_PAIRS : LEAST)), h = size.height + PAD + ROW_GAP + strip;
  if (!(column && w <= column && y + h <= top + shelf)) {
   if (column) { left += column + BETWEEN; column = 0; }
   if (left && left + w > width) { top += shelf + BETWEEN; left = 0; shelf = 0; }
   column = w; y = top; shelf = Math.max(shelf, h);
  }
  sheet.groups.push({...group, box: {x: left, y, width: w, height: h}});
  for (const [id, at] of places) sheet.positions.set(id, {...at, x: left + PAD + at.x, y: y + strip + PAD + at.y});
  y += h + BETWEEN;
 }
 return sheet;
}

const count = (n: number, one: string): string => `${n.toLocaleString()} ${one}${n === 1 ? '' : 's'}`;
const list = (names: readonly string[]): string => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
/** What to write over a group: all of it first, then shorter ways for a group that is narrow on the screen. */
export function groupTitle({images, reason}: Pick<Group, 'images' | 'reason'>, nameOf: (id: string) => string): string[] {
 const n = images.length, size = count(n, 'image');
 const by = !('by' in reason) || reason.by === undefined ? '' : reason.by ? ` by “${reason.by}”` : ' here';
 switch (reason.kind) {
  case 'start': return [`${nameOf(images[0])} · connected with ${count(reason.ties, 'image')}`, nameOf(images[0])];
  case 'joined': {
   if (!reason.most) return [size, n.toLocaleString()];
   const most = nameOf(reason.most.id), ties = reason.most.ties.toLocaleString();
   return [`${size} · ${most} is connected with ${ties} of them${by}`, `${size} · ${most} with ${ties}`, size, n.toLocaleString()];
  }
  case 'pairs': return [`${count(n / 2, 'pair')}, ${n === 2 ? '' : 'each '}connected only with each other${by || ' here'}`, count(n / 2, 'pair')];
  case 'alone': return [`${size} · no connection with another image${by}`, size, n.toLocaleString()];
  case 'why': { const why = `${reason.hop > 1 ? `${reason.hop} hops, ` : ''}${list(reason.relations)}`; return [`${why} · ${size}`, `${why} · ${n.toLocaleString()}`, why]; }
 }
}
/** How many groups a chain of connections makes. */
const chainsIn = (groups: readonly Group[]): number => groups.reduce((sum, {images, reason}) => sum + (reason.kind === 'joined' ? 1 : reason.kind === 'pairs' ? images.length / 2 : 0), 0);

/** The images one is connected with, and with how many of them by each label. An image with two labels counts in both. */
export function tiesOf(edges: readonly EdgeRecord[], id: string): {ids: ReadonlySet<string>; by: Array<[string, number]>} {
 const all = new Set<string>(), by = new Map<string, Set<string>>();
 for (const edge of edges) {
  const a = edge.source.imageId, b = edge.target.imageId, other = a === id ? b : b === id ? a : null;
  if (other === null || other === id) continue;
  all.add(other); by.set(labelOf(edge), (by.get(labelOf(edge)) ?? new Set()).add(other));
 }
 return {ids: all, by: [...by].map(([label, ids]): [string, number] => [label, ids.size]).sort((a, b) => b[1] - a[1] || collator.compare(a[0], b[0]))};
}
/** A long list of labels is in the panel, and here only its first part. */
const LABELS = 8;
/**
 * How one image is connected, in words. `unlined` is how many of its connections have no line on the
 * canvas. `bright` is what the canvas leaves bright because of these connections, or null when
 * something else decides that: the words then say nothing about it.
 */
export function tiesText(name: string, {ids, by}: ReturnType<typeof tiesOf>, {unlined, filter, bright}: {unlined: number; filter: string; bright: ReadonlySet<string> | null}): string {
 const labels = by.slice(0, LABELS).map(([label, n]) => `${label} ${n.toLocaleString()}`).join(', '), more = by.length > LABELS ? ` and ${count(by.length - LABELS, 'more label')}` : '';
 const lit = bright ? [...ids].filter(id => bright.has(id)).length : 0, of = filter ? ` by “${filter}”` : '';
 const rest = unlined ? ` These are ${count(unlined, 'connection')}${of}, too many to draw as lines.` : '';
 const shine = !bright || !ids.size ? '' : lit === ids.size ? ' The connected images stay bright.' : lit ? ` The ${count(lit, 'image')}${of} stay${lit === 1 ? 's' : ''} bright.` : ` None of them is connected${of}.`;
 return `“${name}” is connected with ${count(ids.size, 'image')} here${labels ? `: ${labels}${more}` : ''}.${rest}${shine}`;
}
/** What the groups on screen are, in words. */
export function sheetText(groups: readonly Group[], {images, start, relation, renamed}: {images: number; start?: string; relation?: string; renamed?: boolean}): string {
 const hint = 'Select a title to take its images, or an image to see how it is connected.';
 if (start !== undefined) return `${count(images, 'image')}, by the connections that lead to “${start}”. ${hint}`;
 const what = relation === undefined ? '' : `${renamed ? 'Connections that were labelled' : 'Every connection labelled'} “${relation}” · `, chains = chainsIn(groups), alone = groups.find(({reason}) => reason.kind === 'alone')?.images.length ?? 0;
 return `${what}${count(images, 'image')} in ${count(chains, 'group')}${alone ? `, and ${alone.toLocaleString()} of them in none` : ''}. ${chains > 1 ? 'No connection shown here leads from one group to another. ' : ''}${hint}`;
}

/** All of the groups, with their titles. */
export function sheetBounds({groups}: Pick<Sheet, 'groups'>): Rect | null {
 if (!groups.length) return null;
 const right = Math.max(...groups.map(({box}) => box.x + box.width)), bottom = Math.max(...groups.map(({box}) => box.y + box.height));
 return {x: 0, y: 0, width: right, height: bottom};
}
/** The title of a group is what a press on it means: every image under it. */
export const titleAt = (sheet: Sheet, p: Point): Group | null => sheet.groups.find(({box}) => p.x >= box.x && p.x <= box.x + box.width && p.y >= box.y && p.y <= box.y + sheet.strip) ?? null;
