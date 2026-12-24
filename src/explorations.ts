import type {App, TFile} from 'obsidian';
import {PLUGIN_ROOT, baseName, safeName} from './links';
import {ensureFolder, isFile} from './folders';
import {freePath, readMarked} from './exact';
import {NoteGuard, unmarked} from './note-guard';
import {renamed} from './renames';
import {describe} from './question';
import {MARK, MARK_KEY, findBlock, newNote, readBlock, replaceBlock, writeBlock, type FoundBlock, type SavedExploration} from './saved-exploration';

/** Where a new one is filed. A person can move it anywhere; its property is how it is found then. */
export const EXPLORATIONS_ROOT = `${PLUGIN_ROOT}/Explorations`;
/** A file name has 255 bytes on most systems, and a sync tool adds its own words to a conflicting copy. */
const LONGEST = 200;

export interface ExplorationItem {path: string; name: string;
 /** Where it starts, in words, so that a forgotten name can still be found. */
 about: string; when: number; readable: boolean}
export interface ExplorationNote {path: string; name: string; saved: SavedExploration;
 /** The block exactly as it was read. A save compares it with the file. */
 base: string;
 /** How many of its lines cannot be read. They stay in the note. */
 unread: number;
 /** The note stops in the middle, so nothing is written to it. */
 closed: boolean; when: number}
export interface SavedNote {path: string; base: string;
 /** The note had been deleted and is there again. */
 again: boolean; /** From the version that was there. */ back?: WayBack}
/** A note that can be cut short: its text now, the length of that and of the text before the save, and when that save began. */
export interface CutNote {path: string; text: string; has: number; had: number; at: number}
/** The last act on a note, and the one way back from it. It ends when it has worked, and until then it can be tried again. */
export interface WayBack {readonly label: string; run(): Promise<string>}

/**
 * Saved explorations, one note each.
 *
 * The note is the only record: there is no list beside it that could disagree. So a person can
 * read, link, rename, move and delete one with Obsidian alone, and a sync tool treats two of them
 * as two files. Inside a note the plugin owns its block and nothing else, and it writes only over
 * a block it has read whole and that says what the caller last saw.
 */
export class ExplorationNotes {
 private last: WayBack | null = null;
 /** Only the last act has a way back, so only its path has to follow the note. */
 private followBack: (from: string, to: string) => void = () => {};
 private readonly guard: NoteGuard;
 private queue: Promise<unknown> = Promise.resolve();
 constructor(private readonly app: App, store: ConstructorParameters<typeof NoteGuard>[0], private readonly now: () => number = Date.now,
  /** A note can be cut short, so a person has to be asked. */
  private readonly onCut: () => void = () => undefined) { this.guard = new NoteGuard(store); }

 /** The way back from the last save over an older version, new name or removal. */
 get back(): WayBack | null { return this.last; }
 /** `label` and `undo` get the path that the note has at that moment. */
 private wayBack(path: string, label: (name: string) => string, undo: (path: string) => Promise<string>): WayBack {
  let at = path, over = false;
  this.followBack = (from, to) => { at = renamed(at, from, to); };
  const way: WayBack = {get label() { return label(baseName(at)); }, run: () => this.enqueue(async () => {
   if (over) throw new Error('That was already put back.');
   if (this.last !== way) throw new Error('Something else was done since, and only the last act can be put back.');
   const said = await undo(at);
   over = true; this.last = null;
   return said;
  })};
  return this.last = way;
 }

 isNote(file: TFile): boolean {
  return file.extension === 'md' && (file.path.startsWith(`${EXPLORATIONS_ROOT}/`) || this.front(file)?.[MARK_KEY] === MARK);
 }
 private front(file: TFile): Record<string, unknown> | undefined { return this.app.metadataCache.getFileCache(file)?.frontmatter; }

 /** Every one, the last saved first. A note in the folder that holds none is listed too: it can be a damaged one. */
 async list(): Promise<ExplorationItem[]> {
  const items: ExplorationItem[] = [];
  for (const file of this.app.vault.getFiles()) {
   if (!this.isNote(file)) continue;
   const front = this.front(file), item = {path: file.path, name: baseName(file.path), when: file.stat.mtime};
   if (front?.[MARK_KEY] === MARK) { items.push({...item, about: about(typeof front.relation === 'string' ? front.relation : null, linksIn(front.starts_from)) || await this.asked(file), readable: true}); continue; }
   // Obsidian has not read the note yet, or cannot.
   let found: FoundBlock | null = null;
   try { found = findBlock(await this.app.vault.cachedRead(file)); } catch { /* listed as one that cannot be read */ }
   const saved = found && readBlock(found.source).saved;
   items.push({...item, about: saved ? saved.find ? describe(saved.find.question) : about(saved.relation, saved.starts.map(ref => ref.path)) : '', readable: !!saved});
  }
  return items.sort((a, b) => b.when - a.when || a.name.localeCompare(b.name));
 }

