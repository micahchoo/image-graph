import {listNames} from './explorations';
import {images, sameQuestion, type Question} from './question';
import {fingerprint, type SavedFind} from './saved-exploration';

/** What is different since a question was saved, in words, and the images that are new. Null for another question, or when nothing is. */
export interface FindNews {text: string; fresh: string[]}
/** `names` gives the names of those marks that are images of the vault. `sure` is false while a data file is damaged. */
export function findNews({question, found, count}: SavedFind, more: string, now: {asked: Question; ids: readonly string[]}, sure: boolean, names: (marks: ReadonlySet<string>) => string[]): FindNews | null {
 if (!sameQuestion(question, now.asked)) return null;
 const parts = more ? [more] : [], {ids} = now; let fresh: string[] = [];
 if (!sure) parts.push('A data file is damaged, so this is not compared with the last save.');
 else if (found) {
  const was = new Set(found), marks = new Set(ids.map(fingerprint)), lost = found.filter(mark => !marks.has(mark)), there = lost.length ? names(new Set(lost)) : [], gone = lost.length - there.length;
  fresh = ids.filter(id => !was.has(fingerprint(id)));
  if (there.length) parts.push(`${there.length === 1 ? '1 image does' : `${there.length.toLocaleString()} images do`} not fit any more: ${listNames(there)}.`);
  if (gone) parts.push(`${gone === 1 ? '1 image is' : `${gone.toLocaleString()} images are`} not in the vault now.`);
  if (fresh.length) parts.push(`${fresh.length === 1 ? '1 image is' : `${fresh.length.toLocaleString()} images are`} new since you saved it.`);
 } else if (count !== null && count !== ids.length) parts.push(`It found ${images(count)} when you saved it.`);
 return parts.length ? {text: parts.join(' '), fresh} : null;
}
