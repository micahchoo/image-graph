import {isProperty, ownField, propertyField, scopeOf, SCOPES, type Column, type Facts, type Scope, type Table, type Value} from './facts';
import {bytesOf, keyOf, measureOf, nearly, order, plain, wordsOf, type Measure} from './words';

/**
 * What has to be true of a field. `is-not` and `lacks` are also true where the field has no value;
 * `unfilled` is `missing` and `empty` together.
 */
export type Test =
 | {how: 'is' | 'is-not'; values: readonly string[]}
 | {how: 'contains' | 'lacks' | 'before' | 'after'; value: string}
 | {how: 'from'; from: string; to: string}
 | {how: 'filled' | 'unfilled' | 'empty' | 'missing'};
export type How = Test['how'];
/** `name` is the field as a person wrote it. */
export interface Clause {field: string; name: string; test: Test}
/**
 * Everything has to be true of an image. The clauses about regions are about one region of it, and
 * those about connections about one connection, because that is what a person means by “a red
 * region with no connection”. Each word of `text` has to be somewhere: in the name, the folder, a
 * tag or a property of the image, or in one of its regions or connections.
 */
export interface Question {clauses: readonly Clause[]; text: string}
export const NO_QUESTION: Question = {clauses: [], text: ''};
export const asks = (question: Question): boolean => question.clauses.length > 0 || wordsOf(question.text).length > 0;

type Bits = Uint8Array;
const bits = (size: number, value = 0): Bits => value ? new Uint8Array(size).fill(1) : new Uint8Array(size);
const and = (into: Bits, other: Bits): void => { for (let n = 0; n < into.length; n++) into[n] &= other[n]; };
/** Fields that a search for words looks in. A size or a day would match by accident. */
const searched = (column: Column): boolean => isProperty(column.field) || column.field === ownField('image', 'name') || column.field === ownField('image', 'folder') || column.field === ownField('image', 'tag') || column.field === ownField('region', 'label');
const SIZE = ownField('image', 'size');
/** What a limit measures, or null when it is not a number or a date. */
export const limitOf = (field: string, text: string): Measure | null => { if (field !== SIZE) return measureOf(text); const number = bytesOf(text); return number === null ? null : {number}; };
/** A tag is the same with and without its sign. */
export const valueKey = (field: string, text: string): string => field === ownField('image', 'tag') && !text.startsWith('#') ? keyOf(`#${text}`) : keyOf(text);

function valueTest({field, test}: Clause): ((value: Value) => boolean) | null {
 if (test.how === 'is' || test.how === 'is-not') { const keys = new Set(test.values.map(text => valueKey(field, text))); return value => keys.has(value.key); }
 if (test.how === 'contains' || test.how === 'lacks') { const words = wordsOf(test.value); return value => words.every(word => value.plain.includes(word)); }
 if (test.how === 'before' || test.how === 'after') { const limit = limitOf(field, test.value), side = test.how === 'before' ? -1 : 1; return value => !!limit && !!value.measure && order(value.measure, limit) === side; }
 if (test.how === 'from') {
  const from = test.from.trim() ? limitOf(field, test.from) : undefined, to = test.to.trim() ? limitOf(field, test.to) : undefined;
  if (from === null || to === null || !from && !to) return () => false;
  return ({measure}) => { if (!measure) return false; const low = from ? order(measure, from) : 0, high = to ? order(measure, to) : 0; return low !== null && high !== null && low >= 0 && high <= 0; };
 }
 return null;
}
/** The rows of one table for which a clause is true. */
function rowsOf(table: Table, clause: Clause): Bits {
 const column = table.columns.get(clause.field), {how} = clause.test, not = how === 'is-not' || how === 'lacks' || how === 'unfilled' || how === 'missing';
 const rows = bits(table.size, not ? 1 : 0), mark = (list: readonly number[], value: number) => { for (const row of list) rows[row] = value; };
 if (!column) return rows;
 const test = valueTest(clause);
 if (test) { for (const value of column.values.values()) if (test(value)) mark(value.rows, not ? 0 : 1); return rows; }
 if (how === 'empty') { mark(column.empty, 1); mark(column.filled, 0); return rows; }
 mark(column.filled, not ? 0 : 1);
 if (how === 'missing') mark(column.empty, 0);
 return rows;
}
/** The images that have at least one of these rows. */
function imagesOf(facts: Facts, table: Table, rows: Bits): Bits {
 if (table.scope === 'image') return rows;
 const found = bits(facts.images.length);
 for (let row = 0; row < rows.length; row++) if (rows[row]) for (const image of table.images[row]) if (image >= 0) found[image] = 1;
 return found;
}
function scopeRows(facts: Facts, scope: Scope, clauses: readonly Clause[]): Bits | null {
 const mine = clauses.filter(clause => scopeOf(clause.field) === scope);
 if (!mine.length) return null;
 const rows = bits(facts.tables[scope].size, 1);
 for (const clause of mine) and(rows, rowsOf(facts.tables[scope], clause));
 return rows;
}
function wordImages(facts: Facts, word: string): Bits {
 const found = bits(facts.images.length);
 for (const scope of SCOPES) for (const column of facts.tables[scope].columns.values()) {
  if (!searched(column)) continue;
  const {images} = facts.tables[scope];
  for (const value of column.values.values()) if (value.plain.includes(word)) for (const row of value.rows) for (const image of images[row]) if (image >= 0) found[image] = 1;
 }
 return found;
}
function answer(facts: Facts, {clauses, text}: Question): Bits {
 const found = bits(facts.images.length, 1);
 for (const scope of SCOPES) { const rows = scopeRows(facts, scope, clauses); if (rows) and(found, imagesOf(facts, facts.tables[scope], rows)); }
 for (const word of wordsOf(text)) and(found, wordImages(facts, word));
 return found;
}
const listed = (found: Bits): number[] => { const list: number[] = []; for (let n = 0; n < found.length; n++) if (found[n]) list.push(n); return list; };
const countOf = (found: Bits): number => { let n = 0; for (const one of found) n += one; return n; };

