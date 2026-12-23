import type {EdgeRecord} from './types';
import {isClosed, shardIndex, type DamagedFile, type Kind} from './shards';

/**
 * What the graph could not read, and what that makes unsafe.
 *
 * Every question a partial graph raises is asked here: may this record be saved, can this kind
 * be trusted to be complete, which images' connections are in doubt. The rule behind all of
 * them is one: a record that is absent because it could not be read is not a record that does
 * not exist. Pure, over the files the last load named.
 */
export class Damage {
 constructor(readonly files: readonly DamagedFile[] = []) {}
 get any(): boolean { return this.files.length > 0; }
 /** Same signature, same damage: a reload that changes nothing says nothing. */
 get signature(): string { return this.files.map(file => `${file.path}:${file.problem}:${file.read}:${file.unread.length}`).sort().join('|'); }
 /** The file of this kind with records missing from the graph, if there is one. */
 hides(kind: Kind): DamagedFile | undefined { return this.files.find(file => file.kind === kind); }
 /** The damaged file that has, or may have, this record. Saving the record there is refused. */
 file(kind: Kind, id: string): DamagedFile | undefined {
  return this.files.find(file => file.kind === kind && (isClosed(file) ? shardIndex(id) === file.index : file.unread.some(item => item.id === id) || !!file.held?.includes(id)));
 }
 /** Whether an id that an earlier reading or a note gives, and no file, can be one of the unread records. */
 mayHold(kind: Kind, id: string): boolean {
  return !!this.file(kind, id) || this.files.some(file => file.kind === kind && file.index === shardIndex(id) && file.unread.some(item => item.id === undefined));
 }
 /** The same damage, with the ids on screen that belong to an unread record without one. */
 holding(shown: Record<Kind, Iterable<string>>): Damage {
  const extra = new Map<DamagedFile, string[]>();
  for (const file of this.files) if (!isClosed(file) && file.unread.some(item => item.id === undefined)) extra.set(file, []);
  if (!extra.size) return this;
  for (const [file, held] of extra) for (const id of shown[file.kind]) if (shardIndex(id) === file.index && !this.file(file.kind, id)) held.push(id);
  return new Damage(this.files.map(file => extra.get(file)?.length ? {...file, held: extra.get(file)} : file));
 }
 /** Learned from a save that was refused, before the next reload finds it. */
 with(file: DamagedFile): Damage { const held = this.files.find(item => item.path === file.path)?.held; return new Damage([...this.files.filter(item => item.path !== file.path), held ? {...file, held} : file]); }
}

/** One damaged file, as the owner reads about it. */
export interface DamagedFileReport {
 path: string;
 /** What is wrong with the file. */
 problem: string;
 /** What the graph does not show, or cannot save, because of it. */
 missing: string;
 /** Records of the file by name: those still shown from an earlier reading, and those that cannot be read. */
 names: string[];
 /** Repair is offered only when a verified copy can be made and this version understands the file. */
 repairable: boolean;
 /** What a repair does, as the end of a sentence that starts with “Image Graph”. */
 repair: string;
}
export interface DamageReport {
 files: DamagedFileReport[];
 /** Things that are intact but have nowhere to be drawn. */
 hidden: string[];
 /** Connections that image notes name and the graph cannot read, as `A → resembles · B`. Two that differ in nothing a note says are one line. */
 lostConnections: string[];
}

/** Every file asked for is in one list or the other. */
export interface RepairResult {
  done: Array<{path: string; copy?: string; kept: number}>;
  failed: Array<{path: string; why: string}>;
}

const NOUN: Record<Kind, [string, string]> = {images: ['image record', 'image records'], regions: ['region', 'regions'], edges: ['connection', 'connections']};
export const count = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/**
 * `shown` is how many of the file's records are on screen, from the file or from an earlier
 * reading. `kept` adds the image records rebuilt from their notes, which a repair also writes.
 */
