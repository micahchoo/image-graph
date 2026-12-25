import type {EdgeRecord} from './types';
import {PLUGIN_ROOT, baseName} from './links';

/** More images than this in one place are a collection, and lines between all of them say nothing. */
export const PLACE_LIMIT = 4;
/** As much as stands between two images of one line, one list or one row of a table. A word with its spaces is longer. */
const BESIDE = 6;

export interface ShownImage {id: string; from: number; to: number}
/** What Obsidian knows of a note: its headings and the images that it shows, in order. */
export interface NoteImages {path: string; changed: number; headings: ReadonlyArray<{text: string; at: number}>; images: readonly ShownImage[]}
export type How = 'beside' | 'heading' | 'note';
/** Images that a person put together in one place of a note. */
export interface NotePlace {note: string; changed: number; heading: string | null; how: How; images: string[]}
export type Pair = readonly [string, string];
/** A place that is worth a question. `pairs` are the lines that it would make: no line is there, and nobody refused one. */
export interface Place extends NotePlace {key: string; pairs: Pair[]; /** Other notes that show the same images together. */ also: number}
export interface NotePlaces {places: NotePlace[]; /** Notes with more images in one place than a question can hold. */ large: string[]}

export const pairKey = (a: string, b: string): string => a < b ? `${a} ${b}` : `${b} ${a}`;
const pairsOf = (images: readonly string[]): Pair[] => images.flatMap((a, n) => images.slice(n + 1).map(b => [a, b] as const));

/**
 * The places of one note. The images under one heading are one place when they are few. When they are
 * many, only those that stand side by side are, because a day of screenshots is no reason for a line.
 */
export function placesIn({path, changed, headings, images}: NoteImages): {places: NotePlace[]; large: boolean} {
 const parts = new Map<number, ShownImage[]>(), places: NotePlace[] = []; let large = false;
 for (const image of images) { const part = headings.filter(({at}) => at <= image.from).length; parts.set(part, [...parts.get(part) ?? [], image]); }
 for (const [part, all] of parts) {
  const heading = headings[part - 1]?.text ?? null, runs: ShownImage[][] = [];
  for (const image of all) { const run = runs.at(-1); if (run && image.from - run.at(-1)!.to <= BESIDE) run.push(image); else runs.push([image]); }
  const add = (shown: readonly ShownImage[], how: How) => {
   const ids = [...new Set(shown.map(({id}) => id))];
   if (ids.length > PLACE_LIMIT) large = true; else if (ids.length > 1) places.push({note: path, changed, heading, how, images: ids});
  };
  if (new Set(all.map(({id}) => id)).size <= PLACE_LIMIT) add(all, runs.length === 1 ? 'beside' : heading === null ? 'note' : 'heading');
  else for (const run of runs) add(run, 'beside');
 }
 return {places, large};
}

/** Every place of the vault, one note for each step, so that a key or a frame can come between. */
export function* readPlaces(notes: Iterable<() => NoteImages | null>): Generator<void, NotePlaces> {
 const all: NotePlaces = {places: [], large: []};
 for (const read of notes) { const note = read(); if (note && note.images.length > 1) { const {places, large} = placesIn(note); all.places.push(...places); if (large) all.large.push(note.path); } yield; }
 return all;
}

/** What is left to decide, the images that stand side by side first and then the notes that changed last. */
export function suggest(places: readonly NotePlace[], edges: readonly EdgeRecord[], refused: (a: string, b: string) => boolean, leftOut: (note: string) => boolean = () => false): Place[] {
 const lines = new Set(edges.map(({source, target}) => pairKey(source.imageId, target.imageId))), asked = new Map<string, Place>(), out: Place[] = [];
 const order = [...places].sort((a, b) => Number(b.how === 'beside') - Number(a.how === 'beside') || b.changed - a.changed || (a.note < b.note ? -1 : a.note > b.note ? 1 : 0));
 for (const place of order) {
  if (leftOut(place.note) || joined(place.images, lines)) continue;
  const open = pairsOf(place.images).filter(([a, b]) => !lines.has(pairKey(a, b)) && !refused(a, b)), pairs = open.filter(([a, b]) => !asked.has(pairKey(a, b)));
  if (!pairs.length) { const first = open.length ? asked.get(pairKey(...open[0])) : undefined; if (first && first.note !== place.note) first.also++; continue; }
  const found: Place = {...place, pairs, also: 0, key: `${place.note}\n${place.images.join(' ')}`};
  for (const [a, b] of pairs) asked.set(pairKey(a, b), found);
  out.push(found);
 }
 return out;
}

/** Whether a chain of lines leads through all of them already. The graph then knows that they belong together. */
function joined(images: readonly string[], lines: ReadonlySet<string>): boolean {
 const seen = new Set([images[0]]);
 for (const at of seen) for (const next of images) if (!seen.has(next) && lines.has(pairKey(at, next))) seen.add(next);
 return seen.size === images.length;
}

/** The answer to one place: a line for each two images that stay, and a refusal for each two of which one was taken out. */
export function answer(place: Place, out: ReadonlySet<string>): {connect: Pair[]; refuse: Pair[]} {
 const stays = ([a, b]: Pair) => !out.has(a) && !out.has(b);
 return {connect: place.pairs.filter(stays), refuse: place.pairs.filter(pair => !stays(pair))};
}

/** The plugin's own notes show images too, and nobody put those together. */
export const isOwnNote = (path: string, front: Record<string, unknown> | undefined): boolean => path.startsWith(`${PLUGIN_ROOT}/`) || front?.image_graph_id !== undefined;
export const folderOf = (path: string): string => path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';

export function placeText({how, also}: Place): string {
 const where = {beside: 'Side by side', heading: 'Under one heading', note: 'In one note'}[how];
 return also ? `${where}, also in ${also === 1 ? '1 other note' : `${also.toLocaleString()} other notes`}` : where;
}
const names = (paths: readonly string[]): string => paths.length > 2 ? `“${baseName(paths[0])}” and ${(paths.length - 1).toLocaleString()} more` : paths.map(path => `“${baseName(path)}”`).join(' and ');
/** What is not asked about, so that nobody looks for it. */
export function largeText(large: readonly string[]): string {
 return large.length ? `Not here: more than ${PLACE_LIMIT} images in one place, in ${names(large)}. For those, a property says more than lines.` : '';
}