/** The images that answer a question, in the order of the vault: places in `facts.images`. */
export function find(facts: Facts, question: Question): number[] { return asks(question) ? listed(answer(facts, question)) : []; }
export const idsOf = (facts: Facts, found: readonly number[]): string[] => found.map(n => facts.images[n].id);

// ---- what can be asked --------------------------------------------------------------------

export interface FieldOffer {field: string; name: string; /** Images that have a value for it. */ count: number}
export interface ValueOffer {text: string; key: string; /** Images that are found when it is chosen. */ count: number; /** Images that have it at all. */ all: number}
export interface ClauseOffer {clause: Clause; count: number}

const nameOf = (column: Column): string => isProperty(column.field) ? column.name : column.field.split(':')[1];
/** Count the images of some rows once each, among those that are still in question. */
function counter(facts: Facts, table: Table, question: Question): (rows: readonly number[]) => number {
 const {scope} = table, rest = answer(facts, {...question, clauses: question.clauses.filter(clause => scopeOf(clause.field) !== scope)}), open = scopeRows(facts, scope, question.clauses);
 const stamp = new Int32Array(facts.images.length); let turn = 0;
 return rows => { turn++; let n = 0; for (const row of rows) if (!open || open[row]) for (const image of table.images[row]) if (image >= 0 && rest[image] && stamp[image] !== turn) { stamp[image] = turn; n++; } return n; };
}
const counters = (facts: Facts, question: Question): Record<Scope, (rows: readonly number[]) => number> => ({image: counter(facts, facts.tables.image, question), region: counter(facts, facts.tables.region, question), connection: counter(facts, facts.tables.connection, question)});

/** The fields every image has, in the order in which people ask for them. */
const ORDER = ['region', 'connection', 'label', 'tag', 'name', 'folder', 'created', 'modified', 'size', 'type'];
/** Every field there is, those a person made first and the most used first. */
export function fieldOffers(facts: Facts, question: Question): FieldOffer[] {
 const count = counters(facts, question);
 return SCOPES.flatMap(scope => [...facts.tables[scope].columns.values()].map(column => ({field: column.field, name: nameOf(column), count: count[scope](column.filled)})))
  .sort((a, b) => SCOPES.indexOf(scopeOf(a.field)) - SCOPES.indexOf(scopeOf(b.field)) || Number(isProperty(b.field)) - Number(isProperty(a.field)) || (isProperty(a.field) ? 0 : ORDER.indexOf(a.name) - ORDER.indexOf(b.name)) || b.count - a.count || compare(a.name, b.name));
}
const collator = new Intl.Collator(undefined, {numeric: true}), compare = (a: string, b: string): number => collator.compare(a, b);
/** The values of a field, the most useful first. `question` is without the clause that is being made. */
export function valueOffers(facts: Facts, question: Question, field: string): ValueOffer[] {
 const table = facts.tables[scopeOf(field)], column = table.columns.get(field); if (!column) return [];
 const count = counter(facts, table, question), all = counter(facts, table, NO_QUESTION);
 return [...column.values.values()].map(value => ({text: value.text, key: value.key, count: count(value.rows), all: all(value.rows)})).sort((a, b) => b.count - a.count || b.all - a.all || compare(a.text, b.text));
}

