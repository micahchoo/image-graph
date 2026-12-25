import {describe, expect, it, vi} from 'vitest';
vi.mock('obsidian', async () => import('./small-yaml'));
import {Lines, askAbout, readBoard, statementId, statementKey, withoutText, type Answers, type BoardFiles, type Statement} from '../src/board';
import {Refusals, REFUSALS_ROOT} from '../src/refusals';
import {GraphStore} from '../src/store';
import {stableId} from '../src/catalog';
import {GraphExporter} from '../src/export';
import type {EdgeRecord} from '../src/types';
import {Vault, appOn} from './fake-vault';

type Card = [id: string, more: Record<string, unknown>];
/** An image is a file card with one letter, `t:` a text, `g:` a group, and everything stands at its own place unless it says another. */
const card = (name: string, n: number): Card => {
 const at = {x: n * 100, y: 0, width: 50, height: 50};
 return [name, name.startsWith('t:') ? {...at, type: 'text', text: name.slice(2)} : {...at, type: 'file', file: /\.\w+$/.test(name) ? name : `${name}.png`}];
};
type Arrow = [from: string, to: string, label?: string, more?: Record<string, unknown>];
const draw = (cards: Array<string | Card>, arrows: Arrow[]): string => JSON.stringify({
 nodes: cards.map((item, n) => { const [id, more] = typeof item === 'string' ? card(item, n) : item; return {id, ...more}; }),
 edges: arrows.map(([fromNode, toNode, label, more], n) => ({id: `e${n}`, fromNode, toNode, ...(label === undefined ? {} : {label}), ...more}))});
const files: BoardFiles = {image: path => /^\w\.png$/.test(path) ? path[0] : undefined, leads: link => /^\w( \(1\))?\.png$|^Walk$/.test(link) ? link === 'Walk' ? 'Notes/Walk.md' : `${link[0]}.png` : undefined, there: path => !path.startsWith('gone')};
const read = (cards: Array<string | Card>, arrows: Arrow[] = []) => readBoard(draw(cards, arrows), files);
const group = (id: string, label: string, x: number, width: number, height = 100): Card => [id, {type: 'group', label, x, y: 0, width, height}];
const tell = ({a, b, direction, words}: Statement) => `${a}${{forward: '>', both: '=', none: '-'}[direction]}${b} ${words}`.trim();
const said = (board: ReturnType<typeof read>) => board.rows.map(row => `${row.said}: ${row.says.map(tell).join(', ')}`);
const edge = (a: string, b: string, relation: string, direction: EdgeRecord['direction'] = 'none', id = `${a}${b}${relation}`): EdgeRecord => ({id, source: {imageId: a}, target: {imageId: b}, direction, properties: relation ? {relation} : {}});
const nobody: Answers = {refused: () => false, made: () => false, apart: () => false};
const ask = (board: ReturnType<typeof read>, edges: EdgeRecord[] = [], answers: Partial<Answers> = {}, refused = false) => askAbout(board, new Lines(edges), {...nobody, ...answers}, refused);

