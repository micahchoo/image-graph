import type {ImageRecord} from './types';
import type {JobHandle} from './jobs';
import type {TilePage} from './overview';
import {Asked, WAVES, isPlain, judge, judgeParts, lookOf, sharpOf, tilesFit, turnedForm, type Grey, type Look, type Near, type Sharp, type Turn, type Verdict} from './likeness';
import {ratioOf} from './layout';
import {isRecord} from './properties';
import {pairKey} from './suggestions';

/** Where the pixels come from, and who says when the next key or frame has its turn. */
export interface TwinSource {
 images(): readonly ImageRecord[];
 /** Another text when the file is another picture. Null when it is not there. */
 stamp(path: string): string | null;
 page(id: string): number | undefined;
 /** With `retry`, a file that could not be read is read once more. */
 tiles(page: number, retry: boolean): Promise<TilePage | null>;
 /** Light and dark of the picture at about 256 pixels. */
 grey(path: string): Promise<Grey>;
 load(): Promise<string | null>; save(text: string): Promise<void>;
 now(): number; breathe(): Promise<void>; wait(ms: number): Promise<void>;
 job(name: string, total: number): JobHandle;
}
/** Two images that are one picture, or of which one is a part of the other. */
export interface Twin {a: string; b: string; verdict: Verdict}
export interface TwinState {
 step: 'tiles' | 'nearest' | 'compare' | 'done' | 'stopped' | 'failed'; done: number; total: number;
 /** Images whose picture cannot be read, so nothing is said of them. */ unread: number;
 /** Why nothing can be said of the image that was asked about. */ asked?: 'plain' | 'unread';
}
interface Known {a: string; b: string; stampA: string; stampB: string; /** Parts were looked for too. */ deep: boolean; verdict: Verdict | null}

/** How long to work before a key, a frame or a click gets its turn. */
const SLICE_MS = 6;
/** For each picture, so many of the nearest tiles are looked at. A true copy was among them in every test. */
const NEAREST = 8;
/** The square of the distance between two tiles. A copy, a scan or a small crop is nearer than this. */
const FAR = .2;
/** For one image that a person asks about: the best by a part, and by the whole. */
const BY_PART = 40, BY_WHOLE = 12;
/** Pictures that only look alike, and how alike that is. */
const ALIKE = 6, LEAST_ALIKE = .75;
/** Pictures kept at 256 pixels, about 25 MB. */
const HELD = 96;
const TELL_MS = 200;
/** Goes up when `likeness.ts` answers in another way, so that old answers are asked again. */
const METHOD = 2;
/** A file that is being written or renamed cannot be read for a moment. So many times it is tried, and the wait before the second time, which then doubles. */
const TRIES = 4, WAIT_MS = 250;

/**
 * Which pictures of the vault are one picture.
 *
 * The tiles of the overview are there for every image, so they choose the few pairs that are worth a
 * decode, and the pictures at 256 pixels decide. Every answer is kept with the date and the size of
 * both files, so a picture that has changed is looked at again and nothing else is. One search runs
 * at a time, for the window that is open, and nothing but the answers stays when it closes.
 */
export class Twins {
 private readonly known = new Map<string, Known>();
 private read: Promise<void> | null = null;
 private dirty = false;
 private run: object | null = null;
 private stale = false;
 private heard: () => void = () => undefined;
 private told = 0; private slice = 0;
 private looks = new Map<string, {stamp: string; look: Look | null}>();
 private sharps = new Map<string, Promise<Sharp | null>>();
 /** Images about which something could not be read in this round, and how often that was so for each state of a file. */
 private missed = new Set<string>(); private tries = new Map<string, number>();
 /** Images of which every pair is answered, each with the state of its file. It is kept with the answers, so a search with nothing new has nothing to read. */
 private compared = new Set<string>();
 /** The images of this round, with the state of their files. */
 private seen = new Map<string, string>();
 private near: string[] = [];
 private asked: string | null = null;
 state: TwinState = {step: 'done', done: 0, total: 0, unread: 0};
 constructor(private readonly source: TwinSource) {}

