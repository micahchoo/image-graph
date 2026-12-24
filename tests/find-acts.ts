/**
 * Random acts in the find panel, and a judge of what is on screen after each.
 *
 * The judge has no code of the plugin. It keeps the conditions as the acts say them, reads the
 * sentences on screen as a person does, and counts every number again in the plain data below. The
 * unit test drives the state of the panel, and `ledgers/.../replay/find/acts.mjs` the panel in Obsidian.
 */
export interface Picture {path: string; front: Record<string, string | number | string[]>}
export interface World {pictures: Picture[]; regions: Array<{id: string; picture: number; label: string; colour?: string}>; edges: Array<{id: string; from: number; fromRegion?: string; to: number; relation: string}>}
/** What a person can read. `rows` are the lines that are drawn, without the images. */
export interface Screen {
 count: string; input: string; chips: string[]; found: string[]; select: string;
 rows: Array<{text: string; n: number}>; head: string;
 editor: null | {how: string; hows: string[]; fields: string[]; boxes: Array<{text: string; n: number; on: boolean}>; hint: string; remark: string; done: string};
 reasons: string[]; ways: string[]; news: string;
}
export interface Driver {
 screen(): Promise<Screen>; type(text: string): Promise<void>; key(key: 'Enter' | 'Escape' | 'Backspace'): Promise<void>;
 row(text: string): Promise<void>; chip(at: number): Promise<void>; drop(at: number): Promise<void>; add(): Promise<void>; way(text: string): Promise<void>;
 tick(text: string): Promise<void>; how(how: string): Promise<void>; field(at: number, text: string): Promise<void>; done(): Promise<void>;
 save(): Promise<void>; open(): Promise<void>; reopen(): Promise<void>; change(at: number): Promise<void>;
}

export const random = (seed: number) => { let s = seed * 7919 + 13; return (n: number): number => { s = (Math.imul(s ^ s >>> 15, 2246822507) + 0x9e3779b9) | 0; return ((s ^ s >>> 13) >>> 0) % n; }; };
const PAINTERS = ['Turner', 'Monet', 'Goya', 'van Gogh'];
export function makeWorld(seed: number): World {
 const r = random(seed), front = (n: number): Picture['front'] => ({...(r(5) ? {artist: r(6) ? PAINTERS[r(4)] : r(2) ? '' : [PAINTERS[r(4)], PAINTERS[r(4)]]} : {}), ...(r(6) ? {year: r(8) ? 1900 + n % 12 : 'c. 1905'} : {}), ...(r(3) ? {} : {rating: r(5)})});
 const pictures = Array.from({length: 24}, (_, n) => ({path: `${r(2) ? 'Sea' : 'Land'}/pic ${String(n).padStart(2, '0')}${r(3) ? '' : ' boat'}.png`, front: front(n)}));
 const regions = Array.from({length: 14}, (_, n) => ({id: `region-${n}`, picture: r(12), label: r(2) ? 'Mast' : 'Sail', ...(r(4) ? {colour: r(2) ? 'red' : 'blue'} : {})}));
 const edges = Array.from({length: 9}, (_, n) => { const region = regions[r(14)], own = r(2) === 1, from = own ? region.picture : r(24); return {id: `edge-${n}`, from, ...(own ? {fromRegion: region.id} : {}), to: (from + 1 + r(22)) % 24, relation: r(2) ? 'copy of' : 'resembles'}; });
 return {pictures, regions, edges};
}
export function changePicture(world: World, at: number, seed: number): void { const r = random(seed); world.pictures[at].front = {...(r(4) ? {artist: PAINTERS[r(4)]} : {}), ...(r(3) ? {year: 1900 + r(12)} : {})}; }

// ---- the judge ----------------------------------------------------------------------------

