import type {Rect} from './types';
import {isRecord} from './properties';
import {asks, readPart, writeQuestion, type Question} from './question';

/** An image by its record id, with the path it had, which a person can read and which finds it when the id is not known. */
export interface ImageRef {id?: string; path: string}
export interface SavedPlace extends ImageRef {x: number; y: number; pinned: boolean;
 /** The image was not on screen at the save: too many steps away, or nothing led to it. Its place is kept for when it is back. */
 kept?: true}
export type SavedSelection = {kind: 'images'; images: ImageRef[]} | {kind: 'region' | 'edge'; id: string};

/**
 * What a person did to get a view: where they started, how far they went, what they arranged and
 * where they looked. Never what the graph says. No connection, region or property is in it, so
 * reopening it always asks the graph again.
 */
export interface SavedExploration {
 starts: ImageRef[];
 relation: string | null;
 depth: number;
 filter: string;
 expanded: ImageRef[];
 /** In groups. Absent is a web, as every block before 0.9.0. */
 arrange?: 'groups';
 places: SavedPlace[];
 selection: SavedSelection | null;
 /** The part of the layout that was in view. A rectangle and not a camera: the next pane can have another size. */
 view: Rect | null;
 /** Marks of the connections that were shown, and of the regions on the images, only to say what is different now. Null when the block does not say. */
 seen: string[] | null;
 regions: string[] | null;
 /** The height of the still picture in the note, when a person set one. */
 height?: number;
 /** A question about the images. Such a block starts from no image: the answer is asked for again each time. */
 find?: SavedFind;
}
/** What was asked, and the images it found then: a mark of each, or only how many when that is a long list. */
export interface SavedFind {question: Question; found: string[] | null; count: number | null}
/** Marks take nine characters for each image, and a note is read on a phone too. */
const MOST_MARKS = 2000, IN_A_LINE = 64;
export function savedFind(question: Question, ids: readonly string[]): SavedExploration {
 return {starts: [], relation: null, depth: 1, filter: '', expanded: [], places: [], selection: null, view: null, seen: null, regions: null,
  find: {question, count: ids.length, found: ids.length <= MOST_MARKS ? ids.map(fingerprint) : null}};
}
/** What one block says. `unread` are the lines that say nothing to this version, kept so that a save puts them back. */
export interface BlockReading {saved: SavedExploration; unread: string[]; comments: string[]; newer: boolean}

/** Bump only for a change this version could not read. */
const VERSION = 1;
const FENCE = '```';
const LANGUAGE = 'image-graph';
/** Every setting of this version. */
const KNOWN = /^\s*(exploration|height|start|depth|relation|filter|arrange|expand|selected|selected-region|selected-connection|view|place|keep|seen|seen-regions|find|found|found-count)\s*:/;
const HEADER = /^\s*exploration\s*:/;

/** Whether a block is a saved exploration. Any other block of this language is one a person wrote. */
export const isSavedBlock = (source: string): boolean => source.split('\n').some(line => HEADER.test(line));

const round = (value: number): number => Math.round(value * 100) / 100;
const oneLine = (text: string): string => text.replace(/[\r\n]+/g, ' ');
/** Text on one line, as it is where that is safe and quoted where it is not. */
const quote = (text: string): string => text !== text.trim() || /[\r\n]/.test(text) || text.startsWith('"') ? JSON.stringify(text) : text;
const unquote = (text: string): string => {
 if (!text.startsWith('"')) return text;
 const value: unknown = JSON.parse(text);
 if (typeof value !== 'string') throw new Error('Not text.');
 return value;
};
const writeRef = ({id, path}: ImageRef): string => `[[${oneLine(path)}]]${id ? ` ${id}` : ''}`;

/**
 * The lines of the block, one fact on each. A sync service merges a note by its lines, and a line
 * that was spoiled then costs only itself.
 */
