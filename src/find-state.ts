import {isProperty, ownField, scopeOf, type Facts, type Scope} from './facts';
import {NO_QUESTION, asks, clauseOffers, conditionsIn, describe, fieldName, fieldOffers, find, idsOf, images, limitOf, notMeasured, sentence, shown, spreadOf, valueKey, valueOffers, whyNothing, meaning, type Clause, type FieldOffer, type How, type Question, type Reason, type Test} from './question';
import {plain, wordsOf} from './words';
import {baseName} from './links';
import type {ImageRecord} from './types';

/**
 * What a person did in the find panel, as data. The acts below each give the next state. `look`
 * reads one state against one set of facts, and gives everything the panel shows of it. The panel
 * keeps no question, count or sentence of its own, so none of them can be about another moment.
 */
export interface FindState {
 /** What stands apart from the condition in the editor. `asked` is the whole of it. */
 readonly question: Question;
 readonly editing: Editing | null;
 /** A field is being chosen for a new condition. */
 readonly choosing: boolean;
 /** Typed to shorten the list of fields or values. In the results the typed words are a part of the question. */
 readonly typed: string;
}
export interface Editing {
 readonly at: number; readonly clause: Clause;
 /** The condition as it stood. It holds until the new one says something, or a person empties it. */
 readonly was: Clause | null; readonly emptied: boolean;
 /** The words of the question named this field. They are used up when the condition says something. */
 readonly named: boolean;
}
export const starting = (question: Question): FindState => ({question, editing: null, choosing: false, typed: ''});

/** Whether a condition says something. A limit that is no number or date does not. */
export const whole = ({field, test}: Clause): boolean => 'values' in test ? test.values.length > 0 : test.how === 'contains' || test.how === 'lacks' ? wordsOf(test.value).length > 0
 : test.how === 'before' || test.how === 'after' ? limitOf(field, test.value) !== null : test.how === 'from' ? [test.from, test.to].every(text => !text.trim() || limitOf(field, text) !== null) && !!(test.from.trim() || test.to.trim()) : true;
const blank = (test: Test): boolean => 'values' in test ? !test.values.length : 'value' in test ? !test.value.trim() : test.how === 'from' && !test.from.trim() && !test.to.trim();

const inForce = ({clause, was, emptied}: Editing): Clause | null => whole(clause) ? clause : emptied ? null : was;
/** The question without the condition in the editor. */
const others = ({question, editing}: FindState): Question => editing ? {text: editing.named ? '' : question.text, clauses: question.clauses.filter((_, n) => !editing.was || n !== editing.at)} : question;
/** The question that is asked now, with the condition in the editor. */
export function asked(state: FindState): Question {
 const {editing} = state; if (!editing) return state.question;
 const {text, clauses} = others(state), now = inForce(editing);
 return {text, clauses: now ? [...clauses.slice(0, editing.at), now, ...clauses.slice(editing.at)] : clauses};
}
/** Nothing is asked, and no condition is being made or changed. What is asked next is another question. */
export const empty = (state: FindState): boolean => !state.editing && !state.choosing && !asks(state.question);
/** What stands in the field. */
export const typedIn = (state: FindState): string => state.editing || state.choosing ? state.typed : state.question.text;

// ---- acts ---------------------------------------------------------------------------------

/** Back to the images. Words that named a field come back when nothing was said of it. */
export function finished(state: FindState): FindState { const {editing, question} = state; return starting(editing?.named && !inForce(editing) ? question : asked(state)); }
export function typing(state: FindState, text: string): FindState { return state.editing || state.choosing ? {...state, typed: text} : starting({...state.question, text}); }
export function choosing(state: FindState): FindState { return {...finished(state), choosing: true}; }
/** Change the condition that `asked` has at this place. */
export function editing(state: FindState, at: number): FindState { const next = finished(state), clause = next.question.clauses[at]; return clause ? {...next, editing: {at, clause, was: clause, emptied: false, named: false}} : next; }
export function dropping(state: FindState, at: number): FindState { const {question} = finished(state); return starting({...question, clauses: question.clauses.filter((_, n) => n !== at)}); }
export function wordless(state: FindState): FindState { return starting({...finished(state).question, text: ''}); }
/** Another kind of test takes over what it can. Until it says something, the condition stays as it was. */
export function testing(state: FindState, how: How): FindState {
 if (!state.editing) return state;
 const {test} = state.editing.clause, values = 'values' in test ? test.values : [], value = 'value' in test ? test.value : '';
 return retest(state, how === 'is' || how === 'is-not' ? {how, values} : how === 'contains' || how === 'lacks' || how === 'before' || how === 'after' ? {how, value} : how === 'from' ? {how, from: '', to: ''} : {how}, state.editing.emptied);
}
/** The words or the limits of the condition, as typed. */
export function saying(state: FindState, test: Test): FindState { return retest(state, test, blank(test)); }
export function ticking(state: FindState, text: string, on: boolean): FindState {
 const {editing: now} = state; if (!now || !('values' in now.clause.test)) return state;
 const {field, test} = now.clause, key = valueKey(field, text), rest = test.values.filter(value => valueKey(field, value) !== key), values = !on ? rest : rest.length < test.values.length ? test.values : [...rest, text];
 return retest(state, {how: test.how, values}, !values.length);
}
const retest = (state: FindState, test: Test, emptied: boolean): FindState => state.editing ? {...state, editing: {...state.editing, clause: {...state.editing.clause, test}, emptied}} : state;

