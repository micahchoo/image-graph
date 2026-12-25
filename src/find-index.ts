import {readFacts, type Facts, type FactSource} from './facts';

/** How long to read before the next key, frame or click gets its turn. */
const SLICE_MS = 6;
/** Changes that come together are read together. A sync writes file after file, so this is also the longest wait. */
const SETTLE_MS = 120, LONGEST_WAIT_MS = 2000;

interface Clock {now(): number; later(work: () => void, ms: number): unknown; cancel(timer: unknown): void}
/**
 * What a long reading of the graph or the notes says, kept as it is now for as long as somebody asks.
 *
 * It reads everything again after a change, in short pieces, and the old facts answer until the new
 * ones are whole. So a key never waits for a reading, an answer never mixes two moments, and there
 * is no list of small updates that could go wrong. Nothing is held while nobody asks.
 */
export class SlicedReading<T> {
 private readers = new Set<() => void>();
 private held: T | null = null;
 private run: Generator<void, T> | null = null;
 private stale = false;
 private old = false;
 private timer: unknown;
 /** The longest piece and the whole of the last reading, in ms. */
 readonly stats = {longest: 0, total: 0, readings: 0};
 constructor(private readonly read: () => Generator<void, T>, private readonly reading: () => boolean, private readonly clock: Clock) {}

 /** Null until the first reading is whole. */
 get now(): T | null { return this.held; }
 /** Something changed that the facts do not say yet. */
 get behind(): boolean { return this.stale || this.run !== null; }

 /** The facts were read while Obsidian still read notes, so they can say what a note was before. */
 get late(): boolean { return this.old; }
 /** Obsidian has read some notes. The last of them can be one that is on no image, and then nothing else ends `late`. */
 settled(): void { if (this.old && !this.reading()) this.changed(); }

 use(heard: () => void): () => void {
  this.readers.add(heard);
  if (this.readers.size === 1) { this.stale = true; this.wait(0); }
  return () => { if (this.readers.delete(heard) && !this.readers.size) this.stop(); };
 }
 /** The graph, a note or a file changed. */
 changed(): void {
  if (!this.readers.size || this.stale) return;
  this.stale = true;
  if (!this.run) this.wait(this.pause);
 }
 /** A reading that costs much is made less often, so that a long sync cannot fill the time with readings. */
 private get pause(): number { return Math.min(LONGEST_WAIT_MS, Math.max(SETTLE_MS, this.stats.total * 4)); }
 private stop(): void { this.clock.cancel(this.timer); this.timer = undefined; this.run = null; this.held = null; this.stale = this.old = false; }
 private wait(ms: number): void { this.clock.cancel(this.timer); this.timer = this.clock.later(() => { this.timer = undefined; this.work(); }, ms); }
 private work(): void {
  if (!this.run) { this.stale = false; this.run = this.read(); this.stats.total = 0; this.stats.longest = 0; }
  const start = this.clock.now();
  let facts: T | null = null;
  try { while (!facts && this.clock.now() - start < SLICE_MS) { const step = this.run.next(); if (step.done) facts = step.value; } }
  // A reading that failed is tried again at the next change. The old facts stay.
  catch (error) { console.error('Image Graph reading:', error); this.run = null; return; }
  const took = this.clock.now() - start; this.stats.total += took; this.stats.longest = Math.max(this.stats.longest, took);
  if (!facts) { this.wait(0); return; }
  this.run = null; this.held = facts; this.old = !!this.reading(); this.stats.readings++;
  // What changed during the reading may be in it or not, so it is read once more.
  if (this.stale) this.wait(this.pause);
  for (const heard of [...this.readers]) heard();
 }
}

/** The facts of the graph for a search. */
export class FindIndex extends SlicedReading<Facts> {
 constructor(source: FactSource, clock: Clock) { super(() => readFacts(source), () => !!source.reading?.(), clock); }
 get facts(): Facts | null { return this.now; }
}
