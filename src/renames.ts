import type {App, TFile} from 'obsidian';
import type {ImageRecord} from './types';
import {DATA_ROOT, ensureFolder, isFile} from './folders';
import {changedMeanwhile, keepCopy, readExact} from './exact';
import {isRecord} from './properties';
import {isClosed, shardIndex, shardPath, type DamagedFile} from './shards';

const STEM = `${DATA_ROOT}/renames-to-apply`;
export const RENAMES_PATH = `${STEM}.json`;
/**
 * `ids` names the records it is for; null means any record of the file, because which ones the
 * file holds is not known. `sure` are those of them the graph knew by their notes.
 */
interface PendingRename {file: string; ids: string[] | null; sure?: string[]; from: string; to: string}

export const renamed = (path: string, from: string, to: string): string =>
 path === from || path.startsWith(`${from}/`) ? `${to}${path.slice(from.length)}` : path;

/**
 * Renames made while an image record could not be read.
 *
 * A record follows its picture by being rewritten when the picture is renamed. A damaged file is
 * never written to, so when the owner restores it the record names a path that has gone, and the
 * picture would come back as a stranger with none of its regions. The rename waits here instead,
 * in the vault rather than in memory, because the restore can come days and restarts later.
 *
 * This list is a file too, and is treated as the others are: one that cannot be read is never
 * written over. New renames then go to a second file beside it.
 */
export class PendingRenames {
 private entries: PendingRename[] = [];
 private unread: string[] = [];
 constructor(private readonly app: App) {}

 /** Lists that cannot be read. */
 get damaged(): readonly string[] { return this.unread; }
 /** Data files a rename waits for. One that is absent is missing, not empty. */
 get files(): string[] { return this.entries.map(entry => entry.file); }

 async load(): Promise<void> {
  const entries: PendingRename[] = [], unread: string[] = [];
  let found = false;
  for (const file of this.lists()) {
   found = true;
   const read = await this.read(file);
   if (read.whole) entries.push(...read.entries); else unread.push(file.path);
  }
  this.unread = unread;
  // A list that was here and is not now may be on its way back. What it said still holds.
  if (found) this.entries = entries;
 }
 /** `sure` are the images known to have moved whose record could not be written. */
 async add(damaged: readonly DamagedFile[], from: string, to: string, sure: readonly string[] = []): Promise<void> {
  const added = damaged.flatMap((file): PendingRename[] => {
   const own = sure.filter(id => shardPath('images', shardIndex(id)) === file.path);
   if (isClosed(file)) return [{file: file.path, ids: null, ...(own.length ? {sure: own} : {}), from, to}];
   const ids = [...new Set([...own, ...file.unread.flatMap(item => item.id ? [item.id] : [])])];
   return ids.length ? [{file: file.path, ids, from, to}] : [];
  });
  if (added.length) await this.save([...this.entries, ...added]);
 }
 /** A record as read from its file, brought up to date. The same object when nothing was waiting. */
 apply<T extends Pick<ImageRecord, 'id' | 'path' | 'metadataPath'>>(record: T): T {
  if (!this.entries.length) return record;
  const file = shardPath('images', shardIndex(record.id));
  let {path, metadataPath} = record;
  for (const entry of this.entries) {
   if (entry.file !== file || (entry.ids && !entry.ids.includes(record.id))) continue;
   path = renamed(path, entry.from, entry.to);
   if (metadataPath) metadataPath = renamed(metadataPath, entry.from, entry.to);
  }
  return path === record.path && metadataPath === record.metadataPath ? record : {...record, path, ...(metadataPath ? {metadataPath} : {})};
 }
 /** Of the ids read from their files, those a rename waits for. Their records are to be saved. */
 ready(read: Iterable<string>, damaged: readonly DamagedFile[]): string[] {
  const files = new Set(this.files.filter(path => !damaged.some(file => file.path === path)));
  return files.size ? [...read].filter(id => files.has(shardPath('images', shardIndex(id)))) : [];
 }
 /**
  * Forget a rename when the records it is for have been read and saved, and not before. A file
  * can come back without them — an older copy — and then a newer one with them.
  */
 async settle(saved: readonly string[], damaged: readonly DamagedFile[]): Promise<void> {
  const done = new Set(saved);
  let changed = false;
  const left = this.entries.flatMap((entry): PendingRename[] => {
   if (damaged.some(file => file.path === entry.file)) return [entry];
   const waiting = (entry.ids ?? entry.sure ?? []).filter(id => !done.has(id));
   if (entry.ids && waiting.length === entry.ids.length) return [entry];
   changed = true;
   return waiting.length ? [{file: entry.file, ids: waiting, from: entry.from, to: entry.to}] : [];
  });
  if (changed) await this.save(left);
 }
 /** Start a list again that cannot be read, with the entries of it that can, after a verified copy. */
 async repair(path: string): Promise<{copy: string; kept: number}> {
  const file = this.app.vault.getAbstractFileByPath(path);
  if (!file || !isFile(file)) throw new Error(`${path} is no longer there.`);
  const {copy, before} = await keepCopy(this.app, file), {entries} = parse(before);
  await this.app.vault.process(file, current => { if (current !== before) throw changedMeanwhile(path); return serialise(entries); });
  return {copy, kept: entries.length};
 }

 private lists(): TFile[] {
  return this.app.vault.getFiles().filter(file => file.path.startsWith(STEM) && /^( \d+)?\.json$/.test(file.path.slice(STEM.length))).sort((a, b) => a.path.localeCompare(b.path));
 }
 private async read(file: TFile): Promise<{entries: PendingRename[]; whole: boolean}> {
  try { const {text, exact} = await readExact(this.app, file), read = parse(text); return {...read, whole: read.whole && exact}; }
  catch { return {entries: [], whole: false}; }
 }
 private async save(entries: PendingRename[]): Promise<void> {
  const text = serialise(entries), {vault} = this.app;
  let path = RENAMES_PATH;
  // Read again here: the list can have been damaged since the last load.
  const readable: TFile[] = [], unread: string[] = [];
  for (const file of this.lists()) if ((await this.read(file)).whole) readable.push(file); else unread.push(file.path);
  this.unread = unread;
  for (let n = 2; unread.includes(path); n++) path = `${STEM} ${n}.json`;
  const target = readable.find(file => file.path === path);
  if (target) await vault.process(target, () => text);
  else { await ensureFolder(this.app, DATA_ROOT); await vault.create(path, text); }
  this.entries = entries;
  // One list holds them all. Emptied after it is written, so that a stop between loses nothing.
  for (const file of readable) if (file.path !== path) await vault.process(file, () => serialise([]));
 }
}

const serialise = (entries: readonly PendingRename[]): string => JSON.stringify(entries, null, 2) + '\n';
function parse(text: string): {entries: PendingRename[]; whole: boolean} {
 let value: unknown;
 try { value = JSON.parse(text); } catch { return {entries: [], whole: false}; }
 if (!Array.isArray(value)) return {entries: [], whole: false};
 const entries = value.filter(isPending);
 return {entries, whole: entries.length === value.length};
}
const isIds = (value: unknown): boolean => Array.isArray(value) && value.every(id => typeof id === 'string');
function isPending(value: unknown): value is PendingRename {
 return isRecord(value) && typeof value.file === 'string' && typeof value.from === 'string' && !!value.from && typeof value.to === 'string' && !!value.to
  && (value.ids === null || isIds(value.ids)) && (value.sure === undefined || isIds(value.sure));
}