/** Take a line of the list. An image is not a part of the question. */
export function taking(state: FindState, row: Row, facts: Facts | null): FindState {
 const {question} = state;
 // Beside “+ Condition” the words stay what they were. In the results the line is what the words mean.
 if (row.kind === 'clause') return starting({text: state.choosing ? question.text : '', clauses: [...question.clauses, row.clause]});
 if (row.kind === 'sentence') return starting(row.question);
 if (row.kind === 'field') { const {field, name} = row.field; return {question, choosing: false, typed: '', editing: {at: question.clauses.length, clause: {field, name, test: firstTest(facts, field)}, was: null, emptied: false, named: !state.choosing}}; }
 return state;
}
/** Enter in the field of the editor: the first value that has the typed words is added. With no words the person is ready. */
export function entering(state: FindState, {editor}: FindLook): FindState {
 if (!wordsOf(state.typed).length || !editor?.values) return finished(state);
 const first = editor.values.lines.find(line => line.fits);
 return first ? {...ticking(state, first.text, true), typed: ''} : state;
}
/** Years and sizes are asked as a stretch, names of files by a part, and everything else from the list. */
function firstTest(facts: Facts | null, field: string): Test {
 if (field === ownField('image', 'name')) return {how: 'contains', value: ''};
 const column = facts?.tables[scopeOf(field)].columns.get(field), values = [...column?.values.values() ?? []], measured = values.filter(value => value.measure).length;
 return measured > 8 && measured * 2 > values.length ? {how: 'from', from: '', to: ''} : {how: 'is', values: []};
}

// ---- what the panel shows -----------------------------------------------------------------

export type Row = {kind: 'head'; text: string} | {kind: 'clause'; clause: Clause; count: number} | {kind: 'sentence'; question: Question; count: number; words: string} | {kind: 'field'; field: FieldOffer} | {kind: 'image'; image: ImageRecord};
export interface Chip {words: string; active: boolean}
export interface ValueLine {text: string; key: string; count: number; all: number; on: boolean; /** It has the typed words. */ fits: boolean}
export interface EditorLook {
 clause: Clause; scope: Scope; called: string; hows: Array<{how: How; text: string}>; hint: string;
 values: {lines: ValueLine[]; /** Below the last line. */ remark: string} | null;
 /** On the button that goes back to the images. */
 done: string;
}
export interface FindLook {
 asked: Question; found: readonly number[]; ids: readonly string[];
 chips: Chip[]; /** The words, where the field does not show them. */ words: string;
 rows: Row[]; reasons: Reason[]; editor: EditorLook | null;
 /** Lines that say what the words can mean, and no image has the words. */
 offering: boolean;
}

const HEADS: Record<Scope, string> = {image: 'About the image', region: 'About one region of it', connection: 'About one connection of it'};
const HOWS: Array<[How, string, string?]> = [['is', 'is one of'], ['is-not', 'is not'], ['contains', 'contains'], ['lacks', 'does not contain'], ['from', 'is from … to …', 'measure'], ['before', 'is before, or below', 'measure'], ['after', 'is after, or above', 'measure'], ['filled', 'has a value'], ['unfilled', 'has no value'], ['empty', 'is there, and empty', 'property'], ['missing', 'is not there', 'property']];
const MOST_VALUES = 200;