export function writeBlock(saved: SavedExploration, unread: readonly string[] = [], comments: readonly string[] = []): string {
 const {selection, view} = saved, known = unread.filter(line => KNOWN.test(line));
 return [
  `exploration: ${VERSION}`,
  // A second `filter:` must not become the filter when the person clears the first one. It stays, as a remark.
  ...comments, ...known.map(line => `# not used: ${line.trim()}`),
  ...(saved.height === undefined ? [] : [`height: ${saved.height}`]),
  ...saved.starts.map(ref => `start: ${writeRef(ref)}`),
  ...(saved.find ? writeFind(saved.find) : saved.relation === null ? [`depth: ${saved.depth}`] : [`relation: ${quote(saved.relation)}`]),
  ...(saved.filter ? [`filter: ${quote(saved.filter)}`] : []),
  ...(saved.arrange ? [`arrange: ${saved.arrange}`] : []),
  ...saved.expanded.map(ref => `expand: ${writeRef(ref)}`),
  ...(selection?.kind === 'images' ? selection.images.map(ref => `selected: ${writeRef(ref)}`) : selection ? [`selected-${selection.kind === 'edge' ? 'connection' : 'region'}: ${selection.id}`] : []),
  ...(view ? [`view: ${[view.x, view.y, view.width, view.height].map(round).join(' ')}`] : []),
  ...saved.places.map(place => `${place.kept ? 'keep' : 'place'}: ${writeRef(place)} ${round(place.x)} ${round(place.y)}${place.pinned ? ' pinned' : ''}`),
  ...(saved.seen ? [`seen: ${saved.seen.join(' ')}`.trimEnd()] : []),
  ...(saved.regions ? [`seen-regions: ${saved.regions.join(' ')}`.trimEnd()] : []),
  // A setting of a later version has no effect here, and that version can still need it.
  ...unread.filter(line => !KNOWN.test(line)),
 ].join('\n');
}

function writeFind({question, found, count}: SavedFind): string[] {
 const lines = writeQuestion(question).map(part => `find: ${part}`);
 if (count !== null) lines.push(`found-count: ${count}`);
 for (let at = 0; found && at < found.length; at += IN_A_LINE) lines.push(`found: ${found.slice(at, at + IN_A_LINE).join(' ')}`);
 return lines;
}

const number = (text: string | undefined): number => {
 const value = text ? Number(text) : Number.NaN;
 if (!Number.isFinite(value)) throw new Error('Not a number.');
 return value;
};
function readRef(text: string): {ref: ImageRef; rest: string[]} {
 // Greedy: a path can hold a bracket, and what follows the link never does.
 const match = text.match(/^\[\[(.+)\]\]\s*(.*)$/);
 if (!match) throw new Error('Not a link.');
 return {ref: {path: match[1]}, rest: match[2].split(/\s+/).filter(Boolean)};
}
function readImage(text: string): ImageRef {
 const {ref, rest} = readRef(text);
 if (rest.length > 1) throw new Error('More than a link and an id.');
 return {...ref, path: ref.path.split('|')[0], ...(rest[0] ? {id: idIn(rest[0])} : {})};
}
/** An id has a digit or a hyphen in it. A word that a person wrote behind the link is not one. */
const idIn = (word: string): string => { if (/^\p{L}{2,}$/u.test(word)) throw new Error('Not an id.'); return word; };
function readPlace(text: string): SavedPlace {
 const {ref, rest} = readRef(text), pinned = rest.at(-1) === 'pinned';
 if (pinned) rest.pop();
 if (rest.length < 2 || rest.length > 3) throw new Error('A place is two numbers.');
 const y = number(rest.pop()), x = number(rest.pop());
 return {...ref, ...(rest[0] ? {id: idIn(rest[0])} : {}), x, y, pinned};
}
const keyOf = (ref: ImageRef): string => ref.id ?? ref.path;

