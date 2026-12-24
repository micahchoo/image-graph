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
const REMARK = /(^|\s)#/;
const remarked = (own: readonly string[], key: string, value: unknown, newline: string): boolean => own.some(line => REMARK.test(line)) && own.join('') !== written(key, value, newline);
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

/** Text between the marks that a person used, or null when there were none. */
const quoted = (text: string, mark: string | undefined): string | null => /[\r\n]/.test(text) ? null : mark === '"' ? JSON.stringify(text) : mark === "'" ? `'${text.replace(/'/g, "''")}'` : null;

/** New lines for a property that is there. `loose` lets remarks between its own lines go: a person changed exactly this property. */
function replaced(own: readonly string[], key: string, now: unknown, value: unknown, newline: string, loose: boolean): string | null {
 const next = written(key, value, newline);
 // One line keeps its form, its spaces and the remark behind the value.
 const one = own.length === 1 ? own[0].match(/^((?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^"'].*?):)([ \t]*)((?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|(?!#)(?:(?![ \t]#)[^\r\n])*?))([ \t]+#[^\r\n]*)?[ \t]*(\r?\n)$/) : null;
 if (one && same(parsed(`${one[1]} ${one[3]}\n`), parsed(own[0]))) {
  const kept = typeof now === 'string' && typeof value === 'string' ? quoted(value, one[3][0]) : null;
  if (kept !== null) return `${one[1]}${one[2] || ' '}${kept}${one[4] ?? ''}${one[5]}`;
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
 lines.splice(last, 0, ...add.map(link => `${indent}- ${link}${newline}`));
 return lines;
}

/** The items between two brackets as they are written, or null when that is not certain. */
function cells(inner: string): string[] | null {
 const found: string[] = []; let from = 0, deep = 0;
 for (let at = 0; at < inner.length; at++) {
  const sign = inner[at];
  if ((sign === '"' || sign === "'") && !inner.slice(from, at).trim()) { const end = inner.slice(at).match(sign === '"' ? /^"(?:[^"\\]|\\.)*"/ : /^'(?:[^']|'')*'/); if (!end) return null; at += end[0].length - 1; }
  else if (sign === '[' || sign === '{') deep++; else if (sign === ']' || sign === '}') deep--;
  else if (sign === ',' && !deep) { found.push(inner.slice(from, at)); from = at + 1; }
 }
 const last = inner.slice(from); if (last.trim()) found.push(last);
 return deep ? null : found;
}
/** A list that becomes another one. The items that stay keep their lines, and new ones are written as the others are. Null when that is not certain. */
function listed(own: readonly string[], now: readonly unknown[], want: readonly unknown[], newline: string): string[] | null {
 const out = new Set<number>(); let kept = 0;
 for (const [at, item] of now.entries()) if (kept < want.length && same(item, want[kept])) kept++; else out.add(at);
 const add = want.slice(kept);
 if (!now.length || !want.length || add.some(item => item !== null && typeof item === 'object')) return null;
 const flow = own.length === 1 ? own[0].match(/^(.*?:[ \t]+\[)(.*)(\](?:[ \t]+#[^\r\n]*)?[ \t]*\r?\n)$/) : null, inside = flow ? cells(flow[2]) : null;
 if (flow && inside?.length !== now.length) return null;
 const forms = inside ?? own.flatMap((line, at) => at ? line.match(/^[ \t]*-[ \t]+(.*?)[ \t]*\r?\n$/)?.[1] ?? [] : []), marks = new Set(forms.map(form => form.trim()[0])), mark = marks.size === 1 ? [...marks][0] : undefined;
 const write = (item: unknown): string => {
  if (typeof item !== 'string') return JSON.stringify(item);
  const plain = flow ? item.match(/^[\p{L}\p{N}_](?:[\p{L}\p{M}\p{N} _./-]*[\p{L}\p{M}\p{N}_./-])?$/u)?.[0] : stringifyYaml({x: [item]}).match(/^x:\n[ ]*- (.*)\n$/)?.[1];
  return quoted(item, mark) ?? (plain !== undefined && same(parsed(`x: ${plain}\n`)?.x, item) ? plain : JSON.stringify(item));
 };
 if (flow && inside) return [`${flow[1]}${out.size ? inside.filter((_, at) => !out.has(at)).map(form => form.trim()).concat(add.map(write)).join(', ') : `${flow[2].replace(/[ \t]*,?[ \t]*$/, '')}${add.map(item => `, ${write(item)}`).join('')}`}${flow[3]}`];
 let item = -1; for (const line of own.slice(1)) { if (/^[ \t]*-(\s|$)/.test(line)) item++; if (out.has(item) && REMARK.test(line)) return null; }
 return relisted(own, now.length, out, add.map(write), newline);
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
   put = (empty && !bare) ? null : relisted(own, empty ? 0 : (now as unknown[]).length, out, add.map(link => JSON.stringify(link)), newline);
   if (!put) { const whole = replaced(own, key, now, want, newline, false); put = whole === null ? null : [whole]; }
  } else {
   put = Array.isArray(now) && Array.isArray(want) ? listed(own, now, want, newline) : null;
   if (!put) { const whole = replaced(own, key, now, want, newline, loose); put = whole === null ? null : [whole]; }
  }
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

/**
 * The lines of a property as they are written, and where: how many lines stand above them, and the last one of those.
 * `below` is the remarks behind it. A remark between two items of a list comes to stand there when the last item goes.
 */
export interface Place {own: string; at: number; above: string; below?: string}
const remarksFrom = (lines: readonly string[], at: number): number => { while (at < lines.length && !begins(lines[at])) at++; return at; };
export function placeOf(text: string, key: string): Place | null {
 const note = readNote(text); if (!note?.front || !Object.hasOwn(note.front, key)) return null;
 const lines = linesOf(text.slice(note.start, note.end)), found = find(lines, key);
 if (!found) return null;
 const below = lines.slice(found[1], remarksFrom(lines, found[1])).join('');
 return {own: lines.slice(...found).join(''), at: found[0], above: lines[found[0] - 1] ?? '', ...(below ? {below} : {})};
}
/** The text with a property in lines that it had before, or null when that would not give exactly this value and leave the rest. */
export function withLines(text: string, key: string, value: unknown, {own, at, above, below = ''}: Place): string | null {
 const note = readNote(text); if (!note?.front || !own || own.includes('\r\n') !== (note.newline === '\r\n')) return null;
 const {start, end, front} = note, lines = linesOf(text.slice(start, end)), there = Object.hasOwn(front, key), found = there ? find(lines, key) : null;
 if (there && !found) return null;
 const near = lines.indexOf(above), from = found ? found[0] : (lines[at - 1] ?? '') === above && at <= lines.length ? at : near < 0 ? lines.length : near + 1;
 const next = text.slice(0, start) + [...lines.slice(0, from), own, ...(found ? [below, ...lines.slice(remarksFrom(lines, found[1]))] : lines.slice(from))].join('') + text.slice(end), after = readNote(next)?.front;
 return after && Object.hasOwn(after, key) && same(after[key], value) && same(rest(after, key), rest(front, key)) ? next : null;
}
