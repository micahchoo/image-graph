import {describe, expect, it, vi} from 'vitest';
import {readFacts, type Facts} from '../src/facts';
import {findNews} from '../src/find-news';
import {asked, choosing, countWords, dropping, editing, empty, entering, finished, look, saying, starting, taking, testing, remarkWords, ticking, typedIn, typing, wordless, type FindState, type Row} from '../src/find-state';
import {describe as inWords, fieldName, sameQuestion, sentence, type How, type Question, type Test} from '../src/question';
import {fingerprint, savedFind, type SavedFind} from '../src/saved-exploration';
import {Judge, makeWorld, runActs, type Driver, type Screen, type World} from './find-acts';

// Some of these play thousands of acts, and a slow computer may take its time.
vi.setConfig({testTimeout: 30_000});

function factsOf({pictures, regions, edges}: World): Facts {
 const front = new Map(pictures.map(picture => [picture.path, picture.front]));
 const reading = readFacts({getSnapshot: () => ({images: pictures.map(({path}) => ({id: path, path, x: 0, y: 0, width: 1, height: 1})),
   regions: regions.map(({id, picture, label, colour}) => ({id, imageId: pictures[picture].path, label, shape: {type: 'rect', x: 0, y: 0, width: 1, height: 1}, properties: (colour ? {colour} : {}) as Record<string, string>})),
   edges: edges.map(({id, from, fromRegion, to, relation}) => ({id, source: {imageId: pictures[from].path, ...(fromRegion ? {regionId: fromRegion} : {})}, target: {imageId: pictures[to].path}, direction: 'forward', properties: {relation}}))}),
  note: ({path}) => ({state: 'read', properties: front.get(path)!, tags: []}), file: () => null});
 for (;;) { const step = reading.next(); if (step.done) return step.value; }
}
/** The acts and the sentences of the panel without its page. A fault can be planted in an act. */
class Panel implements Driver {
 state: FindState = starting({clauses: [], text: ''}); facts: Facts; since: SavedFind | null = null;
 constructor(readonly world: World, readonly fault: (act: string, before: FindState, after: FindState) => FindState = (_act, _before, after) => after) { this.facts = factsOf(world); }
 private get seen() { return look(this.facts, this.state); }
 private do(act: string, next: FindState) { this.state = this.fault(act, this.state, next); if (empty(this.state)) this.since = null; }
 private words = (row: Row) => row.kind === 'clause' ? sentence(row.clause) : row.kind === 'sentence' ? row.words : row.kind === 'field' ? `${fieldName(row.field.field, row.field.name)}…` : '';
 async screen(): Promise<Screen> {
  const seen = this.seen, {editor} = seen, rows = seen.rows.filter(row => row.kind === 'clause' || row.kind === 'sentence' || row.kind === 'field'), last = seen.rows.findLastIndex(row => row.kind === 'head'), head = last >= 0 && seen.rows[last + 1]?.kind === 'image' ? seen.rows[last] : null, test = editor?.clause.test;
  return {count: countWords(this.facts, seen), input: typedIn(this.state), chips: [...seen.chips.map(chip => chip.words), ...(seen.words ? [seen.words] : [])], found: [...seen.ids], select: `Select ${seen.ids.length}`,
   rows: rows.map(row => ({text: this.words(row), n: row.kind === 'field' ? row.field.count : (row as {count: number}).count})), head: head?.kind === 'head' ? head.text : '',
   editor: editor && test ? {how: test.how, hows: editor.hows.map(({how}) => how), fields: 'value' in test ? [test.value] : test.how === 'from' ? [test.from, test.to] : [], boxes: (editor.values?.lines ?? []).map(({text, count, on}) => ({text, n: count, on})), hint: editor.hint, remark: editor.values?.remark ?? '', done: editor.done} : null,
   reasons: seen.reasons.flatMap(({text}) => text || []), ways: seen.reasons.flatMap(({label}) => label ?? []), news: this.since ? findNews(this.since, '', seen, true, marks => this.facts.images.filter(image => marks.has(fingerprint(image.id))).map(image => image.path))?.text ?? '' : ''};
 }
 private byWords(text: string) { return this.seen.rows.find(row => this.words(row) === text)!; }
 async type(text: string) { this.do('type', typing(this.state, text)); }
 async key(key: string) { const {state, seen} = this; if (key === 'Escape') this.do('Escape', state.editing || state.choosing ? finished(state) : wordless(state)); else if (key === 'Backspace') this.do('drop', dropping(state, seen.asked.clauses.length - 1)); else this.do('Enter', state.editing ? entering(state, seen) : taking(state, seen.rows[0], this.facts)); }
 async row(text: string) { this.do('take', taking(this.state, this.byWords(text), this.facts)); }
 async chip(at: number) { this.do('edit', editing(this.state, at)); }
 async drop(at: number) { this.do('drop', at < this.seen.chips.length ? dropping(this.state, at) : wordless(this.state)); }
 async add() { this.do('add', choosing(this.state)); }
 async way(text: string) { this.do('way', starting(this.seen.reasons.find(({label}) => label === text)!.question!)); }
 async tick(text: string) { const line = this.seen.editor!.values!.lines.find(item => item.text === text)!; this.do('tick', ticking(this.state, text, !line.on)); }
 async how(how: string) { this.do('how', testing(this.state, how as How)); }
 async field(at: number, value: string) { const test = this.state.editing!.clause.test; this.do('say', saying(this.state, test.how === 'from' ? {...test, [at ? 'to' : 'from']: value} : {...test, value} as typeof test)); }
 async done() { this.do('done', finished(this.state)); }
 async save() { const seen = this.seen; this.since = savedFind(seen.asked, seen.ids).find!; }
 async open() { this.do('open', starting(this.since!.question)); }
 async reopen() { this.do('done', finished(this.state)); }
 async change() { this.facts = factsOf(this.world); }
}
const acts = async (seed: number, steps: number, fault?: ConstructorParameters<typeof Panel>[1]) => { const world = makeWorld(seed); return runActs(world, new Panel(world, fault), seed, steps); };