/** What the values of a field are on the images still in question: the smallest and largest that can be ordered, and the ones that cannot. `measured` counts them on all images. */
export interface Spread {low?: string; high?: string; measured: number; /** Values without an order, the most used first. */ others: Array<{text: string; count: number}>}
export function spreadOf(facts: Facts, question: Question, field: string): Spread {
 const table = facts.tables[scopeOf(field)], column = table.columns.get(field), spread: Spread = {measured: 0, others: []};
 if (!column) return spread;
 const count = counter(facts, table, question); let low: Value | undefined, high: Value | undefined;
 for (const value of column.values.values()) {
  if (value.measure) spread.measured += value.rows.length; else if (value.shown) continue;
  const n = count(value.rows); if (!n) continue;
  if (!value.measure) { spread.others.push({text: value.text, count: n}); continue; }
  if (!low || order(value.measure, low.measure!) === -1) low = value;
  if (!high || order(value.measure, high.measure!) === 1) high = value;
 }
 spread.others.sort((a, b) => b.count - a.count || compare(a.text, b.text));
 return {...spread, ...(low && high ? {low: low.text, high: high.text} : {})};
}

const LIMIT = /^(?:(.*?)\s*)?(\bbefore|\bafter|\bsince|\buntil|\bfrom|\bbetween|<=|>=|<|>)\s*(\S+)(?:\s*(?:\bto\b|\band\b|–|\.\.)\s*(\S+))?$/i;
const NOTHING_IN = /^(?:no|without|missing)\s+(.+)$/i;
/** What typed words say of a field: that it is not there, or a limit. Null when they say nothing of this one. `exact` is for words inside a sentence. */
function meaningOf(column: Column, typed: string, exact = false): Test | null {
 const {field} = column, name = nameOf(column), called = plain(name), none = typed.match(NOTHING_IN), limit = none ? null : typed.match(LIMIT);
 if (none) return plain(none[1]).replace(/s$/, '') !== called.replace(/s$/, '') ? null : column.values.has('no') && !isProperty(field) ? {how: 'is', values: ['no']} : {how: 'unfilled'};
 if (!limit || limit[1] && (exact ? called !== plain(limit[1]) : !called.includes(plain(limit[1])))) return null;
 const [, named, word, first, second] = limit, how = word.toLowerCase();
 if (!limitOf(field, first) || second && !limitOf(field, second) || field === SIZE && !named || !measured(column)) return null;
 return /before|^<$/.test(how) ? {how: 'before', value: first} : /after|^>$/.test(how) ? {how: 'after', value: first} : /until|<=/.test(how) ? {how: 'from', from: '', to: first} : {how: 'from', from: first, to: second ?? ''};
}
const measured = (column: Column): boolean => { for (const value of column.values.values()) if (value.measure) return true; return false; };
/**
 * How far a limit without a name is from what a person can mean by it, from 0. A year is meant for
 * a field of years or days. In another field a limit that every value is on one side of says nothing.
 */
function strange({field, name, test}: Clause, column: Column): number {
 const limit = 'value' in test ? test.value : test.how === 'from' ? test.from || test.to : ''; let all = 0, inside = 0, years = 0;
 const holds = valueTest({field, name, test})!;
 for (const value of column.values.values()) if (value.measure) { all++; if (holds(value)) inside++; const {number, from} = value.measure; if (from !== undefined && (number === undefined || number >= 1000 && number <= 2100)) years++; }
 const year = /^\d{4}(?:-|$)/.test(limit.trim());
 return year && years * 2 >= all ? 0 : inside > 0 && inside < all ? year ? 1 : 0 : 2;
}
/**
 * What typed words can mean: a value that exists, a limit, or a value that is not there. The words
 * alone are a search already, so these only narrow it.
 */
