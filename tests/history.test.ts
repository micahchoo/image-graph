import {describe, expect, it} from 'vitest';
import {History, become, describeWhen, entriesOf, entry, ordered, same, type Entry, type Look, type Shelf, type ShelvedStep, type Step} from '../src/history';

const image = (id: string, x: number, pinned = true) => ({id, path: `${id}.png`, x, y: 0, width: 240, height: 240, ...(pinned ? {pinned} : {})});
const move = (id: string, from: number, to: number): Entry => entry('images', id, image(id, from), image(id, to));
const nothing: Look = () => undefined;
const free = () => undefined;
/** Steps that outlive a History, as the device's database keeps them. */
class MemoryShelf implements Shelf {
 rows = new Map<number, ShelvedStep>(); fail = false;
 async read() {if (this.fail) throw new Error('broken'); return [...this.rows.values()].map(row => ({...row}));}
 async add(step: Step) {if (this.fail) throw new Error('full'); this.rows.set(step.id, {...step});}
 async mark({id, state, moved, when}: Step) {if (this.fail) throw new Error('full'); const row = this.rows.get(id); if (row) this.rows.set(id, {...row, state, moved, when});}
 async cut({id, text}: Step) {const row = this.rows.get(id); if (row) this.rows.set(id, {...row, text});}
 async drop(ids: readonly number[]) {for (const id of ids) this.rows.delete(id);}
 close() {}
}
const make = async (history: History, label: string, entries: Entry[] = [move('a', 0, 40)]) => {const step = await history.begin(label, entries); await history.finish(step, nothing); await history.flush(); return step;};
const next = (history: History, direction: 'undo' | 'redo' = 'undo') => history.next(direction, nothing, free)?.step.label;

