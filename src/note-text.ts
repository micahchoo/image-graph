import {parseYaml, stringifyYaml} from 'obsidian';
import {isRecord} from './properties';

/**
 * The properties of a note, changed in its text by their own lines.
 *
 * Obsidian's `processFrontMatter` writes every property again: remarks go, quotes and numbers
 * change their form. Here every character outside the named property stays. Each change is read
 * back before it is used, and one that would touch anything else is not made: the answer is null.
 */
export interface NoteReading {
 /** Every property, or null for a note that has none. */
 front: Record<string, unknown> | null;
 /** Where the lines of the properties start and end. */
 start: number; end: number; newline: string;
}
/** Null for properties that cannot be read for certain. */
export function readNote(text: string): NoteReading | null {
 const from = text.startsWith('\uFEFF') ? 1 : 0, open = text.slice(from).match(/^---(\r?\n)/);
 const none = {front: null, start: from, end: from, newline: /\r\n/.test(text) ? '\r\n' : '\n'};
 // Behind `---` Obsidian allows nothing on the first line. A person who left a space there sees properties, and Obsidian does not.
 if (!open) return /^---[ \t\r]/.test(text.slice(from)) ? null : none;
 const start = from + open[0].length, close = text.slice(start).match(/^---[ \t]*\r?$/m);
 if (!close) return none;
 const end = start + close.index!;
 let front: unknown;
 try { front = parseYaml(text.slice(start, end)); } catch { return null; }
 // Lines with only spaces and remarks give nothing, and they are properties without a value.
 if (front === null || front === undefined || front === '') front = {};
 return isRecord(front) ? {front, start, end, newline: open[1]} : null;
}