describe('what a person drew', () => {
 it('has the head of the arrow where Obsidian shows it', () => {
  expect(said(read(['a', 'b'], [['a', 'b', 'x']]))).toEqual(['arrow: a>b x']); expect(said(read(['a', 'b'], [['a', 'b', 'x', {toEnd: 'none'}]]))).toEqual(['arrow: a-b x']);
  expect(said(read(['a', 'b'], [['a', 'b', 'x', {fromEnd: 'arrow'}]]))).toEqual(['arrow: a=b x']); expect(said(read(['a', 'b'], [['a', 'b', 'x', {fromEnd: 'arrow', toEnd: 'none'}]]))).toEqual(['arrow: b>a x']);
 });
 it('says a thing once, however often it is drawn, and two things about two images', () => {
  expect(said(read(['a', 'b', ['a2', {type: 'file', file: 'a.png', x: 900, y: 0, width: 1, height: 1}]], [['a', 'b', 'Same  day\n'], ['a2', 'b', 'same day'], ['b', 'a', 'same day'], ['a', 'b'], ['a', 'b', 'near']]))).toEqual(['arrow: a>b Same day', 'arrow: a>b near', 'arrow: b>a same day']);
 });
 it('goes through a card or a note, which is then the word', () => {
  expect(said(read(['a', 't:**sold at**', 'b'], [['a', 't:**sold at**'], ['t:**sold at**', 'b']]))).toEqual(['card: a>b sold at']);
  expect(said(read(['a', 'b', 'Notes/Walk.md'], [['Notes/Walk.md', 'a'], ['Notes/Walk.md', 'b']]))).toEqual(['card: a-b Walk']);
  expect(said(read(['a', 'b', 'c', 't:Rembrandt'], [['a', 't:Rembrandt', 'painted by'], ['b', 't:Rembrandt', 'painted by'], ['c', 't:Rembrandt', 'painted by']]))).toEqual(['card: a-b painted by Rembrandt, a-c painted by Rembrandt, b-c painted by Rembrandt']);
 });
 it('does not make a word of a long text', () => {
  const long = 't:One line.\nAnd another one.', [row] = read(['a', 'b', long], [[long, 'a'], [long, 'b']]).rows; expect(row).toMatchObject({name: 'One line.', says: [{words: ''}]});
 });
 it('leads to each image of a group, and not to a crowd', () => {
  const inGroup = [group('g', 'Church', 0, 1000), 'b', 'c', ['a', {type: 'file', file: 'a.png', x: 5000, y: 0, width: 50, height: 50}] as Card];
  expect(said(read(inGroup, [['a', 'g', 'stands in']]))).toEqual(['into: a>b stands in, a>c stands in', 'group: b-c Church']); expect(said(read(inGroup, [['g', 'a', 'holds']]))[0]).toBe('into: b>a holds, c>a holds');
  const crowd = read([group('g', 'Many', 0, 700), ...'bcdef', ['a', {type: 'file', file: 'a.png', x: 5000, y: 0, width: 50, height: 50}]], [['a', 'g', 'x']]); expect(crowd.rows).toEqual([]); expect(crowd.large).toEqual([{said: 'group', name: 'Many', images: [...'bcdef']}]);
 });
 it('counts an image to the inner one of two groups, and not when it stands half outside', () => {
  expect(said(read([group('out', 'Out', 0, 1000, 900), group('in', 'In', 250, 260), 'a', 'b', 'c', 'd', ['e', {type: 'file', file: 'e.png', x: 980, y: 0, width: 50, height: 50}]]))).toEqual(['group: a-d Out', 'group: b-c In']);
 });
 it('can show an image in a text card', () => { expect(said(read(['a', 't:![[b.png|200]]'], [['a', 't:![[b.png|200]]', 'x']]))).toEqual(['arrow: a>b x']); expect(said(read(['a', 't:![](b.png)'], [['a', 't:![](b.png)', 'x']]))).toEqual(['arrow: a>b x']); });
 it('can show an image with brackets in its name, and one with a title', () => { for (const text of ['![](b (1).png)', '![x|200](<b (1).png>)', '![](b.png "At noon")']) expect(said(read(['a', `t:${text}`], [['a', `t:${text}`, 'x']]))).toEqual(['arrow: a>b x']); });
 it('knows a card that only shows a note, and an image of the web, which is not gone', () => {
  expect(said(read(['a', 'b', 't:![[Walk]]'], [['a', 't:![[Walk]]'], ['t:![[Walk]]', 'b']]))).toEqual(['card: a>b Walk']);
  for (const [text, where] of [['![](https://example.com/a.png)', 'one'], ['![[nowhere]]', 'gone']]) expect(read(['a', `t:${text}`], [['a', `t:${text}`]]).without).toEqual({one: 0, none: 0, gone: 0, self: 0, [where]: 1});
 });
 it('makes no line of the other arrows, and says why', () => {
  const {rows, without} = read(['a', ['a2', {type: 'file', file: 'a.png', x: 1, y: 1, width: 1, height: 1}], 't:alone', 'gone.png', ['web', {type: 'link', url: 'https://example.com'}], 'film.mp4'], [['a', 'a2'], ['a', 't:alone'], ['a', 'gone.png'], ['web', 'a'], ['web', 'film.mp4'], ['a', 'nobody']]);
  expect(rows).toEqual([]); expect(without).toEqual({one: 2, none: 1, gone: 1, self: 1}); expect(withoutText(without)).toBe('5 arrows make no line: 2 with an image at one end only, 1 with no image, 1 at a file that is not in the vault, 1 from an image to itself.');
  expect(withoutText({one: 0, none: 0, gone: 0, self: 0})).toBe('');
 });
 it('is read from strange files, and not from what is no canvas', () => {
  for (const text of ['', '{}', '{"nodes":[]}', '{"nodes":{},"edges":7}', '{"nodes":[null,{"id":1},{"id":"a","type":"file"}],"edges":[null,{"fromNode":"a","toNode":"a"}]}']) expect(readBoard(text, files).rows).toEqual([]);
  for (const text of ['{"nodes":[', '[]', '7']) expect(() => readBoard(text, files)).toThrow();
 });
});