export function look(facts: Facts | null, state: FindState): FindLook {
 const question = asked(state), {editing: now} = state, found = facts ? find(facts, question) : [], rows = facts && !now ? rowsOf(facts, state, found) : [];
 return {
  asked: question, found, ids: facts ? idsOf(facts, found) : [], rows,
  chips: question.clauses.map((clause, at) => ({words: sentence(clause), active: !!now && at === now.at && inForce(now) !== null})),
  words: (now || state.choosing) && wordsOf(question.text).length ? `“${question.text.trim()}”` : '',
  // “before 1910” is on no image as words, and it still has a meaning.
  reasons: facts && !now && !state.choosing && asks(question) && !rows.length ? whyNothing(facts, question) : [],
  editor: facts && now ? editorOf(facts, state, now, question, found.length) : null,
  offering: !now && !state.choosing && !found.length && rows.length > 0,
 };
}
/** The number, in words. `here` is how many of the images are on screen. */
export function countWords(facts: Facts | null, {asked: question, ids, offering}: FindLook, here = ids.length): string {
 return !facts ? 'Reading the images…' : !asks(question) ? `${images(facts.images.length)} to search` : offering ? 'Choose what you mean' : here < ids.length ? `${images(ids.length)}, ${here.toLocaleString()} of them here` : images(ids.length);
}

/** What can be missing from every answer now. `late`: Obsidian still reads notes that changed. */
export function remarkWords(facts: Facts | null, {late, damaged}: {late: boolean; damaged: number}): string {
 const said: string[] = [], n = (count: number, one: string, many: string) => count === 1 ? one : `${count.toLocaleString()} ${many}`;
 if (facts && late) said.push('Obsidian is still reading notes, so this answer can change.');
 else if (facts?.unread) said.push(`${n(facts.unread, '1 note is', 'notes are')} not read yet, so an image can be missing here.`);
 if (facts?.gone) said.push(`${n(facts.gone, 'The note of 1 image is', 'images have a note that is')} not in the vault, so ${facts.gone === 1 ? 'its' : 'their'} properties are not searched.`);
 if (facts?.broken.length) said.push(`The properties of ${facts.broken.slice(0, 2).map(at => `“${baseName(facts.images[at].path)}”`).join(' and ')}${facts.broken.length > 2 ? ` and ${facts.broken.length - 2} more` : ''} cannot be read, so they are not searched.`);
 if (damaged) said.push(`${damaged === 1 ? 'A data file is' : `${damaged} data files are`} damaged, so regions and connections can be missing here.`);
 return said.join(' ');
}

function rowsOf(facts: Facts, state: FindState, found: readonly number[]): Row[] {
 const {question} = state, typed = typedIn(state), held = new Set(question.clauses.map(meaning)), fresh = (row: Row): boolean => row.kind !== 'clause' || !held.has(meaning(row.clause));
 if (state.choosing || !asks(question)) return fieldRows(facts, state.choosing ? question : {...question, text: ''}, typed, fresh);
 const rest = {...question, text: ''}, named = plain(typed), rows = clauseOffers(facts, rest, typed).map(({clause, count}): Row => ({kind: 'clause', clause, count})).filter(fresh);
 const meant = conditionsIn(facts, rest, typed), said = meant?.said ?? NO_QUESTION;
 const twice = !said.text && said.clauses.length === 1 && rows.some(row => row.kind === 'clause' && meaning(row.clause) === meaning(said.clauses[0]));
 if (meant?.count && !twice) rows.unshift({kind: 'sentence', question: meant.question, count: meant.count, words: describe(said)});
 if (named) rows.push(...fieldOffers(facts, rest).filter(field => isProperty(field.field) && field.count && plain(field.name).startsWith(named)).slice(0, 3).map((field): Row => ({kind: 'field', field})));
 if (rows.length && found.length) rows.push({kind: 'head', text: images(found.length)});
 return [...rows, ...found.map((at): Row => ({kind: 'image', image: facts.images[at]}))];
}
function fieldRows(facts: Facts, question: Question, typed: string, fresh: (row: Row) => boolean): Row[] {
 const rows: Row[] = [], words = wordsOf(typed), named = (text: string) => { const said = plain(text); return words.every(word => said.includes(word)); };
 const fields = fieldOffers(facts, question).filter(field => field.count);
 for (const scope of ['image', 'region', 'connection'] as const) {
  const mine: Row[] = [];
  for (const field of fields.filter(item => scopeOf(item.field) === scope)) {
   if (field.field !== ownField(scope, 'region') && field.field !== ownField(scope, 'connection')) { if (named(fieldName(field.field, field.name))) mine.push({kind: 'field', field}); continue; }
   // Yes and no are two answers and not a list to look through. The one that finds everything is no question.
   for (const {text, count} of valueOffers(facts, question, field.field)) { const clause: Clause = {field: field.field, name: field.name, test: {how: 'is', values: [text]}}; if (count && count < facts.images.length && named(sentence(clause))) mine.push({kind: 'clause', count, clause}); }
  }
  const news = mine.filter(fresh); if (news.length) rows.push({kind: 'head', text: HEADS[scope]}, ...news);
 }
 return rows;
}