 /** Look for the twins of one image, or of every image. The answer stops the search. */
 search(asked: string | null, heard: () => void): () => void {
  const run = {}; this.end(); this.run = run; this.asked = asked; this.heard = heard; this.near = []; this.state = {step: 'tiles', done: 0, total: 0, unread: 0};
  void this.work(run);
  return () => { if (this.run === run) this.end(); };
 }
 private end(): void { this.run = null; this.heard = () => undefined; this.looks = new Map(); this.sharps = new Map(); this.missed = new Set(); this.tries = new Map(); this.stale = false; }
 /** An image came, went or changed. */
 changed(): void {
  // Most changes are to a line or a note, and no picture is another one after them.
  const {run} = this; if (!run) return; const stamps = this.stamps(); if (stamps.size === this.seen.size && [...stamps].every(([id, stamp]) => this.seen.get(id) === stamp)) return;
  this.stale = true; if (this.state.step === 'done') { this.state = {...this.state, step: 'tiles', done: 0, total: 0}; void this.work(run); }
 }
 /** What is known of the pictures as they are now. */
 twins(): Twin[] {
  const {asked} = this;
  return [...this.known.values()].filter(({a, b, stampA, stampB, verdict}) => verdict && (asked === null || a === asked || b === asked) && this.stampOf(a) === stampA && this.stampOf(b) === stampB).map(({a, b, verdict}) => ({a, b, verdict: verdict!}));
 }
 /** Both were compared as they are now, and they do not look the same. */
 unlike(a: string, b: string): boolean { const held = this.known.get(pairKey(a, b)); return !!held && !held.verdict && this.stampOf(held.a) === held.stampA && this.stampOf(held.b) === held.stampB; }
 /** Images that are light and dark in the same places as the one that was asked about, and are not the same picture. The nearest first. */
 alike(): readonly string[] { return this.near; }

 private stamps(): Map<string, string> { const out = new Map<string, string>(); for (const image of this.source.images()) { const stamp = image.missing ? null : this.source.stamp(image.path); if (stamp !== null) out.set(image.id, stamp); } return out; }
 private async work(run: object): Promise<void> {
  const live = () => this.run === run; let job: JobHandle | null = null;
  try {
   await (this.read ??= this.readKnown()); if (!live()) return;
   job = this.source.job('Comparing images', 1); const go = () => { if (job?.signal.aborted) throw new Stopped(); return live(); };
   let retry = false;
   do {
    this.stale = false; this.missed = new Set(); this.slice = this.source.now(); this.seen = this.stamps();
    const step = (name: TwinState['step'], total: number) => { this.state = {...this.state, step: name, done: 0, total}; this.tell(); }, one = (done: number) => { this.state.done = done; job?.step(done, this.state.total); if (this.source.now() - this.told > TELL_MS) this.tell(); };
    if (this.asked === null) { if (!await this.whole(retry, go, step, one)) return; }
    else if (!await this.readLooks(null, retry, go, step, one) || !await this.ask(this.asked, go, step, one)) return;
    this.state.unread = [...this.stamps()].filter(([id, stamp]) => this.looks.get(id)?.look === null || (this.tries.get(`${id} ${stamp}`) ?? 0) >= TRIES).length;
    await this.keep(); if (!live()) return;
    retry = this.missed.size > 0; if (retry && !this.stale) { await this.source.wait(WAIT_MS * 2 ** (Math.max(...[...this.missed].map(id => this.tries.get(`${id} ${this.stampOf(id) ?? ''}`) ?? 1)) - 1)); if (!go()) return; }
   } while (this.stale || retry);
   this.state = {...this.state, step: 'done'};
  } catch (error) {
   if (!live()) return;
   const stopped = error instanceof Stopped; if (!stopped) console.error('Image Graph twins:', error);
   this.state = {...this.state, step: stopped ? 'stopped' : 'failed'};
  } finally { job?.finish(); if (!live()) await this.keep(); else this.tell(); }
 }
 /** Every image. When only some are new, their pictures are read first: the others are needed only if there is something to compare. */
 private async whole(retry: boolean, go: () => boolean, step: Step, one: (done: number) => void): Promise<boolean> {
  const fresh = new Set([...this.seen].filter(([id, stamp]) => !this.compared.has(`${id} ${stamp}`)).map(([id]) => id)), some = fresh.size < this.seen.size, read = () => [...this.looks].filter(([id, {look}]) => look && !this.missed.has(id)).map(([id, {stamp}]) => `${id} ${stamp}`);
  if (!fresh.size) return true;
  if (some && !await this.readLooks(fresh, retry, go, step, one)) return false;
  if (some && ![...fresh].some(id => { const look = this.looks.get(id)?.look; return look && !isPlain(look); })) { for (const item of read()) this.compared.add(item); this.dirty = true; return true; }
  if (!await this.readLooks(null, retry, go, step, one) || !await this.vault(fresh, go, step, one)) return false;
  // An image that could not be read in this round was not compared with the new ones.
  this.compared = new Set(read()); this.dirty = true; return true;
 }
 private tell(): void { this.told = this.source.now(); this.heard(); }
 private async rest(): Promise<void> { if (this.source.now() - this.slice >= SLICE_MS) { await this.source.breathe(); this.slice = this.source.now(); } }

