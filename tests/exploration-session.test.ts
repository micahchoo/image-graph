import {describe, expect, it} from 'vitest';
import {LeftExplorations, SleepingTabs, newsText, readKept, type Kept} from '../src/exploration-session';
const NONE = {added: 0, changed: 0, removed: 0}, none = {images: [], connections: NONE, regions: NONE, apart: [], away: []}, say = (news: object, whole = true) => newsText({...none, ...news}, 'you saved it', id => id.toUpperCase(), whole);
describe('what is different', () => {
 it('is said only when something is', () => {
  expect(say({})).toBe('');
  expect(say({images: ['a'], connections: {...NONE, added: 2}})).toBe('Since you saved it: 1 image and 2 connections are new here.');
  expect(say({connections: {added: 1, changed: 1, removed: 1}, regions: {added: 0, changed: 2, removed: 1}, apart: ['b']})).toBe('Since you saved it: 1 connection is new here, 1 connection and 2 regions were changed, 1 connection and 1 region are not there now. B is not part of it now.');
  expect(say({away: [{path: 'x/Tide.png'}]})).toBe('Not in the vault: Tide.png.');
 });
 it('does not call a thing gone that a damaged file can still hold', () => { expect(say({connections: {...NONE, removed: 3}, regions: {...NONE, removed: 1}, apart: ['b']}, false)).toBe('Some data files are damaged, so a part of it can be missing.'); });
});
it('believes only what it can use of a state from the disk', () => {
 for (const value of [null, 1, {}, {text: 1}]) expect(readKept(value)).toBeNull();
 expect(readKept({text: 't', path: 'p', changed: 1})).toEqual({text: 't'}); expect(readKept({text: 't', path: 'p', base: 'b', changed: true})).toEqual({text: 't', path: 'p', base: 'b', changed: true});
});
it('knows what was in a tab that was closed before anybody looked at it', () => {
 const tab = (exploration: unknown, isDeferred = true) => ({isDeferred, getViewState: () => ({state: {exploration}})}), tabs = new SleepingTabs();
 const nameless = tab({text: 'a'}), changed = tab({text: 'b', path: 'p', base: 'q', changed: true}), saved = tab({text: 'c', path: 'p', base: 'c'}), awake = tab({text: 'd'}, false), empty = tab(undefined);
 expect(tabs.closed([nameless, changed, saved, awake, empty])).toEqual([]); expect(tabs.closed([nameless])).toEqual([{text: 'b', path: 'p', base: 'q', changed: true}]);
 // One that was looked at speaks for itself.
 nameless.isDeferred = false; expect(tabs.closed([nameless])).toEqual([]); expect(tabs.closed([])).toEqual([]);
 nameless.isDeferred = true; tabs.closed([nameless]); expect(tabs.closed([])).toEqual([{text: 'a'}]); expect(tabs.closed([])).toEqual([]);
});
describe('explorations a person left', () => {
 const open = async (stored: {value?: string} = {}) => { const left = new LeftExplorations({read: async () => stored.value ? JSON.parse(stored.value) : null, write: async value => { stored.value = JSON.stringify(value); }}); await left.ready; return {stored, left}; };
 const one = (text: string, more: Partial<Kept> = {}): Kept => ({text, ...more});
 it('are kept with the last one first, also after a restart', async () => {
  // One that was left before the list could be read stands first, and the stored ones are not lost.
  const early = {value: JSON.stringify([one('old')])}, first = new LeftExplorations({read: async () => JSON.parse(early.value), write: async value => { early.value = JSON.stringify(value); }}); first.add(one('new')); await first.ready; expect((await open(early)).left.list.map(item => item.text)).toEqual(['new', 'old']);
  const {left, stored} = await open(); left.add(one('a')); left.add(one('b')); expect(left.list.map(item => item.text)).toEqual(['b', 'a']);
  const again = (await open(stored)).left; expect(again.list.map(item => item.text)).toEqual(['b', 'a']); again.take(again.list[1]); expect((await open(stored)).left.list.map(item => item.text)).toEqual(['b']);
 });
 it('do not lose an arrangement to one that a person only looked at', async () => {
  const {left} = await open(); left.add(one('arranged')); for (const text of ['x', 'y', 'z']) left.add(one(text, {idle: true})); expect(left.list.map(item => item.text)).toEqual(['z', 'arranged']);
 });
 it('are at most ten arrangements, and the same one once', async () => {
  const {left} = await open(); for (let n = 0; n < 12; n++) left.add(one(`${n}`)); left.add(one('5')); expect(left.list.map(item => item.text)).toEqual(['5', '11', '10', '9', '8', '7', '6', '4', '3', '2']);
 });
 it('follow a note that is renamed, and pass over what cannot be read', async () => {
  const {left} = await open({value: JSON.stringify([{text: 'a', path: 'E/A.md', base: 'b'}, 7, {no: 1}])}); left.follow('E', 'F'); expect(left.list).toEqual([{text: 'a', path: 'F/A.md', base: 'b'}]);
  expect((await open({value: '{"x":1}'})).left.list).toEqual([]);
 });
});