describe('what the owner did, and how to put it back', () => {
 it('takes the newest step first, and does the last undone one again first', async () => {
  const history = new History(), one = await make(history, 'one'), two = await make(history, 'two');
  expect(next(history)).toBe('two');
  history.mark(two, 'undone'); history.mark(one, 'undone');
  expect(next(history)).toBeUndefined(); expect(next(history, 'redo')).toBe('one');
 });

 it('walks a cascade back in the order it happened', () => {
  const cascade: Entry[] = [{kind: 'edges', id: 'e', before: {id: 'e'} as never}, {kind: 'regions', id: 'r', before: {id: 'r'} as never}];
  expect(ordered(cascade, 'undo').map(item => item.id)).toEqual(['r', 'e']);
 });

 it('forgets the redo branch when something new happens, also on the device', async () => {
  const shelf = new MemoryShelf(), history = new History(shelf);
  history.mark(await make(history, 'one'), 'undone'); await make(history, 'two');
  expect(next(history, 'redo')).toBeUndefined(); expect(next(history)).toBe('two');
  expect([...shelf.rows.values()].map(row => row.label)).toEqual(['two']);
 });

 it('stays bounded in steps and in bytes, here and on the device, and always keeps the newest', async () => {
  const shelf = new MemoryShelf(), few = new History(shelf, Date.now, {steps: 3, bytes: 1e6});
  for (const name of ['one', 'two', 'three', 'four']) await make(few, name);
  expect(few.list('undo', nothing).map(step => step.label)).toEqual(['four', 'three', 'two']); expect(shelf.rows.size).toBe(3);
  const small = new History(undefined, Date.now, {steps: 50, bytes: 250});
  for (const name of ['one', 'two', 'three']) await make(small, name);
  expect(small.list('undo', nothing).map(step => step.label)).toEqual(['three', 'two']);
  await make(small, 'big', Array.from({length: 50}, (_, n) => move(`i${n}`, 0, 1)));
  expect(small.list('undo', nothing).map(step => step.label)).toEqual(['big']);
 });

 it('gives every step its own place in the order when the clock stands still or goes back', async () => {
  let now = 1000; const history = new History(undefined, () => now);
  await make(history, 'one'); await make(history, 'two'); now = 10; await make(history, 'three');
  expect(history.list('undo', nothing).map(step => step.label)).toEqual(['three', 'two', 'one']);
 });

 it('says that a history cannot be opened, goes on in memory, and writes nothing to it', async () => {
  const shelf = new MemoryShelf(), said: string[] = []; shelf.rows.set(1, {id: 1, label: 'old', at: 1, state: 'done', moved: 1, when: 1, text: '[]'}); shelf.fail = true;
  const history = new History(shelf); history.trouble = text => said.push(text);
  await history.open(); shelf.fail = false; await make(history, 'new');
  expect(said).toHaveLength(1); expect(said[0]).toContain('cannot be opened');
  expect(next(history)).toBe('new'); expect([...shelf.rows.keys()]).toEqual([1]);
 });

 it('keeps a step nobody can read, names it once, and does not take it for an empty one', async () => {
  const shelf = new MemoryShelf(), said: string[] = [];
  await make(new History(shelf), 'good'); shelf.rows.set(5, {id: 5, label: 'bad', at: 5, state: 'done', moved: 5, when: 5, text: '[{"kind":'});
  const history = new History(shelf); history.trouble = text => said.push(text); await history.open();
  expect(said).toEqual([expect.stringContaining('One step')]);
  expect(shelf.rows.get(5)?.text).toBe('[{"kind":'); expect(history.list('undo', nothing).map(step => step.label)).toEqual(['good', 'bad']);
 });

 it('asks about a step from before the start or from more than an hour ago, and one answer covers the hour around it', async () => {
  const shelf = new MemoryShelf(), minute = 60_000; let now = 1e12;
  const first = new History(shelf, () => now);
  const lunch = await make(first, 'lunch'); now += 180 * minute; const tea = await make(first, 'tea'); now += minute; const late = await make(first, 'late');
  expect(first.asks(late)).toBe(false); expect(first.asks(lunch)).toBe(true);
  now += minute; const later = new History(shelf, () => now); await later.open();
  const [c, b, a] = later.list('undo', nothing);
  expect([later.asks(c), later.asks(b)]).toEqual([true, true]);
  later.agree(c); expect([later.asks(b), later.asks(a)]).toEqual([false, true]);
  now += 11 * minute; expect(later.asks(b)).toBe(true);
  expect(tea.label).toBe('tea');
 });

 it('compares records by what they say, and images by the place a person gave them', () => {
  expect(same('edges', {id: 'e', source: {imageId: 'a', regionId: 'r'}} as never, {source: {regionId: 'r', imageId: 'a'}, id: 'e'} as never)).toBe(true);
  expect(same('edges', {id: 'e', direction: 'none'} as never, {id: 'e', direction: 'both'} as never)).toBe(false);
  expect(same('images', image('a', 5, false), image('a', 900, false))).toBe(true);
  expect(same('images', image('a', 5), image('a', 900))).toBe(false);
  expect(same('images', image('a', 5), {...image('a', 5), path: 'renamed.png', width: 80})).toBe(true);
 });

 it('puts a place on the record as it is now, so a rename stays', () => {
  const now = {...image('a', 40), path: 'renamed.png', metadataPath: 'note.md'};
  expect(become(move('a', 0, 40).before, now)).toEqual({...now, x: 0});
  expect(become(entry('images', 'a', image('a', 0, false), image('a', 40)).before, now)).not.toHaveProperty('pinned');
  expect(entriesOf({text: JSON.stringify([move('a', 0, 40)])})).toHaveLength(1);
 });

 it('says when in the words a person would use', () => {
  const now = new Date(2026, 11, 22, 15, 0).getTime(), hour = 3_600_000;
  expect(describeWhen(now - 5000, now)).toBe('just now'); expect(describeWhen(now - 60_000, now)).toBe('1 minute ago');
  expect(describeWhen(now - 2 * hour, now)).toMatch(/^today at /); expect(describeWhen(now - 20 * hour, now)).toMatch(/^yesterday at /);
  expect(describeWhen(now - 200 * hour, now)).toMatch(/^on .*14/); expect(describeWhen(now - 9000 * hour, now)).toContain('2025');
 });
});

it('has a step on the device before its records are written, and does not wait long for a slow one', async () => {
 class Slow extends MemoryShelf { constructor(private readonly ms: number) { super(); } async add(step: Step) { await new Promise(done => setTimeout(done, this.ms)); await super.add(step); } async soon(work: Promise<unknown>) { await Promise.race([work, new Promise(done => setTimeout(done, 40))]); } }
 const quick = new Slow(5), slow = new Slow(400); await new History(quick).begin('one', [move('a', 0, 40)]); expect([...quick.rows.values()].map(row => row.state)).toEqual(['writing']);
 const start = Date.now(); await new History(slow).begin('one', [move('a', 0, 40)]); expect(Date.now() - start).toBeLessThan(300);
});