/**
 * Read a block line by line. It never throws for what a line holds: a line that cannot be read is
 * named in `unread`, and so is one that another line has already answered: two devices that saved at
 * once can leave a line twice, and the first one holds. Nothing is dropped without being named.
 */
export function readBlock(source: string): BlockReading {
 const saved: SavedExploration = {starts: [], relation: null, depth: 1, filter: '', expanded: [], places: [], selection: null, view: null, seen: null, regions: null};
 const reading: BlockReading = {saved, unread: [], comments: [], newer: false}, once = new Set<string>(), noUse: string[] = [], clauses: Question['clauses'][number][] = [], texts: string[] = [], found: string[] = [];
 let count: number | null = null;
 const add = <T extends ImageRef>(list: T[], ref: T) => { if (list.some(item => keyOf(item) === keyOf(ref))) throw new Error('Said before.'); list.push(ref); };
 for (const line of source.split(/\r?\n/)) {
  if (!line.trim()) continue;
  if (line.trim().startsWith('#')) { reading.comments.push(line); continue; }
  try {
   const pair = line.trim().match(/^([\w-]+)\s*:\s*(.*)$/);
   if (!pair) throw new Error('Not a setting.');
   const [, key, value] = pair;
   if (key === 'start') { add(saved.starts, readImage(value)); noUse.push(line); continue; }
   if (key === 'find') { const part = readPart(value); if (typeof part === 'string') texts.push(part); else clauses.push(part); continue; }
   if (key === 'found') { const marks = value.split(/\s+/).filter(Boolean); if (!marks.every(mark => /^[0-9a-f]{8}$/.test(mark))) throw new Error('Not marks.'); found.push(...marks); continue; }
   if (key === 'expand') { add(saved.expanded, readImage(value)); continue; }
   if (key === 'place' || key === 'keep') { add(saved.places, {...readPlace(value), ...(key === 'keep' ? {kept: true} : {})}); continue; }
   if (key === 'selected') {
    const ref = readImage(value);
    if (!saved.selection) saved.selection = {kind: 'images', images: [ref]};
    else if (saved.selection.kind === 'images') add(saved.selection.images, ref);
    else throw new Error('Something else is selected.');
    continue;
   }
   if (once.has(key)) throw new Error('Said before.');
   if (key === 'found-count') { count = number(value); if (!Number.isInteger(count) || count < 0) { count = null; throw new Error('Not a count.'); } }
   else if (key === 'exploration') reading.newer = number(value) > VERSION;
   else if (key === 'depth') { const depth = number(value); if (![0, 1, 2, 3].includes(depth)) throw new Error('From 0 to 3.'); saved.depth = depth; noUse.push(line); }
   else if (key === 'relation' || key === 'filter') { const text = unquote(value); if (!text) throw new Error('No relation.'); saved[key] = text; }
   else if (key === 'arrange') { if (value !== 'groups' && value !== 'web') throw new Error('Not an arrangement.'); if (value === 'groups') saved.arrange = value; }
   else if (key === 'height') { const height = number(value.replace(/px$/, '')); if (height < 120 || height > 900) throw new Error('From 120 to 900.'); saved.height = Math.round(height); }
   else if (key === 'selected-region' || key === 'selected-connection') { if (!value || /\s/.test(value) || saved.selection) throw new Error('No id, or something else is selected.'); saved.selection = {kind: key === 'selected-region' ? 'region' : 'edge', id: value}; }
   else if (key === 'view') {
    const [x, y, width, height, ...more] = value.split(/\s+/).map(number);
    if (more.length || height === undefined || width <= 0 || height <= 0) throw new Error('Four numbers.');
    saved.view = {x, y, width, height};
   } else if (key === 'seen' || key === 'seen-regions') { const marks = value.split(/\s+/).filter(Boolean); if (!marks.every(mark => /^[0-9a-f]{8}(-[0-9a-f]{8})?$/.test(mark))) throw new Error('Not marks.'); saved[key === 'seen' ? 'seen' : 'regions'] = marks; }
   else throw new Error('Not a setting of this version.');
   once.add(key);
  } catch { reading.unread.push(line); }
 }
 const question = {clauses, text: texts.join(' ')};
 // A list of marks that is not as long as its count was cut or merged, and says nothing for sure.
 if (asks(question)) saved.find = {question, count, found: count !== null && found.length === count ? [...new Set(found)] : null};
 // A relation has no starts and no steps, and a block for one has no lines for them.
 if (saved.relation !== null) { reading.unread.push(...noUse); saved.starts = []; saved.depth = 1; }
 return reading;
}