 /** Something about this image could not be read. False when it was tried often enough, and nothing more is expected. */
 private miss(id: string): boolean {
  const key = `${id} ${this.stampOf(id) ?? ''}`, times = (this.tries.get(key) ?? 0) + (this.missed.has(id) ? 0 : 1); this.tries.set(key, times);
  if (times >= TRIES) { this.missed.delete(id); return false; }
  this.missed.add(id); return true;
 }
 private async readLooks(only: ReadonlySet<string> | null, retry: boolean, go: () => boolean, step: Step, one: (done: number) => void): Promise<boolean> {
  const stamps = new Map([...this.stamps()].filter(([id]) => !only || only.has(id))), pages = new Set<number>(); if (!only) for (const id of this.looks.keys()) if (!stamps.has(id)) this.looks.delete(id);
  for (const [id, stamp] of stamps) if (this.looks.get(id)?.stamp !== stamp) { const page = this.source.page(id); if (page !== undefined) pages.add(page); }
  step('tiles', stamps.size); let done = this.looks.size;
  // Two at a time, because two are built at a time when they are not there yet.
  const list = [...pages], ahead: Array<Promise<TilePage | null>> = [], ask = () => { const index = list.shift(); if (index !== undefined) ahead.push(this.source.tiles(index, retry).catch(() => null)); }; ask(); ask();
  for (let next = ahead.shift(); next; next = ahead.shift()) {
   ask(); const page = await next; if (!go()) return false;
   this.slice = this.source.now();
   if (page) for (let slot = 0; slot < page.images.length; slot++) {
    const image = page.images[slot], stamp = image && !image.missing ? this.source.stamp(image.path) : null; if (!image || stamp === null || this.looks.get(image.id)?.stamp === stamp) continue;
    // A tile of the file as it was before says nothing of the picture as it is now.
    const there = page.ready.has(slot) && page.stamps[slot] === stamp; if (!there && this.miss(image.id)) continue;
    this.looks.set(image.id, {stamp, look: there ? lookOf(page.data, (slot >> 4) * 32 * 512 + (slot & 15) * 32, 512) : null}); one(++done);
    await this.rest(); if (!go()) return false;
   }
  }
  // An image that has no place in the overview yet gets one in a moment.
  for (const [id, stamp] of stamps) if (!this.looks.has(id) && !this.missed.has(id) && !this.miss(id)) this.looks.set(id, {stamp, look: null});
  return true;
 }