type Scope = 'image' | 'region' | 'connection';
type Thing = {pictures: number[]; has: Record<string, string[]>};
const low = (text: string) => text.toLowerCase().trim(), listed = (value: unknown): string[] => (Array.isArray(value) ? value : value === undefined || value === '' ? [] : [value]).map(String);
export class Judge {
 constructor(readonly world: World) {}
 things(scope: Scope): Thing[] {
  const {pictures, regions, edges} = this.world;
  if (scope === 'region') return regions.map(({id, picture, label, colour}) => ({pictures: [picture], has: {name: [label], ...(colour ? {colour: [colour]} : {}), connection: [edges.some(edge => edge.fromRegion === id) ? 'yes' : 'no']}}));
  if (scope === 'connection') return edges.map(({from, to, relation}) => ({pictures: [from, to], has: {relation: [relation]}}));
  return pictures.map(({path, front}, n) => ({pictures: [n], has: {...Object.fromEntries(Object.entries(front).map(([key, value]) => [key, listed(value)])), folder: [path.split('/')[0]], name: [path.split('/')[1].replace('.png', '')],
   region: [regions.some(region => region.picture === n) ? 'yes' : 'no'], connection: [edges.some(edge => edge.from === n || edge.to === n) ? 'yes' : 'no']}}));
 }
 /** One condition as it is written on screen. */
 read(said: string): {scope: Scope; field: string; test: string; values: string[]} {
  const own = said.match(/^(it|a region) has (a|no) (region|connection)$/); if (own) return {scope: own[1] === 'it' ? 'image' : 'region', field: own[3], test: 'is', values: [own[2] === 'a' ? 'yes' : 'no']};
  const [, who, what] = said.match(/^(a region with \w+|a connection with \w+|a region|\w+) (.*)$/) ?? []; if (!what) throw new Error(`Cannot read “${said}”.`);
  const scope = who.startsWith('a region') ? 'region' : who.startsWith('a connection') ? 'connection' : 'image', field = who === 'a region' ? 'name' : who.split(' ').at(-1)!;
  const m = (re: RegExp, test: string, cut = false) => { const hit = what.match(re); return hit && {scope, field, test, values: cut ? hit[1].split(/, | or /) : hit.slice(1)} as const; };
  const found = m(/^has a value$/, 'filled') ?? m(/^has no value$/, 'unfilled') ?? m(/^is there, and empty$/, 'empty') ?? m(/^is not there$/, 'missing') ?? m(/^is before (.+)$/, 'before') ?? m(/^is after (.+)$/, 'after') ?? m(/^is from (.+) to (.+)$/, 'from') ?? m(/^is (.+) or later$/, 'least')
   ?? m(/^is (.+) or earlier$/, 'most') ?? m(/^does not contain (.+)$/, 'lacks') ?? m(/^contains (.+)$/, 'contains') ?? m(/^is not (?:in )?(.+)$/, 'is-not', true) ?? m(/^is (?:in )?(.+)$/, 'is', true);
  if (!found) throw new Error(`Cannot read “${said}”.`); return {...found, values: [...found.values]};
 }
 private holds(thing: Thing, {field, test, values}: ReturnType<Judge['read']>): boolean {
  const has = (thing.has[field] ?? []).map(low), want = values.map(low), [a, b] = values.map(Number), some = (yes: (n: number) => boolean) => has.some(text => /^\d+$/.test(text) && yes(Number(text)));
  const words = (text: string) => want[0].split(/\s+/).every(word => text.includes(word));
  switch (test) {
   case 'is': return want.some(value => has.includes(value)); case 'is-not': return !want.some(value => has.includes(value));
   case 'contains': return has.some(words); case 'lacks': return !has.some(words);
   case 'before': return some(n => n < a); case 'after': return some(n => n > a); case 'from': return some(n => n >= a && n <= b); case 'least': return some(n => n >= a); case 'most': return some(n => n <= a);
   case 'filled': return has.length > 0; case 'unfilled': return !has.length; case 'empty': return !has.length && field in thing.has; case 'missing': return !(field in thing.has); default: throw new Error(test);
  }
 }
 /** Places of the images that have all of it. What is said of regions has to be true of one region. */
 find(said: readonly string[]): Set<number> {
  let found = new Set(this.world.pictures.map((_, n) => n)); const only = (keep: Iterable<number>) => { const next = new Set(keep); found = new Set([...found].filter(n => next.has(n))); };
  const words = said.filter(one => /^“/.test(one)).flatMap(one => low(one.slice(1, -1)).split(/\s+/)), parts = said.filter(one => !/^“/.test(one)).map(one => this.read(one));
  for (const scope of ['image', 'region', 'connection'] as const) { const mine = parts.filter(part => part.scope === scope); if (mine.length) only(this.things(scope).filter(thing => mine.every(part => this.holds(thing, part))).flatMap(thing => thing.pictures)); }
  for (const word of words) only((['image', 'region', 'connection'] as const).flatMap(scope => this.things(scope).filter(thing => Object.entries(thing.has).some(([field, values]) => !((field === 'connection' || field === 'region')) && values.some(value => low(value).includes(word)))).flatMap(thing => thing.pictures)));
  return found;
 }
 apart(said: readonly string[]): Set<number> { return said.map(one => this.find([one])).reduce((a, b) => new Set([...a].filter(n => b.has(n)))); }
}