 /** What a saved question asks. A property could say it too, and would be old after the next save. */
 private async asked(file: TFile): Promise<string> {
  try { const found = findBlock(await this.app.vault.cachedRead(file)), find = found && readBlock(found.source).saved.find; return find ? describe(find.question) : ''; } catch { return ''; }
 }

 async read(path: string): Promise<ExplorationNote> {
  const name = baseName(path), file = this.fileAt(path);
  if (!file) throw new Error(`“${name}” is not there any more.`);
  await this.guard.ready;
  const found = whole(name, await this.textOf(file));
  // The cut can have gone through the last line, and half a number is still a number.
  const lines = found.source.split('\n'), spoiled = found.cut ? lines.pop() : undefined, {saved, unread} = readBlock(lines.join('\n'));
  return {path, name, saved, base: found.source, unread: unread.length + (spoiled?.trim() ? 1 : 0), closed: found.cut, when: file.stat.mtime};
 }
 /** What the note says. For one that our own write cut short, that is what it said before. */
 private async textOf(file: TFile): Promise<string> { const text = await this.app.vault.read(file); return unmarked(this.guard.cut(file.path, text)?.old ?? text); }
 /** What the block says now, or null when there is none to read. */
 async blockAt(path: string): Promise<string | null> {
  const file = this.fileAt(path);
  return file ? findBlock(await this.textOf(file))?.source ?? null : null;
 }

 /** Why a name cannot be used, or nothing. `own` is the note that is being renamed. */
 async problem(typed: string, own?: string): Promise<string | undefined> {
  const name = noteName(typed);
  if (!name) return 'Type a name.';
  if (/^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i.test(name)) return `Windows cannot have a file with the name “${name}”. Choose another name.`;
  if (new TextEncoder().encode(name).length > LONGEST) return 'This name is too long for a file.';
  const taken = (await this.list()).some(item => item.path !== own && sameName(item.name, name)) || this.app.vault.getFiles().some(file => file.path !== own && sameName(file.path, pathFor(name, own)));
  return taken ? `“${name}” is already the name of a saved exploration. Choose another name.` : undefined;
 }
 async freeName(typed: string): Promise<string> {
  const name = noteName(typed) || 'Exploration';
  if (!await this.problem(name)) return name;
  for (let n = 2; n < 1000; n++) if (!await this.problem(`${name} ${n}`)) return `${name} ${n}`;
  return `${name} ${this.now()}`;
 }

 /** `from` is the block of the note it comes from. What a person wrote in that block goes with it. */
 create(typed: string, saved: SavedExploration, from?: string): Promise<SavedNote> { return this.enqueue(async () => {
  const problem = await this.problem(typed);
  if (problem) throw new Error(problem);
  return this.make(pathFor(noteName(typed)), saved, false, from);
 }); }
 private async make(path: string, saved: SavedExploration, again: boolean, from?: string): Promise<SavedNote> {
  const {unread, comments} = readBlock(from ?? ''), text = newNote(saved, writeBlock(saved, unread, comments));
  await this.put(path, text); this.guard.release(path);
  return {path, base: findBlock(text)!.source, again};
 }