/** Eight characters that stand for an id or for what a record says. Enough to tell what is different, and no use for anything else. */
export function fingerprint(id: string): string {
 let hash = 2166136261;
 for (let at = 0; at < id.length; at++) hash = Math.imul(hash ^ id.charCodeAt(at), 16777619);
 return (hash >>> 0).toString(16).padStart(8, '0');
}

/** One record as a mark: which one it is, and what it says. */
export const markOf = (id: string, says: unknown): string => `${fingerprint(id)}-${fingerprint(canonical(says))}`;
/** The same words for the same value, whatever the order its properties were read in. */
const canonical = (value: unknown): string => JSON.stringify(value, (_key, item: unknown) => isRecord(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : 1)) : item) ?? '';

/** Where the block of a saved exploration is in its note. `cut` is a block that never ends, so what followed is not known. */
export type FoundBlock = {start: number; end: number; source: string; cut: boolean};
export function findBlock(text: string): FoundBlock | null {
 let at = 0, open: {fence: string; ours: boolean; start: number} | null = null;
 for (const line of text.split('\n')) {
  const start = at, bare = line.replace(/\r$/, ''); at += line.length + 1;
  if (!open) {
   const fence = bare.match(/^ {0,3}(`{3,}|~{3,})\s*(.*)$/);
   if (fence && !(fence[1][0] === '`' && fence[2].includes('`'))) open = {fence: fence[1], ours: fence[1] === FENCE && fence[2].trim() === LANGUAGE && !/^ /.test(bare), start: at};
  } else {
   const close = bare.match(/^ {0,3}(`{3,}|~{3,})\s*$/)?.[1];
   if (!close || close[0] !== open.fence[0] || close.length < open.fence.length) continue;
   const source = text.slice(open.start, start);
   if (open.ours && isSavedBlock(source)) return {start: open.start, end: start, source, cut: false};
   open = null;
  }
 }
 if (!open?.ours) return null;
 const source = text.slice(open.start);
 return isSavedBlock(source) ? {start: open.start, end: text.length, source, cut: true} : null;
}
/** The note with another block in the place of the old one, and every other character as it was. */
export function replaceBlock(text: string, found: FoundBlock, block: string): string {
 const newline = found.source.includes('\r\n') ? '\r\n' : '\n';
 return text.slice(0, found.start) + block.split('\n').join(newline) + newline + text.slice(found.end);
}

/** The property that marks the note of a saved exploration, so that it is found wherever a person files it. */
export const MARK_KEY = 'image_graph', MARK = 'exploration';
/**
 * A new note. The links are properties because Obsidian follows those when an image is renamed, and
 * lists the note in the backlinks of the image. Where an exploration starts never changes, so
 * nothing has to write them again.
 */
export function newNote(saved: SavedExploration, block: string): string {
 return ['---', `${MARK_KEY}: ${MARK}`,
  ...(saved.starts.length ? ['starts_from:', ...saved.starts.map(ref => `  - ${JSON.stringify(`[[${oneLine(ref.path)}]]`)}`)] : []),
  ...(saved.relation === null ? [] : [`relation: ${JSON.stringify(saved.relation)}`]),
  // Obsidian puts the cursor on the first line, and a block with the cursor in it shows its text and not its picture.
  '---', '', FENCE + LANGUAGE, block, FENCE, ''].join('\n');
}
