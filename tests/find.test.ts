import {describe, expect, it} from 'vitest';
import {readFacts, type Facts, type NoteFacts} from '../src/facts';
import {clauseOffers, conditionsIn, describe as inWords, fieldOffers, find, readQuestion, spreadOf, valueOffers, whyNothing, writeQuestion, type Clause, type Question, type Test} from '../src/question';
import {keyOf, measureOf, order, plain} from '../src/words';
import {fingerprint, readBlock, savedFind, writeBlock} from '../src/saved-exploration';
import type {EdgeRecord, ImageRecord, Properties, RegionRecord} from '../src/types';

interface Picture {front?: Record<string, unknown>; tags?: string[]; state?: 'none' | 'unread' | 'broken' | 'gone'; missing?: boolean; size?: number; day?: string}
const region = (id: string, imageId: string, label: string, properties: Properties = {}): RegionRecord => ({id, imageId, label, properties, shape: {type: 'rect', x: 0, y: 0, width: .5, height: .5}});
const edge = (id: string, a: string, b: string, properties: Properties, ra?: string, rb?: string): EdgeRecord => ({id, source: {imageId: a, ...(ra ? {regionId: ra} : {})}, target: {imageId: b, ...(rb ? {regionId: rb} : {})}, direction: 'none', properties});
/** A vault in one line for each picture. The id of a picture is its path. */
function vault(pictures: Record<string, Picture>, regions: RegionRecord[] = [], edges: EdgeRecord[] = []): Facts {
 const images: ImageRecord[] = Object.entries(pictures).map(([path, {missing}]) => ({id: path, path, x: 0, y: 0, width: 1, height: 1, ...(missing ? {missing} : {})}));
 const reading = readFacts({getSnapshot: () => ({images, regions, edges}),
  note: ({path}): NoteFacts => { const {front, tags = [], state} = pictures[path]; return state ? {state} : front || tags.length ? {state: 'read', properties: front ?? {}, tags} : {state: 'none'}; },
  file: path => { const {size = 1000, day = '2026-01-01'} = pictures[path]; const ms = new Date(`${day}T12:00:00`).getTime(); return {size, ctime: ms, mtime: ms}; }});
 for (;;) { const step = reading.next(); if (step.done) return step.value; }
}
const p = (name: string, test: Test, scope = 'image'): Clause => ({field: `${scope}.${keyOf(name)}`, name, test});
const own = (field: string, test: Test): Clause => ({field, name: field.split(':')[1], test});
const is = (...values: string[]): Test => ({how: 'is', values});
const ask = (facts: Facts, ...parts: Array<Clause | string>): string[] => {
 const question: Question = {clauses: parts.filter((part): part is Clause => typeof part !== 'string'), text: parts.filter(part => typeof part === 'string').join(' ')};
 return find(facts, question).map(n => facts.images[n].path.replace(/\.png$/, ''));
};