 /**
  * Put an exploration in its note. `base` is the block that this tab read or wrote last, or the one
  * a question told the person about. When the note has another block by now, whoever wrote it,
  * nothing is written and the answer is that block.
  */
 save(path: string, base: string, saved: SavedExploration): Promise<SavedNote | {other: string}> { return this.enqueue(async () => {
  await this.guard.ready;
  const name = baseName(path);
  for (let tries = 0; tries < 5; tries++) {
   const file = this.fileAt(path);
   if (!file) return this.make(path, saved, true, base);
   const {text, exact} = await readMarked(this.app, file), found = whole(name, unmarked(this.guard.cut(path, text)?.old ?? text));
   if (this.settle(path, text)) throw new Error(`Not saved. ${firstPart(path)}`);
   if (found.cut) throw new Error(`Not saved. The note of “${name}” stops in the middle, so nothing is written to it. ${HELP}`);
   if (!exact) throw new Error(`Not saved. Some letters in the note of “${name}” cannot be read, so nothing is written to it. ${HELP}`);
   if (found.source !== base) return {other: found.source};
   const {unread, comments} = readBlock(base), written = findBlock(replaceBlock(unmarked(text), found, writeBlock(saved, unread, comments)))!.source;
   if (written === base) return {path, base, again: false};
   if (!await this.swap(file, base, written)) continue;
   const back = this.wayBack(path, now => `Put back “${now}” as it was before the last save`, async at => {
    const note = this.need(at), {exact: whole} = await readMarked(this.app, note);
    if (!whole || !await this.swap(note, written, base)) throw changedSince(at);
    return `“${baseName(at)}” is as it was before that save.`;
   });
   return {path, base: written, again: false, back};
  }
  throw new Error(`Not saved. The note of “${name}” changes all the time. Try again in a moment.`);
 }); }

 /** One block in the place of another, and every other character as it is at that moment. False when the block is not there. */
 private async swap(file: TFile, from: string, to: string): Promise<boolean> {
  const {text} = await readMarked(this.app, file), found = findBlock(text);
  if (this.guard.cut(file.path, text) || !found || found.cut || found.source !== from) return false;
  const next = text.slice(0, found.start) + to + text.slice(found.end);
  await this.guard.hold({path: file.path, old: text, next, at: this.now()});
  return this.write(file, text, next);
 }
 /**
  * Write `next` over `now`. False when the note is not `now` any more. A write that failed is never
  * followed by another one: what stands there then can be the work of a sync, and a person decides.
  */
 private async write(file: TFile, now: string, next: string): Promise<boolean> {
  const {path} = file;
  let raced = false;
  try { await this.app.vault.process(file, current => { if (current !== now) { raced = true; throw new Error('Read it again.'); } return next; }); }
  catch (error) {
   if (raced) { this.settle(path, now); return false; }
   const {text} = await readMarked(this.app, file), cut = this.settle(path, text);
   if (text !== next) throw new Error(`Not saved: ${reason(error)}. ${text === now ? 'The note is as it was.' : cut ? firstPart(path) : `The note of “${baseName(path)}” has another version now, and that one stays.`}`);
  }
  this.guard.release(path);
  return true;
 }
 /** Keep the copy only while the note can be a piece of what was written there, and then offer it. */
 private settle(path: string, text: string): boolean {
  const cut = this.guard.cut(path, text) !== undefined;
  if (cut) this.onCut(); else this.guard.release(path);
  return cut;
 }

 /** The notes that a write of ours can have cut short, when the app died in the middle of it or the disk was full. */
 cutNotes(): Promise<CutNote[]> { return this.enqueue(async () => {
  await this.guard.ready;
  const notes: CutNote[] = [];
  for (const path of this.guard.paths) {
   const file = this.fileAt(path), text = file ? (await readMarked(this.app, file)).text : '', cut = file ? this.guard.cut(path, text) : undefined;
   if (cut) notes.push({path, text, has: text.length, had: cut.old.length, at: cut.at}); else this.guard.release(path);
  }
  return notes;
 }); }
 /** Put the whole old text in the note, but only over the text that the person was told about. */
 mend({path, text}: CutNote): Promise<string> { return this.enqueue(async () => {
  const file = this.need(path), cut = this.guard.cut(path, text);
  if (!cut || !await this.write(file, text, cut.old)) throw changedSince(path);
  return `“${baseName(path)}” is as it was before that save.`;
 }); }

 /** Obsidian changes the links that point to the note. */
 rename(path: string, typed: string): Promise<WayBack | null> { return this.enqueue(async () => {
  const problem = await this.problem(typed, path), next = pathFor(noteName(typed), path), old = baseName(path);
  const file = this.need(path);
  if (problem) throw new Error(problem);
  if (next === path) return null;
  await this.app.fileManager.renameFile(file, next); this.follow(path, next);
  return this.wayBack(next, () => `Put back the old name, “${old}”`, async at => {
   const home = pathFor(old, at);
   if (this.app.vault.getAbstractFileByPath(home)) throw new Error(`“${old}” is the name of another note now.`);
   await this.app.fileManager.renameFile(this.need(at), home); this.follow(at, home);
   return `“${old}” has its old name again.`;
  });
 }); }