describe('what is left to decide', () => {
 const board = read(['a', 'b', 'c'], [['a', 'b', 'seen from'], ['b', 'c']]);
 const keys = (rows: ReturnType<typeof ask>) => rows.map(row => `${row.says.map(tell).join(', ')}${row.sure ? ' sure' : ''}`);
 it('is each arrow, with a tick', () => { expect(keys(ask(board))).toEqual(['a>b seen from sure', 'b>c sure']); });
 it('is nothing that a line says, in either way that it can be written', () => {
  for (const line of [edge('a', 'b', 'Seen from', 'forward'), edge('b', 'a', 'seen from', 'reverse')]) expect(keys(ask(board, [line]))).toEqual(['b>c sure']);
  for (const direction of ['forward', 'both', 'none'] as const) expect(keys(ask(board, [edge('b', 'a', 'seen from', direction)]))).toEqual(['a>b seen from', 'b>c sure']);
 });
 it('is no arrow without words when there is a line in its direction', () => { expect(keys(ask(board, [edge('c', 'b', 'near', 'reverse')]))).toEqual(['a>b seen from sure']); expect(keys(ask(board, [edge('c', 'b', 'near', 'forward')]))).toEqual(['a>b seen from sure', 'b>c']); });
 it('is an arrow with other words than the line, without a tick', () => { const [row] = ask(board, [edge('a', 'b', 'near')]); expect(row).toMatchObject({sure: false, lines: ['near']}); });
 it('is not an arrow whose line got other words in the graph', () => { expect(keys(ask(board, [{...edge('a', 'b', 'opposite'), id: statementId(board.rows[0].says[0])}]))).toEqual(['b>c sure']); });
 it('is an arrow whose line was deleted, without a tick', () => { const key = statementKey(board.rows[0].says[0]); expect(ask(board, [], {made: item => item === key})[0]).toMatchObject({sure: false, had: true}); });
 it('is nothing that was refused, which has its own list', () => {
  const key = statementKey(board.rows[0].says[0]), refused = (item: string) => item === key; expect(keys(ask(board, [], {refused}))).toEqual(['b>c sure']); expect(keys(ask(board, [], {refused}, true))).toEqual(['a>b seen from']);
  expect(ask(board, [edge('a', 'b', 'seen from', 'forward')], {refused}, true)).toEqual([]);
  // The two images are apart in the notes. The arrow is a word of its own.
  expect(keys(ask(board, [], {apart: () => true}))).toHaveLength(2);
 });
 it('is a group only where nothing joins its images, and never a pair that was refused', () => {
  const cards = [group('g', 'Noon', 0, 1000), 'a', 'b', 'c']; expect(keys(ask(read(cards)))).toEqual(['a-b Noon, a-c Noon, b-c Noon']);
  expect(ask(read(cards, [['a', 'b'], ['b', 'c']])).map(row => row.said)).toEqual(['arrow', 'arrow']); expect(ask(read(cards), [edge('a', 'b', 'x'), edge('c', 'b', 'y')])).toEqual([]);
  const [row] = ask(read(cards), [], {apart: (a, b) => a + b === 'ab'}); expect(row.says.map(tell)).toEqual(['a-c Noon', 'b-c Noon']);
 });
});

