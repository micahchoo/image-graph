import {isRecord} from './properties';
import {keyOf} from './words';

/** Words of a person for one property of some images. `paths` name an image that is gone. */
export interface Draft {readonly name: string; readonly text: string; readonly ids: readonly string[]; readonly paths: readonly string[]}
/** `waits` is written by itself when Obsidian has read the note. The last two hold the place of a row that is over. */
export type Stand = 'left' | 'waits' | 'writing' | 'written' | 'dropped';
export interface Row extends Draft {readonly state: Stand; readonly why: string; /** It stands in the list. A first write shows on its image instead. */ readonly listed: boolean}
interface Own extends Row {name: string; text: string; ids: readonly string[]; paths: readonly string[]; state: Stand; why: string; listed: boolean; until: number}
interface Clock {now(): number; later(work: () => void, ms: number): unknown; cancel(timer: unknown): void}

/** A row that went by itself keeps its place for as long as a hand can be on its way to the row below. */
const PLACE_MS = 3000;
const TYPING_MS = 300;
const AGAIN_MS = 5000;
const CLOSED = 'Obsidian closed before this was written.';

/**
 * What a person typed and what is in no note yet.
 *
 * The list belongs to the plugin and not to a tab, and it is kept in the device's own database. A
 * text goes in when it leaves the field or when its write starts, and also while it is typed. It
 * goes out when the value is in the note, or when a person drops it. So a closed tab, a quit and
 * a kill lose nothing. After a start nothing is written by itself: a person did not see what the
 * notes say now.
 */
export class Drafts {
 private items: Own[] = []; private strangers: unknown[] = [];
 private readonly fields = new Map<object, Draft>(); private readonly watchers = new Set<() => void>();
 private drops: Row[] = []; private holding = 0;
 private read = false; private failed = false; private queued = false; private closed = false;
 private work: Promise<void> = Promise.resolve();
 private typingTimer: unknown; private againTimer: unknown; private placeTimer: unknown;
 constructor(private readonly store: {read(): Promise<unknown>; write(items: unknown): Promise<void>; close(): void}, private readonly clock: Clock) { this.save(); }

 get rows(): readonly Row[] { return this.items.filter(row => row.listed); }
 /** How many wait for a person or for Obsidian. */
 get count(): number { return this.items.filter(({state}) => state === 'left' || state === 'waits').length; }
 /** The database refuses, so the texts last only until Obsidian closes. */
 get trouble(): boolean { return this.failed; }
 get watched(): boolean { return this.watchers.size > 0; }
 /** A bar that shows the list. */
 watch(changed: () => void): () => void { this.watchers.add(changed); return () => { this.watchers.delete(changed); if (!this.watchers.size) { this.items = this.items.filter(({state}) => state !== 'dropped' && state !== 'written'); this.drops = []; } }; }

 put({name, text, ids, paths}: Draft, state: Stand = 'left', why = ''): Row {
  const row: Own = {name, text, ids: [...ids], paths: [...paths], state, why, listed: state !== 'writing', until: 0};
  if (state === 'writing') this.drops = []; else this.items = this.items.filter(old => !(old.state === 'left' || old.state === 'waits') || !alike(old, row));
  this.items.push(row); this.changed(); return row;
 }
 /** Another state for a row, and for some of its images only when `ids` says so. */
 set(row: Row, state: Stand, ids: readonly string[] = row.ids, why = ''): void {
  const own = this.own(row); if (!own) return;
  if (state === 'writing') this.drops = [];
  own.paths = ids.map(id => own.paths[own.ids.indexOf(id)] ?? ''); own.ids = [...ids]; own.state = state; own.why = why; if (state !== 'writing') own.listed = true; this.changed();
 }
 /** A write is over. `rest` are the images whose notes do not have the value. */
 end(row: Row, rest: readonly string[], why = ''): void { if (rest.length) this.set(row, 'left', rest, why); else this.done(row); }
 /** The notes have it. */
 done(row: Row): void {
  const own = this.own(row); if (!own) return;
  if (!own.listed) { this.take(row); return; }
  own.state = 'written'; own.until = this.clock.now() + PLACE_MS; this.changed(); this.sweep();
 }
 drop(row: Row): void { const own = this.own(row); if (!own) return; own.state = 'dropped'; this.drops.push(own); this.changed(); }
 /** Without a row: the one that was dropped last, when nothing was written since. */
 putBack(row: Row | undefined = this.drops.at(-1)): boolean {
  const own = row && this.own(row); if (!own || own.state !== 'dropped') return false;
  this.drops = this.drops.filter(one => one !== own); own.state = 'left'; this.changed(); return true;
 }
 /** Out of the list, because it is in a field again. */
 take(row: Row): boolean { const own = this.own(row); if (!own) return false; this.items = this.items.filter(one => one !== own); this.changed(); return true; }
 /** What stands in a field now. It is not in the list, but it is kept for a kill. */
 typing(field: object, draft: Draft | null): void {
  const old = this.fields.get(field); if (!draft && !old || draft && old && alike(draft, old)) return;
  if (draft) this.fields.set(field, draft); else this.fields.delete(field);
  this.clock.cancel(this.typingTimer); if (draft) this.typingTimer = this.clock.later(() => this.save(), TYPING_MS); else this.save();
 }
 /** While the pointer is in a list, no row there moves. */
 hold(on: boolean): void { this.holding = Math.max(0, this.holding + (on ? 1 : -1)); if (!on) this.sweep(); }