describe('a question about images, their regions and their connections', () => {
 const facts = vault({
  'a.png': {front: {artist: 'Turner', year: 1842}}, 'b.png': {front: {artist: 'Turner', year: 1844}}, 'c.png': {front: {artist: 'Turner', year: 1912}}, 'd.png': {front: {artist: 'Monet', year: 1890}}, 'e.png': {},
 }, [region('r1', 'a.png', 'Boat', {colour: 'red'}), region('r2', 'a.png', 'Sky', {colour: 'blue'}), region('r3', 'b.png', 'Arch', {colour: 'red'}), region('r4', 'd.png', 'Hay')],
 [edge('e1', 'a.png', 'c.png', {relation: 'resembles', sure: true}, 'r1'), edge('e2', 'b.png', 'd.png', {relation: 'copy of', sure: true}, 'r3')]);
 it('finds all by this painter, before 1910, with a region that has no connection yet', () => {
  expect(ask(facts, p('artist', is('Turner')), p('year', {how: 'before', value: '1910'}), own('region:connection', is('no')))).toEqual(['a']);
 });
 it('takes the parts about regions as one region, and those about connections as one connection', () => {
  expect(ask(facts, p('colour', is('red'), 'region'), own('region:connection', is('no')))).toEqual([]);
  expect(ask(facts, p('colour', is('blue'), 'region'), own('region:connection', is('no')))).toEqual(['a']);
  expect(ask(facts, p('relation', is('copy of'), 'connection'), p('sure', is('true'), 'connection'))).toEqual(['b', 'd']);
 });
 it('gives both ends of a connection, and images with no region or no connection', () => {
  expect(ask(facts, p('relation', is('resembles'), 'connection'))).toEqual(['a', 'c']);
  expect(ask(facts, own('image:connection', is('no')))).toEqual(['e']); expect(ask(facts, own('image:region', is('no')))).toEqual(['c', 'e']);
 });
 it('takes any of several values', () => { expect(ask(facts, p('artist', is('Monet', 'Turner')), p('year', {how: 'after', value: '1880'}))).toEqual(['c', 'd']); });
 it('looks for words everywhere, in any order, and all of them have to be there', () => {
  expect(ask(facts, 'turner')).toEqual(['a', 'b', 'c']); expect(ask(facts, 'boat turn')).toEqual(['a']); expect(ask(facts, 'resembles')).toEqual(['a', 'c']); expect(ask(facts, 'turner monet')).toEqual([]);
 });
 it('finds nothing for no question', () => { expect(ask(facts)).toEqual([]); expect(ask(facts, '  ')).toEqual([]); });
});

describe('what a value is', () => {
 const facts = vault({
  'link.png': {front: {artist: '[[People/Turner|J. M. W.]]'}}, 'text.png': {front: {Artist: 'turner'}}, 'list.png': {front: {artist: ['Monet', 'Turner', null]}}, 'other.png': {front: {artist: 'Dürer'}}, 'flat.png': {front: {artist: 'Durer'}},
  'empty.png': {front: {artist: ''}}, 'null.png': {front: {artist: null}}, 'bare.png': {front: {artist: []}}, 'without.png': {front: {year: 1}}, 'none.png': {},
 });
 const artist = (test: Test) => ask(facts, p('artist', test));
 it('is the same in a link by its note, in a list, in other capitals, and under a name in other capitals', () => { expect(artist(is('Turner'))).toEqual(['link', 'list', 'text']); expect(artist({how: 'contains', value: 'j. m.'})).toEqual(['link']); });
 it('keeps accents apart when it is chosen, and not when it is typed', () => { expect(artist(is('Durer'))).toEqual(['flat']); expect(artist(is('Dürer'))).toEqual(['other']); expect(ask(facts, 'durer')).toEqual(['flat', 'other']); });
 it('tells missing from empty', () => {
  expect(artist({how: 'empty'})).toEqual(['bare', 'empty', 'null']); expect(artist({how: 'missing'})).toEqual(['none', 'without']);
  expect(artist({how: 'unfilled'})).toEqual(['bare', 'empty', 'none', 'null', 'without']); expect(artist({how: 'filled'})).toEqual(['flat', 'link', 'list', 'other', 'text']);
 });
 it('says “is not” also of images that have no value', () => { expect(artist({how: 'is-not', values: ['Turner']})).toEqual(['bare', 'empty', 'flat', 'none', 'null', 'other', 'without']); });
 it('finds words in Hindi, Malayalam, Arabic and Chinese as they are written', () => {
  const words = vault({'hi.png': {front: {who: 'राजा रवि वर्मा'}}, 'ki.png': {front: {who: 'रव'}}, 'ml.png': {front: {who: 'അവന്‍'}}, 'ar.png': {front: {who: 'مُحَمَّد أحمد'}}, 'zh.png': {front: {who: '清明上河图'}}});
  expect(ask(words, 'रवि')).toEqual(['hi']); expect(ask(words, 'രവി')).toEqual([]); expect(ask(words, 'അവൻ')).toEqual(['ml']); expect(ask(words, p('who', is('അവൻ')))).toEqual(['ml']);
  expect(ask(words, 'محمد احمد')).toEqual(['ar']); expect(ask(words, '上河')).toEqual(['zh']); expect(ask(words, 'ＷＨＯ')).toEqual([]);
 });
 it('counts a tag for the tags above it, and a folder for the folders above it', () => {
  const tagged = vault({'x/y/a.png': {tags: ['#sea/harbour']}, 'x/b.png': {front: {tags: 'sea, land'}}, 'c.png': {front: {tags: ['Seaside']}}});
  expect(ask(tagged, own('image:tag', is('sea')))).toEqual(['x/b', 'x/y/a']); expect(ask(tagged, own('image:tag', is('#SEA/harbour')))).toEqual(['x/y/a']);
  expect(ask(tagged, own('image:folder', is('x')))).toEqual(['x/b', 'x/y/a']); expect(ask(tagged, own('image:folder', is('/')))).toEqual(['c']);
 });
 it('leaves out images whose file is gone, and reads what is on them for the other end', () => {
  const gone = vault({'a.png': {}, 'b.png': {missing: true, front: {artist: 'X'}}}, [], [edge('e', 'a.png', 'b.png', {relation: 'r'})]);
  expect(ask(gone, p('relation', is('r'), 'connection'))).toEqual(['a']); expect(ask(gone, p('artist', {how: 'filled'}))).toEqual([]);
 });
 it('reads a property with a name that the plugin or JavaScript also uses', () => {
  const odd = vault({'a.png': {front: {folder: 'Box 3', constructor: 'x', size: 5}}, 'b.png': {}});
  expect(ask(odd, p('folder', is('Box 3')))).toEqual(['a']); expect(ask(odd, p('constructor', is('x')))).toEqual(['a']); expect(ask(odd, p('size', {how: 'after', value: '4'}))).toEqual(['a']);
 });
 it('reads the parts of a group', () => { const deep = vault({'a.png': {front: {source: {page: 12, by: ['Ana', 'Bo']}}}}); expect(ask(deep, p('source / by', is('bo')))).toEqual(['a']); });
});

