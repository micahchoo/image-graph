import type {App, TFile} from 'obsidian';
import type {EdgeRecord, ImageRecord, RegionRecord} from './types';
import {parseRegionShape} from './region-shape';
import {relationOf, isRecord} from './properties';
import {DATA_ROOT, ensureFolder, isFile} from './folders';
import {REPLACED, changedMeanwhile, isText, keepCopy, readExact} from './exact';

export type Kind = 'images' | 'regions' | 'edges';
export type Stored = ImageRecord | RegionRecord | EdgeRecord;
/** Bump only for a change no reader of the old shape could survive. */
const VERSION = 1;
/** Records are spread over this many files per kind, by a hash of the id. */
const SHARDS = 64;

/**
 * What is wrong with a data file. Only `records` leaves a file that can still be written to.
 * `gone` is a file that was there, or that a rename waits for, and is not there now: a sync tool
 * deletes before it restores, so absence is not proof that the records were deleted.
 */
export type Problem = 'empty' | 'cut' | 'format' | 'version' | 'unopened' | 'bytes' | 'gone' | 'records';
/** A record the graph cannot use, kept exactly as the file has it. The id is read when there is one. */
export interface UnreadRecord {id?: string; raw: unknown}
/** What one data file says, and what it does not. */
export interface ShardReading {
 records: Stored[];
 unread: UnreadRecord[];
 problem?: Problem;
 /** Every record in file order, readable or not, so a write can put back what it did not understand. */
 items: unknown[];
}
export interface DamagedFile {path: string; kind: Kind; index: number; problem: Problem; read: number; unread: readonly UnreadRecord[];
 /** Ids that an earlier reading or a note gives this file and the file does not, when it has an unread record with no id. */
 held?: readonly string[]}
/** A closed file is never written to: what it holds past the damage is unknown, so any write would lose it. */
export const isClosed = (file: Pick<DamagedFile, 'problem'>): boolean => file.problem !== 'records';

/** A save that would have written over something the graph could not read. Nothing was changed. */
export class DamagedFileError extends Error {
 constructor(readonly file: DamagedFile, why?: string) {
  super(`Not saved. ${why ?? (isClosed(file) ? `${file.path} is ${file.problem === 'gone' ? 'missing' : 'damaged'}, so nothing is written to it.` : `${file.path} holds this record in a form that cannot be read, and it is not overwritten.`)} Run “Show damaged data files” to see what to do.`);
 }
}

/**
 * How the graph is written to the vault, and nothing else.
 *
 * Records live in `_Image Graph/Data/<kind>-<hh>.json`, sharded by a hash of the record's id so
 * that saving one connection rewrites a sixty-fourth of the connections rather than all of them.
 * A shard is the unit of a write, and a write goes through `vault.process` — Obsidian's atomic
 * read-modify-write — so two writes landing on one shard merge instead of one losing.
 *
 * The id decides the file, so nothing here ever renumbers anything: a record keeps its shard for
 * as long as it keeps its id.
 *
 * This is the only place that knows the format. `GraphStore` above it deals in records and never
 * in paths, JSON or versions.
 */
export class ShardStore {
 /** Every data file read or written in this session. One of them that is absent has gone missing. */
 private readonly known = new Set<string>();
 constructor(private readonly app: App) {}

 /**
  * Every record the vault holds, in one pass over the data folder. It never throws for what a
  * file contains: one truncated file of 192 stopped the whole plugin loading until 0.4.0.
  * A file, or a record, that cannot be read is named in `damaged` instead. So is a file that is
  * not there and should be: one seen earlier in this session, or one of `expected`.
  */
 async readAll(expected: Iterable<string> = []): Promise<{images: ImageRecord[]; regions: RegionRecord[]; edges: EdgeRecord[]; damaged: DamagedFile[]}> {
  const out = {images: [] as ImageRecord[], regions: [] as RegionRecord[], edges: [] as EdgeRecord[], damaged: [] as DamagedFile[]};
  for (const file of this.app.vault.getFiles()) {
   const named = parseShardName(file.path);
   if (!named) continue;
   this.known.add(file.path);
   let reading: ShardReading;
   try { reading = await this.read(file, named.kind, named.index); }
   catch { reading = {records: [], unread: [], items: [], problem: 'unopened'}; }
   if (reading.problem) out.damaged.push(damagedFile(named.kind, named.index, reading));
   if (named.kind === 'images') out.images.push(...reading.records as ImageRecord[]);
   else if (named.kind === 'regions') out.regions.push(...reading.records as RegionRecord[]);
   else out.edges.push(...reading.records as EdgeRecord[]);
  }
  for (const path of new Set([...this.known, ...expected])) {
   const named = parseShardName(path);
   if (named && !this.app.vault.getAbstractFileByPath(path)) out.damaged.push(goneFile(named.kind, named.index));
  }
  return out;
 }