export function describeFile(file: DamagedFile, shown: number, kept = shown, names: string[] = []): DamagedFileReport {
 const noun = (n: number) => count(n, ...NOUN[file.kind]), closed = isClosed(file), gone = file.problem === 'gone';
 const problem = {
  empty: 'The file is empty.',
  cut: `The file stops in the middle. ${file.read ? `${noun(file.read)} before that point can be read.` : 'Nothing before that point can be read.'}`,
  format: `The file is not in the expected form. ${file.read ? `${noun(file.read)} in it can be read.` : 'No record in it can be read.'}`,
  version: 'A newer version of Image Graph wrote this file. Update the plugin on this device.',
  unopened: 'The file cannot be opened. Another program may have locked it, or it is not downloaded yet.',
  bytes: 'Some letters in the file cannot be read. They show as \uFFFD.',
  gone: 'The file is not there any more. A sync tool can bring it back in a moment.',
  records: `${noun(file.unread.length)} in the file cannot be read. The other ${file.read.toLocaleString()} can.`,
 }[file.problem];
 const effect = {
  images: 'Some images have lost the position you gave them and can show without their note.',
  regions: 'Some regions are not drawn.',
  edges: 'Some connections are not drawn.',
 }[file.kind];
 const older = shown - file.read;
 const missing = [older > 0 ? `The graph still shows ${noun(older)} from an earlier reading.` : file.problem === 'bytes' ? 'Everything in it is still shown.' : effect,
  closed ? 'Changes that belong in this file are refused.' : 'Other changes in this file are saved, and the damaged part stays as it is.'].join(' ');
 const what = NOUN[file.kind][1];
 return {path: file.path, problem, missing, names, repairable: file.problem !== 'version' && file.problem !== 'unopened',
  repair: gone ? kept ? `makes the file again with the ${noun(kept)} the graph shows` : `makes the file again. The graph shows none of its ${what}, so they are not in the new file`
   : `copies this file to _Image Graph/Damaged, then ${kept ? `keeps the ${noun(kept)} the graph shows` : `makes a new file in its place. The graph can show none of the old ${what}, so they stay only in the copy`}`};
}

/** A list of waiting renames that cannot be read, in the same words. */
export function describeRenames(path: string): DamagedFileReport {
 return {path, names: [], repairable: true,
  problem: 'This file lists images you renamed while another data file was damaged. It cannot be read.',
  missing: 'An image in the list can show without its regions after the other file is restored. New renames are kept in a second file.',
  repair: 'copies this file to _Image Graph/Damaged, then keeps the renames in it that can be read'};
}

/** What an image note's link says about a connection, whoever wrote it and however it is spelled. */
export interface NoteLink {
 /** The image at the other end, or the link's own target when no image has that note. */
 to: string;
 arrow: string; relation: string;
 /** The words of the link, without the arrow. */
 text: string;
}
/** A connection link as an image note holds it: `[[note|→ resembles · B]]`. */
export function readLink(link: string, imageOf: (target: string) => string | undefined): NoteLink | undefined {
 const match = link.match(/^\[\[([^\]|#]+)[^\]|]*\|(?:([→←↔]) )?(.+)\]\]$/);
 if (!match) return undefined;
 // The other image's name is left out of the relation: that image can be renamed, and the link still
 // means the same. The first separator ends the relation, because an extracted image has one in its name.
 const [, target, arrow = '', text] = match, at = text.indexOf(' · ');
 return {to: imageOf(target) ?? target, arrow, relation: at < 0 ? text : text.slice(0, at), text};
}
export const linkKey = (link: NoteLink): string => `${link.to}\n${link.arrow}\n${link.relation}`;

/**
 * Connections that notes name and no readable record explains. Each connection is written in both
 * its images' notes, so the pair is named once. This is the only list of what a file lost.
 */
export function lostConnections(notes: ReadonlyArray<{id: string; name: string; links: readonly NoteLink[]; explained: ReadonlySet<string>}>): string[] {
 const seen = new Set<string>(), lost: string[] = [];
 for (const {id, name, links, explained} of notes) for (const link of links) {
  if (explained.has(linkKey(link))) continue;
  // Read from the end that sorts first, so both notes give one key and A → B is not B → A.
  const first = id <= link.to, arrow = first ? link.arrow : ({'→': '←', '←': '→'}[link.arrow] ?? link.arrow);
  const key = [...(first ? [id, link.to] : [link.to, id]), arrow, link.relation].join('\n');
  if (seen.has(key)) continue;
  seen.add(key); lost.push(`${name} ${link.arrow || '—'} ${link.text}`);
 }
 return lost.sort();
}

export function endsOf(edge: EdgeRecord): string[] { return [edge.source.imageId, edge.target.imageId]; }