describe('numbers and dates', () => {
 const facts = vault({'n.png': {front: {year: 1905}}, 't.png': {front: {year: '1905'}}, 'day.png': {front: {year: '1905-06-01'}}, 'month.png': {front: {year: '1905-06'}}, 'about.png': {front: {year: 'c. 1905'}}, 'hi.png': {front: {year: '१९०५'}}, 'late.png': {front: {year: 1998}}, 'old.png': {front: {year: -44}}, 'pad.png': {front: {year: '01905'}}});
 const year = (test: Test) => ask(facts, p('year', test));
 it('orders numbers, years and days under one name, and never guesses at “c. 1905”', () => {
  expect(year({how: 'before', value: '1910'})).toEqual(['day', 'hi', 'month', 'n', 'old', 'pad', 't']); expect(year({how: 'before', value: '1905'})).toEqual(['old']); expect(year({how: 'after', value: '1905'})).toEqual(['late']);
  expect(year({how: 'from', from: '1905', to: '1905'})).toEqual(['day', 'hi', 'month', 'n', 'pad', 't']); expect(year({how: 'from', from: '1905-06-02', to: ''})).toEqual(['hi', 'late', 'month', 'n', 'pad', 't']);
 });
 it('keeps “01905” apart from 1905 when it is chosen', () => { expect(year(is('1905'))).toEqual(['n', 't']); });
 it.each([['2024-02-30', false], ['2024-02-29', true], ['2023-02-29', false], ['12-05', false], ['5/3/1905', false], ['1905–1910', false], ['1,200', false], ['', false], ['-3.5', true], ['2024-03-05T10:20', true], ['2024-03-05T10:20:30+05:30', true], ['2024-13', false]])('takes %s for a number or a date: %s', (text, yes) => { expect(measureOf(text) !== null).toBe(yes); });
 it('does not order a large number and a date', () => { expect(order(measureOf(123456)!, measureOf('2024-01-01')!)).toBeNull(); });
 it('takes a file size in megabytes, or in the unit that is written', () => {
  const sizes = vault({'s.png': {size: 1500}, 'm.png': {size: 2_500_000}}); const size = (test: Test) => ask(sizes, own('image:size', test));
  expect(size({how: 'after', value: '1'})).toEqual(['m']); expect(size({how: 'before', value: '2 KB'})).toEqual(['s']); expect(size({how: 'from', from: '1 kb', to: '2.5 MB'})).toEqual(['m', 's']);
 });
 it('takes a day of a file in the time zone of the device', () => { const days = vault({'a.png': {day: '2026-03-04'}, 'b.png': {day: '2025-03-04'}}); expect(ask(days, own('image:modified', {how: 'from', from: '2026', to: ''}))).toEqual(['a']); });
});

