import {describe, expect, it} from 'vitest';
import {Drafts, type Draft} from '../src/drafts';

/** The database of a device: what it holds outlives each `Drafts`. */
const device = () => { const db = {items: null as unknown, refuses: false, async read() { if (db.refuses) throw new Error('refused'); return structuredClone(db.items); }, async write(items: unknown) { if (db.refuses) throw new Error('refused'); db.items = structuredClone(items); }, close() {}}; return db; };
const clock = () => { let now = 0; const jobs = new Map<number, {at: number; work: () => void}>(); let n = 0; return {now: () => now, later: (work: () => void, ms: number) => { jobs.set(++n, {at: now + ms, work}); return n; }, cancel: (id: unknown) => { jobs.delete(id as number); }, async pass(ms: number) { now += ms; for (const [id, job] of [...jobs]) if (job.at <= now) { jobs.delete(id); job.work(); } await new Promise(done => setTimeout(done, 0)); }}; };
const draft = (text: string, ...ids: string[]): Draft => ({name: 'artist', text, ids: ids.length ? ids : ['a'], paths: (ids.length ? ids : ['a']).map(id => `Box/${id}.png`)});
const texts = (list: Drafts) => list.rows.map(row => `${row.text} ${row.state}`);

describe('texts that are in no note', () => {
 it('are there after Obsidian was closed, killed or the tab was closed', async () => {
  const db = device(), one = new Drafts(db, clock()); one.put(draft('left')); one.put(draft('on its way', 'b'), 'writing'); one.put(draft('unread', 'c'), 'waits'); await one.flush();
  const two = new Drafts(db, clock()); await two.flush();
  expect(texts(two)).toEqual(['left left', 'on its way left', 'unread left']); expect(two.rows[1]).toMatchObject({name: 'artist', ids: ['b'], paths: ['Box/b.png']}); expect(two.rows[1].why).toMatch(/closed before/);
 });
 it('go out when the value is in the note, and only for those notes', async () => {
  const db = device(), list = new Drafts(db, clock()), row = list.put(draft('X', 'a', 'b'), 'writing'); expect(list.rows).toEqual([]);
  list.end(row, ['b'], 'It failed.'); expect(list.rows).toMatchObject([{ids: ['b'], paths: ['Box/b.png'], state: 'left', why: 'It failed.'}]);
  const again = list.put(draft('Y'), 'writing'); list.end(again, []); expect(texts(list)).toEqual(['X left']); await list.flush();
  expect(db.items).toMatchObject([{text: 'X', ids: ['b']}]);
 });
 it('keep what is typed in a field, and show it only when the field is gone', async () => {
  const db = device(), time = clock(), list = new Drafts(db, time), bar = {}; list.typing(bar, draft('Half')); expect(list.rows).toEqual([]); await time.pass(1000); await list.flush();
  const next = new Drafts(db, clock()); await next.flush(); expect(texts(next)).toEqual(['Half left']);
  list.typing(bar, null); await list.flush(); expect(db.items).toEqual([]);
 });
 it('come back after Drop, the last one first, until something is written', async () => {
  const list = new Drafts(device(), clock()), [a, b] = [list.put(draft('A')), list.put(draft('B'))]; list.drop(a); list.drop(b);
  expect(texts(list)).toEqual(['A dropped', 'B dropped']); expect(list.count).toBe(0);
  expect(list.putBack()).toBe(true); expect(texts(list)).toEqual(['A dropped', 'B left']);
  list.put(draft('C'), 'writing'); expect(list.putBack()).toBe(false); expect(list.putBack(a)).toBe(true); expect(texts(list)).toEqual(['A left', 'B left']);
 });
 it('do not store what a person dropped', async () => { const db = device(), list = new Drafts(db, clock()); list.drop(list.put(draft('A'))); await list.flush(); expect(db.items).toEqual([]); });
 it('keep the place of a row that goes by itself', async () => {
  const time = clock(), list = new Drafts(device(), time), row = list.put(draft('A')); list.put(draft('B')); list.done(row); expect(texts(list)).toEqual(['A written', 'B left']);
  list.hold(true); await time.pass(5000); expect(list.rows).toHaveLength(2); list.hold(false); expect(texts(list)).toEqual(['B left']);
 });
 it('let the place go also when a timer comes a moment early', async () => {
  const time = clock(), list = new Drafts(device(), {...time, later: (work, ms) => time.later(work, ms - 1)}); list.done(list.put(draft('A'))); await time.pass(2999); expect(list.rows).toHaveLength(1); await time.pass(100); expect(list.rows).toHaveLength(0);
 });
 it('do not write over a list that was not read yet, and try again', async () => {
  const db = device(), time = clock(); db.items = [draft('old')]; db.refuses = true;
  const list = new Drafts(db, time); list.put(draft('new', 'b')); await list.flush(); expect(list.trouble).toBe(true); expect(texts(list)).toEqual(['new left']);
  db.refuses = false; await time.pass(10000); await list.flush(); expect(list.trouble).toBe(false); expect(texts(list)).toEqual(['old left', 'new left']); expect(db.items).toHaveLength(2);
 });
 it('leave what a later version stored', async () => { const db = device(); db.items = [{later: 1}, draft('A')]; const list = new Drafts(db, clock()); list.put(draft('B')); await list.flush(); expect(texts(list)).toEqual(['A left', 'B left']); expect(db.items).toContainEqual({later: 1}); });
 it('are shown also when the paths of their images are damaged', async () => {
  for (const paths of [[undefined], [], null, 'x']) { const db = device(); db.items = [{...draft('A'), paths, state: 'waits'}]; const list = new Drafts(db, clock()); await list.flush(); expect(texts(list)).toEqual(['A left']); expect(list.rows[0].paths).toEqual(['']); }
 });
 it('stand once when they are the same', () => { const list = new Drafts(device(), clock()); list.put(draft('A')); list.put(draft('A')); expect(list.rows).toHaveLength(1); });
});