 /**
  * Whether the folder holds a data file that Obsidian has not listed yet, as when a sync has just
  * written it. What it says is not in any reading until then.
  */
 async arriving(): Promise<boolean> {
  const {vault} = this.app;
  if (!vault.getAbstractFileByPath(DATA_ROOT)) return false;
  return (await vault.adapter.list(DATA_ROOT)).files.some(path => parseShardName(path) !== undefined && !vault.getAbstractFileByPath(path));
 }

 /**
  * Refuse, before anything is written, if any of these records cannot be saved as the files are
  * now. A change that touches several files is otherwise half made when the damaged one refuses.
  */
 async check(kind: Kind, ids: Iterable<string>): Promise<void> {
  for (const [index, batch] of byShard(ids)) {
   const file = this.app.vault.getAbstractFileByPath(shardPath(kind, index));
   if (file && isFile(file)) refuseDamage(await this.read(file, kind, index), kind, index, batch);
   else this.refuseGone(kind, index);
  }
 }

 /**
  * Write records, one rewrite per shard whatever the batch size.
  *
  * Still inside `process`, so a concurrent write to the same shard is merged rather than lost.
  * Records already in the shard under the same ids are replaced, not duplicated.
  */
 async write(kind: Kind, records: readonly Stored[]): Promise<void> {
  if (!records.length) return;
  await ensureFolder(this.app, DATA_ROOT);
  const byId = new Map(records.map(record => [record.id, record]));
  for (const [index, ids] of byShard(byId.keys())) {
   const path = shardPath(kind, index), file = this.app.vault.getAbstractFileByPath(path);
   const batch = ids.map(id => byId.get(id)!);
   if (file && isFile(file)) {
    await this.change(file, kind, index, reading => { const raw = rawById(reading.items); return [...without(reading, kind, index, ids), ...batch.map(record => asFiled(raw.get(record.id), record))]; });
   } else if (file) throw new Error(`Storage shard is not a file: ${path}`);
   else { this.refuseGone(kind, index); await this.app.vault.create(path, serialise(kind, batch)); this.known.add(path); }
  }
 }

 /** Take one record out of its shard. A shard that does not exist has nothing to remove. */
 async remove(kind: Kind, id: string): Promise<void> {
  const index = shardIndex(id), path = shardPath(kind, index);
  const file = this.app.vault.getAbstractFileByPath(path);
  if (!file || !isFile(file)) { this.refuseGone(kind, index); return; }
  await this.change(file, kind, index, reading => without(reading, kind, index, [id]));
 }

 /**
  * Change records on the strength of what their file says at the moment of the write, one rewrite
  * per file. Each function gets the record as it is and gives what it is to be, nothing for no
  * record; one that throws leaves its file as it was. `done` fills as files are written, so the
  * caller knows what to put back when a later file refuses.
  */
 async revise(kind: Kind, changes: ReadonlyMap<string, (now: Stored | undefined) => Stored | undefined>, done: Map<string, Stored | undefined>): Promise<void> {
  if (!changes.size) return;
  await ensureFolder(this.app, DATA_ROOT);
  for (const [index, ids] of byShard(changes.keys())) {
   const path = shardPath(kind, index), file = this.app.vault.getAbstractFileByPath(path);
   let results: Array<[string, Stored | undefined]> = [];
   const decide = (records: readonly Stored[]) => { const now = new Map(records.map(record => [record.id, record])); results = ids.map(id => [id, changes.get(id)!(now.get(id))]); return results.flatMap(([, record]) => record ?? []); };
   if (file && isFile(file)) {
    await this.change(file, kind, index, reading => { const kept = without(reading, kind, index, ids), raw = rawById(reading.items); return [...kept, ...decide(reading.records).map(record => asFiled(raw.get(record.id), record))]; });
   } else {
    this.refuseGone(kind, index);
    const records = decide([]);
    if (records.length) { await this.app.vault.create(path, serialise(kind, records)); this.known.add(path); }
   }
   for (const [id, record] of results) done.set(id, record);
  }
 }

