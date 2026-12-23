import type {Difference, News} from './exploration';
import {listNames} from './explorations';
import {isRecord} from './properties';
import {renamed} from './renames';
import {EXPLORE_LIMIT} from './exploration';

/**
 * An exploration as a tab, a restart and “Go back” keep it, saved or not. `text` is a block, so
 * there is one form for it everywhere.
 */
export interface Kept {
 text: string;
 /** The note it was opened from or saved in, and the block of that note as this tab last saw it. */
 path?: string; base?: string;
 /** It has changes the note does not have. */
 changed?: boolean;
 /** Nothing was arranged in it. One of these never takes the place of an arrangement. */
 idle?: boolean;
}
/** Obsidian gives the state of a tab back as it found it on the disk. */
export function readKept(value: unknown): Kept | null {
 if (!isRecord(value) || typeof value.text !== 'string') return null;
 return {text: value.text, ...(typeof value.path === 'string' && typeof value.base === 'string' ? {path: value.path, base: value.base} : {}), ...(value.changed === true ? {changed: true} : {}), ...(value.idle === true ? {idle: true} : {})};
}

/** How many arrangements are kept for the way back. */
const LEFT = 10;
/**
 * The explorations a person left without a save, the last one first. They are on this device and
 * outlive the tab and the app. A saved one that was only looked at is never here: its note has it.
 */
export class LeftExplorations {
 private items: Kept[] = [];
 private read = false;
 /** Settles when the stored ones are here. It never rejects: without a store the list lasts until the app closes. */
 readonly ready: Promise<void>;
 constructor(private readonly store: {read(): Promise<unknown>; write(items: readonly Kept[]): Promise<void>}) {
  this.ready = store.read().catch(() => null).then(stored => {
   this.read = true;
   // What was left in the first moment stands before what was there.
   const early = this.items; this.items = Array.isArray(stored) ? stored.flatMap(item => readKept(item) ?? []) : [];
   for (const kept of [...early].reverse()) this.add(kept);
  });
 }
 get list(): readonly Kept[] { return this.items; }
 add(kept: Kept): void {
  const others = this.items.filter(item => !(item.text === kept.text && item.path === kept.path) && !(kept.idle && item.idle));
  let arranged = 0;
  this.set([kept, ...others].filter(item => item.idle || ++arranged <= LEFT));
 }
 take(kept: Kept): void { this.set(this.items.filter(item => item !== kept)); }
 /** The tab came back with it, so it was not left. */
 forget(text: string, path?: string): void { if (this.items.some(item => item.text === text && item.path === path)) this.set(this.items.filter(item => !(item.text === text && item.path === path))); }
 /** In place: a message that offers one of them holds the same object. */
 follow(from: string, to: string): void { const moved = this.items.filter(item => item.path !== undefined && renamed(item.path, from, to) !== item.path); for (const item of moved) item.path = renamed(item.path!, from, to); if (moved.length) this.set(this.items); }
 private set(items: Kept[]): void { this.items = items; if (this.read) void this.store.write(items).catch(() => undefined); }
}

/** Obsidian builds a tab in the background when somebody looks at it. Until then none of our code runs in it, also not when it is closed. */
export interface Tab {readonly isDeferred?: boolean; getViewState(): {state?: Record<string, unknown>}}
export class SleepingTabs {
 private asleep = new Map<Tab, Kept>();
 /** What was not saved in a tab that nobody looked at and that is gone from `open`, the tabs of the graph. */
 closed(open: readonly Tab[]): Kept[] {
  const gone = [...this.asleep].filter(([tab]) => !open.includes(tab)).map(([, kept]) => kept);
  this.asleep = new Map(open.flatMap(tab => { const kept = tab.isDeferred ? readKept(tab.getViewState().state?.exploration) : null; return kept && (kept.path === undefined || kept.changed) ? [[tab, kept] as const] : []; }));
  return gone;
 }
}

const count = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString()} ${n === 1 ? one : many}`;
/** "1 image and 2 regions", or nothing when all of them are 0. */
const both = (counts: ReadonlyArray<readonly [number, string]>): string => { const named = counts.filter(([n]) => n > 0).map(([n, one]) => count(n, one)); return named.length > 2 ? `${named.slice(0, -1).join(', ')} and ${named.at(-1)}` : named.join(' and '); };
/**
 * What is different, in a sentence or two, or nothing. The graph is always shown as it is now, so
 * this is where a person learns it. It says "not there now" and never "deleted": a sync can bring
 * the note before the connections. `whole` is false while a data file is damaged.
 */
export function newsText(news: News, since: string, nameOf: (id: string) => string, whole: boolean): string {
 const parts: string[] = [], changes: string[] = [], images = news.images.length;
 const say = (which: keyof Difference, one: string, many: string, more = 0) => {
  const text = both([[more, 'image'], [news.connections[which], 'connection'], [news.regions[which], 'region']]);
  if (text) changes.push(`${text} ${more + news.connections[which] + news.regions[which] === 1 ? one : many}`);
 };
 say('added', 'is new here', 'are new here', images); say('changed', 'was changed', 'were changed');
 if (whole) say('removed', 'is not there now', 'are not there now');
 if (changes.length) parts.push(`Since ${since}: ${changes.join(', ')}.`);
 if (whole && news.apart.length) parts.push(`${listNames(news.apart.map(nameOf))} ${news.apart.length === 1 ? 'is' : 'are'} not part of it now.`);
 if (news.away.length) parts.push(`Not in the vault: ${listNames(news.away.map(ref => ref.path.split('/').pop() ?? ref.path))}.`);
 if (!whole) parts.push('Some data files are damaged, so a part of it can be missing.');
 return parts.join(' ');
}
/** What the limit leaves out, or nothing. `starts` is how many of the images a person started from. */
export function limitText(beyond: number, starts = 0): string {
 if (starts) return `Only ${EXPLORE_LIMIT} images can be shown at once, so ${starts.toLocaleString()} of the images you started from ${starts === 1 ? 'is' : 'are'} not in it.`;
 return beyond ? `Only ${EXPLORE_LIMIT} images can be shown at once, so ${count(beyond, 'connected image')} ${beyond === 1 ? 'is' : 'are'} not in it.` : '';
}
