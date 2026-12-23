import {isRecord} from './properties';
import {renamed} from './renames';

/** A note that is being written over: all of it as it was, all of it as it is to be, and when that began. */
interface Guard {path: string; old: string; next: string; at: number}
/** Something the device keeps outside the vault. */
export interface Store<T> {read(): Promise<unknown>; write(items: readonly T[]): Promise<void>}

/** Obsidian gives a text without its byte order mark in one place and with it in another. */
export const unmarked = (text: string): string => text.replace(/^\uFEFF/, '');

/**
 * Obsidian writes a note in place: it empties the file, then fills it. An app that dies between the
 * two, or a disk that is full, leaves the first piece of the new text. So the old text is on the
 * device before a write begins, until the write has ended.
 */
export class NoteGuard {
 private items: Guard[] = [];
 readonly ready: Promise<void>;
 constructor(private readonly store: Store<Guard>) {
  this.ready = store.read().catch(() => null).then(stored => {
   if (Array.isArray(stored)) this.items = stored.filter((item): item is Guard => isRecord(item) && [item.path, item.old, item.next].every(text => typeof text === 'string') && typeof item.at === 'number');
  });
 }
 get paths(): string[] { return this.items.map(item => item.path); }
 /** A device that cannot keep it does not stop the save: it is then here for as long as the app runs. */
 async hold(guard: Guard): Promise<void> { await this.set([...this.items.filter(item => item.path !== guard.path), guard]); }
 release(path: string): void { if (this.items.some(item => item.path === path)) void this.set(this.items.filter(item => item.path !== path)); }
 follow(from: string, to: string): void { if (this.items.some(item => renamed(item.path, from, to) !== item.path)) void this.set(this.items.map(item => ({...item, path: renamed(item.path, from, to)}))); }
 /** What was kept, when `text` is only a first piece of it. An empty note is one, and a person can have made that piece too. */
 cut(path: string, text: string): Guard | undefined {
  const item = this.items.find(one => one.path === path);
  if (!item) return undefined;
  const now = unmarked(text), known = [item.old, item.next].map(unmarked);
  // The cut can go through the middle of a letter.
  return !known.includes(now) && known.some(all => all.startsWith(now.replace(/\uFFFD+$/, ''))) ? item : undefined;
 }
 private async set(items: Guard[]): Promise<void> { this.items = items; await this.store.write(items).catch(() => undefined); }
}