 private async read(file: TFile, kind: Kind, index: number): Promise<ShardReading> {
  const {text, exact} = await readExact(this.app, file);
  return readShard(text, kind, index, exact);
 }
 /** Starting a missing file again with one record would make the others look deleted. */
 private refuseGone(kind: Kind, index: number): void {
  const path = shardPath(kind, index);
  if (this.known.has(path) && !this.app.vault.getAbstractFileByPath(path)) throw new DamagedFileError(goneFile(kind, index));
 }
 /** One atomic rewrite. Text that may not be all of the file is checked against its bytes first. */
 private async change(file: TFile, kind: Kind, index: number, next: (reading: ShardReading) => unknown[]): Promise<void> {
  let checked: string | undefined;
  for (;;) {
   let doubt: string | undefined;
   try {
    await this.app.vault.process(file, current => {
     if (current.includes(REPLACED) && current !== checked) { doubt = current; throw new Error('Not checked yet.'); }
     return serialise(kind, next(readShard(current, kind, index)));
    });
    return;
   } catch (error) { if (doubt === undefined) throw error; }
   if (!await isText(this.app, file)) refuseDamage(readShard(doubt, kind, index, false), kind, index, []);
   checked = doubt;
  }
 }

 /**
  * Make a damaged file usable from what can be read, after its exact bytes are safe elsewhere.
  *
  * The only path that writes over damage, and only because a person asked. `known` adds records
  * the graph holds and the file no longer does. A file that changed while it was being copied —
  * a sync restoring it — is left alone. A missing file has nothing to copy and is made again.
  */
 async repair(damaged: DamagedFile, known: readonly Stored[]): Promise<{copy?: string; kept: number}> {
  const {path, kind, index} = damaged, vault = this.app.vault, file = vault.getAbstractFileByPath(path);
  if (damaged.problem === 'gone') {
   if (file) throw changedMeanwhile(path);
   await ensureFolder(this.app, DATA_ROOT);
   await vault.create(path, serialise(kind, known)); this.known.add(path);
   return {kept: known.length};
  }
  if (!file || !isFile(file)) throw new Error(`${path} is no longer there.`);
  const {copy, before} = await keepCopy(this.app, file);
  let kept = 0;
  await vault.process(file, current => {
   if (current !== before) throw changedMeanwhile(path);
   const reading = readShard(current, kind, index);
   if (reading.problem === 'version') throw new DamagedFileError(damagedFile(kind, index, reading));
   const records = new Map([...known, ...reading.records].map(record => [record.id, record])), raw = rawById(reading.items);
   kept = records.size;
   return serialise(kind, [...records.values()].map(record => asFiled(raw.get(record.id), record)));
  });
  return {copy, kept};
 }
}

const serialise = (kind: Kind, records: readonly unknown[]): string =>
 JSON.stringify({version: VERSION, kind, records}, null, 2) + '\n';

const damagedFile = (kind: Kind, index: number, reading: ShardReading): DamagedFile =>
 ({path: shardPath(kind, index), kind, index, problem: reading.problem ?? 'records', read: reading.records.length, unread: reading.unread});

const goneFile = (kind: Kind, index: number): DamagedFile => damagedFile(kind, index, {records: [], unread: [], items: [], problem: 'gone'});

const rawById = (items: readonly unknown[]): Map<string, Record<string, unknown>> =>
 new Map(items.flatMap(item => isRecord(item) && typeof item.id === 'string' ? [[item.id, item] as const] : []));
