import type {EdgeRecord, PairWish} from './types';
import {baseName} from './links';
import {isRecord, relationOf} from './properties';
import {PLACE_LIMIT, pairKey} from './suggestions';

/**
 * One line that a Canvas says: from `a` to `b`, in these words. Other words or another direction is
 * another line, and capital letters do not count. Its key is what it says, and not
 * where it stands, so an arrow that is moved, copied or drawn in another Canvas is the same one.
 */
export interface Statement {a: string; b: string; direction: 'forward' | 'both' | 'none'; words: string;
 /** Said by a place and not by an arrow. Any line between the two images answers it. */ weak?: true;
 /** The connection that this arrow was saved from, when the plugin made the Canvas. */ from?: string}
/** `arrow`: between two images. `card`: a card or a note that arrows join to images. `into`: between an image and a group. `group`: only the group. */
export type Said = 'arrow' | 'card' | 'into' | 'group';
/** What one row asks about. `name` is the text of the card, or the name of the group. */
export interface BoardRow {key: string; said: Said; name: string; images: string[]; says: Statement[]}
export interface Board {
 rows: BoardRow[];
 /** Groups and cards with more images than lines can tell of. */ large: Array<{said: 'group' | 'card'; name: string; images: string[]}>;
 /** Different images that the Canvas shows. */ images: number;
 /** Arrows that make no line: with an image at one end only, or at none, to a file that is not there, or from an image to itself. */
 without: {one: number; none: number; gone: number; self: number};
}
/** What the vault knows of the files on a Canvas. */
export interface BoardFiles {
 /** The image of the graph at this path, or the image that this note is about. */ image(path: string): string | undefined;
 /** The path of the file that a link in a text card leads to. */ leads(link: string): string | undefined;
 there(path: string): boolean;
}

/** A longer text is no name for a line. */
const LONGEST_WORDS = 60;
const SIGNS = {forward: '>', both: '=', none: '-'} as const;
const tidy = (text: unknown): string => typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';
const alike = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

export function statementKey({a, b, direction, words}: Statement): string {
 const [first, last] = direction === 'forward' || a < b ? [a, b] : [b, a]; return `${first} ${SIGNS[direction]} ${last} ${words.toLowerCase()}`;
}
/** The same line gets the same id on each device, and is known again when a person changed its words in the graph. */
export const statementId = (says: Statement): string => `canvas-${hashOf(statementKey(says))}`;
/** Two hashes of all of the text. `stableId` sees only the first half of an emoji, and must stay as it is, because images have their ids from it. */
function hashOf(text: string): string {
 let a = 2166136261, b = 5381; for (let n = 0; n < text.length; n++) { const code = text.charCodeAt(n); a = Math.imul(a ^ code, 16777619); b = Math.imul(b, 33) ^ code; }
 return [a, b].map(half => (half >>> 0).toString(16).padStart(8, '0')).join('');
}
/** The two images and the direction, without the words. */
const wayOf = (says: Statement): string => statementKey({...says, words: ''});
/** A line that goes backwards from its first end is one that goes forward from the other. */
const wayOfLine = ({source: {imageId: a}, target: {imageId: b}, direction}: EdgeRecord): string => wayOf(direction === 'reverse' ? {a: b, b: a, direction: 'forward', words: ''} : {a, b, direction, words: ''});
/** What a line is called when nobody has a word for it. */
export const NO_WORDS = 'related to';
const SAME_GROUP = 'same group';