describe('random acts in the panel', () => {
 it('leave the conditions that they say, with their answer, and every number and sentence is true', async () => {
  const total: Record<string, number> = {}; for (let seed = 1; seed <= 40; seed++) { const {bad, done} = await acts(seed, 200); expect(bad, `seed ${seed}`).toEqual([]); for (const [name, n] of Object.entries(done)) total[name] = (total[name] ?? 0) + n; }
  // Each kind of act was done, or the test says nothing of it.
  expect(Object.entries(total).filter(([, n]) => n < 10)).toEqual([]); expect(Object.keys(total)).toHaveLength(21);
 }, 60_000);
 /** What the panel did before: each of these was found by a person who used it. */
 const faults: Record<string, ConstructorParameters<typeof Panel>[1]> = {
  'a line beside “+ Condition” drops the words': (act, before, after) => act === 'take' && before.choosing && !after.editing ? {...after, question: {...after.question, text: ''}} : after,
  'Enter changes the first box, whatever was typed': (act, before, after) => { if (act !== 'Enter' || !before.editing || !before.typed) return after; const {test} = before.editing.clause; return 'values' in test && test.values.length ? {...ticking(before, test.values[0], false), typed: ''} : after; },
  'a condition that says nothing yet takes the old one away': (act, _before, after) => act === 'how' && after.editing ? {...after, editing: {...after.editing, emptied: true}} : after,
 };
 it.each(Object.keys(faults))('are judged: %s', async name => { let caught = 0; for (let seed = 1; seed <= 40; seed++) if ((await acts(seed, 200, faults[name])).bad.length) caught++; expect(caught).toBeGreaterThan(9); }, 60_000);
});

