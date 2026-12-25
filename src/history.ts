import type {EdgeRecord, ImageRecord, PropertyValue, RegionRecord} from './types';
import {canonical, isRecord} from './properties';
import {validateRecord} from './shards';
import type {Place as Lines} from './note-text';

/** `notes` is one property in the note of one image. The value is in the note and nowhere else. */
export type RecordKind = 'images' | 'regions' | 'edges' | 'notes';
export type StoredRecord = ImageRecord | RegionRecord | EdgeRecord;
export interface NoteProperty {id: string; key: string; value: PropertyValue;
 /** Where the note was. The image says where it is now. */
 path: string;
 /** The note had no properties before this one. */
 fresh?: true;
 /** How the note said it. Steps of 0.7.0 do not have it. */
 lines?: Lines}
/** Image ids have no spaces. */
export const noteId = (imageId: string, key: string): string => `${imageId} ${key}`;
export const partsOfNoteId = (id: string): {imageId: string; key: string} => ({imageId: id.slice(0, id.indexOf(' ')), key: id.slice(id.indexOf(' ') + 1)});
export type Direction = 'undo' | 'redo';
/** Where a person put an image. The rest of an image record is derived, or follows its file. */
export interface Place {x: number; y: number; pinned?: true}
export type Side = StoredRecord | Place | NoteProperty;
/**
 * One record as it was and as it became. Absent on either side means it did not exist then.
 * An image that exists on both sides is only its place: a step holds what the person changed, so
 * that taking it back cannot also take back a rename, or the note the image got later.
 */
export interface Entry {kind: RecordKind; id: string; before?: Side; after?: Side;
 /** A connection that was deleted because its region had gone. It can come back without the region. */
 loose?: true}
/**
 * `writing`, `undoing` and `redoing` are written before the records are. A step found in one of
 * them after a start was interrupted, and only the records can say how far it came.
 */
export type StepState = 'writing' | 'done' | 'undoing' | 'undone' | 'redoing';
export interface Step {
 /** Also its place in the order: a later step has a higher id. */
 readonly id: number;
 readonly label: string;
 /** When the change was made. */
 readonly at: number;
 state: StepState;
 /** The order in which steps were last made, undone or done again. A count, not a time: a clock can be put back. */
 moved: number;
 /** The time of that. */
 when: number;
 /** The entries as text, which is what is stored, counted, and read only when it is needed. */
 text: string;
}
/** A step as a shelf gives it back. `text` is absent when this version cannot tell what the row says. */
export type ShelvedStep = Omit<Step, 'text'> & {text?: string};

/** Where steps outlive the app. Every promise can reject; the history then goes on in memory. */
export interface Shelf {
 /** Every step there is. `text` can be left out for the steps in `known`, which never change it. */
 read(known: ReadonlySet<number>): Promise<ShelvedStep[]>;
 add(step: Step): Promise<void>;
 mark(step: Step): Promise<void>;
 /** Keep the step with the text it has now. */
 cut(step: Step): Promise<void>;
 drop(ids: readonly number[]): Promise<void>;
 /** Wait for a write, but not longer than a person would notice. */
 soon?(work: Promise<unknown>): Promise<void>;
 close(): void;
}

/** Thirty images with three values each are ninety steps, all of them to be taken back. And no more text than a phone can spare. The newest step always stays. */
export const LIMITS = {steps: 200, bytes: 8 * 1024 * 1024};
/** A step older than this is asked about before it is undone. */
export const RECENT_MS = 60 * 60 * 1000;
const CANNOT_KEEP = 'This device cannot keep the undo history. You can still undo what you do now, until you close Obsidian.';
/** For how long an answer holds for the steps made around the same time. */
const AGREED_MS = 10 * 60 * 1000;

/**
 * What the owner did, and how to put it back, also after a restart.
 *
 * A step is data, not a pair of closures: it names the records it touched and holds each on both
 * sides. It decides nothing about the graph. Whether a step can be taken now is asked of the
 * records by `standing`, because between two starts another device, a hand or a backup can have
 * changed them.
 */
export class History {
 private steps: Step[] = [];
 step(id: number): Step | undefined { return this.steps.find(step => step.id === id); }
 private last = 0;
 /** Steps made, undone or done again since this start. Not told from the clock, which can have been wrong before. */
 private readonly here = new Set<number>();
 private opened: Promise<void> | undefined;
 private keeping: boolean;
 private pending: Promise<unknown> = Promise.resolve();
 private agreed: {around: number; until: number} | undefined;
 /** Refused steps a person has been told about. The next press goes past them while they stay refused. */
 private readonly told = new Set<number>();
 /** Called once, in words for the person, when steps cannot be read or kept. */
 trouble: (message: string) => void = () => {};