function editorOf(facts: Facts, state: FindState, {clause}: Editing, question: Question, count: number): EditorLook {
 const {field, name, test} = clause, called = fieldName(field, name), scope = scopeOf(field), rest = others(state), spread = spreadOf(facts, rest, field);
 return {clause, scope, called, hint: hintOf(facts, clause, called, question, spread), values: test.how === 'is' || test.how === 'is-not' ? valuesOf(facts, clause, called, rest, state.typed) : null,
  hows: HOWS.filter(([how, , needs]) => how === test.how || (needs === 'measure' ? spread.measured > 0 : needs === 'property' ? isProperty(field) : true)).map(([how, text]) => ({how, text})),
  done: whole(clause) ? `Show ${images(count)}` : 'Back'};
}
function hintOf(facts: Facts, clause: Clause, called: string, question: Question, spread: ReturnType<typeof spreadOf>): string {
 const {field, name, test} = clause, lines: string[] = [];
 if (test.how === 'before' || test.how === 'after' || test.how === 'from') {
  const wrong = (test.how === 'from' ? [test.from, test.to] : [test.value]).find(part => part.trim() && !limitOf(field, part));
  if (wrong) lines.push(`“${wrong}” is not ${field === ownField('image', 'size') ? 'a size, such as 2 MB' : 'a number or a date, such as 1905 or 1905-06-01'}.`);
  if (spread.low !== undefined && spread.high !== undefined) lines.push(`The values go from ${shown(field, spread.low)} to ${shown(field, spread.high)}.`);
  if (spread.others.length) lines.push(notMeasured(called, spread.others, () => NO_QUESTION).text);
 } else if ((test.how === 'is-not' || test.how === 'lacks') && whole(clause) && scopeOf(field) === 'image') {
  // Of the images in this answer, and not of all there are.
  const none = find(facts, {...question, clauses: [...question.clauses, {field, name, test: {how: 'unfilled'}}]}).length;
  if (none) lines.push(`This also finds ${images(none)} with no ${called}.`);
 }
 return lines.join(' ');
}
function valuesOf(facts: Facts, {field, test}: Clause, called: string, rest: Question, typed: string): EditorLook['values'] {
 const words = wordsOf(typed), said = plain(typed), chosen = 'values' in test ? test.values : [], keys = new Set(chosen.map(text => valueKey(field, text)));
 const all = valueOffers(facts, rest, field).map((offer): ValueLine => ({...offer, on: keys.has(offer.key), fits: words.every(word => plain(offer.text).includes(word))})), known = new Set(all.map(line => line.key));
 // A chosen value that no image has any more is still a part of the question.
 for (const text of chosen) if (!known.has(valueKey(field, text))) { known.add(valueKey(field, text)); all.push({text, key: valueKey(field, text), count: 0, all: 0, on: true, fits: words.length > 0 && words.every(word => plain(text).includes(word))}); }
 // Enter takes the first line that has the typed words, so those come first. Without words the chosen ones do.
 const first = (line: ValueLine): number => words.length ? !line.fits ? 2 : plain(line.text) === said ? 0 : 1 : line.on ? 0 : 1;
 const listed = all.filter(line => line.fits || line.on).sort((a, b) => first(a) - first(b)), more = listed.length - MOST_VALUES;
 return {lines: listed.slice(0, MOST_VALUES), remark: words.length && !listed.some(line => line.fits) ? `No value of ${called} has “${typed.trim()}”.` : !listed.length ? 'There are no values now.' : more > 0 ? `${more.toLocaleString()} more. Type a part of the value to find it.` : ''};
}