export function clauseOffers(facts: Facts, question: Question, typed: string, most = 6): ClauseOffer[] {
 const text = plain(typed); if (!text) return [];
 const count = counters(facts, question), offers: Array<ClauseOffer & {rank: number}> = [];
 const offer = (rank: number, clause: Clause, known?: number) => { const n = known ?? countOf(answer(facts, {...question, clauses: [...question.clauses, clause]})); if (n) offers.push({rank, clause, count: n}); };
 const columns = SCOPES.flatMap(scope => [...facts.tables[scope].columns.values()]);
 const limited = !NOTHING_IN.test(typed.trim()) && !typed.trim().match(LIMIT)?.[1];
 for (const column of columns) {
  const {field} = column, scope = scopeOf(field), name = nameOf(column), test = meaningOf(column, typed.trim());
  if (test) { const clause = {field, name, test}, far = limited ? strange(clause, column) : 0; offer(far > 1 ? 4.5 : 1 + far / 4 + (isProperty(field) ? 0 : .1), clause); }
  if (!searched(column)) continue;
  for (const value of column.values.values()) {
   if (!value.plain.includes(text)) continue;
   const n = count[scope](value.rows); if (n) offer(field === ownField('image', 'name') ? 5 : value.plain === text ? 2 : value.plain.startsWith(text) ? 3 : 4, {field, name, test: {how: 'is', values: [value.text]}}, n);
  }
 }
 // One image by its name is a result and not a way to narrow.
 return offers.filter(({rank, count: n}) => rank < 5 || n > 1).map(offer => ({...offer, words: sentence(offer.clause)})).sort((a, b) => a.rank - b.rank || b.count - a.count || compare(a.words, b.words)).slice(0, most).map(({clause, count: n}) => ({clause, count: n}));
}

/** Words between the parts of a sentence, when they are not a part themselves. */
const BETWEEN = new Set(['and', 'with', 'by', 'in', 'all', 'the', 'a', 'an', 'images', 'pictures']);
/** “artist: Turner”, “year=1905”: a field and one of its values. */
const PAIR = /^(.+?)\s*[:=]\s*(\S.*)$/;
/** The longest value or field name that is looked for in a sentence, in words. */
const LONGEST_PART = 8;
/**
 * A sentence of several known parts, such as “Turner before 1910, no region”, as its conditions.
 * Words that are no part stay words. Null when they name no field and no limit, because a search for the words finds that as well.
 */