 constructor(private readonly shelf?: Shelf, private readonly now: () => number = Date.now, private readonly limits = LIMITS) {
  this.keeping = !!shelf;
 }

 /** Read the steps of earlier sessions. Asked before every change; the first call does the work. */
 open(): Promise<void> { return this.opened ??= this.read(); }
 private async read(): Promise<void> {
  if (!this.shelf) return;
  let found: ShelvedStep[];
  try { found = await this.shelf.read(new Set()); }
  catch (error) { this.lose('The undo history on this device cannot be opened, and it was not changed. You can undo what you do from now on until you close Obsidian.', error); return; }
  this.take(found);
  const bad = this.steps.filter(step => !entriesOf(step)).length;
  if (bad) this.trouble(`${bad === 1 ? 'One step' : `${bad} steps`} of the undo history on this device cannot be read. ${bad === 1 ? 'It stays where it is' : 'They stay where they are'}, and the other steps can still be undone.`);
 }

 /**
  * Read what another window of this vault did with the history, or the plugin itself when it was
  * switched off and on in the middle of a save: the old one finishes that save after the new one
  * has read the steps.
  */
 async catchUp(): Promise<void> {
  await this.open(); await this.pending;
  if (!this.keeping || !this.shelf) return;
  try { this.take(await this.shelf.read(new Set(this.steps.map(step => step.id)))); }
  catch (error) { this.lose(CANNOT_KEEP, error); }
 }
 private take(found: readonly ShelvedStep[]): void {
  const held = new Map(this.steps.map(step => [step.id, step]));
  this.steps = found.map(({text, ...row}): Step => {
   const step = held.get(row.id);
   // A row nobody can read keeps its place, as text that is not a list of entries.
   if (!step) return {...row, text: text ?? ''};
   if (row.moved > step.moved || row.moved === step.moved && step.state === 'writing') Object.assign(step, {state: row.state, moved: row.moved, when: row.when});
   return step;
  }).sort((a, b) => a.id - b.id);
  this.last = Math.max(this.last, ...this.steps.flatMap(step => [step.id, step.moved]));
 }

 /** Keep a step before its records are written, so that a change cut short can be recognised. */
 async begin(label: string, entries: readonly Entry[]): Promise<Step> {
  await this.open();
  const id = this.tick(), at = this.now(), step: Step = {id, label, at, state: 'writing', moved: id, when: at, text: textOf(entries)};
  this.steps.push(step); this.here.add(id);
  // Waited for, but not for long: an app that is stopped in the middle of the save has the step then, and a disk that is slow does not hold up the words of a person.
  this.keep(shelf => shelf.add(step)); await this.shelf?.soon?.(this.pending);
  return step;
 }
 /** A step that touches less than it was to: only what was done can be taken back. With nothing left there was no step. */
 cut(step: Step, entries: readonly Entry[]): void {
  if (!entries.length) { this.remove([step]); return; }
  step.text = textOf(entries); this.keep(shelf => shelf.cut(step));
 }
 /** The records are written. A new change ends the redo branch, as in every editor. */
 finish(step: Step, look: Look): void {
  const redo = this.list('redo', look).filter(item => item !== step);
  this.agreed = undefined; this.told.clear();
  this.remove(redo); this.prune();
  // Not awaited: a slow disk would keep the next words of a person out of their note, and a note counts for more than its undo.
  step.state = 'done'; this.keep(shelf => shelf.mark(step));
 }
 mark(step: Step, state: StepState): void { step.state = state; step.moved = this.tick(); step.when = this.now(); this.here.add(step.id); this.keep(shelf => shelf.mark(step)); }
 /** Put a step back as it was, after a travel that was refused half way. */
 restore(step: Step, was: Pick<Step, 'state' | 'moved' | 'when'>): void { Object.assign(step, was); this.keep(shelf => shelf.mark(step)); }

 /**
  * Decide what an earlier session left unfinished, before the graph changes again and the records
  * can no longer say it. `sure` is whether every record of a step could be read.
  *
  * Of a property for many notes, only the notes that got it stay in the step. Each note stands alone,
  * so the rest was never done, and a redo must not do it. `unsure` is a note that does not say.
  */
 settle(look: Look, sure: (step: Step) => boolean, unsure: (id: string) => boolean = () => false): void {
  for (const step of this.steps.filter(interrupted)) {
   if (!sure(step)) continue;
   const side = standing(step, look), entries = entriesOf(step);
   if (side === 'undo' && step.state === 'writing' && entries?.every(entry => entry.kind === 'notes')) {
    const did = entries.filter(entry => unsure(entry.id) || !same('notes', entry.before, look('notes', entry.id)));
    if (did.length < entries.length) this.cut(step, did);
    this.restore(step, {state: 'done', moved: step.moved, when: step.when});
   } else if (side === null) this.remove([step]);
   else if (side === 'redo') this.restore(step, {state: 'undone', moved: step.moved, when: step.when});
   else if (entries?.every(entry => same(entry.kind, entry.after, look(entry.kind, entry.id)))) this.restore(step, {state: 'done', moved: step.moved, when: step.when});
  }
 }

