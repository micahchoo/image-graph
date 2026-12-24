import type {EdgeRecord, GraphSnapshot, ImageRecord, RegionRecord} from './types';
import {RESERVED_KEYS, isRecord} from './properties';
import {dayText, keyOf, measureOf, plain, type Measure} from './words';

/** What a fact is about. A region belongs to one image and a connection to two. */
export type Scope = 'image' | 'region' | 'connection';
export const SCOPES: readonly Scope[] = ['image', 'region', 'connection'];
/**
 * A field by name: `image:folder` is one the plugin knows, `image.artist` a property a person made.
 * Obsidian does not tell `Artist` from `artist`, so nor does this.
 */
export const ownField = (scope: Scope, name: string): string => `${scope}:${name}`;
export const propertyField = (scope: Scope, name: string): string => `${scope}.${keyOf(name)}`;
export const scopeOf = (field: string): Scope => field.match(/^\w+/)![0] as Scope;
export const isProperty = (field: string): boolean => field[scopeOf(field).length] === '.';

/** One value of a field, and the rows that have it, in order. */
export interface Value {key: string; text: string; plain: string; measure: Measure | null; rows: number[]; /** Only links show this text, and each of them has the name of its note as well. */ shown?: boolean}
interface Spelt extends Value {seen: number; others?: Map<string, number>}

export class Column {
 readonly values = new Map<string, Value>();
 /** Rows with at least one value, and rows that have the field and nothing in it. */
 readonly filled: number[] = []; readonly empty: number[] = [];
 private readonly names = new Map<string, number>();
 constructor(readonly field: string) {}
 /** As most people wrote it here. */
 get name(): string { return most(this.names); }
 called(name: string): void { this.names.set(name, (this.names.get(name) ?? 0) + 1); }
 add(row: number, text: string, measure?: Measure | null, alias?: string, shown = false): void {
  const key = keyOf(text);
  let value = this.values.get(key) as Spelt | undefined;
  if (!value) { value = {key, text, plain: plain(text), measure: measure === undefined ? measureOf(text) : measure, rows: [], seen: 0, ...(shown ? {shown} : {})}; this.values.set(key, value); }
  // The first copy can have a mark that nobody sees.
  else { value.measure ??= measure === undefined ? measureOf(text) : measure; if (!shown) delete value.shown; }
  if (value.text === text && !value.others) value.seen++;
  else { value.others ??= new Map([[value.text, value.seen]]); value.others.set(text, (value.others.get(text) ?? 0) + 1); value.text = most(value.others); }
  if (alias) { const more = plain(alias); if (!value.plain.split('\n').includes(more)) value.plain += `\n${more}`; }
  if (value.rows.at(-1) !== row) value.rows.push(row);
  if (this.filled.at(-1) !== row) this.filled.push(row);
 }
 blank(row: number): void { if (this.empty.at(-1) !== row) this.empty.push(row); }
}
const most = (counts: ReadonlyMap<string, number>): string => { let best = '', n = 0; for (const [text, count] of counts) if (count > n) { best = text; n = count; } return best; };

export class Table {
 readonly columns = new Map<string, Column>();
 /** The images of each row, as places in the list of images. A connection has two, and -1 is an image that is not there. */
 readonly images: Array<readonly number[]> = [];
 constructor(readonly scope: Scope) {}
 get size(): number { return this.images.length; }
 column(field: string): Column { let column = this.columns.get(field); if (!column) this.columns.set(field, column = new Column(field)); return column; }
 own(row: number, name: string, text: string, measure: Measure | null = null): void { const column = this.column(ownField(this.scope, name)); if (!column.filled.length) column.called(name); column.add(row, text, measure); }
 property(row: number, name: string, value: unknown): void {
  const found: Leaf[] = [], bare = new Map<string, string>(); leaves(name, value, found, bare);
  for (const {name: called, text, measure, alias, shows} of found) { const column = this.column(propertyField(this.scope, called)); column.called(called); column.add(row, text, measure, alias); if (shows) column.add(row, shows, undefined, undefined, true); }
  for (const [key, called] of bare) { const column = this.column(`${this.scope}.${key}`); column.called(called); column.blank(row); }
 }
}

interface Leaf {name: string; text: string; measure?: Measure | null; alias?: string; shows?: string}
/** A list gives each of its items, and a group its parts as `source / page`. `bare` gets the names that hold nothing. */
function leaves(name: string, value: unknown, found: Leaf[], bare: Map<string, string>): void {
 if (Array.isArray(value)) {
  const before = found.length; for (const item of value) leaves(name, item, found, new Map());
  if (found.length === before) bare.set(keyOf(name), name);
 } else if (isRecord(value)) {
  const parts = Object.entries(value); if (!parts.length) bare.set(keyOf(name), name);
  for (const [part, item] of parts) leaves(`${name} / ${part}`, item, found, bare);
 } else if (typeof value === 'number' || typeof value === 'boolean') found.push({name, text: String(value), measure: typeof value === 'number' ? measureOf(value) : null});
 else if (typeof value === 'string' && keyOf(value)) found.push({name, ...linkOf(value.trim())});
 else bare.set(keyOf(name), name);
}
/** A link says the name of its note, as the same words without brackets do, and the text that it shows. */
function linkOf(text: string): {text: string; alias?: string; shows?: string} {
 const link = text.match(/^!?\[\[([^\]|]*)(?:\|([^\]]*))?\]\]$/);
 if (link) {
  const [path, heading] = link[1].split('#'), name = (path.split('/').pop() ?? '').replace(/\.md$/, '') || heading?.trim() || link[1];
  const shows = link[2]?.trim() ?? '';
  return keyOf(name) ? {text: name, ...(keyOf(shows) && keyOf(shows) !== keyOf(name) ? {shows} : {})} : {text};
 }
 const web = text.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
 return web ? {text: web[1], alias: web[2]} : {text};
}