export function conditionsIn(facts: Facts, question: Question, typed: string): {question: Question; count: number; /** The typed part of it. */ said: Question} | null {
 const words = typed.trim().split(/\s+/).filter(Boolean); if (words.length < 2 && !PAIR.test(typed.trim())) return null;
 const span = (from: number, to: number) => words.slice(from, to).join(' ').replace(/[,;]+$/, ''), columns = SCOPES.flatMap(scope => [...facts.tables[scope].columns.values()]);
 const values = new Map<string, Clause[]>(), names = new Map<string, Column[]>(); const put = <T>(map: Map<string, T[]>, key: string, item: T) => { const held = map.get(key); if (held) held.push(item); else map.set(key, [item]); };
 for (let from = 0; from < words.length; from++) for (let to = from + 1; to <= Math.min(words.length, from + LONGEST_PART); to++) {
  const text = span(from, to), pair = text.match(PAIR); values.set(plain(text), []); names.set(plain(text), []);
  if (pair) { names.set(plain(pair[1]), []); values.set(plain(pair[2]), []); }
 }
 for (const column of columns) {
  const field = {field: column.field, name: nameOf(column)}; if (names.has(plain(field.name))) put(names, plain(field.name), column);
  // The name of one image is something to find and not a condition.
  if (searched(column) && column.field !== ownField('image', 'name')) for (const value of column.values.values()) if (values.has(value.plain)) put(values, value.plain, {...field, test: {how: 'is', values: [value.text]}});
 }
 const clauses: Clause[] = [], left: string[] = []; let telling = false;
 const best = (found: ReadonlyArray<{clause: Clause; far: number}>): Clause | undefined => found.map(item => ({...item, n: countOf(answer(facts, {clauses: [...question.clauses, ...clauses, item.clause], text: ''}))})).sort((a, b) => a.far - b.far || b.n - a.n || compare(a.clause.name, b.clause.name))[0]?.clause;
 const partAt = (from: number): {clause: Clause; to: number; tells: boolean} | null => {
  for (let to = Math.min(words.length, from + LONGEST_PART); to > from; to--) {
   const text = span(from, to);
   if (NOTHING_IN.test(text) || LIMIT.test(text)) {
    const named = NOTHING_IN.test(text) || !!text.match(LIMIT)?.[1];
    const clause = best(columns.flatMap(column => { const test = meaningOf(column, text, true), made = test && {field: column.field, name: nameOf(column), test}; return made ? {clause: made, far: (named ? 0 : strange(made, column)) + (isProperty(made.field) ? 0 : .5)} : []; }));
    if (clause) return {clause, to, tells: true};
   }
   const clause = best((values.get(plain(text)) ?? []).map(item => ({clause: item, far: 0}))); if (clause) return {clause, to, tells: false};
   // “artist Turner”: a field and one of its values.
   const pair = text.match(PAIR), pairs = [...(pair ? [[pair[1], pair[2]]] : []), ...Array.from({length: to - from - 1}, (_, n) => [span(from, from + 1 + n), span(from + 1 + n, to)])];
   for (const [called, value] of pairs) for (const column of names.get(plain(called)) ?? []) { const own = values.get(plain(value))?.find(item => item.field === column.field); if (own) return {clause: own, to, tells: true}; }
  }
  return null;
 };
 for (let at = 0; at < words.length;) {
  const part = partAt(at); if (part) { clauses.push(part.clause); telling ||= part.tells; at = part.to; continue; }
  const word = span(at, at + 1); if (!BETWEEN.has(plain(word)) && plain(word)) left.push(word); at++;
 }
 if (!telling) return null;
 // A condition that holds already is not one more.
 const held = new Set(question.clauses.map(meaning));
 const said: Question = {clauses: clauses.filter((clause, at) => clauses.findIndex(other => meaning(other) === meaning(clause)) === at), text: left.join(' ')}, meant: Question = {clauses: [...question.clauses, ...said.clauses.filter(clause => !held.has(meaning(clause)))], text: said.text};
 return {question: meant, count: countOf(answer(facts, meant)), said};
}

// ---- why nothing is found -----------------------------------------------------------------

/** One reason or one way on. `question` is what the way on asks. */
export interface Reason {text: string; label?: string; question?: Question}
const without = (question: Question, at: number): Question => at < question.clauses.length ? {...question, clauses: question.clauses.filter((_, n) => n !== at)} : {...question, text: ''};
const partsOf = (question: Question): Array<{words: string; only: Question; at: number}> => [
 ...question.clauses.map((clause, at) => ({words: sentence(clause), only: {clauses: [clause], text: ''}, at})),
 ...(wordsOf(question.text).length ? [{words: `“${question.text.trim()}”`, only: {clauses: [], text: question.text}, at: question.clauses.length}] : []),
];
/** Why a question has no answer, and what is near. */
export function whyNothing(facts: Facts, question: Question): Reason[] {
 const meant = conditionsIn(facts, {...question, text: ''}, question.text);
 if (meant) return [{text: `Taken as conditions: ${describe(meant.question)}.`}, ...whyNot(facts, meant.question)];
 return whyNot(facts, question);
}
function whyNot(facts: Facts, question: Question): Reason[] {
 const parts = partsOf(question), count = (of: Question) => countOf(answer(facts, of)), reasons: Reason[] = [];
 const alone = parts.filter(part => !count(part.only));
 for (const part of alone) {
  reasons.push({text: `No image ${part.at < question.clauses.length ? `where ${part.words}` : `has ${part.words}`}.`});
  reasons.push(...nearTo(facts, question, part.at));
  const n = parts.length > 1 ? count(without(question, part.at)) : 0; if (n) reasons.push({text: '', label: `Without ${part.words}: ${images(n)}`, question: without(question, part.at)});
 }
 if (alone.length || parts.length < 2) return reasons;
 reasons.push({text: apart(facts, question, parts.map(part => part.only)) ?? `Each part finds images, but no image has ${allOf(parts.length)}.`});
 const freed = parts.map(part => ({part, n: count(without(question, part.at))})).filter(({n}) => n).sort((a, b) => b.n - a.n);
 for (const {part, n} of freed.slice(0, 3)) reasons.push({text: '', label: `Without ${part.words}: ${images(n)}`, question: without(question, part.at)});
 if (!freed.length) for (const part of parts.slice(0, 3)) reasons.push({text: '', label: `Only ${part.words}: ${images(count(part.only))}`, question: part.only});
 return reasons;
}
const allOf = (n: number): string => n === 2 ? 'both' : 'all of them';
/** An image can have every part and still not be found: one part on this region of it, and one on that. */
function apart(facts: Facts, question: Question, parts: readonly Question[]): string | null {
 const has = bits(facts.images.length, 1); for (const part of parts) and(has, answer(facts, part));
 const n = countOf(has); if (!n) return null;
 const several = SCOPES.filter(scope => scope !== 'image' && question.clauses.filter(clause => scopeOf(clause.field) === scope).length > 1);
 const torn = several.filter(scope => { const one = answer(facts, {text: '', clauses: question.clauses.filter(clause => scopeOf(clause.field) === scope)}); and(one, has); return !countOf(one); });
 return `${images(n)} ${n === 1 ? 'has' : 'have'} ${allOf(parts.length)}, but not in one ${(torn.length ? torn : several).join(' and one ')}.`;
}
export const images = (n: number): string => `${n.toLocaleString()} image${n === 1 ? '' : 's'}`;

