import type {NoteFront, PropertyChange, PropertyValue} from './types';
import {RESERVED_KEYS, canonical, isRecord, propertyMessage, readNumber} from './properties';
import {nameIn} from './note-property';
import {keyOf, plain} from './words';

/**
 * What "describe" shows and what it writes, without a screen and without a file.
 *
 * One property is in hand, and each image has one answer for it: a value, nothing yet, or a reason
 * why nothing can be written there. `planOf` turns the text of the field and the images in hand into
 * the changes of the notes. The sentence on screen and the write both come from that one plan, so
 * the write cannot do something that the sentence did not say.
 */

/** What one image says for the property. `key` is its name as that note writes it. */
export type Held = {state: 'has'; key: string; value: PropertyValue} | {state: 'bare'; key?: string; value?: PropertyValue; /** There is no note yet. */ noNote?: true} | {state: 'unread'} | {state: 'cannot'; why?: string};

export function heldIn(note: NoteFront, name: string): Held {
 if (note.state === 'none') return {state: 'bare', noNote: true};
 if (note.state === 'unread') return {state: 'unread'};
 if (note.state !== 'read') return {state: 'cannot', ...(note.why ? {why: note.why} : {})};
 const key = nameIn(note.front, name); if (key === undefined) return {state: 'bare'};
 const value = note.front[key] as PropertyValue;
 return isEmpty(value) ? {state: 'bare', key, value} : {state: 'has', key, value};
}
const isEmpty = (value: PropertyValue): boolean => value === null || typeof value === 'string' && !value.trim() || Array.isArray(value) && !value.length;

export type Kind = 'text' | 'number' | 'yesno' | 'list';
const kindOf = (value: PropertyValue | undefined): Kind | null => typeof value === 'string' ? 'text' : typeof value === 'number' ? 'number' : typeof value === 'boolean' ? 'yesno' : Array.isArray(value) ? 'list' : null;
/** Obsidian reads these three as lists, whatever is in them. */
const LISTS = new Set(['tags', 'aliases', 'cssclasses']);

const flat = (item: PropertyValue): boolean => typeof item === 'string' ? !/[\r\n]/.test(item) : typeof item === 'boolean' || typeof item === 'number' && (!Number.isInteger(item) || Number.isSafeInteger(item));