/**
 * A record as it goes back to its file. Properties that are a list or text cannot be shown, so
 * the graph reads them as none, and a save must not make that true. Beside new ones they get a name.
 */
function asFiled(raw: Record<string, unknown> | undefined, record: Stored): unknown {
 const old = raw?.properties;
 if (!('properties' in record) || old === undefined || old === null || isRecord(old)) return record;
 return {...record, properties: Object.keys(record.properties).length ? {unnamed: old, ...record.properties} : old};
}

function refuseDamage(reading: ShardReading, kind: Kind, index: number, ids: readonly string[]): void {
 if (!reading.problem) return;
 const file = damagedFile(kind, index, reading);
 if (isClosed(file) || reading.unread.some(item => item.id !== undefined && ids.includes(item.id))) throw new DamagedFileError(file);
}

/** The file's records less these ids, with every record nobody could read still in its place. */
function without(reading: ShardReading, kind: Kind, index: number, ids: readonly string[]): unknown[] {
 const gone = new Set(ids);
 refuseDamage(reading, kind, index, ids);
 return reading.items.filter(item => !(isRecord(item) && typeof item.id === 'string' && gone.has(item.id)));
}

function byShard(ids: Iterable<string>): Map<number, string[]> {
 const batches = new Map<number, string[]>();
 for (const id of ids) { const index = shardIndex(id), batch = batches.get(index); if (batch) batch.push(id); else batches.set(index, [id]); }
 return batches;
}

/** Which shard a record belongs to. A function of the id alone, so it never changes under one. */
export function shardIndex(id: string): number {
 let hash = 0;
 for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) | 0;
 return (hash >>> 0) % SHARDS;
}

export function shardPath(kind: Kind, index: number): string {
 return `${DATA_ROOT}/${kind}-${index.toString(16).padStart(2, '0')}.json`;
}

/** The kind and index a data-folder path names, or nothing when it is not one of ours. */
export function parseShardName(path: string): {kind: Kind; index: number} | undefined {
 const match = path.match(new RegExp(`^${DATA_ROOT}/(images|regions|edges)-([0-9a-f]{2})\\.json$`));
 return match ? {kind: match[1] as Kind, index: Number.parseInt(match[2], 16)} : undefined;
}

/** Read one shard, and say what could not be read rather than throw. `exact` is false when the text is not all of the bytes. */
export function readShard(text: string, kind: Kind, index: number, exact = true): ShardReading {
 const reading = parse(text, kind, index);
 if (exact || (reading.problem && reading.problem !== 'records')) return reading;
 // A letter lost from a label is shown as it is. One lost from an id or a path makes it another record.
 const whole = (record: Stored) => !JSON.stringify({...record, label: '', properties: {}}).includes(REPLACED);
 return {...reading, problem: 'bytes', records: reading.records.filter(whole), unread: [...reading.unread, ...reading.records.filter(record => !whole(record)).map(raw => ({raw}))]};
}
function parse(text: string, kind: Kind, index: number): ShardReading {
 let value: unknown;
 // A crash can leave a file the right length and full of NULs, which is as empty as no text at all.
 if (!text.replace(/\0/g, '').trim()) return {records: [], unread: [], items: [], problem: 'empty'};
 try { value = JSON.parse(text); } catch { return salvage(text, kind, index); }
 if (!isRecord(value) || value.kind !== kind || !Array.isArray(value.records) || value.version !== VERSION) {
  return {records: [], unread: [], items: [], problem: isRecord(value) && typeof value.version === 'number' && value.version > VERSION ? 'version' : 'format'};
 }
 const reading = sort(value.records as unknown[], kind);
 return reading.unread.length ? {...reading, problem: 'records'} : reading;
}

/**
 * Which records can be used, and which are kept as they are. `items` stays as the file has it:
 * what is made safe here for the rest of the plugin is made safe on a copy.
 */
function sort(items: unknown[], kind: Kind): ShardReading {
 const reading: ShardReading = {records: [], unread: [], items};
 for (const item of items) {
  try {
   const record: unknown = isRecord(item) ? {...item} : item;
   if (isRecord(record)) {
    if (record.metadataPath === null) delete record.metadataPath;
    if (kind !== 'images' && !isRecord(record.properties)) record.properties = {};
   }
   validateRecord(kind, record);
   reading.records.push(record);
  } catch { reading.unread.push({...(isRecord(item) && typeof item.id === 'string' && item.id ? {id: item.id} : {}), raw: item}); }
 }
 return reading;
}