function nearTo(facts: Facts, question: Question, at: number): Reason[] {
 const clause = question.clauses[at];
 if (!clause) return nearWords(facts, question);
 const {field, name, test} = clause, change = (next: Test): Question => ({...question, clauses: question.clauses.map((old, n) => n === at ? {...old, test: next} : old)});
 const column = facts.tables[scopeOf(field)].columns.get(field);
 if (!column) return [{text: `Nothing in the graph has the property “${name}” now.`}];
 if (test.how === 'is') {
  const near = [...column.values.values()].filter(value => test.values.some(text => close(plain(text), value.plain.split('\n')[0]))).slice(0, 3);
  return near.map(value => ({text: '', label: `Near: ${value.text}`, question: change({how: 'is', values: [value.text]})}));
 }
 if (test.how === 'before' || test.how === 'after' || test.how === 'from') {
  const {low, high, others} = spreadOf(facts, NO_QUESTION, field), reasons: Reason[] = [];
  const from = test.how === 'from' && test.from.trim() ? limitOf(field, test.from) : null, to = test.how === 'from' && test.to.trim() ? limitOf(field, test.to) : null;
  if (test.how === 'from' && from && to && order(from, to) === 1) return [{text: `${test.from.trim()} is after ${test.to.trim()}.`, label: 'Change them round', question: change({how: 'from', from: test.to, to: test.from})}];
  if (low !== undefined && high !== undefined) reasons.push({text: low === high ? `The only ${name} is ${shown(field, low)}.` : `The values of ${name} go from ${shown(field, low)} to ${shown(field, high)}.`});
  if (others.length) reasons.push(notMeasured(name, others, change));
  return reasons;
 }
 return [];
}
export function notMeasured(name: string, others: Spread['others'], change: (test: Test) => Question): Reason {
 const n = others.reduce((sum, other) => sum + other.count, 0), some = others.slice(0, 3).map(other => `“${other.text}”`).join(', ');
 return {text: `${n === 1 ? '1 value' : `${n.toLocaleString()} values`} of ${name} ${n === 1 ? 'is' : 'are'} not a number or a date, so no limit can find ${n === 1 ? 'it' : 'them'}: ${some}${others.length > 3 ? ' and more' : ''}.`, label: n === 1 ? 'Show it' : 'Show them', question: change({how: 'is', values: others.map(other => other.text)})};
}
/** At most one mistake in a short word and two in a long one. */
const close = (a: string, b: string): boolean => a.length > 2 && a !== b && nearly(a, b, a.length > 6 ? 2 : 1);
function nearWords(facts: Facts, question: Question): Reason[] {
 const lost = wordsOf(question.text).filter(word => !countOf(wordImages(facts, word))), near = new Map<string, {word: string; instead: string; n: number}>(), used = new Map<string, number>();
 if (!lost.length) return [{text: 'Each word is somewhere, but never on one image.'}];
 for (const scope of SCOPES) for (const column of facts.tables[scope].columns.values()) if (searched(column)) for (const value of column.values.values()) for (const instead of value.plain.split(/[\s/#]+/)) used.set(instead, (used.get(instead) ?? 0) + value.rows.length);
 for (const [instead, n] of used) for (const word of lost) if (close(word, instead)) near.set(`${word} ${instead}`, {word, instead, n});
 return [...near.values()].sort((a, b) => b.n - a.n).slice(0, 3).map(({word, instead}) => ({text: '', label: `Near: ${instead}`, question: {...question, text: wordsOf(question.text).map(other => other === word ? instead : other).join(' ')}}));
}

// ---- in words, and in a note --------------------------------------------------------------

const HOW: Record<How, string> = {is: 'is', 'is-not': 'is not', contains: 'contains', lacks: 'does not contain', before: 'is before', after: 'is after', from: 'is', filled: 'has a value', unfilled: 'has no value', empty: 'is there, and empty', missing: 'is not there'};
const either = (values: readonly string[]): string => values.length > 3 ? `${values.slice(0, 2).join(', ')} or ${values.length - 2} more` : values.length > 1 ? `${values.slice(0, -1).join(', ')} or ${values.at(-1)}` : values[0] ?? '';
/** A value as the person reads it. */
export const shown = (field: string, text: string): string => { const line = (text.length > 500 ? text.slice(0, 500) : text).replace(/\s+/g, ' '); return field === SIZE && /^\d+$/.test(line) ? sizeWords(Number(line)) : line.length > 60 ? `${line.slice(0, 59)}…` : line; };
const sizeWords = (bytes: number): string => bytes < 1000 ? `${bytes} B` : bytes < 1e6 ? `${Math.round(bytes / 100) / 10} KB` : `${Math.round(bytes / 1e5) / 10} MB`;
export function fieldName(field: string, name: string): string {
 if (isProperty(field)) return name;
 return ({'region:label': 'name', 'image:type': 'file type', 'image:size': 'file size', 'image:created': 'day of creation', 'image:modified': 'day of change'} as Record<string, string>)[field] ?? name;
}
/**
 * Equal for two conditions that ask the same, and only for those. It holds every value whole: the
 * words on screen leave out what is long, so two conditions can read alike. The order of the values
 * does not count. “Is no” and “is not yes” are one condition.
 */
export function meaning({field, test}: Clause): string {
 const of = (how: How, ...parts: unknown[]): string => JSON.stringify([field, how, ...parts]), limit = (text: string): unknown => limitOf(field, text) ?? text.trim();
 if ('values' in test) {
  const keys = sorted(test.values.map(text => valueKey(field, text)));
  return yesOrNo(field) && keys.length === 1 ? of('is', isYes(test.how, keys[0]) ? 'yes' : 'no') : of(test.how, ...keys);
 }
 if (test.how === 'contains' || test.how === 'lacks') return of(test.how, ...sorted(wordsOf(test.value)));
 if (test.how === 'before' || test.how === 'after') return of(test.how, limit(test.value));
 return test.how === 'from' ? of('from', limit(test.from), limit(test.to)) : of(test.how);
}
const sorted = (texts: readonly string[]): string[] => [...new Set(texts)].sort();
/** Whether an image or region has a region or a connection at all. */
const yesOrNo = (field: string): boolean => field === ownField('image', 'region') || field === ownField('image', 'connection') || field === ownField('region', 'connection');
const isYes = (how: 'is' | 'is-not', value: string): boolean => (keyOf(value) === 'yes') === (how === 'is');
/** Whether two questions ask the same. All parts have to be true, so their order does not count. */
export const sameQuestion = (a: Question, b: Question): boolean => asksOf(a) === asksOf(b);
const asksOf = ({clauses, text}: Question): string => JSON.stringify([sorted(clauses.map(meaning)), sorted(wordsOf(text))]);
/** One clause as a person says it. */
export function sentence({field, name, test}: Clause): string {
 const scope = scopeOf(field), own = !isProperty(field) && field.split(':')[1], size = field === SIZE;
 if (yesOrNo(field) && 'values' in test && test.values.length === 1) {
  const has = isYes(test.how, test.values[0]);
  return scope === 'region' ? `a region has ${has ? 'a' : 'no'} connection` : `it has ${has ? 'a' : 'no'} ${own}`;
 }
 const called = fieldName(field, name), who = scope === 'image' ? called : scope === 'region' && own === 'label' ? 'a region' : `${scope === 'region' ? 'a region' : 'a connection'} with ${called}`;
 const how = own === 'folder' && (test.how === 'is' || test.how === 'is-not') ? `${HOW[test.how]} in` : size && test.how === 'before' ? 'is below' : size && test.how === 'after' ? 'is above' : HOW[test.how];
 const what = 'values' in test ? either(test.values.map(text => shown(field, text))) : 'value' in test ? shown(field, test.value) : test.how === 'from' ? test.from.trim() && test.to.trim() ? `from ${test.from.trim()} to ${test.to.trim()}` : test.from.trim() ? `${test.from.trim()} or later` : `${test.to.trim()} or earlier` : '';
 return `${who} ${how}${what ? ` ${what}` : ''}`;
}
export const describe = ({clauses, text}: Question): string => [...clauses.map(sentence), ...(text.trim() ? [`“${text.trim()}”`] : [])].join(', ');

/** One line for each part, so that a merge of two devices keeps whole parts. */
export function writeQuestion({clauses, text}: Question): string[] {
 return [...clauses.map(({field, name, test}) => {
  const scope = scopeOf(field), given = 'values' in test ? test.values : 'value' in test ? [test.value] : test.how === 'from' ? [test.from, test.to] : [];
  return [scope, isProperty(field) ? JSON.stringify(name) : field.slice(scope.length + 1), test.how, ...given.map(value => JSON.stringify(value))].join(' ');
 }), ...(text.trim() ? [`text ${JSON.stringify(text.trim())}`] : [])];
}
const OWN: Record<Scope, readonly string[]> = {image: ['name', 'folder', 'type', 'size', 'created', 'modified', 'tag', 'region', 'connection'], region: ['label', 'connection'], connection: []};
/** One part of a question, or the text to look for. It throws for what this version does not know: a part that is dropped in silence finds too much. */
export function readPart(line: string): Clause | string {
 const tokens = line.match(/"(?:[^"\\]|\\.)*"|\S+/g) ?? [], unquote = (token: string | undefined): string => { const value: unknown = JSON.parse(token ?? ''); if (typeof value !== 'string') throw new Error('Not text.'); return value; };
 if (tokens[0] === 'text' && tokens.length === 2) { const text = unquote(tokens[1]); if (!wordsOf(text).length) throw new Error('No words.'); return text; }
 const [head, named = '', how = '', ...rest] = tokens, scope = SCOPES.find(item => item === head), given = rest.map(unquote);
 if (!scope) throw new Error('Not a part of a question.');
 const own = !named.startsWith('"'), name = own ? named : unquote(named), field = own ? ownField(scope, name) : propertyField(scope, name);
 if (own ? !OWN[scope].includes(name) : !keyOf(name)) throw new Error('Not a field.');
 const limit = (text: string) => { if (!limitOf(field, text)) throw new Error('Not a limit.'); return text; };
 const count = (n: number) => { if (given.length !== n) throw new Error('Too many or too few values.'); };
 let test: Test;
 if (how === 'is' || how === 'is-not') { if (!given.length) count(1); test = {how, values: given}; }
 else if (how === 'contains' || how === 'lacks') { count(1); if (!wordsOf(given[0]).length) throw new Error('No words.'); test = {how, value: given[0]}; }
 else if (how === 'before' || how === 'after') { count(1); test = {how, value: limit(given[0])}; }
 else if (how === 'from') { count(2); if (!given.some(text => text.trim())) throw new Error('No limit.'); for (const text of given) if (text.trim()) limit(text); test = {how, from: given[0], to: given[1]}; }
 else if (how === 'filled' || how === 'unfilled' || how === 'empty' || how === 'missing') { count(0); test = {how}; }
 else throw new Error('Not a test.');
 return {field, name, test};
}
export function readQuestion(lines: readonly string[]): {question: Question; unread: string[]} {
 const clauses: Clause[] = [], unread: string[] = []; let text = '';
 for (const line of lines) try { const part = readPart(line); if (typeof part === 'string') text = `${text} ${part}`.trim(); else clauses.push(part); } catch { unread.push(line); }
 return {question: {clauses, text}, unread};
}