 /** Steps whose records have to say how far they came. */
 unfinished(): readonly Step[] { return this.steps.filter(interrupted); }

 /** Steps that can be undone, or done again, the next one first. `look` answers with the record as it is now. */
 list(direction: Direction, look: Look): Step[] {
  const side = this.steps.filter(step => standing(step, look) === direction);
  return direction === 'undo' ? side.reverse() : side.sort((a, b) => b.moved - a.moved);
 }
 /**
  * The step a press takes: the next one, past those a person was told are refused and that still
  * are. When every step left is one of those it is the first of them again, so that a press says
  * nothing is left only when nothing is. `after` is a step that is refused now: `null` then means
  * that no press gets past it.
  */
 next(direction: Direction, look: Look, refusal: (step: Step) => string | undefined, after?: Step): {step: Step; refused?: string} | null {
  let first: {step: Step; refused: string} | null = null;
  for (const step of this.list(direction, look)) {
   if (step === after) continue;
   const refused = refusal(step);
   if (refused === undefined) return {step};
   if (!this.told.has(step.id)) return {step, refused};
   first ??= {step, refused};
  }
  return after ? null : first;
 }
 /** A person has been told that this step is refused. */
 tell(step: Step): void { this.told.add(step.id); }

 /**
  * Whether to ask before a travel. A step from before this start, or from more than an hour ago,
  * can be forgotten, and undoing it would be a surprise. One answer covers the hour around it.
  */
 asks(step: Step): boolean {
  const now = this.now(), near = (a: number, b: number) => Math.abs(a - b) <= RECENT_MS;
  if (this.here.has(step.id) && near(step.when, now)) return false;
  return !(this.agreed && now <= this.agreed.until && near(step.when, this.agreed.around));
 }
 agree(step: Step): void { this.agreed = {around: step.when, until: this.now() + AGREED_MS}; }
 /** A walk through old steps goes on for as long as the person does. */
 walked(): void { if (this.agreed) this.agreed.until = this.now() + AGREED_MS; }

 async flush(): Promise<void> { await this.pending; }
 async close(): Promise<void> { await this.pending; this.keeping = false; this.shelf?.close(); }

 private tick(): number { return this.last = Math.max(this.now(), this.last + 1); }
 private prune(): void {
  let bytes = 0; const old: Step[] = [];
  for (const [n, step] of [...this.steps].reverse().entries()) { bytes += step.text.length; if (n && (n >= this.limits.steps || bytes > this.limits.bytes)) old.push(step); }
  this.remove(old);
 }
 private remove(steps: readonly Step[]): void {
  if (!steps.length) return;
  const gone = new Set(steps); this.steps = this.steps.filter(step => !gone.has(step));
  this.keep(shelf => shelf.drop(steps.map(step => step.id)));
 }
 private keep(write: (shelf: Shelf) => Promise<void>): void {
  if (!this.keeping || !this.shelf) return;
  const {shelf} = this, job = write(shelf);
  this.pending = Promise.all([this.pending, job]).catch(error => { if (this.keeping) this.lose(CANNOT_KEEP, error); });
 }
 /** In memory from here on. What the shelf holds is left as it is; every step of it is checked before it is used. */
 private lose(message: string, error: unknown): void { this.keeping = false; console.warn('Image Graph undo history:', error); this.trouble(message); }
}

/** A step as the menu, the question and the message show it. */
export interface StepView {
 id: number; label: string;
 /** The images, regions or connections it touched, by name. */
 what: string;
 when: string;
 /** Whether to ask first, because the person can have forgotten it. */
 asks: boolean;
 /** Why it cannot be taken now. */
 refused?: string;
}

export type Look = (kind: RecordKind, id: string) => StoredRecord | NoteProperty | undefined;

/**
 * Which way a step can go. For one that was interrupted the records decide: none of them changed
 * means that it was never made, or never undone. `null` is a change that never happened.
 */
export function standing(step: Step, look: Look): Direction | null {
 if (step.state === 'done') return 'undo';
 if (step.state === 'undone') return 'redo';
 const entries = entriesOf(step);
 if (!entries?.every(entry => same(entry.kind, entry.before, look(entry.kind, entry.id)))) return 'undo';
 return step.state === 'writing' ? null : 'redo';
}
export const interrupted = (step: Step): boolean => step.state !== 'done' && step.state !== 'undone';