describe('what is offered', () => {
 const facts = vault({'a.png': {front: {artist: 'Turner', year: 1842}}, 'b.png': {front: {artist: 'turner', year: 1844}}, 'c.png': {front: {artist: 'Turner', year: 'c. 1905'}}, 'd.png': {front: {artist: 'Monet', year: 1890}}, 'e.png': {}}, [region('r', 'a.png', 'Turner’s boat')]);
 it('offers the values that exist, with how many images each one gives now', () => {
  expect(valueOffers(facts, {clauses: [], text: ''}, 'image.artist')).toMatchObject([{text: 'Turner', count: 3}, {text: 'Monet', count: 1}]);
  expect(valueOffers(facts, {clauses: [p('year', {how: 'after', value: '1860'})], text: ''}, 'image.artist')).toMatchObject([{text: 'Monet', count: 1, all: 1}, {text: 'Turner', count: 0, all: 3}]);
 });
 it('never offers a way to nothing', () => {
  const question: Question = {clauses: [p('artist', is('Monet'))], text: ''};
  for (const typed of ['turner', '1', 'before 1910', 'year > 1800', 'no region', 'no artist', 'boat']) for (const {clause, count} of clauseOffers(facts, question, typed, 99)) expect([typed, find(facts, {...question, clauses: [...question.clauses, clause]}).length]).toEqual([typed, count]);
 });
 it.each([['turn', 'artist is Turner'], ['before 1850', 'year is before 1850'], ['year < 1850', 'year is before 1850'], ['year from 1840 to 1850', 'year is from 1840 to 1850'], ['no region', 'it has no region'], ['no artist', 'artist has no value']])('takes “%s” for “%s”', (typed, said) => {
  expect(clauseOffers(facts, {clauses: [], text: ''}, typed).map(offer => inWords({clauses: [offer.clause], text: ''}))).toContain(said);
 });
 it('offers the fields that people made before those of the files', () => { expect(fieldOffers(facts, {clauses: [], text: ''}).slice(0, 2).map(field => field.name)).toEqual(['artist', 'year']); });
 it('says what the values go from and to, and which have no order', () => { expect(spreadOf(facts, {clauses: [], text: ''}, 'image.year')).toMatchObject({low: '1842', high: '1890', others: [{text: 'c. 1905', count: 1}]}); });
});

describe('one value that is written in more than one way', () => {
 it('measures a value however its first copy is written', () => {
  const facts = vault({'a.png': {front: {year: '1905\u200B'}}, 'b.png': {front: {year: 1905}}, 'c.png': {front: {year: 1950}}}); expect(ask(facts, p('year', {how: 'before', value: '1910'}))).toEqual(['a', 'b']);
 });
 it('finds a link by the name of its note and by the text that it shows, and counts what it finds', () => {
  const facts = vault({'a.png': {front: {artist: '[[People/Joseph Turner|JMW]]'}}, 'b.png': {front: {artist: '[[Joseph Turner]]'}}, 'c.png': {front: {artist: 'JMW'}}, 'd.png': {front: {year: '[[Years/1905|about 1905]]'}}});
  expect([ask(facts, p('artist', is('JMW'))), ask(facts, p('artist', is('Joseph Turner'))), ask(facts, p('artist', {how: 'contains', value: 'jmw'})), ask(facts, 'jmw')]).toEqual([['a', 'c'], ['a', 'b'], ['a', 'c'], ['a', 'c']]);
  expect(valueOffers(facts, {clauses: [], text: ''}, 'image.artist').map(({text, count}) => [text, count])).toEqual([['JMW', 2], ['Joseph Turner', 2]]);
  expect(spreadOf(facts, {clauses: [], text: ''}, 'image.year')).toMatchObject({low: '1905', others: []});
 });
});

