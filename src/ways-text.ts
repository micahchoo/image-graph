import type {EdgeRecord} from './types';
import {NO_WORDS} from './board';
import {baseName} from './links';
import {relationOf} from './properties';
import {bearing, wayAgainst, type Clue, type Step, type Way} from './ways';

const many = (n: number, one: string, more = `${one}s`): string => `${n.toLocaleString()} ${n === 1 ? one : more}`;
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();
export const wordOf = (line: EdgeRecord): string => oneLine(relationOf(line.properties) ?? NO_WORDS);
export const ARROWS = {along: '→', against: '←', both: '↔', none: '–'} as const;

/** The note or the Canvas that a line was made from, when it says so. */
export function originOf({properties}: EdgeRecord): {kind: 'Note' | 'Canvas'; link: string; name: string} | null {
 for (const [key, kind] of [['note', 'Note'], ['canvas', 'Canvas']] as const) {
  const value = properties[key], link = typeof value === 'string' ? value.match(/^\[\[([^\]|]+)(?:\|[^\]]*)?\]\]$/)?.[1] : undefined;
  if (link) return {kind, link, name: baseName(link.replace(/\.canvas$/i, '')) || link};
 }
 return null;
}
export const clueText = (clue: Clue): string => clue.kind === 'note' ? `Both are in the note “${baseName(clue.note)}”${clue.heading ? ` › ${clue.heading}` : ''}` : `Both have ${clue.name}: ${clue.value}`;
/** What a line is called that a person makes of a guess. */
export const clueWord = (clue: Clue): string => clue.kind === 'note' ? 'same note' : `same ${oneLine(clue.name)}`;

/** Whether one of these lines says already what the images share. */
export const saidBy = (clue: Clue, lines: readonly EdgeRecord[]): boolean => lines.some(line => wordOf(line) === clueWord(clue) && (clue.kind === 'property' || originOf(line)?.link === clue.note.replace(/\.md$/, '')));
/** One line of a step in words. An arrow that points back is told, with what it says when it is read forward. */
export function lineText(line: EdgeRecord, from: string, name: (id: string) => string, region: (id: string) => string | undefined): string {
 const way = bearing(line, from), [here, there] = line.source.imageId === from ? [line.source, line.target] : [line.target, line.source];
 const part = (end: {regionId?: string}): string | undefined => end.regionId === undefined ? undefined : region(end.regionId) ?? 'a region that is not there now';
 const a = part(here), b = part(there), parts = a && b ? `From “${a}” to “${b}”` : a ? `From “${a}”` : b ? `To “${b}”` : '';
 return [way === 'against' ? `Against the arrow: it goes from “${name(there.imageId)}” to “${name(here.imageId)}”` : way === 'both' ? 'In both directions' : '', parts].filter(Boolean).join('. ');
}

export function headText(way: Way, n: number, of: number): string {
 const guesses = way.steps.filter(({lines}) => !lines.length).length, against = wayAgainst(way);
 return `${guesses ? of > 1 ? `Guess ${n}` : 'A guess' : of > 1 ? `Way ${n}` : 'The way'}: ${many(way.steps.length, 'step')}${guesses ? `, ${way.steps.length === 1 ? 'and nobody drew it' : `${guesses} that nobody drew`}` : ''}${against ? `, ${against === way.steps.length && against === 1 ? 'against the arrow' : `${against} against the arrow`}` : ''}`;
}
/** The images between the two, by name. */
export function pastText({steps}: Way, name: (id: string) => string): string {
 const between = steps.slice(1).map(({from}) => name(from)); return !between.length ? '' : `past ${between.length > 6 ? `${between.slice(0, 5).join(', ')} and ${many(between.length - 5, 'more image', 'more images')}` : between.join(', ')}`;
}
export interface Told {ways: readonly Way[]; more: boolean; /** Lines that were looked at. */ lines: number; reach: readonly [number, number]; damaged: boolean; names: readonly [string, string]}
/** What was found, and how much was looked at. That nothing joins them is only said when all of it was read. */
export function leadText({ways, more, lines, reach, damaged, names: [a, b]}: Told): string {
 const damage = damaged ? ' A data file of the graph is damaged, so a line can be missing.' : '';
 if (!ways.length) {
  const leads = (n: number) => n ? many(n, 'other image') : 'no other image';
  return `${damaged ? 'No line that can be read joins them' : 'No line joins them'}, not even past other images. ${lines === 1 ? 'The 1 line' : `All ${lines.toLocaleString()} lines`} of the graph ${lines === 1 ? 'was' : 'were'} looked at. The lines from “${a}” lead to ${leads(reach[0])}, and those from “${b}” to ${leads(reach[1])}.${damage}`;
 }
 const first = ways[0].steps.length, rest = more ? ' There are more. These have no image between in common.' : ways.some(({steps}) => steps.length > 1) ? ways.length > 1 ? ' They have no image between in common, and each other way goes past an image of these.' : ' Each other way goes past an image of this one.' : ' There is no other way.';
 return `${ways.length === 1 ? first === 1 ? 'A line joins them.' : `Lines join them in ${many(first, 'step')}.` : `${ways.length} ways join them. The shortest has ${many(first, 'step')}.`}${rest}${damage}`;
}

/** The ways as a list for a note. What nobody drew is said to be a guess here too. */
export function copyText(ways: readonly Way[], names: readonly [string, string], link: (id: string) => string, name: (id: string) => string, region: (id: string) => string | undefined): string {
 const step = ({from, to, lines, clues}: Step): string[] => [
  ...lines.map(line => { const sign = ARROWS[bearing(line, from)], more = lineText(line, from, name, region), origin = originOf(line); return `    - ${sign} ${wordOf(line)} ${sign}${more ? ` (${more})` : ''}${origin ? ` [[${origin.link}]]` : ''}`; }),
  ...clues.map(clue => `    - No line, only a guess: ${oneLine(clueText(clue))}`), `- ${link(to)}`];
 return [`How “${names[0]}” and “${names[1]}” connect`, ...ways.flatMap((way, n) => ['', headText(way, n + 1, ways.length), '', `- ${link(way.steps[0].from)}`, ...way.steps.flatMap(step)]), ''].join('\n');
}