const said = (item: PropertyValue): string => typeof item === 'string' ? item : typeof item === 'boolean' ? item ? 'yes' : 'no' : JSON.stringify(item);
/** An item with a comma, or one that would be read as a number, stands between quotes. */
const itemText = (item: PropertyValue): string => { const text = said(item); return typeof item === 'string' && (/^"|,|^\s|\s$/.test(text) || typeof itemOf(text) !== 'string') ? `"${text.replace(/"/g, '""')}"` : text; };
/** A value as the field shows it. */
export const textOf = (value: PropertyValue): string => Array.isArray(value) ? value.map(itemText).join(', ') : isRecord(value) ? '(a group)' : value === null ? '' : said(value).replace(/\s*[\r\n]+\s*/g, ' ');

const wholeNumber = (text: string): boolean => /^-?(0|[1-9]\d*)(\.\d+)?$/.test(text) && String(Number(text)) === text;
const itemOf = (text: string): PropertyValue => wholeNumber(text) ? Number(text) : text;
/** Items with commas between them. Quotes keep a comma, or keep digits as text. */
export function itemsOf(text: string): PropertyValue[] {
 const items: PropertyValue[] = [];
 for (const [part, inside] of text.matchAll(/\s*(?:"((?:[^"]|"")*)"\s*(?=,|$)|[^,]+)(?:,|$)/g)) {
  if (inside !== undefined) items.push(inside.replace(/""/g, '"')); else { const item = part.replace(/,$/, '').trim(); if (item) items.push(itemOf(item)); }
 }
 return items.filter(item => item !== '');
}
/** Whether one line of text can say the whole value, so that a person who changes a part of it loses nothing. */
const oneLine = (value: PropertyValue): boolean => Array.isArray(value) ? value.every(flat) && canonical(itemsOf(textOf(value))) === canonical(value) : flat(value);

/** What the notes of the whole vault say, for the offers and for the type of a first value. */
export interface Known {name: string; count: number; kinds: Map<Kind, number>; values: Map<string, number>}
export function survey(fronts: Iterable<NoteFront>): Map<string, Known> {
 const found = new Map<string, Known & {names: Map<string, number>}>();
 for (const note of fronts) if (note.state === 'read') for (const [name, raw] of Object.entries(note.front)) {
  const key = keyOf(name), value = raw as PropertyValue; if (!key || RESERVED_KEYS.some(own => own === key)) continue;
  let known = found.get(key); if (!known) found.set(key, known = {name, count: 0, kinds: new Map(), values: new Map(), names: new Map()});
  known.names.set(name, (known.names.get(name) ?? 0) + 1); if (known.names.get(name)! > (known.names.get(known.name) ?? 0)) known.name = name;
  if (isEmpty(value)) continue;
  known.count++; const kind = kindOf(value); if (!kind) continue;
  known.kinds.set(kind, (known.kinds.get(kind) ?? 0) + 1);
  if (oneLine(value)) for (const text of Array.isArray(value) ? value.map(itemText) : [textOf(value)]) known.values.set(text, (known.values.get(text) ?? 0) + 1);
 }
 return found;
}
/** The type that most notes give this property, or null when none does. */
export function usualKind(name: string, known: Known | undefined): Kind | null {
 if (LISTS.has(keyOf(name))) return 'list';
 let best: Kind | null = null, most = 0; for (const [kind, count] of known?.kinds ?? []) if (count > most) { best = kind; most = count; }
 return best;
}

/** What the images in hand say together. `text` is null when they do not say the same. */
export interface Common {text: string | null; /** The values, the most frequent first. */ says: Array<[string, number]>; bare: number; unread: number; cannot: number; /** What is known of the first note that cannot be written. */ why?: string}
export function commonOf(helds: readonly Held[]): Common {
 const says = new Map<string, number>(), same = new Set<string>(); let bare = 0, unread = 0, cannot = 0, why: string | undefined;
 for (const held of helds) {
  if (held.state === 'has') { const text = textOf(held.value); says.set(text, (says.get(text) ?? 0) + 1); same.add(canonical(held.value)); }
  else if (held.state === 'bare') bare++; else if (held.state === 'unread') unread++; else { cannot++; why ??= held.why; }
 }
 const [first] = says.keys();
 return {text: !says.size ? '' : same.size === 1 && !bare ? first : null, says: [...says].sort((a, b) => b[1] - a[1]), bare, unread, cannot, ...(why ? {why} : {})};
}

export interface Plan {
 changes: PropertyChange[];
 /** Why nothing can be written as it is typed. */
 problem?: string;
 /** The values that something is written over, or that are taken out, the most frequent first. */
 over: Array<[string, number]>;
 /** Lists that get more items and keep the ones they have. */
 grown: number;
 out: boolean; same: number; made: number; unread: number;
 /** The note, or its value, cannot be changed here. */
 cannot: number;
 /** The images of `cannot`. */
 stuck: string[];
 /** Text, where most notes have a number or yes and no. */
 asText: boolean;
 /** What is written, as it will stand. */
 writes: string;
}
/** What `typed` does to these images. Null is a field that nobody typed in, and it does nothing. */
export function planOf(typed: string | null, hand: ReadonlyArray<readonly [string, Held]>, name: string, usual: Kind | null): Plan {
 const plan: Plan = {changes: [], over: [], grown: 0, out: false, same: 0, made: 0, unread: 0, cannot: 0, stuck: hand.filter(([, held]) => held.state === 'cannot').map(([id]) => id), asText: false, writes: ''}, common = commonOf(hand.map(([, held]) => held));
 plan.unread = common.unread; plan.cannot = common.cannot;
 const text = typed?.trim() ?? ''; if (typed === null || !text && common.text === null) return plan;
 plan.out = !text; const over = new Map<string, number>(), quoted = text.match(/^"([^"]*)"$/)?.[1];
 for (const [id, held] of hand) {
  if (held.state !== 'has' && held.state !== 'bare') continue;
  const {key = name, value} = held;
  if (!text) { if (held.state === 'has') { plan.changes.push({id, key, before: held.value}); over.set(textOf(held.value), (over.get(textOf(held.value)) ?? 0) + 1); } else plan.same++; continue; }
  if (held.state === 'has' && !oneLine(held.value)) { plan.cannot++; plan.stuck.push(id); continue; }
  // Obsidian reads “tags: sea” as a list of one, and text with commas as several. It stays text while one item takes the place of another.
  const kind = LISTS.has(keyOf(name)) && (typeof value !== 'string' || common.text === null || text.includes(',')) ? 'list' : kindOf(value) ?? usual ?? (wholeNumber(text) ? 'number' : 'text');
  let after: PropertyValue;
  try { after = valueFor(text, quoted, kind, held, common.text === null, plan); } catch (error) { plan.problem ??= propertyMessage(error); continue; }
  if (keyOf(name) === 'tags' && [after].flat().some(tag => typeof tag === 'string' && /\s/.test(tag.trim()))) { plan.problem ??= 'A tag has no spaces. Put a comma between two tags.'; continue; }
  if (value !== undefined && canonical(value) === canonical(after)) { plan.same++; continue; }
  plan.changes.push({id, key, ...(value === undefined ? {} : {before: value}), after}); plan.writes = textOf(after);
  if (held.state === 'bare') { if (held.noNote) plan.made++; }
  else if (kind === 'list' && common.text === null) plan.grown++;
  else over.set(textOf(held.value), (over.get(textOf(held.value)) ?? 0) + 1);
 }
 // One plan is one act: with a problem in one of the notes, none is written.
 if (plan.problem) plan.changes = [];
 plan.over = [...over].sort((a, b) => b[1] - a[1]); if (plan.grown || plan.changes.length > 1 && kindOf(plan.changes[0].after) === 'list') plan.writes = itemsOf(text).map(itemText).join(', ');
 return plan;
}
/** A value keeps the type it has. A first value gets the usual one, and stays text when it cannot be that. */
function valueFor(text: string, quoted: string | undefined, kind: Kind, held: Held, mixed: boolean, plan: Plan): PropertyValue {
 const has = held.state === 'has';
 if (kind === 'list') {
  const items = itemsOf(text), own = !has ? [] : Array.isArray(held.value) ? held.value : typeof held.value === 'string' ? itemsOf(held.value) : [held.value]; if (!items.length) throw new Error('Type at least one item.');
  // Lists that differ keep what they have. Only a list that the field shows can lose an item there.
  return has && mixed ? [...own, ...items.filter(item => !own.includes(item))] : items;
 }
 if (kind === 'text') return text;
 if (quoted !== undefined) { plan.asText = true; return quoted; }
 if (kind === 'yesno') {
  if (/^(yes|true)$/i.test(text)) return true;
  if (/^(no|false)$/i.test(text)) return false;
  if (has) throw new Error(`Type yes or no. To write text here, put it in quotes: "${text}".`);
 } else {
  try { return readNumber(text); }
  catch (error) { if (has) throw new Error(`${propertyMessage(error).replace(/ Choose the type.*$/, '')} To write it as text, put it in quotes: "${text}".`); }
 }
 plan.asText = true; return text;
}

const notes = (n: number): string => `${n.toLocaleString()} note${n === 1 ? '' : 's'}`;
const listed = (says: ReadonlyArray<[string, number]>, one: boolean): string => {
 const cut = (text: string) => text.length > 40 ? `${text.slice(0, 39)}…` : text, shown = says.slice(0, 3).map(([text, count]) => one ? `“${cut(text)}”` : `“${cut(text)}” ${count.toLocaleString()}`), rest = says.length - 3;
 return `${shown.join(', ')}${rest > 0 ? ` and ${rest.toLocaleString()} more` : ''}`;
};
/** What will happen, or what is there, in one or two sentences. */
export function sentenceOf(plan: Plan, common: Common, count: number, name: string, typed: string | null): string {
 if (!count) return 'Choose an image, and write on it.';
 if (plan.problem) return plan.problem;
 const n = plan.changes.length, one = count === 1, over = plan.over.reduce((sum, [, many]) => sum + many, 0), said: string[] = [];
 if (n) {
  if (plan.out) said.push(`Takes “${name}” out of ${notes(n)}. ${one || plan.over.length === 1 ? `It says ${listed(plan.over, true)}` : `They say ${listed(plan.over, false)}`} now.`);
  else {
   said.push(plan.grown === n ? `Adds “${plan.writes}” to “${name}” in ${notes(n)}. The items there stay.` : `Writes “${plan.writes}” for “${name}”${plan.asText ? ' as text' : ''} in ${notes(n)}${!over ? '' : over === n && plan.over.length === 1 ? `, over ${listed(plan.over, true)}` : `, in ${over.toLocaleString()} of them over another value: ${listed(plan.over, false)}`}.`);
   if (plan.grown && plan.grown < n) said.push(`${plan.grown.toLocaleString()} of them ${plan.grown === 1 ? 'has a list, which keeps its' : 'have a list, which keeps its'} items.`);
   if (plan.made) said.push(one ? 'The note is made now.' : `${plan.made === n ? 'All of them' : `${plan.made.toLocaleString()} of them`} ${plan.made === 1 && n > 1 ? 'is' : 'are'} made now.`);
  }
  if (plan.same && !plan.out) said.push(`${plan.same.toLocaleString()} ${plan.same === 1 ? 'has' : 'have'} it already.`);
 } else if (typed !== null && plan.same) said.push(plan.out ? `There is no “${name}” to take out.` : one ? 'It says this already.' : 'They say this already.');
 else if (common.text === null) said.push(`${count.toLocaleString()} images: ${listed(common.says, false)}${common.bare ? `${common.says.length ? ', ' : ''}${common.bare.toLocaleString()} without` : ''}.`);
 else if (!common.says.length && common.bare) said.push(one ? `No “${name}” yet.` : `None of these ${count.toLocaleString()} images has “${name}” yet.`);
 else if (common.says.length && !one) said.push(`All ${common.says[0][1].toLocaleString()} say the same.`);
 else if (common.says.length) said.push(plan.cannot && typed !== null ? '' : `This is its “${name}” now.`);
 if (common.unread) said.push(`${one ? `Obsidian has not read this note yet.${typed ? ' The value waits for that.' : ''}` : `Obsidian has not read ${notes(common.unread)} yet.${typed ? ` There the value waits for that.` : ''}`}`);
 if (common.cannot) said.push(one ? common.why ?? 'The note cannot be read or found, so nothing can be written here.' : `${notes(common.cannot)} cannot be read or found, and ${common.cannot === 1 ? 'is' : 'are'} not changed.${common.why ? ` ${common.why}` : ''}`);
 const parts = plan.cannot - common.cannot; if (parts > 0) said.push(one ? 'This value has more than one line or has parts. Change it in the note.' : `${parts.toLocaleString()} ${parts === 1 ? 'value has' : 'values have'} more than one line or ${parts === 1 ? 'has' : 'have'} parts, and ${parts === 1 ? 'is' : 'are'} not changed.`);
 return said.filter(Boolean).join(' ');
}

/** The next image without a value after `from`, around the end. Null when each one has a value. */
export function nextBare(order: readonly string[], from: string | undefined, heldOf: (id: string) => Held): string | null {
 const at = from === undefined ? -1 : order.indexOf(from);
 for (let step = 1; step <= order.length; step++) { const id = order[(at + step + order.length) % order.length]; if (id !== from && heldOf(id).state === 'bare') return id; }
 return null;
}
/**
 * Whether typed words stay in the field when other images are taken in hand. They belong to the
 * images that were on screen with them. More images can join, and one of several can be taken out;
 * any other change would write the words where nobody saw them.
 */
export function staysWith(typedFor: readonly string[], was: readonly string[], now: readonly string[]): boolean {
 const here = new Set(now), before = new Set(was), gone = typedFor.filter(id => !here.has(id)).length;
 return !gone || gone === 1 && now.length > 1 && now.length === was.length - 1 && now.every(id => before.has(id));
}
/** Images as they are read: in rows from the top, each from the left. */
export function readingOrder(places: Iterable<readonly [string, {x: number; y: number}]>): string[] { return [...places].sort(([, a], [, b]) => a.y - b.y || a.x - b.x).map(([id]) => id); }

/** Values to choose from: what was just written here, then what most notes say. Each has all of what is typed. */
export function offersOf(typed: string | null, known: ReadonlyMap<string, number> | undefined, recent: readonly string[], list: boolean, limit = 6): string[] {
 // In a list the text after the last comma is the item that is being typed.
 const wanted = plain(list ? (typed ?? '').split(',').at(-1)! : typed ?? ''), all = [...recent, ...[...known ?? []].sort((a, b) => b[1] - a[1]).map(([text]) => text)], seen = new Set<string>(), found: string[] = [], late: string[] = [];
 for (const text of all) { if (!text || seen.has(text)) continue; seen.add(text); const at = plain(text).indexOf(wanted); if (at < 0 || !list && text === typed) continue; (at === 0 ? found : late).push(text); if (found.length >= limit) break; }
 return [...found, ...late].slice(0, limit);
}
/** The field with an offer in it: the whole value, or in a list the item that is being typed. */
export const withOffer = (typed: string | null, offer: string, list: boolean): string => list && typed?.includes(',') ? `${typed.slice(0, typed.lastIndexOf(',') + 1)} ${offer}` : offer;
