import {describe, expect, it, vi} from 'vitest';
vi.mock('obsidian', async () => import('./small-yaml'));
import {REFUSALS_ROOT, Refusals} from '../src/refusals';
import {Vault, appOn} from './fake-vault';

let time = 1000; const at = () => ++time;
const start = async (vault: Vault, device = 'one', now = at) => { const refusals = new Refusals(appOn(vault), device, now); await refusals.load(); return refusals; };
const file = (device: string) => `${REFUSALS_ROOT}/${device}.jsonl`;

describe('a refusal', () => {
 it('lasts over a start, in both orders of the images', async () => {
  const vault = new Vault(), one = await start(vault); await one.refuse([['a', 'b']]);
  const again = await start(vault); expect(again.refused('b', 'a')).toBe(true); expect(again.refused('a', 'c')).toBe(false); expect(again.pairs()).toBe(1);
 });
 it('writes nothing before the first one', async () => { const vault = new Vault(); await start(vault); expect(vault.writes).toEqual([]); });
 it('of two devices is in two files, and each one knows both', async () => {
  const vault = new Vault(), one = await start(vault), two = await start(vault, 'two'); await one.refuse([['a', 'b']]); await two.refuse([['c', 'd']]); await one.load(); await two.load();
  for (const device of [one, two]) expect([device.refused('a', 'b'), device.refused('c', 'd')]).toEqual([true, true]);
  expect(vault.files.get(file('one'))!.text.trim().split('\n')).toHaveLength(1);
 });
 it('can be taken back on another device, and the later word counts', async () => {
  const vault = new Vault(), one = await start(vault); await one.refuse([['a', 'b']]);
  const two = await start(vault, 'two'); await two.refuse([['a', 'b']], false); await one.load(); expect(one.refused('a', 'b')).toBe(false);
  await one.refuse([['a', 'b']]); await two.load(); expect(two.refused('a', 'b')).toBe(true);
 });
 it('counts also when the clock of this device is behind', async () => {
  const vault = new Vault(), one = await start(vault); await one.refuse([['a', 'b']]); const two = await start(vault, 'two', () => 5); await two.refuse([['a', 'b']], false); await one.load(); expect(one.refused('a', 'b')).toBe(false);
 });
 it('costs one line when the file is cut short, and what cannot be read stays', async () => {
  const vault = new Vault(), one = await start(vault); await one.refuse([['a', 'b'], ['c', 'd']]); const held = vault.files.get(file('one'))!; held.text = held.text.slice(0, -12);
  const again = await start(vault); expect([again.refused('a', 'b'), again.refused('c', 'd')]).toEqual([true, false]);
  await again.refuse([['e', 'f']]); expect(held.text).toContain('"a":"c"'); expect((await start(vault)).refused('e', 'f')).toBe(true);
 });
 it('is not lost when two are made at once', async () => {
  const vault = new Vault(), one = await start(vault); await Promise.all([one.refuse([['a', 'b']]), one.refuse([['c', 'd']]), one.leaveOut('Daily')]);
  const again = await start(vault); expect([again.refused('a', 'b'), again.refused('c', 'd'), again.leftOut('Daily/1.md')]).toEqual([true, true, true]);
 });
});
describe('a folder that is left out', () => {
 it('is the folder and what is below it, and follows a new name', async () => {
  const vault = new Vault(), one = await start(vault); await one.leaveOut('Log/Daily'); expect(['Log/Daily/1.md', 'Log/Daily/2026/1.md', 'Log/Daily notes/1.md', 'Log/1.md'].map(one.leftOut)).toEqual([true, true, false, false]);
  await one.follow('Log', 'Old log'); expect(one.folders()).toEqual(['Old log/Daily']); expect((await start(vault)).folders()).toEqual(['Old log/Daily']); await one.follow('Other', 'More'); expect(one.folders()).toEqual(['Old log/Daily']);
 });
 it('can be the top of the vault, which is only the notes in no folder', async () => { const one = await start(new Vault()); await one.leaveOut(''); expect([one.leftOut('1.md'), one.leftOut('Diary/1.md')]).toEqual([true, false]); await one.leaveOut('', false); expect(one.leftOut('1.md')).toBe(false); });
});

it('of twins says nothing about notes, and lasts over a start and a version that does not know it', async () => {
 const vault = new Vault(), one = await start(vault); await one.refuseTwins([['b', 'a']]); expect([one.notTwins('a', 'b'), one.refused('a', 'b'), one.pairs()]).toEqual([true, false, 0]);
 // 0.10.0 reads a line with `a` and `b` as a refusal of notes, and keeps every line that it does not know.
 expect(JSON.parse(vault.files.get(file('one'))!.text)).toEqual({twins: ['b', 'a'], no: true, at: expect.any(Number) as number});
 const again = await start(vault); expect(again.notTwins('a', 'b')).toBe(true); await again.refuseTwins([['a', 'b']], false); expect((await start(vault)).notTwins('a', 'b')).toBe(false);
});

describe('images that are kept by their ids alone', () => {
 const about = async (vault: Vault, device = 'one') => { const heard: string[][] = [], refusals = new Refusals(appOn(vault), device, at, async ids => { expect(vault.files.has(file(device))).toBe(false); heard.push([...ids].sort()); }); await refusals.load(); return {refusals, heard}; };
 const A = 'img-0123456789abcdef', B = 'img-fedcba9876543210';
 it('are told before the refusal is written, also for a refused arrow of a Canvas', async () => {
  for (const act of [(r: Refusals) => r.refuse([[A, B]]), (r: Refusals) => r.refuseTwins([[A, B]]), (r: Refusals) => r.refuseSaid([`${A} > ${B} seen from`])]) { const {refusals, heard} = await about(new Vault()); await act(refusals); expect(heard).toEqual([[A, B]]); }
 });
 it('are known at a start only from what this device refused, because the data of another can still be on its way', async () => {
  const vault = new Vault(); await (await start(vault)).refuse([[A, B], ['a', 'b']]); const again = await start(vault), other = await start(vault, 'two');
  expect([...again.own()].sort()).toEqual([A, B, 'a', 'b'].sort()); expect(other.refused(A, B)).toBe(true); expect([...other.own()]).toEqual([]);
  await again.refuse([[A, B]], false); expect([...again.own()].sort()).toEqual(['a', 'b']);
 });
});