describe('the find panel', () => {
 const world: World = {pictures: [['Sea/a boat', 'Turner'], ['Sea/b', 'Monet'], ['Sea/c', 'Turner'], ['Land/d boat', 'Goya'], ['Land/e', '']].map(([path, artist], n) => ({path: `${path}.png`, front: {...(artist ? {artist} : {}), rating: n} as World['pictures'][number]['front']})),
  regions: [{id: 'r1', picture: 0, label: 'Mast', colour: 'red'}, {id: 'r2', picture: 0, label: 'Sail', colour: 'blue'}], edges: [{id: 'e1', from: 0, fromRegion: 'r1', to: 3, relation: 'copy of'}]};
 const facts = factsOf(world), start = (text: string, ...clauses: Question['clauses']) => starting({clauses, text}), is = (...values: string[]) => ({field: 'image.artist', name: 'artist', test: {how: 'is' as const, values}});
 const line = (state: FindState, words: string) => look(facts, state).rows.find(row => row.kind === 'clause' ? sentence(row.clause) === words : row.kind === 'field' && row.field.name === words)!;
 it('keeps the words when a condition is added beside them', () => {
  const state = choosing(start('boat')), row = line(state, 'it has no region'); expect(row).toMatchObject({count: 1}); expect(look(facts, state).words).toBe('“boat”');
  const next = taking(state, row, facts); expect(inWords(asked(next))).toBe('it has no region, “boat”'); expect(look(facts, next).ids).toEqual(['Land/d boat.png']);
 });
 it('adds the value that was typed, and takes no other one out', () => {
  let state = typing(editing(start('', is('Turner')), 0), 'Monet'); state = entering(state, look(facts, state)); expect(inWords(asked(state))).toBe('artist is Turner or Monet'); expect(state.typed).toBe('');
  state = typing(state, 'Turner'); state = entering(state, look(facts, state)); expect(inWords(asked(state))).toBe('artist is Turner or Monet');
  state = typing(state, 'nobody'); expect(entering(state, look(facts, state))).toBe(state); expect(look(facts, state).editor?.values?.remark).toBe('No value of artist has “nobody”.');
 });
 it('says of its own answer how many have no value', () => {
  const not = {field: 'image.artist', name: 'artist', test: {how: 'is-not' as const, values: ['Turner']}}, folder = (name: string) => ({field: 'image:folder', name: 'folder', test: {how: 'is' as const, values: [name]}});
  expect(look(facts, editing(start('', folder('Sea'), not), 1)).editor?.hint).toBe(''); expect(look(facts, editing(start('', folder('Land'), not), 1)).editor?.hint).toBe('This also finds 1 image with no artist.');
 });
 it('says so when one image has both, in two regions', () => {
  const region = (field: string, name: string, value: string) => ({field, name, test: {how: 'is' as const, values: [value]}});
  expect(look(facts, start('', region('region.colour', 'colour', 'blue'), region('region:connection', 'connection', 'yes'))).reasons[0].text).toBe('1 image has both, but not in one region.');
 });
 it('reads a field and its value for a condition', () => {
  for (const typed of ['artist Turner', 'artist: Turner', 'artist = turner', 'artist:Turner']) expect(look(facts, start(typed)).rows[0]).toMatchObject({kind: 'sentence', words: 'artist is Turner', count: 2}); expect(look(facts, start('rating 3')).rows[0]).toMatchObject({words: 'rating is 3', count: 1});
 });
 it('offers a meaning once', () => { const rows = look(facts, start('before 3')).rows.filter(row => row.kind === 'clause' || row.kind === 'sentence'); expect(rows).toHaveLength(1); });
 it('has one line for a value, also when it was asked in other capitals', () => { const {lines, remark} = look(facts, editing(start('', is('TURNER')), 0)).editor!.values!; expect(lines.map(({text, on}) => [text, on])).toEqual([['Turner', true], ['Goya', false], ['Monet', false]]); expect(remark).toBe(''); });
 it('keeps a condition until the change of it says something', () => {
  let state = saying(testing(editing(start('', is('Turner')), 0), 'before'), {how: 'before', value: 'abc'}); expect(inWords(asked(state))).toBe('artist is Turner'); expect(inWords(asked(finished(state)))).toBe('artist is Turner');
  state = ticking(editing(start('', is('Turner')), 0), 'Turner', false); expect(asked(finished(state)).clauses).toEqual([]);
 });
 it('gives words back that named a field when nothing was said of it', () => { const state = start('artist'), open = taking(state, line(state, 'artist'), facts); expect(asked(open).text).toBe(''); expect(asked(finished(open)).text).toBe('artist'); expect(asked(finished(ticking(open, 'Monet', true)))).toEqual({clauses: [is('Monet')], text: ''}); });
 it('says what is new only for the question that was saved', () => {
  const find = savedFind({clauses: [is('Turner')], text: ''}, ['Sea/a boat.png', 'gone.png']).find!, news = (state: FindState) => findNews(find, '', look(facts, state), true, () => [])?.text;
  expect(news(start('', is('Turner')))).toBe('1 image is not in the vault now. 1 image is new since you saved it.'); expect(news(start(''))).toBeUndefined(); expect(news(start('', is('Goya')))).toBeUndefined();
 });
 it('takes two ways to one sentence for the same question', () => {
  const yes = (test: Test) => ({field: 'image:region', name: 'region', test}), find = savedFind({clauses: [yes({how: 'is-not', values: ['no']})], text: ''}, []).find!, state = start('', yes({how: 'is', values: ['yes']}));
  expect(findNews(find, '', look(facts, state), true, () => [])?.text).toBe('1 image is new since you saved it.');
 });
 it('compares every value of a long list, and not the words that stand for it', () => {
  const saved = [is('Turner', 'Monet', 'Goya', 'Degas')], find = savedFind({clauses: saved, text: ''}, []).find!, news = (...values: string[]) => findNews(find, '', look(facts, start('', is(...values))), true, () => [])?.text;
  expect(sentence(is('Turner', 'Monet', 'Klee', 'Hals'))).toBe(sentence(saved[0])); expect(news('Turner', 'Monet', 'Klee', 'Hals')).toBeUndefined();
  expect(news('Degas', 'goya', 'MONET', 'Turner')).toBe('4 images are new since you saved it.');
 });
 it('knows two questions with one answer, and tells others apart', () => {
  const ask = (text: string, ...clauses: Question['clauses']): Question => ({clauses, text}), year = (test: Test) => ({field: 'image.year', name: 'year', test}), size = (value: string) => ({field: 'image:size', name: 'size', test: {how: 'before' as const, value}}), long = 'Museum of Modern Art, Department of Prints and Drawings, Room ';
  const one: Array<[Question, Question]> = [[ask('', is('Turner'), year({how: 'before', value: '1910'})), ask('', year({how: 'before', value: ' 1910 '}), is('turner'))], [ask('sea boat'), ask('Boat  sea')], [ask('', size('2 MB')), ask('', size('2mb'))], [ask('', year({how: 'contains', value: 'a b'})), ask('', year({how: 'contains', value: 'B a'}))]];
  const two: Array<[Question, Question]> = [[ask('', is(`${long}A`)), ask('', is(`${long}B`))], [ask('', year({how: 'from', from: '1900', to: ''})), ask('', year({how: 'from', from: '', to: '1900'}))], [ask('sea'), ask('sea boat')], [ask('', is('Turner')), ask('', {...is('Turner'), test: {how: 'is-not', values: ['Turner']}})], [ask('', is('a', 'b')), ask('', is('a, b'))]];
  for (const [a, b] of one) expect(sameQuestion(a, b), JSON.stringify([a, b])).toBe(true); for (const [a, b] of two) expect(sameQuestion(a, b), JSON.stringify([a, b])).toBe(false);
 });
 it('offers a long value beside another one that begins with the same letters', () => {
  const long = 'Museum of Modern Art, Department of Prints and Drawings, Room ', rooms = factsOf({pictures: ['A', 'B'].map(room => ({path: `Sea/${room}.png`, front: {place: [`${long}A`, long + room]}})), regions: [], edges: []});
  const state = starting({clauses: [{field: 'image.place', name: 'place', test: {how: 'is', values: [`${long}A`]}}], text: 'room b'}); expect(look(rooms, state).rows.filter(row => row.kind === 'clause')).toHaveLength(1);
 });
 it('is empty when nothing is asked, and not while a condition is changed', () => {
  expect(empty(start(''))).toBe(true); expect(empty(start(' '))).toBe(true); expect(empty(start('sea'))).toBe(false); expect(empty(dropping(start('', is('Turner')), 0))).toBe(true);
  const state = ticking(editing(start('', is('Turner')), 0), 'Turner', false); expect(empty(state)).toBe(false); expect(empty(finished(state))).toBe(true);
 });
 it('says what can be missing from an answer', () => {
  const all = {...facts, unread: 3, gone: 2, broken: [0]}, calm = {late: false, damaged: 0}; expect(remarkWords(facts, calm)).toBe(''); expect(remarkWords(null, {...calm, late: true})).toBe('');
  expect(remarkWords({...facts, gone: 1}, calm)).toBe('The note of 1 image is not in the vault, so its properties are not searched.');
  expect(remarkWords(all, calm)).toBe('3 notes are not read yet, so an image can be missing here. 2 images have a note that is not in the vault, so their properties are not searched. The properties of “d boat” cannot be read, so they are not searched.');
  expect(remarkWords(all, {late: true, damaged: 1})).toMatch(/^Obsidian is still reading notes, so this answer can change\. 2 images .* A data file is damaged/);
 });
 it('has a judge that counts by itself', () => { const judge = new Judge(world); expect([...judge.find(['artist is Turner', '“boat”'])]).toEqual([0]); expect([...judge.find(['a region with colour is blue', 'a region has a connection'])]).toEqual([]); expect([...judge.find(['a connection with relation is copy of'])]).toEqual([0, 3]); });
});