/** What Obsidian knows of the note of an image. A note that is `unread` yet or `broken`, with properties that cannot be read, is not a note without them. */
export type NoteFacts = {state: 'read'; properties: Readonly<Record<string, unknown>>; tags: readonly string[]} | {state: 'none' | 'unread' | 'broken' | 'gone'};
export interface FactSource {
 getSnapshot(): GraphSnapshot;
 note(image: ImageRecord): NoteFacts;
 file(path: string): {size: number; ctime: number; mtime: number} | null;
 /** Obsidian still reads notes that changed, so what `note` says of them is old. */
 reading?(): boolean;
}
/** The graph as facts, at one moment. */
export interface Facts {
 images: readonly ImageRecord[];
 tables: Readonly<Record<Scope, Table>>;
 /** Notes that Obsidian has not read yet, so a value of theirs can be missing. */
 unread: number;
 /** Notes that the graph knows and the vault does not have. A sync can still bring them. */
 gone: number;
 /** Images whose notes have properties that cannot be read. */
 broken: readonly number[];
}

/** Tags as Obsidian takes them from properties: a list, or one text with commas or spaces. */
function tagsIn(value: unknown): string[] {
 return (Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,\s]+/) : []).flatMap(tag => typeof tag === 'string' || typeof tag === 'number' ? String(tag).trim() : []);
}
/** `a/b/c` is also in `a/b` and in `a`. */
const within = (path: string): string[] => path.split('/').flatMap((part, n, all) => part ? [all.slice(0, n + 1).join('/')] : []);
/** How many rows are read between two moments in which something else can run. */
const STEP = 64;

/**
 * Read everything a question can be about. A generator, so that the caller decides how long to work
 * before the next key or frame. Images whose files are not in the vault are left out: nobody can
 * look at them. What is on their regions and connections still counts for the other end.
 */
export function* readFacts(source: FactSource): Generator<void, Facts> {
 const snapshot = source.getSnapshot(), collator = new Intl.Collator(), compare = (a: string, b: string): number => collator.compare(a, b);
 const images = snapshot.images.filter(image => !image.missing).sort((a, b) => compare(a.path, b.path));
 yield;
 const at = new Map(images.map((image, n) => [image.id, n]));
 const tables = {image: new Table('image'), region: new Table('region'), connection: new Table('connection')};
 const joined = new Set<string>(), marked = new Set<string>();
 for (const [n, region] of snapshot.regions.entries()) { marked.add(region.imageId); if (n % STEP === 0) yield; }
 for (const [n, {source: a, target: b}] of snapshot.edges.entries()) {
  for (const end of [a, b]) { joined.add(end.imageId); if (end.regionId) joined.add(end.regionId); }
  if (n % STEP === 0) yield;
 }
 let unread = 0, gone = 0; const broken: number[] = [];
 for (const [row, image] of images.entries()) {
  if (row % STEP === 0) yield;
  const table = tables.image, parts = image.path.split('/'), file = parts.pop()!, dot = file.lastIndexOf('.'), stat = source.file(image.path), note = source.note(image);
  table.images.push([row]);
  table.own(row, 'name', dot > 0 ? file.slice(0, dot) : file);
  for (const folder of parts.length ? within(parts.join('/')) : ['/']) table.own(row, 'folder', folder);
  if (dot > 0) table.own(row, 'type', file.slice(dot + 1).toLowerCase());
  if (stat) {
   table.own(row, 'size', String(stat.size), {number: stat.size}); // The bytes: two sizes that read the same can differ.
   for (const [name, ms] of [['created', stat.ctime], ['modified', stat.mtime]] as const) { const day = dayText(ms); table.own(row, name, day, measureOf(day)); }
  }
  table.own(row, 'region', marked.has(image.id) ? 'yes' : 'no'); table.own(row, 'connection', joined.has(image.id) ? 'yes' : 'no');
  if (note.state === 'unread') unread++; else if (note.state === 'gone') gone++; else if (note.state === 'broken') broken.push(row);
  if (note.state !== 'read') continue;
  const tags = [...note.tags];
  for (const [name, value] of Object.entries(note.properties)) {
   const key = keyOf(name);
   if (key === 'tags' || key === 'tag') { tags.push(...tagsIn(value)); continue; }
   if (!(RESERVED_KEYS as readonly string[]).includes(name) && !(name === 'position' && isRecord(value))) table.property(row, name, value);
  }
  for (const tag of tags) for (const part of within(tag.replace(/^#/, ''))) table.own(row, 'tag', `#${part}`);
 }
 const describe = (table: Table, row: number, record: RegionRecord | EdgeRecord) => { for (const [name, value] of Object.entries(isRecord(record.properties) ? record.properties : {})) table.property(row, name, value); };
 for (const [row, region] of snapshot.regions.entries()) {
  if (row % STEP === 0) yield;
  tables.region.images.push([at.get(region.imageId) ?? -1]);
  if (keyOf(region.label)) tables.region.own(row, 'label', region.label.trim());
  tables.region.own(row, 'connection', joined.has(region.id) ? 'yes' : 'no');
  describe(tables.region, row, region);
 }
 for (const [row, edge] of snapshot.edges.entries()) {
  if (row % STEP === 0) yield;
  tables.connection.images.push([at.get(edge.source.imageId) ?? -1, at.get(edge.target.imageId) ?? -1]);
  describe(tables.connection, row, edge);
 }
 return {images, tables, unread, gone, broken};
}