 /** Every image with every other one. Only pairs with one of `fresh` in them, for the others are answered. */
 private async vault(fresh: ReadonlySet<string>, go: () => boolean, step: Step, one: (done: number) => void): Promise<boolean> {
  const all = [...this.looks].flatMap(([id, {look}]) => look && !isPlain(look) ? [{id, look}] : []), forms = new Float32Array(all.length * WAVES), pairs = new Map<string, {a: string; b: string; turn: Turn; fit: number}>();
  all.forEach(({look}, n) => forms.set(look.form, n * WAVES)); const todo = all.flatMap(({id}, n) => fresh.has(id) ? [n] : []);
  step('nearest', todo.length);
  for (const [done, n] of todo.entries()) {
   for (const {at, turn} of nearest(forms, n, all[n].look.form)) {
    const a = all[n], b = all[at], key = pairKey(a.id, b.id); if (pairs.has(key) || this.fresh(key, false)) continue;
    const fit = tilesFit(a.look, b.look, turn); if (fit) pairs.set(key, {a: a.id, b: b.id, turn, fit});
   }
   one(done + 1); await this.rest(); if (!go()) return false;
  }
  // The likeliest first, so that the rows come early and a person need not wait for the end. In three bands only, because the pairs of one image must stay together: its picture is held, and is not decoded for each of them.
  const band = ({fit}: {fit: number}) => fit > .9 ? 0 : fit > .75 ? 1 : 2;
  return this.compare([...pairs.values()].sort((p, q) => band(p) - band(q)), false, go, step, one);
 }
 private async ask(id: string, go: () => boolean, step: Step, one: (done: number) => void): Promise<boolean> {
  const look = this.looks.get(id)?.look, sharp = look && await this.sharp(id); if (!go()) return false; if (look && !sharp) this.miss(id);
  delete this.state.asked; this.near = [];
  if (!look || !sharp || isPlain(look)) { this.state.asked = look && sharp ? 'plain' : 'unread'; return true; }
  const asked = new Asked(look, sharp), near: Array<{id: string} & Near> = [];
  const closely = (some: ReadonlyArray<{id: string; turn: Turn}>) => this.compare(some.filter(item => !this.fresh(pairKey(id, item.id), true)).map(item => ({a: id, b: item.id, turn: item.turn})), true, go, step, one);
  step('nearest', this.looks.size); this.slice = this.source.now();
  for (const [other, {look: theirs}] of [...this.looks]) { if (other !== id && theirs && !isPlain(theirs)) near.push({id: other, ...asked.near(theirs)}); await this.rest(); if (!go()) return false; }
  // Whole copies are found by little work, so they are shown before the long look for parts.
  const byWhole = [...near].sort((p, q) => q.whole - p.whole).slice(0, BY_WHOLE); if (!await closely(byWhole)) return false;
  step('nearest', near.length); this.slice = this.source.now(); const parts: Array<{id: string; turn: Turn; part: number}> = [];
  for (const [done, item] of near.entries()) { const theirs = this.looks.get(item.id)?.look; if (theirs) parts.push({id: item.id, turn: item.turn, part: asked.part(theirs, ratioOf(this.record(item.id)))}); one(done + 1); await this.rest(); if (!go()) return false; }
  if (!await closely(parts.sort((p, q) => q.part - p.part).slice(0, BY_PART))) return false;
  const twins = new Set(this.twins().flatMap(({a, b}) => [a, b]));
  this.near = near.filter(item => item.whole - item.tint >= LEAST_ALIKE && !twins.has(item.id)).sort((p, q) => q.whole - q.tint - p.whole + p.tint).slice(0, ALIKE).map(item => item.id);
  return true;
 }
 private async compare(pairs: ReadonlyArray<{a: string; b: string; turn: Turn}>, deep: boolean, go: () => boolean, step: Step, one: (done: number) => void): Promise<boolean> {
  step('compare', pairs.length);
  for (let n = 0; n < pairs.length; n++) {
   // The next pictures are decoded while these are compared.
   for (const next of pairs.slice(n, n + 3)) { void this.sharp(next.a); void this.sharp(next.b); }
   const {a, b, turn} = pairs[n], stampA = this.looks.get(a)?.stamp, stampB = this.looks.get(b)?.stamp, [first, two] = await Promise.all([this.sharp(a), this.sharp(b)]); if (!go()) return false;
   // What changed while it was decoded is looked at in the next round.
   const now = this.stampOf(a) === stampA && this.stampOf(b) === stampB;
   if (first && two && now && stampA && stampB) { await this.rest(); if (!go()) return false; let verdict: Verdict | null;
    if (deep) { const parts = judgeParts(first, two, turn); let part = parts.next(); while (!part.done) { await this.rest(); if (!go()) return false; part = parts.next(); } verdict = part.value; } else verdict = judge(first, two, turn);
    this.known.set(pairKey(a, b), {a, b, stampA, stampB, deep, verdict}); this.dirty = true;
   } else for (const id of new Set([...first && now ? [] : [a], ...two && now ? [] : [b]])) this.miss(id);
   one(n + 1);
  }
  return true;
 }
 private byId: {of: readonly ImageRecord[]; ids: ReadonlyMap<string, ImageRecord>} = {of: [], ids: new Map()};
 private record(id: string): ImageRecord | undefined { const of = this.source.images(); if (this.byId.of !== of) this.byId = {of, ids: new Map(of.map(image => [image.id, image]))}; return this.byId.ids.get(id); }
 private stampOf(id: string): string | null { const image = this.record(id); return image && !image.missing ? this.source.stamp(image.path) : null; }
 private fresh(key: string, deep: boolean): boolean { const held = this.known.get(key); return !!held && (held.deep || !deep || held.verdict !== null) && this.looks.get(held.a)?.stamp === held.stampA && this.looks.get(held.b)?.stamp === held.stampB; }
 private sharp(id: string): Promise<Sharp | null> {
  const key = `${id} ${this.looks.get(id)?.stamp ?? ''}`; let held = this.sharps.get(key);
  if (held) this.sharps.delete(key);
  else { const path = this.record(id)?.path; held = path === undefined ? Promise.resolve(null) : this.source.grey(path).then(sharpOf, () => null); }
  void held.then(sharp => { if (!sharp && this.sharps.get(key) === held) this.sharps.delete(key); });
  this.sharps.set(key, held); for (const old of this.sharps.keys()) { if (this.sharps.size <= HELD) break; this.sharps.delete(old); }
  return held;
 }

