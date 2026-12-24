import {describe, expect, it, vi} from 'vitest';
vi.mock('obsidian', async () => import('./small-yaml'));
import {commonOf, heldIn, itemsOf, nextBare, offersOf, planOf, readingOrder, sentenceOf, staysWith, survey, textOf, usualKind, withOffer, type Held, type Kind} from '../src/describing';
import type {PropertyValue} from '../src/types';

const has = (value: PropertyValue, key = 'artist'): Held => ({state: 'has', key, value}), none: Held = {state: 'bare'}, fresh: Held = {state: 'bare', noNote: true};
const hand = (...helds: Held[]) => helds.map((held, n) => [`i${n}`, held] as const);
const plan = (typed: string | null, helds: Held[], usual: Kind | null = null, name = 'artist') => planOf(typed, hand(...helds), name, usual);
const says = (typed: string | null, helds: Held[], usual: Kind | null = null, name = 'artist') => sentenceOf(plan(typed, helds, usual, name), commonOf(helds), helds.length, name, typed);
const after = (typed: string, held: Held, usual: Kind | null = null, name = 'artist') => plan(typed, [held], usual, name).changes[0]?.after;

describe('what is written on an image', () => {
 it('keeps the type of a value, and gives a first value the usual one', () => {
  expect(after('1843', has(1842))).toBe(1843); expect(after('1843', has('1842'))).toBe('1843'); expect(after('no', has(true))).toBe(false);
  expect(after('1843', none, 'number')).toBe(1843); expect(after('1843', none, 'text')).toBe('1843'); expect(after('1843', none)).toBe(1843); expect(after('012', none)).toBe('012');
  expect(after('sea', none, null, 'tags')).toEqual(['sea']); expect(after('sea, 12', none, 'list')).toEqual(['sea', 12]);
 });
 it('refuses text where a number is, unless a person asks for text', () => {
  expect(plan('c. 1905', [has(1905)])).toMatchObject({changes: [], problem: '“c. 1905” is not a number. To write it as text, put it in quotes: "c. 1905".'});
  expect(after('"c. 1905"', has(1905))).toBe('c. 1905'); expect(plan('c. 1905', [none], 'number')).toMatchObject({asText: true, changes: [{after: 'c. 1905'}]});
 });
 it('writes in none of the notes when one of them cannot take it', () => { expect(plan('x', [none, has(3)]).changes).toEqual([]); });
 it('names what the person saw, with the name as the note writes it', () => {
  expect(plan('Monet', [has('Nobody', 'Artist'), none, fresh]).changes).toEqual([{id: 'i0', key: 'Artist', before: 'Nobody', after: 'Monet'}, {id: 'i1', key: 'artist', after: 'Monet'}, {id: 'i2', key: 'artist', after: 'Monet'}]);
 });
 it('does nothing with a field that nobody typed in, or with nothing for values that differ', () => { expect(plan(null, [has('a')]).changes).toEqual([]); expect(plan('', [has('a'), has('b')]).changes).toEqual([]); });
 it('takes a value out only when the field showed it', () => { expect(plan('', [has('a'), has('a')])).toMatchObject({out: true, changes: [{before: 'a'}, {before: 'a'}]}); });
 it('adds to lists that differ, and changes a list that is shown', () => {
  expect(plan('sea', [has(['a']), has(['b', 'sea']), none], 'list')).toMatchObject({grown: 1, same: 1, changes: [{after: ['a', 'sea']}, {after: ['sea']}]});
  expect(plan('a', [has(['a', 'b']), has(['a', 'b'])]).changes).toMatchObject([{after: ['a']}, {after: ['a']}]);
 });
 it('leaves values that one line cannot say', () => { for (const value of ['a\nb', {x: 1}, [['a']], [true], 1e21, ['a\nb']] as PropertyValue[]) expect(plan('x', [has(value)])).toMatchObject({changes: [], cannot: 1}); });
 it('leaves notes that are not read, and counts them', () => { expect(plan('x', [{state: 'unread'}, {state: 'cannot'}, none])).toMatchObject({unread: 1, cannot: 1, changes: [{id: 'i2'}]}); });
 it('refuses a tag with a space', () => { expect(plan('the sea', [none], null, 'tags').problem).toContain('A tag has no spaces'); });
 it('gives back each list that it lets a person change', () => {
  const words: PropertyValue[] = ['a', 'a, b', '12', 12, '"q"', ' pad ', 'it"s', '012', 'yes', '-', 1.5, '1.50', '', '"', 'a""b', ',', '“x”'];
  for (let n = 0; n < words.length ** 2; n++) { const list = [words[n % words.length], words[Math.floor(n / words.length)]], next = plan(`${textOf(list)}, new`, [has(list)]); if (next.cannot) expect(list).toContain(''); else expect(next.changes[0].after).toEqual([...list, 'new']); }
  expect(itemsOf('a,, b ,"c, d"')).toEqual(['a', 'b', 'c, d']);
 });
});
describe('the sentence', () => {
 it.each<[string | null, Held[], string]>([
  [null, [none], 'No “artist” yet.'], [null, [has('Turner')], 'This is its “artist” now.'], [null, [has('a'), has('a'), has('b'), none], '4 images: “a” 2, “b” 1, 1 without.'], [null, [none, fresh], 'None of these 2 images has “artist” yet.'], [null, [has('a'), has('a')], 'All 2 say the same.'],
  ['Monet', [none], 'Writes “Monet” for “artist” in 1 note.'], ['Monet', [fresh], 'Writes “Monet” for “artist” in 1 note. The note is made now.'], ['Monet', [has('Nobody')], 'Writes “Monet” for “artist” in 1 note, over “Nobody”.'],
  ['Monet', [has('Nobody'), has('Turner'), has('Turner'), none, fresh, has('Monet')], 'Writes “Monet” for “artist” in 5 notes, in 3 of them over another value: “Turner” 2, “Nobody” 1. 1 of them is made now. 1 has it already.'],
  ['', [has('Nobody')], 'Takes “artist” out of 1 note. It says “Nobody” now.'], ['Monet', [has('Monet')], 'It says this already.'],
  ['sea', [has(['a']), has(['b'])], 'Adds “sea” to “artist” in 2 notes. The items there stay.'], ['x', [has('a\nb')], 'This value has more than one line or has parts. Change it in the note.'],
  ['x', [{state: 'unread'}], 'Obsidian has not read this note yet. The value waits for that.'], ['x', [none, {state: 'cannot'}], 'Writes “x” for “artist” in 1 note. 1 note cannot be read or found, and is not changed.'], [null, [], 'Choose an image, and write on it.'],
 ])('%s on %j', (typed, helds, text) => { expect(says(typed, helds)).toBe(text); });
});
describe('Obsidian’s own lists', () => {
 it('takes a number, or text, among lists as an item', () => {
  expect(plan('new', [has(1912), has(['x'])], null, 'aliases')).toMatchObject({grown: 2, over: [], changes: [{before: 1912, after: [1912, 'new']}, {after: ['x', 'new']}]});
  expect(plan('harbour', [has('sea'), has(['land'])], null, 'tags')).toMatchObject({grown: 2, changes: [{before: 'sea', after: ['sea', 'harbour']}, {after: ['land', 'harbour']}]});
 });
 it('makes a list of text when a person types a comma, and keeps the text otherwise', () => {
  expect(after('sea, harbour', has('sea'), null, 'tags')).toEqual(['sea', 'harbour']); expect(after('sea, land, x', has('sea, land'), null, 'tags')).toEqual(['sea', 'land', 'x']); expect(after('harbour', has('sea'), null, 'tags')).toBe('harbour');
  expect(after('Smith, John', has('Smith'))).toBe('Smith, John');
 });
});
describe('the way from image to image', () => {
 it('keeps typed words only with the images that they were typed for', () => {
  expect([staysWith(['a'], ['a'], ['a', 'b']), staysWith(['a', 'b', 'c'], ['a', 'b', 'c'], ['a', 'c'])]).toEqual([true, true]);
  for (const [typedFor, was, now] of [[['a'], ['a'], ['b']], [['a'], ['a', 'b'], ['b']], [['a', 'b'], ['a', 'b'], ['b']], [['a', 'b', 'c'], ['a', 'b', 'c'], ['a', 'd']], [['a', 'b', 'c', 'd'], ['a', 'b', 'c', 'd'], ['a', 'b']], [['a'], ['a'], []]]) expect(staysWith(typedFor, was, now)).toBe(false);
 });
 it('goes in rows, to the next one without a value, and around the end', () => {
  expect(readingOrder([['c', {x: 0, y: 9}], ['b', {x: 5, y: 0}], ['a', {x: 1, y: 0}]])).toEqual(['a', 'b', 'c']);
  const bare = (...ids: string[]) => (id: string): Held => ids.includes(id) ? none : has('x');
  expect(nextBare(['a', 'b', 'c'], 'b', bare('a', 'b'))).toBe('a'); expect(nextBare(['a', 'b', 'c'], undefined, bare('a'))).toBe('a'); expect(nextBare(['a', 'b'], 'a', bare('a'))).toBeNull(); expect(nextBare(['a', 'b'], 'gone', bare('b'))).toBe('b');
 });
 it('offers what was written here first, then what most notes say', () => {
  const known = survey([{state: 'read', front: {Artist: 'Turner', image: 'x', tags: ['sea']}}, {state: 'read', front: {artist: 'Turner', year: 3}}, {state: 'read', front: {artist: 'Monet', year: '3'}}, {state: 'none'}, {state: 'read', front: {artist: null}}]), artist = known.get('artist')!;
  expect([artist.name, artist.count, usualKind('artist', artist), known.has('image')]).toEqual(['artist', 3, 'text', false]);
  expect(offersOf(null, artist.values, ['Dürer'], false)).toEqual(['Dürer', 'Turner', 'Monet']); expect(offersOf('du', artist.values, ['Dürer'], false)).toEqual(['Dürer']); expect(offersOf('ne', artist.values, [], false)).toEqual(['Turner', 'Monet']);
  expect(withOffer('a, s', 'sea', true)).toBe('a, sea'); expect(offersOf('a, s', known.get('tags')!.values, [], true)).toEqual(['sea']); expect(heldIn({state: 'read', front: {Artist: []}}, 'artist')).toEqual({state: 'bare', key: 'Artist', value: []});
 });
});