describe('a sentence as a person says it', () => {
 const pictures: Record<string, Picture> = {};
 for (let n = 0; n < 40; n++) pictures[`${n}.png`] = {front: {artist: n % 2 ? 'Turner' : 'J. van Eyck', year: 1880 + n, box: n, inventory: n * 200, pages: 300 + n, price: 10 * n, shelf: n, room: n, width: 100 + n}};
 pictures['sea.png'] = {front: {artist: 'Turner', year: 1890, about: 'a calm sea'}}; const facts = vault(pictures, [region('r', '1.png', 'Boat')]), none: Question = {clauses: [], text: ''};
 const said = (typed: string, question = none) => { const meant = conditionsIn(facts, question, typed); return meant && inWords(meant.question); };
 it('takes a year for a year, also beside many numbers', () => { expect(clauseOffers(facts, none, 'before 1910').map(({clause}) => inWords({clauses: [clause], text: ''})).slice(0, 2)).toEqual(['year is before 1910', 'inventory is before 1910']); });
 it.each([['Turner before 1910', 'artist is Turner, year is before 1910'], ['Turner, before 1910', 'artist is Turner, year is before 1910'], ['all by j. van eyck from 1885 to 1890', 'artist is J. van Eyck, year is from 1885 to 1890'], ['turner no region year < 1900', 'artist is Turner, it has no region, year is before 1900'],
  ['turner box after 20', 'artist is Turner, box is after 20'], ['artist turner before 1910', 'artist is Turner, year is before 1910'], ['Turner, sea, before 1910, no region', 'artist is Turner, year is before 1910, it has no region, “sea”']])('takes “%s” for its conditions', (typed, meant) => { expect(said(typed)).toBe(meant); });
 it('tells how many images that finds', () => { const meant = conditionsIn(facts, none, 'Turner before 1890')!; expect([meant.count, find(facts, meant.question).length]).toEqual([5, 5]); });
 it('says nothing for words alone', () => { for (const typed of ['turner', 'calm sea', 'turner sea', '']) expect(said(typed)).toBeNull(); });
 it('keeps the conditions there are', () => { expect(said('box after 20 no region', {clauses: [p('artist', is('Turner'))], text: ''})).toBe('artist is Turner, box is after 20, it has no region'); });
 it('gives the ways on when no image has all of it', () => {
  const reasons = whyNothing(facts, {clauses: [], text: 'Turner before 1700'}); expect(reasons.map(({text, label}) => text || label)).toEqual(['Taken as conditions: artist is Turner, year is before 1700.', 'No image where year is before 1700.', 'The values of year go from 1880 to 1919.', 'Without year is before 1700: 21 images']);
 });
});