 private async readKnown(): Promise<void> {
  try {
   const raw: unknown = JSON.parse(await this.source.load() ?? 'null'); if (!isRecord(raw) || raw.version !== METHOD || !Array.isArray(raw.images) || !Array.isArray(raw.pairs)) return;
   const images = raw.images as unknown[], entry = (n: unknown) => { const item = typeof n === 'number' ? images[n] : null; return Array.isArray(item) && typeof item[0] === 'string' && typeof item[1] === 'string' ? {id: item[0], stamp: item[1]} : null; };
   for (const item of raw.pairs as unknown[]) { if (!Array.isArray(item)) continue; const a = entry(item[0]), b = entry(item[1]), verdict = verdictIn(item.slice(3)); if (a && b && verdict !== undefined && !this.known.has(pairKey(a.id, b.id))) this.known.set(pairKey(a.id, b.id), {a: a.id, b: b.id, stampA: a.stamp, stampB: b.stamp, deep: item[2] === 1, verdict}); }
   if (Array.isArray(raw.compared)) for (const n of raw.compared as unknown[]) { const item = entry(n); if (item) this.compared.add(`${item.id} ${item.stamp}`); }
  } catch { /* It is made again from the pictures. */ }
 }
 /** An answer about this image is dropped. If the image is there again a moment later, as after a rename of its folder, its pairs have to be compared once more. */
 private again(id: string, stamp: string): void { this.compared.delete(`${id} ${stamp}`); if (this.seen.get(id) === stamp) this.stale = true; }
 /** Only answers about pictures as they are now are worth a place. */
 private async keep(): Promise<void> {
  if (!this.dirty) return;
  this.dirty = false; const stamps = this.stamps(), images: Array<[string, string]> = [], at = new Map<string, number>(), pairs: unknown[][] = [];
  const number = (id: string, stamp: string) => { let n = at.get(id); if (n === undefined) { at.set(id, n = images.length); images.push([id, stamp]); } return n; };
  for (const [key, {a, b, stampA, stampB, deep, verdict}] of this.known) { if (stamps.get(a) !== stampA || stamps.get(b) !== stampB) { this.known.delete(key); this.again(a, stampA); this.again(b, stampB); continue; } pairs.push([number(a, stampA), number(b, stampB), deep ? 1 : 0, ...textOf(verdict)]); }
  const compared = [...stamps].flatMap(([id, stamp]) => this.compared.has(`${id} ${stamp}`) ? [number(id, stamp)] : []);
  try { await this.source.save(JSON.stringify({version: METHOD, images, pairs, compared})); } catch (error) { this.dirty = true; console.warn('Image Graph twins:', error); }
 }
}
type Step = (name: TwinState['step'], total: number) => void;
/** The person stopped the work in the background. */
class Stopped extends Error {}

