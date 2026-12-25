import type {App, TFile} from 'obsidian';
import {ensureFolder, isFile} from './folders';
import {PLUGIN_ROOT} from './links';
import {isRecord} from './properties';
import {pairKey, type Pair} from './suggestions';

/** What a person refused, one file for each device. */
export const REFUSALS_ROOT = `${PLUGIN_ROOT}/Refused`;
/** `no` is a refusal, and without it the refusal is taken back. The later one of two counts. */
type Decision = {no: boolean; at: number} & ({pair: Pair} | {/** Two images that are not twins. Another shape than a pair, because 0.10.0 keeps a line that it does not know. */ twins: Pair} | {folder: string} | {/** What an arrow or a place on a Canvas says, see `statementKey`. */ says: string; /** A line was made of it. It is then no refusal, and also not new any more when the line is deleted. */ made?: true});

const keyOf = (item: Decision): string => 'pair' in item ? pairKey(...item.pair) : 'twins' in item ? `twins ${pairKey(...item.twins)}` : 'says' in item ? `says ${item.says}` : `folder ${item.folder}`;
const lineOf = (item: Decision): string => JSON.stringify('pair' in item ? {a: item.pair[0], b: item.pair[1], no: item.no, at: item.at} : 'twins' in item ? {twins: item.twins, no: item.no, at: item.at} : 'says' in item ? {says: item.says, no: item.no, at: item.at, ...(item.made ? {made: true} : {})} : {folder: item.folder, no: item.no, at: item.at});
function readLine(line: string): Decision | null {
 let raw: unknown; try { raw = JSON.parse(line); } catch { return null; }
 if (!isRecord(raw) || typeof raw.no !== 'boolean' || typeof raw.at !== 'number' || !Number.isFinite(raw.at)) return null;
 const {a, b, twins, folder, says, made, no, at} = raw;
 if (typeof a === 'string' && typeof b === 'string') return {pair: [a, b], no, at};
 if (Array.isArray(twins) && twins.length === 2 && twins.every(id => typeof id === 'string')) return {twins: [twins[0], twins[1]], no, at};
 if (typeof says === 'string') return {says, no, at, ...(made === true && !no ? {made} : {})};
 return typeof folder === 'string' ? {folder, no, at} : null;
}
/** The images that refusals name. What a Canvas says begins and ends with an id, see `statementKey`. */
const idsIn = (items: readonly Decision[]): Set<string> => new Set(items.flatMap(item => !item.no ? [] : 'pair' in item ? item.pair : 'twins' in item ? item.twins : 'says' in item ? item.says.match(/img-[0-9a-f]{16}/g)?.slice(0, 2) ?? [] : []));
/** Put one more decision to the others. At the same moment, a refusal counts: to ask again is the worse mistake. */
function put(all: Map<string, Decision>, item: Decision): void {
 const key = keyOf(item), held = all.get(key); if (!held || item.at > held.at || item.at === held.at && item.no) all.set(key, item);
}

/**
 * Refusals are in the vault, so a sync brings them to each device. Each device writes only its own
 * file and reads all of them. Two devices never write one file, so a sync has nothing to choose between.
 * A pair is kept by the ids of its images, which stay when an image or a note gets another name.
 * There is one decision on each line, and a line that cannot be read costs only itself.
 */
export class Refusals {
 private all = new Map<string, Decision>();
 private readonly path: string;
 private queue: Promise<unknown> = Promise.resolve();
 constructor(private readonly app: App, device: string, private readonly now: () => number = Date.now, /** Hear about which images something is refused here, before it is written. */ private readonly about: (ids: ReadonlySet<string>) => Promise<void> = async () => {}) { this.path = `${REFUSALS_ROOT}/${device}.jsonl`; }

 private readonly hearers = new Set<() => void>();
 /** Hear when something was refused or taken back, here or on another device. */
 subscribe(heard: () => void): () => void { this.hearers.add(heard); return () => { this.hearers.delete(heard); }; }
 private changed(): void { for (const heard of [...this.hearers]) heard(); }