describe('why nothing is found', () => {
 const facts = vault({'a.png': {front: {artist: 'Turner', year: 1842}}, 'b.png': {front: {artist: 'Monet', year: 1890}}, 'c.png': {front: {artist: 'Monet', year: 'c. 1905'}}});
 const why = (...parts: Array<Clause | string>) => { const question: Question = {clauses: parts.filter((part): part is Clause => typeof part !== 'string'), text: parts.filter(part => typeof part === 'string').join(' ')}; expect(find(facts, question)).toEqual([]); return whyNothing(facts, question); };
 const words = (reasons: ReturnType<typeof why>) => reasons.map(reason => `${reason.text}${reason.label ? ` [${reason.label}]` : ''}`.trim());
 it('names the part to leave out, and how many images that gives', () => { expect(words(why(p('artist', is('Turner')), p('year', {how: 'after', value: '1850'})))).toEqual(['Each part finds images, but no image has both.', '[Without artist is Turner: 1 image]', '[Without year is after 1850: 1 image]']); });
 it('says how far the values go, and which are not numbers', () => { expect(words(why(p('year', {how: 'after', value: '1900'})))).toEqual(['No image where year is after 1900.', 'The values of year go from 1842 to 1890.', '1 value of year is not a number or a date, so no limit can find it: “c. 1905”. [Show it]']); });
 it('gives the word that is nearly the same', () => { expect(words(why('truner'))).toEqual(['No image has “truner”.', '[Near: turner]']); expect(words(why(p('artist', is('Mnet'))))).toContain('[Near: Monet]'); });
 it('gives a way on that finds something, each time', () => {
  for (const reasons of [why(p('artist', is('Turner')), p('year', {how: 'after', value: '1850'})), why('truner'), why(p('year', {how: 'after', value: '1900'})), why(p('year', {how: 'from', from: '1900', to: '1800'}))]) { const ways = reasons.filter(reason => reason.question); expect(ways.length).toBeGreaterThan(0); for (const {question} of ways) expect(find(facts, question!).length).toBeGreaterThan(0); }
 });
 it('says that a property is not there any more', () => { expect(words(why(p('painter', is('X')))).join()).toContain('“painter” now'); });
});

describe('a question in a note', () => {
 const question: Question = {clauses: [p('Artist "x" / [[y]]', is('A "b" c', 'd | e', 'two\nlines', '#')), p('year', {how: 'from', from: '1840', to: ''}), p('कला', {how: 'missing'}), own('image:folder', {how: 'is-not', values: ['A/B c']}), p('relation', {how: 'contains', value: 'copy'}, 'connection'), own('region:connection', is('no'))], text: 'harbour "dusk'};
 it('comes back as it was', () => { const lines = writeQuestion(question); expect(lines.every(line => !line.includes('\n'))).toBe(true); expect(readQuestion(lines)).toEqual({question, unread: []}); });
 it.each(['image "a" like "b"', 'image colour is "b"', 'image "year" before "soon"', 'planet "a" is "b"', 'image "a" is', 'image "a" is b', 'text ""', '', 'image "a" filled "x"'])('names a part that it cannot use: %s', line => { expect(readQuestion([line]).unread).toEqual([line]); });
});
it('does not take a vowel of Hindi for an accent', () => { expect(plain('कि')).not.toBe(plain('क')); expect(plain('É')).toBe('e'); });

describe('a question in the block of a saved exploration', () => {
 const question: Question = {clauses: [p('artist', is('Turner', 'Monet')), own('region:connection', is('no'))], text: 'sea'};
 it('comes back with what it found, on lines that a merge can keep apart', () => {
  const ids = Array.from({length: 150}, (_, n) => `img-${n}`), block = writeBlock(savedFind(question, ids));
  expect(block.split('\n').slice(0, 5)).toEqual(['exploration: 1', 'find: image "artist" is "Turner" "Monet"', 'find: region connection is "no"', 'find: text "sea"', 'found-count: 150']);
  expect(readBlock(block)).toMatchObject({saved: {starts: [], find: {question, found: ids.map(fingerprint), count: 150}}, unread: [], newer: false});
 });
 it('keeps only the number of a long answer, and trusts no list that is not whole', () => {
  const block = writeBlock(savedFind(question, Array.from({length: 2001}, (_, n) => `i${n}`))); expect(block).not.toContain('found: '); expect(readBlock(block).saved.find).toMatchObject({found: null, count: 2001});
  const cut = writeBlock(savedFind(question, ['a', 'b', 'c'])).replace(/ [0-9a-f]{8}$/m, ''); expect(readBlock(cut).saved.find).toMatchObject({found: null, count: 3});
 });
 it('names the part it cannot read, and a save keeps that part as a remark', () => {
  const {saved, unread} = readBlock('exploration: 1\nfind: image "a" is "b"\nfind: image "a" looks-like "c"'); expect(unread).toEqual(['find: image "a" looks-like "c"']); expect(writeBlock(saved, unread)).toContain('# not used: find: image "a" looks-like "c"');
 });
});