 /** To the trash, as Obsidian does it for this person. The way back does not depend on that, and it gives back bytes, not text. */
 remove(path: string): Promise<WayBack> { return this.enqueue(async () => {
  const file = this.need(path), bytes = await this.app.vault.readBinary(file);
  await this.app.fileManager.trashFile(file);
  return this.wayBack(path, name => `Put back “${name}”`, async at => {
   const home = freePath(this.app, at.replace(/\.md$/, ''), '.md');
   await ensureFolder(this.app, folderOf(home));
   try { await this.app.vault.createBinary(home, bytes); }
   catch (error) { throw new Error(`“${baseName(at)}” is not put back: ${reason(error)}.${await this.standing(home)}`); }
   return `“${baseName(home)}” is back.`;
  });
 }); }

 /** A note was renamed or moved: what still names it goes with it. */
 follow(from: string, to: string): void { this.followBack(from, to); this.guard.follow(from, to); }

 private need(path: string): TFile { const file = this.fileAt(path); if (!file) throw new Error(`“${baseName(path)}” is not there any more.`); return file; }
 private fileAt(path: string): TFile | null { const file = this.app.vault.getAbstractFileByPath(path); return file && isFile(file) ? file : null; }
 private async put(path: string, text: string): Promise<void> {
  await ensureFolder(this.app, folderOf(path));
  try { await this.app.vault.create(path, text); }
  catch (error) { throw new Error(`Not saved: ${reason(error)}.${await this.standing(path)}`); }
 }
 /** After a file could not be made. It is never deleted: a sync can have made the one that stands there. */
 private async standing(path: string): Promise<string> { return await this.app.vault.adapter.exists(path).catch(() => false) ? ` The file “${path}” is there and may be incomplete.` : ''; }
 private enqueue<T>(work: () => Promise<T>): Promise<T> { const result = this.queue.then(work, work); this.queue = result.catch(() => undefined); return result; }
}

const HELP = 'Get an older version of the note from your sync history or from File recovery, or save this exploration under another name.';
const firstPart = (path: string): string => `The note of “${baseName(path)}” may have only the first part of its text now. Select “Put the note back”, or save this exploration under another name.`;
const reason = (error: unknown): string => (error instanceof Error ? error.message : String(error)).replace(/\.$/, '');
const changedSince = (path: string): Error => new Error(`The note of “${baseName(path)}” was changed since, so it stays as it is.`);
const sameName = (a: string, b: string): boolean => a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase();
const folderOf = (path: string): string => path.split('/').slice(0, -1).join('/');
/** A renamed note stays in its folder. */
const pathFor = (name: string, beside?: string): string => { const folder = beside === undefined ? EXPLORATIONS_ROOT : folderOf(beside); return `${folder ? `${folder}/` : ''}${name}.md`; };

/** The name as a file can have it on every device. Empty when nothing is left of it. */
export function noteName(typed: string): string {
 const text = typed.normalize('NFC').replace(/[\r\n\t]+/g, ' ').replace(/\p{Cc}/gu, '').replace(/[*"<>?]/g, '-').trim().replace(/^[. ]+/, '');
 // A name of characters that nobody can see is no name.
 return /[\p{L}\p{N}\p{P}\p{S}]/u.test(text) ? safeName(text) : '';
}

/** The block to read, or the reason there is none, in words for the person. */
function whole(name: string, text: string): FoundBlock {
 const found = findBlock(text);
 if (!found) throw new Error(`The note of “${name}” has no exploration that can be read. Nothing was changed. Get an older version of the note from your sync history or from File recovery.`);
 if (readBlock(found.source).newer) throw new Error(`A newer version of the plugin saved “${name}”. Update the plugin on this device.`);
 return found;
}

function about(relation: string | null, starts: readonly string[]): string {
 if (relation !== null) return `Every “${relation}” connection`;
 return listNames(starts.map(baseName));
}
/** The first two names, and how many more. */
export function listNames(names: readonly string[]): string {
 return names.length > 2 ? `${names[0]}, ${names[1]} and ${(names.length - 2).toLocaleString()} more` : names.join(' and ');
}
function linksIn(value: unknown): string[] {
 return (Array.isArray(value) ? value : [value]).flatMap(link => (typeof link === 'string' ? link.match(/^\[\[([^\]|]+)/)?.[1] : undefined) ?? []);
}