const textOf = (verdict: Verdict | null): unknown[] => !verdict ? [] : verdict.kind === 'same' ? ['same', verdict.turn] : ['part', verdict.inner, ...[verdict.frame.x, verdict.frame.y, verdict.frame.width, verdict.frame.height].map(value => Math.round(value * 1e4) / 1e4)];
/** Undefined is a line that says nothing. */
function verdictIn([kind, how, ...rest]: unknown[]): Verdict | null | undefined {
 if (kind === undefined) return null;
 if (kind === 'same' && (how === 0 || how === 1 || how === 2 || how === 3)) return {kind, turn: how};
 const [x, y, width, height] = rest; if (kind !== 'part' || how !== 'a' && how !== 'b' || typeof x !== 'number' || typeof y !== 'number' || typeof width !== 'number' || typeof height !== 'number') return undefined;
 return {kind, inner: how, frame: {x, y, width, height}};
}

/** The nearest pictures to one, in any of four turns. Most are far after a few numbers, so most cost only those. `turn` is how the other one lies. */
function nearest(forms: Float32Array, self: number, form: Float32Array): Array<{at: number; turn: Turn}> {
 const far = new Float64Array(NEAREST).fill(FAR), who = new Int32Array(NEAREST).fill(-1), turns = new Uint8Array(NEAREST), count = forms.length / WAVES, last = NEAREST - 1;
 for (const turn of [0, 1, 2, 3] as const) {
  // Turned back, this picture lies as the other one does.
  const mine = turnedForm(form, ((4 - turn) % 4) as Turn);
  for (let n = 0, p = 0; n < count; n++, p += WAVES) {
   const limit = far[last]; let sum = (mine[0] - forms[p]) ** 2 + (mine[1] - forms[p + 1]) ** 2; if (sum >= limit || n === self) continue;
   for (let k = 2; k < WAVES; k += 4) { const d0 = mine[k] - forms[p + k], d1 = mine[k + 1] - forms[p + k + 1], d2 = mine[k + 2] - forms[p + k + 2], d3 = mine[k + 3] - forms[p + k + 3]; sum += d0 * d0 + d1 * d1 + d2 * d2 + d3 * d3; if (sum >= limit) break; }
   if (sum >= limit) continue;
   let at = who.indexOf(n); if (at >= 0 && far[at] <= sum) continue; if (at < 0) at = last;
   while (at > 0 && far[at - 1] > sum) { far[at] = far[at - 1]; who[at] = who[at - 1]; turns[at] = turns[at - 1]; at--; }
   far[at] = sum; who[at] = n; turns[at] = turn;
  }
 }
 return [...who].flatMap((at, n) => at < 0 ? [] : [{at, turn: turns[n] as Turn}]);
}