/** Both sides of a step for one direction: what must be there now, and what it is to become. */
export function sides(entry: Entry, direction: Direction): {from: Side | undefined; to: Side | undefined} {
 return direction === 'undo' ? {from: entry.after, to: entry.before} : {from: entry.before, to: entry.after};
}
/** Entries in the order to write them: a region comes back before the connection that ends at it. */
export function ordered(entries: readonly Entry[], direction: Direction): Entry[] { return direction === 'undo' ? [...entries].reverse() : [...entries]; }

/** The record a side stands for. A place is put on the record as it is now. */
export function become(side: Side | undefined, now: StoredRecord | undefined): StoredRecord | undefined {
 if (!side || 'id' in side) return side as StoredRecord | undefined;
 if (!now) return undefined;
 const next = {...now as ImageRecord, x: side.x, y: side.y};
 if (side.pinned) next.pinned = true; else delete next.pinned;
 return next;
}
export function entry(kind: RecordKind, id: string, before: StoredRecord | undefined, after: StoredRecord | undefined): Entry {
 if (kind === 'images' && before && after) return {kind, id, before: placeOf(before as ImageRecord), after: placeOf(after as ImageRecord)};
 return {kind, id, ...(before ? {before} : {}), ...(after ? {after} : {})};
}
const placeOf = (image: Place | ImageRecord): Place => ({x: image.x, y: image.y, ...(image.pinned ? {pinned: true} : {})});

/**
 * Whether a record is as a step knows it. Fields in another order are the same record. Of an
 * image only the place counts, and only when a person gave it one: in the grid it is derived.
 */
export function same(kind: RecordKind, known: Side | undefined, now: Side | undefined): boolean {
 if (!known || !now) return !known && !now;
 if (kind === 'notes') return canonical((known as NoteProperty).value) === canonical((now as NoteProperty).value);
 if (kind !== 'images') return canonical(known) === canonical(now);
 const a = placeOf(known as Place), b = placeOf(now as Place);
 return !a.pinned && !b.pinned || a.pinned === b.pinned && a.x === b.x && a.y === b.y;
}

/**
 * 0.7.0 undoes the notes of a step that had no value before, leaves the others, and then drops
 * those from the step. So a step that changed a value has a kind that it does not know: it then
 * refuses the step whole, and the step is here again after the next update.
 */
const CHANGED = 'property';
const textOf = (entries: readonly Entry[]): string => JSON.stringify(entries.some(entry => entry.kind === 'notes' && entry.before) ? entries.map(entry => entry.kind === 'notes' ? {...entry, kind: CHANGED} : entry) : entries);
/** What a step changed, or nothing when its text is not that. */
export function entriesOf(step: Pick<Step, 'text'>): Entry[] | undefined {
 let value: unknown;
 try { value = JSON.parse(step.text); } catch { return undefined; }
 if (!Array.isArray(value) || !value.length) return undefined;
 const entries: unknown[] = value.map((entry: unknown) => isRecord(entry) && entry.kind === CHANGED ? {...entry, kind: 'notes'} : entry);
 return entries.every(isEntry) ? entries : undefined;
}
function isEntry(value: unknown): value is Entry {
 if (!isRecord(value) || typeof value.id !== 'string' || !['images', 'regions', 'edges', 'notes'].includes(value.kind as string)) return false;
 const {id, before, after} = value, kind = value.kind as RecordKind;
 const whole = (side: unknown) => {
  if (side === undefined) return true;
  if (!isRecord(side)) return false;
  if (kind === 'notes') return side.id === id && typeof side.key === 'string' && typeof side.path === 'string' && side.value !== undefined && id === noteId(partsOfNoteId(id).imageId, side.key);
  if (kind === 'images' && side.id === undefined) return typeof side.x === 'number' && typeof side.y === 'number';
  try { validateRecord(kind, side); } catch { return false; }
  return side.id === id && (kind === 'images' || isRecord(side.properties));
 };
 return whole(before) && whole(after) && (before !== undefined || after !== undefined);
}

/** When a step was made, in the words a person would use. */
export function describeWhen(at: number, now: number): string {
 const ago = now - at, date = new Date(at), today = new Date(now), day = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
 if (ago >= 0 && ago < 60_000) return 'just now';
 if (ago >= 0 && ago < RECENT_MS) { const n = Math.floor(ago / 60_000); return `${n} minute${n === 1 ? '' : 's'} ago`; }
 const time = date.toLocaleTimeString(undefined, {hour: '2-digit', minute: '2-digit'}), days = Math.round((day(today) - day(date)) / 86_400_000);
 if (days === 0) return `today at ${time}`;
 if (days === 1) return `yesterday at ${time}`;
 return `on ${date.toLocaleDateString(undefined, {day: 'numeric', month: 'long', ...(date.getFullYear() === today.getFullYear() ? {} : {year: 'numeric'})})} at ${time}`;
}