interface Node {id: string; type: string; x: number; y: number; width: number; height: number; raw: Record<string, unknown>}
type End = {is: 'image'; id: string} | {is: 'card' | 'group'; node: Node} | {is: 'gone' | 'other'};
const num = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) ? value : 0;
/** As Obsidian does it: a group holds what is in it whole. */
const holds = (group: Node, node: Node): boolean => node !== group && node.x >= group.x && node.y >= group.y && node.x + node.width <= group.x + group.width && node.y + node.height <= group.y + group.height;
/** The first line of a card without the signs of Markdown, and whether there is more than can be a name. */
function nameOfText(text: string): {name: string; short: boolean} {
 const lines = text.split(/\r?\n/).map(line => tidy(line.replace(/!?\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/^\s*(#{1,6}|>|[-*+])\s+/, '').replace(/(\*\*|__|~~|==|`)/g, ''))).filter(Boolean), name = lines[0] ?? '';
 return {name, short: lines.length === 1 && name.length <= LONGEST_WORDS};
}
/** The one image that a text card shows, when it shows nothing else. */
const shownBy = (text: string): string | undefined => { const found = text.trim().match(/^!\[\[([^\]|#]+)[^\]]*\]\]$|^!\[[^\]]*\]\((?:<([^>]+)>|((?:(?!\]\().)+?))(?:\s+"[^"]*")?\)$/); return found?.[1] ?? found?.[2] ?? found?.[3]; };

/** Read what a person drew. Throws when the text is no Canvas. Nothing here says what is new. */
export function readBoard(text: string, files: BoardFiles): Board {
 const raw: unknown = text.trim() ? JSON.parse(text) : {}; if (!isRecord(raw)) throw new Error('This is not a Canvas.');
 const list = (value: unknown) => Array.isArray(value) ? value.filter(isRecord) : [], nodes = new Map<string, Node>(), ends = new Map<string, End>();
 for (const item of list(raw.nodes)) if (typeof item.id === 'string') nodes.set(item.id, {id: item.id, type: String(item.type), x: num(item.x), y: num(item.y), width: num(item.width), height: num(item.height), raw: item});
 for (const node of nodes.values()) ends.set(node.id, endOf(node, files));
 const imageOf = (node: Node): string | undefined => { const end = ends.get(node.id); return end?.is === 'image' ? end.id : undefined; }, inOrder = (some: Iterable<Node>) => [...some].sort((a, b) => a.y - b.y || a.x - b.x);
 const board: Board = {rows: [], large: [], images: 0, without: {one: 0, none: 0, gone: 0, self: 0}}, shown = inOrder([...nodes.values()].filter(imageOf)), groups = inOrder([...nodes.values()].filter(({type}) => type === 'group'));
 board.images = new Set(shown.map(imageOf)).size;
 const inside = new Map(groups.map(group => [group.id, [...new Set(shown.filter(node => holds(group, node)).map(node => imageOf(node)!))]]));
 const area = ({width, height}: Node) => width * height, arrows: BoardRow[] = [], into: BoardRow[] = [], hubs = new Map<string, {node: Node; arrows: Array<{image: string; to: boolean; from: boolean; words: string}>}>(), said = new Set<string>(), /** Groups that an arrow leads to, with too many images for it. */ wide = new Map<Node, string[]>();
 const add = (rows: BoardRow[], how: Said, name: string, images: string[], all: Statement[]) => {
  const says = all.filter(item => { const key = statementKey(item); return !said.has(key) && !!said.add(key); });
  if (says.length) rows.push({key: `${how} ${says.map(statementKey).join('\n')}`, said: how, name, images, says});
 };
 const drawn = list(raw.edges).flatMap(item => { const from = nodes.get(String(item.fromNode)), to = nodes.get(String(item.toNode)); return from && to ? [{item, from, to}] : []; }).sort((p, q) => p.from.y - q.from.y || p.from.x - q.from.x || p.to.y - q.to.y || p.to.x - q.to.x);
 for (const {item, from, to} of drawn) {
  // The file says only what is not usual: an arrow has its head at the end, and none at the start.
  const head = item.toEnd !== 'none', tail = item.fromEnd === 'arrow', words = tidy(item.label), one = ends.get(from.id)!, two = ends.get(to.id)!;
  const turned = tail && !head, direction = head && tail ? 'both' : head || tail ? 'forward' : 'none';
  if (one.is === 'image' && two.is === 'image') {
   if (one.id === two.id) { board.without.self++; continue; }
   const id = tidy(item.id), [a, b] = turned ? [two.id, one.id] : [one.id, two.id]; add(arrows, 'arrow', '', [a, b], [{a, b, direction, words, ...(id.startsWith('edge-') && from.id === `image-${one.id}` ? {from: id.slice(5)} : {})}]); continue;
  }
  const image = one.is === 'image' ? one.id : two.is === 'image' ? two.id : undefined, other = one.is === 'image' ? two : one, start = one.is === 'image';
  if (image === undefined) { board.without[one.is === 'gone' || two.is === 'gone' ? 'gone' : 'none']++; continue; }
  if (other.is === 'card') { const hub = hubs.get(other.node.id) ?? {node: other.node, arrows: []}; hub.arrows.push({image, words, to: start ? head : tail, from: start ? tail : head}); hubs.set(other.node.id, hub); continue; }
  const held = other.is === 'group' ? inside.get(other.node.id)!.filter(id => id !== image) : [];
  if (other.is !== 'group' || !held.length) { board.without[other.is === 'gone' ? 'gone' : 'one']++; continue; }
  const name = tidy(other.node.raw.label); if (held.length > PLACE_LIMIT) { wide.set(other.node, held); continue; }
  const away = start !== turned; add(into, 'into', name, away ? [image, ...held] : [...held, image], held.map(id => ({a: away ? image : id, b: away ? id : image, direction, words})));
 }
 // An arrow without words says nothing beside one in the same direction that has some.
 const spoken = new Set(arrows.flatMap(({says: [item]}) => item.words ? wayOf(item) : [])); board.rows.push(...arrows.filter(({says: [item]}) => item.words || !spoken.has(wayOf(item))));
 for (const {node, arrows: all} of [...hubs.values()].sort((p, q) => p.node.y - q.node.y || p.node.x - q.node.x)) {
  const images = [...new Set(all.map(({image}) => image))], {name, short} = nameOfCard(node); if (images.length < 2) { board.without.one += all.length; continue; }
  if (images.length > PLACE_LIMIT) { board.large.push({said: 'card', name, images}); continue; }
  const first = all[0].words, same = all.every(({words}) => alike(words, first)), words = tidy(`${same ? first : ''} ${short ? name : ''}`), [a, b] = all;
  // From one image through the card to the other: the card is the word on one long arrow.
  const way = all.length !== 2 ? null : a.to && !a.from && b.from && !b.to ? [a.image, b.image] : b.to && !b.from && a.from && !a.to ? [b.image, a.image] : null;
  add(board.rows, 'card', name, way ?? images, way ? [{a: way[0], b: way[1], direction: 'forward', words}] : between(images, words));
 }
 board.rows.push(...into);
 // An image in a group that is in another group belongs to the inner one.
 const inner = new Map<string, Node>(); for (const group of [...groups].sort((a, b) => area(b) - area(a))) for (const node of shown) if (holds(group, node)) inner.set(node.id, group);
 for (const group of groups) {
  const images = [...new Set(shown.filter(node => inner.get(node.id) === group).map(node => imageOf(node)!))], name = tidy(group.raw.label); if (images.length < 2) continue;
  if (images.length > PLACE_LIMIT) { board.large.push({said: 'group', name, images}); wide.delete(group); } else add(board.rows, 'group', name, images, between(images, name.length <= LONGEST_WORDS ? name : '').map(item => ({...item, weak: true})));
 }
 for (const [node, images] of wide) board.large.push({said: 'group', name: tidy(node.raw.label), images});
 return board;
}
const between = (images: readonly string[], words: string): Statement[] => images.flatMap((a, n) => images.slice(n + 1).map(b => ({a, b, direction: 'none' as const, words})));
function endOf(node: Node, files: BoardFiles): End {
 const {type, raw} = node;
 if (type === 'group') return {is: 'group', node};
 const fileAt = (path: string): End => { const id = files.image(path); return id !== undefined ? {is: 'image', id} : !files.there(path) ? {is: 'gone'} : /\.md$/i.test(path) ? {is: 'card', node} : {is: 'other'}; };
 if (type === 'text') {
  const text = typeof raw.text === 'string' ? raw.text : '', link = shownBy(text); if (link === undefined) return text.trim() ? {is: 'card', node} : {is: 'other'};
  // An image of the web is there, but it is no image of the graph.
  const path = files.leads(link); return path !== undefined ? fileAt(path) : /^[a-z][a-z\d+.-]+:/i.test(link) ? {is: 'other'} : {is: 'gone'};
 }
 return type === 'file' && typeof raw.file === 'string' ? fileAt(raw.file) : {is: 'other'};
}
function nameOfCard({raw}: Node): {name: string; short: boolean} { if (typeof raw.text === 'string') return nameOfText(raw.text); const name = baseName(String(raw.file)).replace(/\.md$/i, ''); return {name, short: name.length <= LONGEST_WORDS}; }

/** The lines of the graph, to ask whether one of them says a statement already. */
export class Lines {
 private readonly ids = new Set<string>(); private readonly between = new Map<string, EdgeRecord[]>();
 constructor(edges: Iterable<EdgeRecord>) { for (const edge of edges) this.add(edge); }
 add(edge: EdgeRecord): void { const key = pairKey(edge.source.imageId, edge.target.imageId), held = this.between.get(key); this.ids.add(edge.id); if (held) held.push(edge); else this.between.set(key, [edge]); }
 has(id: string): boolean { return this.ids.has(id); }
 /** The words of the lines between two images. */
 words(a: string, b: string): string[] { return [...new Set((this.between.get(pairKey(a, b)) ?? []).map(edge => relationOf(edge.properties) ?? NO_WORDS))]; }
 joined(a: string, b: string): boolean { return this.between.has(pairKey(a, b)); }
 /** An arrow without words adds nothing to a line in its direction, and a group nothing to any line. A line that was made of the arrow says it also when a person changed the line in the graph. */
 say(says: Statement): boolean {
  if (says.weak) return this.joined(says.a, says.b);
  const way = wayOf(says); return this.ids.has(statementId(says)) || (this.between.get(pairKey(says.a, says.b)) ?? []).some(edge => wayOfLine(edge) === way && (!says.words || alike(tidy(relationOf(edge.properties)) || NO_WORDS, says.words)));
 }
 /** The line that a wish makes, which then counts for the next ones. Null when there is one already. The window counts with it before the press, and the store makes the lines with it, so the button promises what comes. */
 take({pair: [a, b], direction = 'none', properties, says}: PairWish): EdgeRecord | null {
  if (says ? this.say(says) : this.joined(a, b)) return null;
  const edge: EdgeRecord = {id: says ? statementId(says) : `together-${pairKey(a, b).replace(' ', '-')}`, source: {imageId: a}, target: {imageId: b}, direction, properties}; this.add(edge); return edge;
 }
}
/** The line that a person says yes to. `typed` is their word for what has none. */
export const wishOf = ({said}: Pick<BoardRow, 'said'>, says: Statement, typed: string, canvas: string): PairWish => ({pair: [says.a, says.b], direction: says.direction, says, properties: {relation: says.words || typed || (said === 'group' ? SAME_GROUP : NO_WORDS), canvas: `[[${canvas}]]`}});
/** What a person answered before. */
export interface Answers {refused(key: string): boolean; /** A line was made of it, and perhaps deleted. */ made(key: string): boolean; /** Refused for two images, whatever a place calls it. */ apart(a: string, b: string): boolean}
/** A row with what is left to decide of it. `sure` is an arrow that nothing speaks against, `lines` what the two images have already. */
export interface Asked extends BoardRow {sure: boolean; had: boolean; lines: string[]}

/** What is left to decide, or with `refused` what was refused and no line says since. */
export function askAbout({rows}: Board, lines: Lines, answers: Answers, refused = false): Asked[] {
 const arrows = new Lines(rows.filter(({said}) => said !== 'group').flatMap(({says}) => says.map(({a, b}, n) => ({id: `${a} ${b} ${n}`, source: {imageId: a}, target: {imageId: b}, direction: 'none' as const, properties: {}}))));
 return rows.flatMap(row => {
  const group = row.said === 'group', chained = group && chain(row.images, (a, b) => lines.joined(a, b) || !refused && arrows.joined(a, b)); if (chained) return [];
  const no = (item: Statement) => answers.refused(statementKey(item)) || group && !refused && answers.apart(item.a, item.b), says = row.says.filter(item => !lines.say(item) && no(item) === refused); if (!says.length) return [];
  const [first] = says, had = says.some(item => answers.made(statementKey(item)) || item.from !== undefined && !lines.has(item.from)), between = row.said === 'arrow' ? lines.words(first.a, first.b) : [];
  return [{...row, says, images: row.images.filter(id => says.some(({a, b}) => a === id || b === id)), had, lines: between, sure: row.said === 'arrow' && !refused && !had && !between.length}];
 });
}
/** Whether a chain leads through all of them. */
function chain(images: readonly string[], joined: (a: string, b: string) => boolean): boolean {
 const seen = new Set([images[0]]); for (const at of seen) for (const next of images) if (!seen.has(next) && joined(at, next)) seen.add(next);
 return seen.size === images.length;
}
/** The arrows that make no line, in one sentence. */
export function withoutText({one, none, gone, self}: Board['without']): string {
 const total = one + none + gone + self; if (!total) return '';
 const parts = [one ? `${one.toLocaleString()} with an image at one end only` : '', none ? `${none.toLocaleString()} with no image` : '', gone ? `${gone.toLocaleString()} at a file that is not in the vault` : '', self ? `${self.toLocaleString()} from an image to itself` : ''].filter(Boolean);
 return `${total === 1 ? '1 arrow makes' : `${total.toLocaleString()} arrows make`} no line: ${parts.join(', ')}.`;
}