 readonly refused = (a: string, b: string): boolean => this.all.get(pairKey(a, b))?.no === true;
 /** The person said that these two are not one picture. It says nothing about notes that show both. */
 readonly notTwins = (a: string, b: string): boolean => this.all.get(`twins ${pairKey(a, b)}`)?.no === true;
 /** The person refused what a Canvas says here. It is about these words, and not about the two images. */
 readonly unsaid = (says: string): boolean => this.all.get(`says ${says}`)?.no === true;
 readonly made = (says: string): boolean => { const item = this.all.get(`says ${says}`); return !!item && 'says' in item && item.made === true; };
 /** A folder stands for the notes in it and below it, and the top of the vault for the notes that are in no folder. */
 readonly leftOut = (note: string): boolean => this.folders().some(folder => folder ? note.startsWith(`${folder}/`) : !note.includes('/'));
 folders(): string[] { return [...this.all.values()].flatMap(item => item.no && 'folder' in item ? [item.folder] : []).sort(); }
 pairs(): number { return [...this.all.values()].filter(item => item.no && 'pair' in item).length; }

 /** Read what every device refused. A file that cannot be read now keeps what it said before. */
 load(): Promise<void> { return this.turn(async () => {
  const before = JSON.stringify([...this.all]);
  for (const file of this.app.vault.getFiles()) if (file.path.startsWith(`${REFUSALS_ROOT}/`)) try { this.take(await this.app.vault.read(file), file.path === this.path); } catch (error) { console.warn('Image Graph refusals:', error); }
  if (JSON.stringify([...this.all]) !== before) this.changed();
 }); }
 refuse(pairs: readonly Pair[], no = true): Promise<void> { return this.decide(at => pairs.map(pair => ({pair, no, at}))); }
 refuseTwins(pairs: readonly Pair[], no = true): Promise<void> { return this.decide(at => pairs.map(twins => ({twins, no, at}))); }
 refuseSaid(says: readonly string[], no = true): Promise<void> { return this.decide(at => says.map(item => ({says: item, no, at}))); }
 /** Lines were made of these, or with `made` false they were taken back in the same moment. */
 keepMade(says: readonly string[], made = true): Promise<void> { return this.decide(at => says.map(item => ({says: item, no: false, at, ...(made ? {made: true as const} : {})}))); }
 leaveOut(folder: string, no = true): Promise<void> { return this.decide(at => [{folder, no, at}]); }
 /** A folder got another name in Obsidian. */
 follow(from: string, to: string): Promise<void> {
  const moved = this.folders().filter(folder => folder && (folder === from || folder.startsWith(`${from}/`)));
  return moved.length ? this.decide(at => moved.flatMap(folder => [{folder, no: false, at}, {folder: to + folder.slice(from.length), no: true, at}])) : Promise.resolve();
 }

 private take(text: string, own: boolean): void { for (const line of text.split(/\r?\n/)) { const item = readLine(line); if (!item) continue; put(this.all, item); if (own) put(this.mine, item); } }
 /** What this device decided. What another one did can be here before the rest of its data. */
 private readonly mine = new Map<string, Decision>();
 /** The images that something was refused about on this device. */
 own(): Set<string> { return idsIn([...this.mine.values()]); }
 private decide(make: (at: number) => Decision[]): Promise<void> { return this.turn(async () => {
  // A clock that went back must not make a new decision older than the one it is about.
  const at = Math.max(this.now(), ...make(0).map(item => (this.all.get(keyOf(item))?.at ?? 0) + 1)), items = make(at); if (!items.length) return;
  await this.about(idsIn(items));
  const write = (text: string): string => {
   const own = new Map<string, Decision>(), strange: string[] = [];
   for (const line of text.split(/\r?\n/)) { const item = readLine(line); if (item) put(own, item); else if (line.trim()) strange.push(line); }
   for (const item of items) put(own, item);
   return `${[...[...own.values()].map(lineOf), ...strange].join('\n')}\n`;
  };
  const there = (): TFile | null => { const file = this.app.vault.getAbstractFileByPath(this.path); return file && isFile(file) ? file : null; };
  const file = there();
  if (file) await this.app.vault.process(file, write);
  else {
   await ensureFolder(this.app, REFUSALS_ROOT);
   try { await this.app.vault.create(this.path, write('')); } catch (error) { const late = there(); if (!late) throw error; await this.app.vault.process(late, write); }
  }
  for (const item of items) { put(this.all, item); put(this.mine, item); }
  this.changed();
 }); }
 private turn(work: () => Promise<void>): Promise<void> { const run = this.queue.then(work, work); this.queue = run.catch(() => undefined); return run; }
}