 /** Settles when the database has all of it, or has refused it. */
 async flush(): Promise<void> { this.clock.cancel(this.typingTimer); this.save(); await this.work; }
 close(): void { this.clock.cancel(this.typingTimer); this.clock.cancel(this.placeTimer); this.clock.cancel(this.againTimer); this.save(); this.closed = true; void this.work.then(() => this.store.close()); }

 private own(row: Row): Own | undefined { return this.items.find(one => one === row); }
 private sweep(): void {
  this.clock.cancel(this.placeTimer); if (this.holding) return;
  const now = this.clock.now(), rest = this.items.filter(({state, until}) => state !== 'written' || until > now); if (rest.length !== this.items.length) { this.items = rest; this.changed(); }
  // A timer can come a moment early, so what is left is looked at again.
  const next = Math.min(...rest.filter(({state}) => state === 'written').map(({until}) => until)); if (next < Infinity) this.placeTimer = this.clock.later(() => this.sweep(), next - now + 1);
 }
 private changed(): void { this.save(); for (const watcher of [...this.watchers]) watcher(); }
 private save(): void {
  if (this.queued || this.closed) return; this.queued = true;
  this.work = this.work.then(async () => {
   this.queued = false; const before = this.failed;
   try {
    // What is stored is read before the first write, or that write would be the end of it.
    if (!this.read) { this.merge(await this.store.read()); this.read = true; }
    await this.store.write([...this.strangers, ...this.items.filter(({state}) => state !== 'written' && state !== 'dropped').map(({name, text, ids, paths, state, why}) => ({name, text, ids, paths, state, why})), ...[...this.fields.values()].map(draft => ({...draft, state: 'field'}))]);
    this.failed = false;
   } catch { this.failed = true; this.clock.cancel(this.againTimer); if (!this.closed) this.againTimer = this.clock.later(() => this.save(), AGAIN_MS); }
   if (before !== this.failed) for (const watcher of [...this.watchers]) watcher();
  });
 }
 private merge(stored: unknown): void {
  const old: Own[] = [];
  for (const item of Array.isArray(stored) ? stored as unknown[] : []) {
   const draft = readDraft(item); if (!draft) { this.strangers.push(item); continue; }
   const {state, why} = item as Record<string, unknown>;
   if (![...old, ...this.items].some(one => alike(one, draft))) old.push({...draft, state: 'left', why: state === 'left' || state === undefined ? typeof why === 'string' ? why : '' : CLOSED, listed: true, until: 0});
  }
  if (old.length) { this.items = [...old, ...this.items]; for (const watcher of [...this.watchers]) watcher(); }
 }
}
const alike = (a: Draft, b: Draft): boolean => a.text === b.text && keyOf(a.name) === keyOf(b.name) && a.ids.join() === b.ids.join();
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === 'string');
function readDraft(item: unknown): Draft | null {
 if (!isRecord(item)) return null;
 const {name, text, ids, paths} = item;
 if (typeof name !== 'string' || !name || typeof text !== 'string' || !strings(ids) || !ids.length) return null;
 // A path only names an image that is gone. Words are never hidden for the want of one.
 const known: unknown[] = Array.isArray(paths) ? paths : [];
 return {name, text, ids, paths: ids.map((_, n) => { const path = known[n]; return typeof path === 'string' ? path : ''; })};
}
