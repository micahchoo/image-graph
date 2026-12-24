import {expect, it} from 'vitest';
import {FindIndex} from '../src/find-index';
import type {ImageRecord} from '../src/types';

/** A clock that only the test moves. Each note that is read takes 2 ms. */
function setup(count = 20) {
 let time = 0, next = 1, title = 'first', reading = false; const jobs = new Map<number, {at: number; work: () => void}>();
 const images: ImageRecord[] = Array.from({length: count}, (_, n) => ({id: `${n}`, path: `${n}.png`, x: 0, y: 0, width: 1, height: 1}));
 const index = new FindIndex({getSnapshot: () => ({images, regions: [], edges: []}), file: () => null, reading: () => reading, note: () => { time += 2; return {state: 'read', properties: {title}, tags: []}; }},
  {now: () => time, later: (work, ms) => { jobs.set(next, {at: time + ms, work}); return next++; }, cancel: timer => { jobs.delete(timer as number); }});
 /** Do the next waiting work. */
 const turn = (): boolean => { const [first] = [...jobs].sort((a, b) => a[1].at - b[1].at); if (!first) return false; jobs.delete(first[0]); time = Math.max(time, first[1].at); first[1].work(); return true; };
 return {index, turn, all: () => { while (turn()); }, waiting: () => jobs.size, now: () => time, obsidian: (busy: boolean) => { reading = busy; index.settled(); }, rename: (to: string) => { title = to; index.changed(); },
  titles: () => index.facts && [...index.facts.tables.image.columns.get('image.title')!.values.values()].map(value => value.text)};
}

it('reads in short pieces, and says so once, when it is whole', () => {
 const {index, turn, all} = setup(200); let heard = 0; index.use(() => heard++);
 turn(); expect([index.facts, index.behind, heard]).toEqual([null, true, 0]);
 all(); expect([index.facts?.images.length, index.behind, heard]).toEqual([200, false, 1]);
 expect(index.stats.longest).toBeLessThan(index.stats.total);
});
it('answers from the old facts until the new ones are whole, and never mixes them', () => {
 const {index, turn, all, rename, titles} = setup(200); index.use(() => undefined); all(); expect(titles()).toEqual(['first']);
 rename('second'); turn(); expect([titles(), index.behind]).toEqual([['first'], true]);
 all(); expect([titles(), index.behind]).toEqual([['second'], false]);
});
it('reads again what changed during a reading', () => {
 const {index, turn, all, rename, titles} = setup(200); index.use(() => undefined); turn(); rename('second'); all(); expect(titles()).toEqual(['second']);
});
it('reads a burst of changes once', () => {
 const {index, all, rename} = setup(); index.use(() => undefined); all(); const {readings} = index.stats; for (let n = 0; n < 500; n++) rename(`t${n}`); all(); expect(index.stats.readings).toBe(readings + 1);
});
it('holds nothing and reads nothing while nobody asks', () => {
 const {index, all, rename, waiting} = setup(), first = index.use(() => undefined), second = index.use(() => undefined); all();
 first(); first(); expect(index.facts).not.toBeNull(); second(); expect(index.facts).toBeNull(); rename('x'); expect(waiting()).toBe(0);
});
it('knows that its facts are old while Obsidian still reads notes, and reads once more after that', () => {
 const {index, all, rename, titles, obsidian} = setup(); obsidian(true); index.use(() => undefined); all(); expect([index.late, titles()]).toEqual([true, ['first']]);
 obsidian(true); all(); expect(index.stats.readings).toBe(1); rename('second'); all(); expect(index.late).toBe(true);
 obsidian(false); expect(index.late).toBe(true); all(); expect([index.late, index.stats.readings]).toEqual([false, 3]);
 obsidian(false); all(); expect(index.stats.readings).toBe(3);
});