/** A value for a property, no property, or items that leave a list and items that join it. */
export type Edit = {key: string} & ({value: unknown} | {remove: true} | {drop: (item: unknown) => boolean; add: readonly string[]});

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const rest = (front: Record<string, unknown>, key: string): Array<[string, unknown]> => Object.entries(front).filter(([name]) => name !== key);
const linesOf = (text: string): string[] => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
/** Where a property can begin. A dash at the margin is an item of the list above it. */
const begins = (line: string): boolean => /^[^\s#-]|^-[^\s]/.test(line);
/** Whether a person wrote a remark in these lines. A sign in a value of ours is not one. */
const remarked = (own: readonly string[], key: string, value: unknown, newline: string): boolean => own.some(line => /(^|\s)#/.test(line)) && own.join('') !== written(key, value, newline);
const parsed = (text: string): Record<string, unknown> | null => { try { const value: unknown = parseYaml(text); return isRecord(value) ? value : null; } catch { return null; } };

/** The lines of one property: first and one past the last. */
function find(lines: readonly string[], key: string): [number, number] | null {
 for (const [at, line] of lines.entries()) {
  if (!begins(line)) continue;
  let to = at + 1; while (to < lines.length && !begins(lines[to])) to++;
  const own = parsed(lines.slice(at, to).join(''));
  if (!own || Object.keys(own).length !== 1 || !Object.hasOwn(own, key)) continue;
  // Empty lines and remarks below it are not its own, unless they are a part of its text.
  for (let end = at + 1; end < to; end++) if (lines.slice(end, to).every(one => /^\s*(#.*)?$/.test(one.trimEnd())) && same(parsed(lines.slice(at, end).join('')), own)) return [at, end];
  return [at, to];
 }
 return null;
}
const written = (key: string, value: unknown, newline: string): string => stringifyYaml({[key]: value}).trimEnd().split('\n').join(newline) + newline;

/** New lines for a property that is there. `loose` lets remarks between its own lines go: a person changed exactly this property. */
function replaced(own: readonly string[], key: string, now: unknown, value: unknown, newline: string, loose: boolean): string | null {
 const next = written(key, value, newline);
 // One line keeps its form, its spaces and the remark behind the value.
 const one = own.length === 1 ? own[0].match(/^((?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^"'].*?):)([ \t]*)((?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|(?:(?![ \t]#)[^\r\n])*?))([ \t]+#[^\r\n]*)?[ \t]*(\r?\n)$/) : null;
 if (one && same(parsed(`${one[1]} ${one[3]}\n`), parsed(own[0]))) {
  const lines = next.split(newline).slice(0, -1), head = lines[0].match(/^(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^"'].*?):([ \t]+(.*))?$/);
  if (lines.length === 1 && head?.[2]) return `${one[1]}${one[2] || ' '}${head[2]}${one[4] ?? ''}${one[5]}`;
  if (lines.length > 1 && !head?.[2]) return [`${one[1]}${one[4] ?? ''}`, ...lines.slice(1)].join(newline) + newline;
 }
 return loose || !remarked(own, key, now, newline) ? next : null;
}

/** The lines of a list with some items out and some in. Null when its items are not each on lines of their own. */
function relisted(own: readonly string[], size: number, out: ReadonlySet<number>, add: readonly string[], newline: string): string[] | null {
 const first = own.findIndex((line, at) => at > 0 && /^[ \t]*-(\s|$)/.test(line));
 if (first < 0 && size) return null;
 const indent = first < 0 ? '  ' : own[first].match(/^[ \t]*/)![0], isItem = (line: string) => line.startsWith(indent) && /^-(\s|$)/.test(line.slice(indent.length));
 const lines: string[] = []; let item = -1, last = 0, going = false;
 for (const [at, line] of own.entries()) {
  if (at && isItem(line)) { item++; going = out.has(item); }
  // A remark on a line of its own is the person's, wherever it stands.
  else if (going && /^\s*#/.test(line)) { lines.push(line); continue; }
  if (at && going) continue;
  lines.push(line);
  if (!at || line.trim() && !/^\s*#/.test(line)) last = lines.length;
 }
 if (item + 1 !== size) return null;
 lines.splice(last, 0, ...add.map(link => `${indent}- ${JSON.stringify(link)}${newline}`));
 return lines;
}

/** One change. The same text when there is nothing to do, null when it cannot be made for certain. */
function edited(text: string, edit: Edit, loose: boolean): string | null {
 const note = readNote(text); if (!note) return null;
 const {start, end, newline} = note, front = note.front ?? {}, {key} = edit, has = Object.hasOwn(front, key), now = front[key];
 let want: unknown, gone = 'remove' in edit;
 const out = new Set<number>(); let add: readonly string[] = [];
 if ('value' in edit) want = edit.value;
 if ('drop' in edit) {
  if (has && now !== null && !Array.isArray(now)) return null;
  const items: unknown[] = Array.isArray(now) ? now : [];
  items.forEach((item, at) => { if (edit.drop(item)) out.add(at); });
  const kept = items.filter((_, at) => !out.has(at)); add = [...new Set(edit.add)].filter(link => !kept.includes(link));
  if (!out.size && !add.length) return text;
  want = [...kept, ...add]; gone = !kept.length && !add.length;
 }
 if (gone ? !has : has && same(now, want)) return text;
 const lines = linesOf(text.slice(start, end));
 let next: string;
 if (!has) {
  const own = 'drop' in edit ? `${key}:${newline}${add.map(link => `  - ${JSON.stringify(link)}${newline}`).join('')}` : written(key, want, newline);
  next = note.front ? text.slice(0, end) + own + text.slice(end) : `${text.slice(0, start)}---${newline}${own}---${newline}${text.slice(start)}`;
 } else {
  const at = find(lines, key); if (!at) return null;
  const own = lines.slice(...at), remarks = remarked(own, key, now, newline);
  let put: string[] | null;
  if (gone && (!remarks || loose || !('drop' in edit))) { if (remarks && !loose) return null; put = []; }
  else if ('drop' in edit) {
   const empty = !Array.isArray(now), bare = /^\S.*:[ \t]*(#[^\r\n]*)?\r?\n$/.test(own[0]);
   put = (empty && !bare) ? null : relisted(own, empty ? 0 : (now as unknown[]).length, out, add, newline);
   if (!put) { const whole = replaced(own, key, now, want, newline, false); put = whole === null ? null : [whole]; }
  } else { const whole = replaced(own, key, now, want, newline, loose); put = whole === null ? null : [whole]; }
  if (!put) return null;
  next = text.slice(0, start) + [...lines.slice(0, at[0]), ...put, ...lines.slice(at[1])].join('') + text.slice(end);
 }
 const after = readNote(next)?.front;
 if (!after || !same(rest(after, key), rest(front, key))) return null;
 // A key that keeps a person's remark stays, without a value.
 return (gone ? !Object.hasOwn(after, key) || after[key] === null : Object.hasOwn(after, key) && same(after[key], want)) ? next : null;
}

/** The text with all the changes, or null when one of them cannot be made without touching something else. */
export function editNote(text: string, edits: readonly Edit[], loose = false): string | null {
 let next: string | null = text;
 for (const edit of edits) { next = edited(next, edit, loose); if (next === null) return null; }
 return next;
}