// ---- the acts -----------------------------------------------------------------------------

const TYPED = ['Turner', 'boat', 'sea', 'mast', 'red', 'zzz', 'goya', 'before 1905', 'artist Turner', 'artist: Monet', 'year 1903', 'rating 3', 'rating = 2', 'Turner before 1905', 'Goya no region', 'boat pic', 'artist', 'year', 'no artist', 'copy', 'van Gogh after 1903, no connection', 'before 1700', 'Monet Goya', 'pic 0'];
const LABELS: Record<string, string> = {'is': 'is', 'is-not': 'is not'};
const oneOf = (values: readonly string[]): string => values.length > 1 ? `${values.slice(0, -1).join(', ')} or ${values.at(-1)}` : values[0];
interface Editing {at: number; was: string | null; who: string; how: string; values: string[]; fields: string[]; emptied: boolean; named: boolean}

export interface Report {acts: number; checks: number; bad: string[]; done: Record<string, number>}
/** Do `steps` random acts. It stops at the third thing that is not so. */
export async function runActs(world: World, driver: Driver, seed: number, steps: number): Promise<Report> {
 const r = random(seed + 1), judge = new Judge(world), report: Report = {acts: 0, checks: 0, bad: [], done: {}}, pick = <T>(list: readonly T[]): T => list[r(list.length)];
 let said: string[] = [], text = '', edit = null as Editing | null, choosing = false, typed = ''; let saved = null as {said: string[]; text: string; found: Set<string>} | null; const trail: string[] = [];
 const quoted = (words: string) => words.trim() ? [`“${words.trim()}”`] : [];
 const number = (part: string) => /^\d+$/.test(part.trim());
 /** What the condition in the editor says, or null when it says nothing yet. */
 const says = ({who, how, values, fields}: Editing): string | null => {
  const [a = '', b = ''] = fields.map(field => field.trim());
  if (how === 'is' || how === 'is-not') return !values.length ? null : /^(it|a region) has/.test(who) ? `${who.replace(/ (a|no) /, (values[0] === 'yes') === (how === 'is') ? ' a ' : ' no ')}` : `${who} ${LABELS[how]}${who === 'folder' ? ' in' : ''} ${oneOf(values)}`;
  if (how === 'contains') return a ? `${who} contains ${a}` : null; if (how === 'lacks') return a ? `${who} does not contain ${a}` : null;
  if (how === 'before') return number(a) ? `${who} is before ${a}` : null; if (how === 'after') return number(a) ? `${who} is after ${a}` : null;
  if (how === 'from') return a && !number(a) || b && !number(b) || !a && !b ? null : a && b ? `${who} is from ${a} to ${b}` : a ? `${who} is ${a} or later` : `${who} is ${b} or earlier`;
  return `${who} ${({filled: 'has a value', unfilled: 'has no value', empty: 'is there, and empty', missing: 'is not there'} as Record<string, string>)[how]}`;
 };
 const holds = (one: Editing): string | null => says(one) ?? (one.emptied ? null : one.was);
 const others = (): string[] => edit ? said.filter((_, n) => edit!.was === null || n !== edit!.at) : said;
 const clauses = (): string[] => { if (!edit) return said; const rest = others(), now = holds(edit); return now ? [...rest.slice(0, edit.at), now, ...rest.slice(edit.at)] : rest; };
 const words = (): string => edit?.named ? '' : text;
 const all = (): string[] => [...clauses(), ...quoted(words())];
 const finish = () => { if (edit) { if (holds(edit) && edit.named) text = ''; said = clauses(); } edit = null; choosing = false; typed = ''; };
 const names = (set: Iterable<number>) => [...set].map(n => world.pictures[n].path).sort();

 const check = async (): Promise<Screen> => {
  const now = await driver.screen(), asked = all(), found = asked.length ? judge.find(asked) : new Set<number>(), n = found.size;
  const wrong = (what: string, got: unknown, want: unknown) => { report.checks++; const a = JSON.stringify(got), b = JSON.stringify(want); if (a !== b) report.bad.push(`${what}: ${a?.slice(0, 300)} and it is ${b?.slice(0, 300)}\n   after: ${trail.slice(-7).join(' ; ')}`); };
  const told = (textOf: string) => Number(textOf.match(/([\d,]+) images?/)?.[1].replace(/,/g, ''));
  wrong('the conditions', [...now.chips, ...(edit || choosing ? [] : quoted(now.input))], asked);
  wrong('the field', now.input, edit || choosing ? typed : text);
  wrong('the images', [...now.found].sort(), names(found));
  if (!asked.length) wrong('the number', now.count, `${world.pictures.length} images to search`); else if (n || !now.rows.length || edit || choosing) wrong('the number', now.count, `${n} image${n === 1 ? '' : 's'}`); else wrong('the number', now.count, 'Choose what you mean');
  if (asked.length) wrong('the button Select', now.select, `Select ${n}`);
  if (now.head) wrong('the line above the images', now.head, `${n} image${n === 1 ? '' : 's'}`);
  for (const {text: line, n: count} of now.rows) {
   const rest = [...clauses(), ...(choosing ? quoted(text) : [])];
   if (line.endsWith('…')) continue;
   wrong(`the number of “${line}”`, count, judge.find([...rest, ...line.split(/, (?=“|[a-z]+ (?:is|has|contains|does)|it has|a region|a connection)/)]).size);
  }
  if (!edit !== !now.editor) wrong('the editor', !!now.editor, !!edit);
  if (edit && now.editor) {
   const {boxes, hint, remark, done} = now.editor, rest = [...others(), ...quoted(words())], one = says(edit), {who, how, values} = edit;
   wrong('the kind of test', now.editor.how, how); wrong('the button of the editor', done, one ? `Show ${n} image${n === 1 ? '' : 's'}` : 'Back');
   wrong('the ticks', boxes.filter(box => box.on).map(box => box.text).sort(), [...how === 'is' || how === 'is-not' ? values : []].sort());
   for (const box of boxes) wrong(`the number of the value ${box.text}`, box.n, judge.find([...rest, /^(it|a region) has/.test(who) ? who.replace(/ (a|no) /, box.text === 'yes' ? ' a ' : ' no ') : `${who} is ${box.text}`]).size);
   wrong('two lines for one value', new Set(boxes.map(box => box.text)).size, boxes.length); wrong('“more” with nothing more', /more\. Type/.test(remark), false);
   const also = hint.match(/also finds ([\d,]+) images? with no (.+?)\./), scope = one ? judge.read(one).scope : 'image', none = one && scope === 'image' && (how === 'is-not' || how === 'lacks') && !/^it has/.test(who) ? [...found].filter(at => !judge.find([`${who} has a value`]).has(at)).length : 0;
   wrong('what it also finds', also ? Number(also[1]) : 0, none);
   const range = hint.match(/go from (\S+) to (\S+)\./); if (range) { const pool = judge.find(rest), years = [...pool].flatMap(at => judge.things('image')[at].has[who] ?? []).filter(number).map(Number); wrong('from and to', [Number(range[1]), Number(range[2])], [Math.min(...years), Math.max(...years)]); }
  }
  // Why nothing is found. Each sentence is true of the data, for the conditions that it names.
  let meant = asked;
  for (const reason of now.reasons) {
   const taken = reason.match(/^Taken as conditions: (.*)\.$/), where = reason.match(/^No image where (.*)\.$/), has = reason.match(/^No image has (“.*”)\.$/), apart = reason.match(/^([\d,]+) images? ha(?:s|ve) (?:both|all of them), but not in one (.*)\.$/);
   if (taken) { meant = taken[1].split(/, (?=“|[a-z]+ (?:is|has|contains|does)|it has|a region|a connection)/); wrong(reason, judge.find(meant).size, 0); }
   if (where) wrong(reason, judge.find([where[1]]).size, 0);
   if (has) { const pair = has[1].slice(1, -1).match(/^(artist|year|rating)\s*[:= ]\s*(.+)$/); wrong(reason, [judge.find([has[1]]).size, pair ? judge.find([`${pair[1]} is ${pair[2]}`]).size : 0], [0, 0]); }
   if (/but no image has/.test(reason)) wrong(reason, judge.apart(meant).size, 0);
   if (apart) wrong(reason, [Number(apart[1]), judge.find(meant).size], [judge.apart(meant).size, 0]);
  }
  for (const way of now.ways) { const drop = way.match(/^Without (.*): (.*)$/), only = way.match(/^Only (.*): (.*)$/); if (drop) wrong(way, told(drop[2]), judge.find(meant.filter(one => one !== drop[1])).size); if (only) wrong(way, told(only[2]), judge.find([only[1]]).size); }
  const about = saved && asks(saved.said, saved.text) === asks(clauses(), words()), lost = about ? [...saved!.found].filter(path => !names(found).includes(path)).length : 0, fresh = about ? names(found).filter(path => !saved!.found.has(path)).length : 0;
  wrong('what is new since the save', [Number(now.news.match(/(\d+) images? do(?:es)? not fit/)?.[1] ?? 0), Number(now.news.match(/(\d+) images? (?:is|are) new/)?.[1] ?? 0)], [lost, fresh]);
  return now;
 };

 /** What is asked, whatever the order in which it was said. */
 const asks = (said: readonly string[], text: string): string => { const sorted = (list: readonly string[]) => [...new Set(list)].sort(); return JSON.stringify([sorted(said.map(one => { const {scope, field, test, values} = judge.read(one); return JSON.stringify([scope, field, test, test === 'from' ? values : sorted(values.flatMap(value => test === 'contains' || test === 'lacks' ? low(value).split(/\s+/) : low(value)))]); })), sorted(low(text).split(/\s+/).filter(Boolean))]); };
 let now = await check();
 for (let step = 0; step < steps && report.bad.length < 3; step++) {
  const can: Array<[string, () => Promise<void>]> = [], lines = now.rows, may = (name: string, act: () => Promise<void>, times = 1) => { for (let n = 0; n < times; n++) can.push([name, act]); };
  const take = (line: string) => {
   if (line.endsWith('…')) { const scope = /^(name|colour|relation)…$/.test(line) && !(line === 'name…' && !choosing) ? null : line; if (!scope) return null; return () => { edit = {at: said.length, was: null, who: line.slice(0, -1), how: '', values: [], fields: ['', ''], emptied: false, named: !choosing}; choosing = false; typed = ''; }; }
   return () => { const parts = line.split(/, (?=“|[a-z]+ (?:is|has|contains|does)|it has|a region|a connection)/), quote = parts.filter(part => /^“/.test(part)); for (const part of parts) if (!/^“/.test(part) && !said.includes(part)) said = [...said, part]; if (!choosing) text = quote.map(part => part.slice(1, -1)).join(' '); choosing = false; typed = ''; };
  };
  // A property of a region and one of an image can have the same name on screen, so only those of images are opened from the list.
  const takeable = lines.filter(line => take(line.text) && lines.filter(other => other.text === line.text).length === 1 && !/^(day of|file|label|tag|mark)/.test(line.text));
  const adopt = async () => { if (edit && !edit.how) { const shown = await driver.screen(); edit.how = shown.editor?.how ?? 'none'; } };
  const chips = clauses().length;
  if (chips) {
   may('edit a condition', async () => { const at = r(chips); finish(); const one = said[at], read = judge.read(one), own = one.match(/^((?:it|a region) has (?:a|no) (?:region|connection))$/)?.[1]; trail.push(`edit “${one}”`); await driver.chip(at);
    const {test, values} = read, how = test === 'least' || test === 'most' ? 'from' : test; edit = {at, was: one, who: own ?? one.match(/^(a region with \w+|a connection with \w+|a region|\w+) /)![1], how, values: how === 'is' || how === 'is-not' ? values : [], fields: test === 'most' ? ['', values[0]] : how === 'is' || how === 'is-not' ? ['', ''] : [values[0] ?? '', values[1] ?? ''], emptied: false, named: false}; typed = '';
    // “It has no region” is one sentence for “is no” and for “is not yes”.
    if (own) { edit.how = (await driver.screen()).editor?.how ?? 'none'; if (edit.how === 'is-not') edit.values = [values[0] === 'yes' ? 'no' : 'yes']; } }, 4);
   may('remove a condition', async () => { const at = r(chips); finish(); trail.push(`remove “${said[at]}”`); await driver.drop(at); said = said.filter((_, n) => n !== at); });
  }
  if ((edit || choosing) && words().trim()) may('remove the words', async () => { trail.push('remove the words'); await driver.drop(chips); finish(); text = ''; });
  if (edit) {
   const own = edit, list = own.how === 'is' || own.how === 'is-not', boxes = now.editor?.boxes ?? [], full = own.values.length > (/^(it|a region) has/.test(own.who) ? 0 : 2);
   if (list) {
    may('look for a value', async () => { const value = pick([...PAINTERS, 'go', 'zz', '19', '1903', 'e', '']); trail.push(`look for the value “${value}”`); await driver.type(value); typed = value; }, 4);
    may('Enter in the editor', async () => { trail.push('Enter'); const first = boxes.filter(box => typed.trim() && low(typed).split(/\s+/).every(word => low(box.text).includes(word))), exact = first.find(box => low(box.text) === low(typed)) ?? first[0];
     await driver.key('Enter'); if (!typed.trim()) finish(); else if (exact && (exact.on || !full)) { if (!own.values.includes(exact.text)) { own.values = [...own.values, exact.text]; own.emptied = false; } typed = ''; } }, typed.trim() && full ? 0 : 5);
    if (boxes.length) may('tick', async () => { const box = pick(full ? boxes.filter(item => item.on) : boxes); if (!box) return; trail.push(`${box.on ? 'untick' : 'tick'} ${box.text}`); await driver.tick(box.text); own.values = box.on ? own.values.filter(value => value !== box.text) : [...own.values, box.text]; own.emptied = !own.values.length; }, 3);
   } else if (['contains', 'lacks', 'before', 'after', 'from'].includes(own.how)) may('type in the editor', async () => {
    const at = own.how === 'from' ? r(2) : 0, value = pick(own.how === 'contains' || own.how === 'lacks' ? ['tur', 'o', 'boat', '', 'zz'] : ['1903', '1907', 'abc', '', '3']); trail.push(`type “${value}” in field ${at}`); await driver.field(at, value); own.fields[at] = value; own.emptied = own.how === 'from' ? !own.fields[0].trim() && !own.fields[1].trim() : !value.trim(); }, 3);
   may('another test', async () => { const hows = now.editor!.hows.filter(how => how !== own.how && !(/^(it|a region) has/.test(own.who) && how !== 'is' && how !== 'is-not')); if (!hows.length) return; const how = pick(hows); trail.push(`test ${how}`); await driver.how(how);
    const ours = own.how === 'is' || own.how === 'is-not', one = ['contains', 'lacks', 'before', 'after']; own.values = ours && (how === 'is' || how === 'is-not') ? own.values : []; own.fields = one.includes(own.how) && one.includes(how) ? own.fields : ['', '']; own.how = how; }, 2);
   may('done', async () => { trail.push('done'); await driver.done(); finish(); });
   may('Escape', async () => { trail.push('Escape'); await driver.key('Escape'); finish(); });
  } else {
   if (takeable.length) may('take a line', async () => { const line = pick(takeable).text; trail.push(`take “${line}”`); await driver.row(line); take(line)!(); await adopt(); }, 5);
   if (choosing) { may('look for a property', async () => { const value = pick(['art', 'reg', 'zz', '', 'year']); trail.push(`look for the property “${value}”`); await driver.type(value); typed = value; }); may('Escape', async () => { trail.push('Escape'); await driver.key('Escape'); finish(); }); }
   else {
    may('type', async () => { const value = pick(TYPED); trail.push(`type “${value}”`); await driver.type(value); text = value; }, 4);
    if (all().length) may('+ Condition', async () => { trail.push('+ Condition'); await driver.add(); choosing = true; typed = ''; }, 3);
    if (text && !now.found.length && lines.length && takeable.some(line => line.text === lines[0].text)) may('Enter', async () => { const line = lines[0].text; trail.push(`Enter, which takes “${line}”`); await driver.key('Enter'); take(line)!(); await adopt(); }, 3);
    if (text) may('Escape', async () => { trail.push('Escape'); await driver.key('Escape'); text = ''; }); else if (said.length) may('Backspace', async () => { trail.push('Backspace'); await driver.key('Backspace'); said = said.slice(0, -1); });
    const ways = now.ways.filter(way => /^(Without|Only) /.test(way)); if (ways.length) may('a way on', async () => {
     const way = pick(ways), [, kind, what] = way.match(/^(Without|Only) (.*): /)!; trail.push(way); await driver.way(way); const taken = now.reasons[0]?.match(/^Taken as conditions: (.*)\.$/); if (taken) { const parts = taken[1].split(/, (?=“|[a-z]+ (?:is|has|contains|does)|it has|a region|a connection)/); said = parts.filter(part => !/^“/.test(part)); text = parts.find(part => /^“/.test(part))?.slice(1, -1) ?? ''; }
     const keep = (one: string) => kind === 'Only' ? one === what : one !== what; said = said.filter(keep); if (!keep(quoted(text)[0] ?? '')) text = ''; if (kind === 'Only' && !/^“/.test(what)) text = ''; }, 3);
   }
  }
  if (all().length) may('save', async () => { trail.push('save'); const kept = {said: clauses(), text: words(), found: new Set(names(judge.find(all())))}; await driver.save(); saved = kept; });
  if (saved) may('open', async () => { trail.push('open what was saved'); await driver.open(); edit = null; choosing = false; typed = ''; said = saved!.said; text = saved!.text.trim(); });
  may('close and open', async () => { trail.push('close and open the panel'); await driver.reopen(); finish(); });
  may('a note changes', async () => { const at = r(world.pictures.length); trail.push(`the note of ${at} changes`); changePicture(world, at, seed * 1000 + step); await driver.change(at); }, 3);
  const [name, act] = pick(can); try { await act(); if (!edit && !choosing && !all().length) saved = null; report.acts++; report.done[name] = (report.done[name] ?? 0) + 1; now = await check(); } catch (error) { report.bad.push(`it stopped: ${String(error)}\n   after: ${trail.slice(-7).join(' ; ')}`); break; }
 }
 return report;
}