/**
 * The whole records in a file that is not valid JSON, most often one cut short by an interrupted
 * write. They can be shown. The file stays closed: what followed the damage is not known.
 */
function salvage(text: string, kind: Kind, index: number): ShardReading {
 const head = text.match(/^\s*\{\s*"version"\s*:\s*(\d+)\s*,\s*"kind"\s*:\s*"(\w+)"\s*,\s*"records"\s*:\s*\[/);
 if (head && Number(head[1]) > VERSION) return {records: [], unread: [], items: [], problem: 'version'};
 if (!head || Number(head[1]) !== VERSION || head[2] !== kind) return {records: [], unread: [], items: [], problem: 'format'};
 const items: unknown[] = [], broken: UnreadRecord[] = [];
 let depth = 0, start = -1, quoted = false, ended = false;
 const lose = (fragment: string) => { const id = fragment.match(/"id"\s*:\s*"([^"\\]+)"/)?.[1]; broken.push({...(id ? {id} : {}), raw: fragment}); };
 for (let at = head[0].length; at < text.length; at++) {
  const char = text[at];
  if (quoted) { if (char === '\\') at++; else if (char === '"') quoted = false; continue; }
  if (char === '"') quoted = true;
  else if (char === '{') { if (depth++ === 0) start = at; }
  else if (char === '}' && depth > 0) {
   if (--depth > 0) continue;
   const fragment = text.slice(start, at + 1); start = -1;
   try { items.push(JSON.parse(fragment)); } catch { lose(fragment); }
  } else if (char === ']' && depth === 0) { ended = true; break; }
 }
 if (start >= 0) lose(text.slice(start));
 const reading = sort(items, kind);
 // A record whose id belongs in another file is debris from a merge, not this file's record.
 reading.records = reading.records.filter(record => shardIndex(record.id) === index);
 return {...reading, unread: [...reading.unread, ...broken], problem: ended ? 'format' : 'cut'};
}

/**
 * `strict` is for writes. A record read from the vault is accepted more liberally, because a
 * hand-edited field should not cost the record; the write path is where the rules bite.
 */
export function validateRecord(kind: Kind, record: unknown, strict = false): asserts record is Stored {
 if (!isRecord(record) || typeof record.id !== 'string' || !record.id) throw new Error(`Invalid ${kind} record`);
 if (kind === 'images' && (typeof record.path !== 'string' || !record.path || !finite(record.x) || !finite(record.y) || !finite(record.width) || record.width <= 0 || !finite(record.height) || record.height <= 0 || (record.metadataPath !== undefined && typeof record.metadataPath !== 'string'))) throw new Error('Invalid image record');
 if (kind === 'regions') {
  if (typeof record.imageId !== 'string' || !record.imageId) throw new Error('A region must belong to an image.');
  if (typeof record.label !== 'string') throw new Error('Give the region a label.');
  record.shape = parseRegionShape(record.shape);
 }
 if (kind === 'edges') {
  if (!validEndpoint(record.source) || !validEndpoint(record.target)) throw new Error('A connection needs a source and a target.');
  if (!['none', 'forward', 'reverse', 'both'].includes(record.direction as string)) throw new Error('Choose an arrow direction.');
  // A connection without a relation has simply not been described yet. One that carries an
  // unusable relation is corrupt, and the renderer used to hide that behind its own fallback.
  if (strict && isRecord(record.properties) && 'relation' in record.properties && !relationOf(record.properties)) {
   throw new Error('Describe the connection in relation, as text, for example “resembles”.');
  }
 }
}

function validEndpoint(value: unknown): boolean {
 return isRecord(value) && typeof value.imageId === 'string' && value.imageId.length > 0
  && (!('regionId' in value) || typeof value.regionId === 'string' && value.regionId.length > 0);
}
function finite(value: unknown): value is number { return typeof value === 'number' && Number.isFinite(value); }