describe('a canvas in the graph', () => {
 const world = async () => { const vault = new Vault(); for (const name of 'abc') vault.put(`${name}.png`); const store = new GraphStore(appOn(vault), () => {}); await store.load(); return {vault, store}; };
 const [A, B] = ['a', 'b'].map(name => stableId(`${name}.png`));
 const wish = (says: Statement) => ({pair: [says.a, says.b] as const, direction: says.direction, says, properties: {relation: says.words || 'related to', canvas: '[[Board.canvas]]'}});
 const line = (words: string, direction: Statement['direction'] = 'forward'): Statement => ({a: A, b: B, direction, words});
 it('can have two lines between two images, and none twice', async () => {
  const {store} = await world(); await store.connectPairs([{pair: [A, B], properties: {relation: 'same note'}}]);
  expect(await store.connectPairs([wish(line('made of')), wish(line('holds')), wish(line('')), wish({...line('Noon', 'none'), weak: true})])).toEqual({made: 2, had: 2, gone: 0});
  expect(await store.connectPairs([wish(line('MADE OF')), wish(line('holds'))])).toEqual({made: 0, had: 2, gone: 0}); expect(store.getSnapshot().edges).toHaveLength(3);
  await store.undo(); expect(store.getSnapshot().edges).toHaveLength(1);
 });
 it('makes the same line on two devices', async () => { const ids = async () => { const {store} = await world(); await store.connectPairs([wish(line('x'))]); return store.getSnapshot().edges.map(({id}) => id); }; expect(await ids()).toEqual(await ids()); });
 it('that the graph saved has nothing new in it, and a deleted line has no tick', async () => {
  const {vault, store} = await world(); await store.connectPairs([wish(line('x')), wish(line('', 'none')), {pair: [A, stableId('c.png')], properties: {relation: 'y'}, direction: 'reverse'}]);
  const snapshot = store.getSnapshot(), at = {x: 0, y: 0, width: 10, height: 10}, camera = {x: 0, y: 0, scale: 1};
  const file = await new GraphExporter(appOn(vault)).canvas(snapshot, {imageIds: snapshot.images.map(({id}) => id), positions: Object.fromEntries(snapshot.images.map(({id}) => [id, at])), camera, width: 10, height: 10});
  const board = readBoard(vault.files.get(file.path)!.text, {...files, image: path => stableId(path)}), rows = (edges: EdgeRecord[]) => askAbout(board, new Lines(edges), nobody);
  expect(board.rows.length).toBeGreaterThan(1); expect(rows(snapshot.edges)).toEqual([]); expect(rows([]).map(({sure, had}) => [sure, had])).toEqual(board.rows.map(() => [false, true]));
 });
});

it('an answer to a canvas lasts, is no refusal of the two images, and can be taken back', async () => {
 const vault = new Vault(), start = async () => { const refusals = new Refusals(appOn(vault), 'one'); await refusals.load(); return refusals; }, one = await start(); await one.refuseSaid(['a > b x']); await one.keepMade(['b > c']);
 const again = await start(); expect([again.unsaid('a > b x'), again.made('a > b x'), again.unsaid('b > c'), again.made('b > c'), again.pairs()]).toEqual([true, false, false, true, 0]);
 await again.refuseSaid(['a > b x'], false); await again.keepMade(['b > c'], false); const last = await start(); expect([last.unsaid('a > b x'), last.made('a > b x'), last.made('b > c')]).toEqual([false, false, false]);
 expect(vault.files.get(`${REFUSALS_ROOT}/one.jsonl`)!.text.trim().split('\n')).toHaveLength(2);
});
